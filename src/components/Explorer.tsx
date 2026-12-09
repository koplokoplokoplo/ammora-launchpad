import { useCallback, useEffect, useState } from 'react'
import { erc20Abi, formatUnits } from 'viem'
import './Explorer.css'
import {
  explorerAddress,
  explorerTx,
  fetchLaunches,
  getCurveState,
  getPublicClient,
  listQualifiedConfigs,
} from '../lib/ammora'
import type { LaunchInfo } from '../lib/ammora'

export function statusLabel(status: number): string {
  if (status === 1) return 'Active'
  if (status === 2) return 'Ready to migrate'
  if (status === 3) return 'Graduated'
  return 'Unknown'
}

const short = (addr: string) => `${addr.slice(0, 6)}…${addr.slice(-4)}`

/**
 * Price in WETH per token, scaled by 1e18 (bigint-safe):
 *   price = quoteReserve * 10^decimals / (baseReserve * 10^18)
 * so priceScaled = quoteReserve * 10^decimals / baseReserve, formatted
 * with 18 decimals. Null when the curve holds no base reserve.
 */
function priceScaled(l: LaunchInfo): bigint | null {
  if (l.baseReserve === 0n) return null
  return (l.quoteReserve * 10n ** BigInt(l.decimals)) / l.baseReserve
}

/** Market cap in WETH wei: price × totalSupply. Null when unknown. */
function mcapWei(
  l: LaunchInfo,
  totalSupply: bigint | null | undefined,
): bigint | null {
  const p = priceScaled(l)
  if (p === null || totalSupply == null) return null
  return (p * totalSupply) / 10n ** BigInt(l.decimals)
}

/** Graduation progress: quoteReserve vs the config's migration threshold.
 *  Null when the threshold is unknown — the caller then shows reserves
 *  with no progress % rather than inventing one. */
function graduation(
  l: LaunchInfo,
  thresholds: Record<string, bigint>,
): { pct: number; threshold: bigint } | null {
  const t = thresholds[l.configId.toString()]
  if (t === undefined || t === 0n) return null
  // Basis points as an integer, then /100 → percent with 2 decimals.
  const pct = Math.min(100, Number((l.quoteReserve * 10000n) / t) / 100)
  return { pct, threshold: t }
}

export function formatPrice(p: bigint | null): string {
  if (p === null) return '—'
  const v = Number(formatUnits(p, 18))
  if (v === 0) return '0'
  if (v >= 1) return v.toFixed(4)
  if (v >= 0.0001) return v.toFixed(6)
  return v.toPrecision(3)
}

/** Format a raw WETH (18-decimal) amount for display. */
export function formatWeth(raw: bigint | null): string {
  if (raw === null) return '—'
  const v = Number(formatUnits(raw, 18))
  if (v === 0) return '0'
  if (v >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (v >= 1) return v.toFixed(4)
  if (v >= 0.0001) return v.toFixed(6)
  return v.toPrecision(3)
}

/** The top launch, enriched with the values the hero card shows.
 *  Computed by Explorer (it owns launches, supplies and thresholds)
 *  and reported upward so the hero needs no extra RPC calls. */
export type FeaturedLaunch = {
  launch: LaunchInfo
  price: bigint | null
  mcap: bigint | null
  grad: { pct: number; threshold: bigint } | null
}

export default function Explorer({
  onTrade,
  onStats,
  onTopLaunch,
}: {
  onTrade: (launch: LaunchInfo) => void
  onStats?: (stats: { total: number; active: number; graduated: number }) => void
  onTopLaunch?: (featured: FeaturedLaunch | null) => void
}) {
  const [launches, setLaunches] = useState<LaunchInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState<Record<string, boolean>>({})
  // totalSupply per token (one extra erc20 read per card); null = unreadable.
  const [supplies, setSupplies] = useState<Record<string, bigint | null>>({})
  // migrationQuoteThreshold per config id, from listQualifiedConfigs().
  const [thresholds, setThresholds] = useState<Record<string, bigint>>({})

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [list, configs] = await Promise.all([
        fetchLaunches(12),
        // Thresholds are best-effort: if the registry read fails, cards
        // still render — they just show reserves without a progress %.
        listQualifiedConfigs().catch(() => []),
      ])
      setLaunches(list)
      const nextThresholds: Record<string, bigint> = {}
      for (const c of configs) {
        nextThresholds[c.id.toString()] = c.migrationQuoteThreshold
      }
      setThresholds(nextThresholds)
      // totalSupply usually already came with the multicall inside
      // fetchLaunches; only read the ones that are missing, so the
      // market-cap step costs nothing extra on the fast path.
      const client = getPublicClient()
      const nextSupplies: Record<string, bigint | null> = {}
      for (const l of list) {
        if (l.totalSupply !== undefined) nextSupplies[l.token] = l.totalSupply
      }
      const missing = list.filter((l) => l.totalSupply === undefined)
      if (missing.length > 0) {
        const results = await Promise.allSettled(
          missing.map((l) =>
            client.readContract({
              address: l.token,
              abi: erc20Abi,
              functionName: 'totalSupply',
            }),
          ),
        )
        results.forEach((r, i) => {
          nextSupplies[missing[i].token] =
            r.status === 'fulfilled' ? (r.value as bigint) : null
        })
      }
      setSupplies(nextSupplies)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load launches.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Report list counts upward (App shows them in the hero stats strip).
  useEffect(() => {
    onStats?.({
      total: launches.length,
      active: launches.filter((l) => l.status === 1).length,
      graduated: launches.filter((l) => l.status === 3).length,
    })
  }, [launches, onStats])

  // Report the featured launch upward (App shows it in the hero): the
  // active launch with the highest market cap; falls back to the first
  // active launch, then the first launch overall. Re-runs when supplies
  // or thresholds land, so the first pass (no mcap yet) is corrected.
  useEffect(() => {
    if (launches.length === 0) {
      onTopLaunch?.(null)
      return
    }
    const actives = launches.filter((l) => l.status === 1)
    const pool = actives.length > 0 ? actives : launches
    let best = pool[0]
    let bestMcap = mcapWei(best, supplies[best.token])
    for (const l of pool) {
      const m = mcapWei(l, supplies[l.token])
      if (m !== null && (bestMcap === null || m > bestMcap)) {
        best = l
        bestMcap = m
      }
    }
    onTopLaunch?.({
      launch: best,
      price: priceScaled(best),
      mcap: bestMcap,
      grad: graduation(best, thresholds),
    })
  }, [launches, supplies, thresholds, onTopLaunch])

  const refreshOne = async (launch: LaunchInfo) => {
    setRefreshing((r) => ({ ...r, [launch.token]: true }))
    try {
      const state = await getCurveState(launch.curve)
      setLaunches((list) =>
        list.map((l) =>
          l.token === launch.token
            ? {
                ...l,
                status: state.status,
                baseReserve: state.baseReserve,
                quoteReserve: state.quoteReserve,
              }
            : l,
        ),
      )
    } catch {
      // Keep the old card; the next full refresh will retry.
    } finally {
      setRefreshing((r) => ({ ...r, [launch.token]: false }))
    }
  }

  return (
    <section className="card xpl-section" id="explore">
      <div className="card-head xpl-head">
        <h2>Explore launches</h2>
        <button className="btn btn-ghost" onClick={() => void load()} disabled={loading}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      <p className="muted xpl-sub">
        Live launches from the Ammora V4 factory — prices straight from each
        bonding curve, in WETH.
      </p>
      {error && <p className="error">{error}</p>}
      {loading && launches.length === 0 && <p className="muted">Scanning launch events…</p>}
      {!loading && launches.length === 0 && !error && (
        <p className="empty-state">No launches found in the scanned range yet.</p>
      )}
      <ul className="xpl-grid">
        {launches.map((l) => {
          const price = priceScaled(l)
          const mcap = mcapWei(l, supplies[l.token])
          const grad = graduation(l, thresholds)
          return (
            <li key={l.token} className="xpl-card">
              <div className="xpl-top">
                <span className="xpl-id">
                  <span className="xpl-name">{l.name || 'Unnamed token'}</span>
                  {l.symbol && <span className="xpl-symbol">${l.symbol}</span>}
                </span>
                <span className={`xpl-badge xpl-badge-${l.status}`}>
                  {statusLabel(l.status)}
                </span>
              </div>

              <div className="xpl-price-block">
                <span className="xpl-price-label">Price</span>
                <span className="xpl-price">
                  {formatPrice(price)}{' '}
                  <span className="xpl-price-unit">WETH</span>
                </span>
              </div>

              <div className="xpl-mcap">
                <span className="xpl-mcap-label">Market cap</span>
                <span className="xpl-mcap-value">{formatWeth(mcap)} WETH</span>
              </div>

              {grad ? (
                <div className="xpl-progress">
                  <div className="xpl-progress-head">
                    <span>Graduation</span>
                    <span className="xpl-progress-pct">{grad.pct.toFixed(1)}%</span>
                  </div>
                  <div className="xpl-bar">
                    <div
                      className="xpl-bar-fill"
                      style={{ width: `${grad.pct}%` }}
                    />
                  </div>
                  <span className="xpl-progress-label">
                    {formatWeth(l.quoteReserve)} / {formatWeth(grad.threshold)} WETH
                  </span>
                </div>
              ) : (
                <span className="xpl-reserves">
                  Curve reserves: {formatUnits(l.baseReserve, l.decimals)}{' '}
                  {l.symbol || 'base'} / {formatWeth(l.quoteReserve)} WETH
                </span>
              )}

              <span className="xpl-meta">
                Config #{l.configId.toString()} · creator {short(l.creator)} ·{' '}
                <a href={explorerAddress(l.token)} target="_blank" rel="noreferrer">
                  token
                </a>{' '}
                ·{' '}
                <a href={explorerTx(l.txHash)} target="_blank" rel="noreferrer">
                  launch tx
                </a>
              </span>

              <div className="xpl-actions">
                <button
                  className="btn btn-ghost xpl-refresh"
                  onClick={() => void refreshOne(l)}
                  disabled={refreshing[l.token]}
                  aria-label={`Refresh ${l.name || l.symbol || 'token'} curve`}
                >
                  {refreshing[l.token] ? '…' : 'Refresh'}
                </button>
                <button
                  className="btn btn-primary xpl-buy"
                  onClick={() => onTrade(l)}
                  disabled={l.status !== 1}
                  title={l.status !== 1 ? 'Only active curves can be traded here' : 'Buy or sell this token'}
                >
                  Buy
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
