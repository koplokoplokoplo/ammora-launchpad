import { useCallback, useEffect, useState } from 'react'
import { erc20Abi, formatUnits } from 'viem'
import {
  explorerAddress,
  explorerTx,
  fetchLaunches,
  getCurveState,
  getPublicClient,
  listQualifiedConfigs,
} from '../lib/ammora'
import type { LaunchInfo } from '../lib/ammora'

function statusLabel(status: number): string {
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

function formatPrice(p: bigint | null): string {
  if (p === null) return '—'
  const v = Number(formatUnits(p, 18))
  if (v === 0) return '0'
  if (v >= 1) return v.toFixed(4)
  if (v >= 0.0001) return v.toFixed(6)
  return v.toPrecision(3)
}

/** Format a raw WETH (18-decimal) amount for display. */
function formatWeth(raw: bigint | null): string {
  if (raw === null) return '—'
  const v = Number(formatUnits(raw, 18))
  if (v === 0) return '0'
  if (v >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (v >= 1) return v.toFixed(4)
  if (v >= 0.0001) return v.toFixed(6)
  return v.toPrecision(3)
}

export default function Explorer({
  onTrade,
}: {
  onTrade: (launch: LaunchInfo) => void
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
      // One totalSupply read per token; a failed read leaves that card's
      // market cap as "—" instead of blocking the whole list.
      const client = getPublicClient()
      const results = await Promise.allSettled(
        list.map((l) =>
          client.readContract({
            address: l.token,
            abi: erc20Abi,
            functionName: 'totalSupply',
          }),
        ),
      )
      const nextSupplies: Record<string, bigint | null> = {}
      results.forEach((r, i) => {
        nextSupplies[list[i].token] =
          r.status === 'fulfilled' ? (r.value as bigint) : null
      })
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
    <section className="card" id="explore">
      <div className="card-head">
        <h2>Token explorer</h2>
        <button className="btn btn-ghost" onClick={() => void load()} disabled={loading}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      <p className="muted">
        Live launches from the Ammora V4 factory on GIWA Sepolia — newest
        first. Prices come straight from each token&apos;s bonding curve;
        market cap is price × total supply, and the bar tracks progress
        toward the config&apos;s graduation threshold.
      </p>
      {error && <p className="error">{error}</p>}
      {loading && launches.length === 0 && <p className="muted">Scanning launch events…</p>}
      {!loading && launches.length === 0 && !error && (
        <p className="empty-state">No launches found in the scanned range yet.</p>
      )}
      <ul className="launch-list">
        {launches.map((l) => {
          const price = priceScaled(l)
          const mcap = mcapWei(l, supplies[l.token])
          const grad = graduation(l, thresholds)
          return (
            <li key={l.token} className="launch-row">
              <div className="launch-main">
                <div className="launch-title-row">
                  <span className="launch-name">
                    {l.name || 'Unnamed token'}{' '}
                    <span className="launch-symbol">{l.symbol || ''}</span>
                  </span>
                  <span className={`status status-${l.status}`}>
                    {statusLabel(l.status)}
                  </span>
                </div>
                <div className="launch-price-row">
                  <span className="launch-price">
                    {formatPrice(price)}{' '}
                    <span className="launch-price-unit">WETH</span>
                  </span>
                  <span className="launch-mcap">
                    MCap <strong>{formatWeth(mcap)} WETH</strong>
                  </span>
                </div>
                {grad ? (
                  <div className="launch-progress">
                    <div className="progress">
                      <div
                        className="progress-fill"
                        style={{ width: `${grad.pct}%` }}
                      />
                    </div>
                    <span className="progress-label">
                      {grad.pct.toFixed(1)}% to graduation ·{' '}
                      {formatWeth(l.quoteReserve)} /{' '}
                      {formatWeth(grad.threshold)} WETH
                    </span>
                  </div>
                ) : (
                  <span className="launch-reserves">
                    Curve reserves: {formatUnits(l.baseReserve, l.decimals)}{' '}
                    {l.symbol || 'base'} /{' '}
                    {formatWeth(l.quoteReserve)} WETH
                  </span>
                )}
                <span className="launch-meta">
                  Config #{l.configId.toString()} · creator {short(l.creator)} ·{' '}
                  <a href={explorerAddress(l.token)} target="_blank" rel="noreferrer">
                    token
                  </a>{' '}
                  ·{' '}
                  <a href={explorerTx(l.txHash)} target="_blank" rel="noreferrer">
                    launch tx
                  </a>
                </span>
              </div>
              <div className="launch-actions">
                <button
                  className="btn btn-ghost"
                  onClick={() => void refreshOne(l)}
                  disabled={refreshing[l.token]}
                >
                  {refreshing[l.token] ? '…' : 'Refresh'}
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => onTrade(l)}
                  disabled={l.status !== 1}
                  title={l.status !== 1 ? 'Only active curves can be traded here' : 'Buy or sell this token'}
                >
                  Trade
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
