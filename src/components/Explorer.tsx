import { useCallback, useEffect, useMemo, useState } from 'react'
import { erc20Abi, formatUnits } from 'viem'
import './Explorer.css'
import {
  explorerAddress,
  explorerTx,
  fetchLaunches,
  getPoolPricing,
  getPublicClient,
  launchPriceScaled,
} from '../lib/ammora'
import type { LaunchInfo } from '../lib/ammora'
import { fetchLastTradePrice } from '../lib/priceHistory'
import {
  formatPriceScaled,
  formatWethAmount,
} from '../lib/format'

export function statusLabel(status: number): string {
  if (status === 1) return 'Active'
  if (status === 2) return 'Ready to migrate'
  if (status === 3) return 'Graduated'
  return 'Unknown'
}

const short = (addr: string) => `${addr.slice(0, 6)}…${addr.slice(-4)}`

/**
 * Price in WETH per token, scaled by 1e18 (bigint-safe), from the
 * pool's sqrtPrice marginal price — NOT the reserve ratio (see
 * priceScaledFromSqrt in ammora.ts). For graduated curves the
 * sqrtPrice is frozen at migration, so the last trade price (fetched
 * lazily, see lastPrices) is used instead. Null when no price is
 * known — never invent one. Exported: the token detail view shows
 * the same price from the same source.
 */
export function priceScaled(
  l: LaunchInfo,
  lastPrices: Record<string, number>,
): bigint | null {
  const live = launchPriceScaled(l)
  if (live !== null) return live
  const last = lastPrices[l.token]
  if (last !== undefined && Number.isFinite(last) && last > 0) {
    return BigInt(Math.round(last * 1e18))
  }
  return null
}

/** Market cap in WETH wei: price × totalSupply. Null when unknown.
 *  Exported: the token detail view shows the same market cap. */
export function mcapWei(
  l: LaunchInfo,
  totalSupply: bigint | null | undefined,
  lastPrices: Record<string, number>,
): bigint | null {
  const p = priceScaled(l, lastPrices)
  if (p === null || totalSupply == null) return null
  return (p * totalSupply) / 10n ** BigInt(l.decimals)
}

/** Graduation progress from the pool's own migration threshold.
 *  A graduated token reads 100% with the threshold as the amount
 *  raised at graduation — its quoteReserve is 0 after migration, so
 *  a reserve/threshold ratio would wrongly read "0 / threshold".
 *  Null when the threshold is unknown — the caller then shows
 *  reserves with no progress % rather than inventing one. Exported:
 *  the token detail view shows the same graduation progress. */
export function graduation(
  l: LaunchInfo,
): { pct: number; threshold: bigint; graduated: boolean } | null {
  if (l.status === 3) {
    if (l.migrationQuoteThreshold === null) return null
    return { pct: 100, threshold: l.migrationQuoteThreshold, graduated: true }
  }
  const t = l.migrationQuoteThreshold
  if (t === null || t === 0n) return null
  // Basis points as an integer, then /100 → percent with 2 decimals.
  const pct = Math.min(100, Number((l.quoteReserve * 10000n) / t) / 100)
  return { pct, threshold: t, graduated: false }
}

export function formatPrice(p: bigint | null): string {
  return formatPriceScaled(p)
}

/** Format a raw WETH (18-decimal) amount for display. */
export function formatWeth(raw: bigint | null): string {
  return formatWethAmount(raw)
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

type SortKey = 'mcap' | 'newest' | 'graduation' | 'name'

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
  const [loadPhase, setLoadPhase] = useState('')
  const [error, setError] = useState('')
  // Block to resume the factory scan from for the next page, or null
  // when the deployment start was reached (no more pages). The scan
  // only ever shows the newest page by itself, so without paging older
  // launches vanished as the window slid forward (IQ/MGT/CPT, Dec 10).
  const [resumeFrom, setResumeFrom] = useState<bigint | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [refreshing, setRefreshing] = useState<Record<string, boolean>>({})
  // totalSupply per token (one extra erc20 read per card); null = unreadable.
  const [supplies, setSupplies] = useState<Record<string, bigint | null>>({})
  // Last trade price (WETH per token) for graduated launches, whose
  // curves hold no reserves and no live price. Fetched lazily, only
  // for graduated cards.
  const [lastPrices, setLastPrices] = useState<Record<string, number>>({})
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('mcap')
  const [statusFilter, setStatusFilter] = useState<'all' | '1' | '3'>('all')

  // Enrichment shared by the first load and "Load more": totalSupply for
  // market cap, and the last trade price for graduated cards (their
  // curves hold no reserves and no live price).
  const enrich = useCallback(async (list: LaunchInfo[]) => {
    const client = getPublicClient()
    const nextSupplies: Record<string, bigint | null> = {}
    for (const l of list) {
      if (l.totalSupply !== undefined) nextSupplies[l.token] = l.totalSupply
    }
    const missing = list.filter((l) => l.totalSupply === undefined)
    if (missing.length > 0) {
      setLoadPhase('Reading token supplies…')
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
    setSupplies((prev) => ({ ...prev, ...nextSupplies }))
    const graduated = list.filter((l) => l.status === 3)
    if (graduated.length > 0) {
      setLoadPhase('Reading last trade prices for graduated tokens…')
      const priced = await Promise.all(
        graduated.map(async (l) => {
          const p = await fetchLastTradePrice(
            l.token,
            l.curve,
            l.decimals,
            l.blockNumber,
          ).catch(() => null)
          return [l.token, p] as const
        }),
      )
      setLastPrices((prev) => {
        const next = { ...prev }
        for (const [token, p] of priced) {
          if (p !== null) next[token] = p
        }
        return next
      })
    }
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setLoadPhase('Scanning launch events…')
      const { launches: list, resumeFrom: next } = await fetchLaunches(12)
      setLaunches(list)
      setResumeFrom(next)
      // totalSupply usually already came with the multicall inside
      // fetchLaunches; only read the ones that are missing, so the
      // market-cap step costs nothing extra on the fast path.
      await enrich(list)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load launches.')
    } finally {
      setLoading(false)
      setLoadPhase('')
    }
  }, [enrich])

  // Append the next page of older launches. The resume block is
  // inclusive, so the exclude set keeps already-loaded tokens from
  // coming back; a page can come back empty when its oldest block only
  // held already-loaded launches, so retry a couple of times before
  // giving up on that page.
  const loadMore = useCallback(async () => {
    if (loadingMore || resumeFrom === null) return
    setLoadingMore(true)
    setError('')
    try {
      let cursor: bigint | null = resumeFrom
      for (let attempt = 0; attempt < 3 && cursor !== null; attempt++) {
        setLoadPhase('Scanning older launch events…')
        const exclude = new Set(
          launches.map((l) => l.token.toLowerCase()),
        )
        const { launches: page, resumeFrom: next } = await fetchLaunches(
          12,
          { beforeBlock: cursor, exclude },
        )
        cursor = next
        if (page.length > 0) {
          const fresh = page.filter(
            (l) =>
              !launches.some(
                (old) => old.token.toLowerCase() === l.token.toLowerCase(),
              ),
          )
          if (fresh.length > 0) {
            setLaunches((prev) => [...prev, ...fresh])
            await enrich(fresh)
            break
          }
        }
      }
      setResumeFrom(cursor)
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Failed to load older launches.',
      )
    } finally {
      setLoadingMore(false)
      setLoadPhase('')
    }
  }, [enrich, launches, loadingMore, resumeFrom])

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
    let bestMcap = mcapWei(best, supplies[best.token], lastPrices)
    for (const l of pool) {
      const m = mcapWei(l, supplies[l.token], lastPrices)
      if (m !== null && (bestMcap === null || m > bestMcap)) {
        best = l
        bestMcap = m
      }
    }
    const grad = graduation(best)
    onTopLaunch?.({
      launch: best,
      price: priceScaled(best, lastPrices),
      mcap: bestMcap,
      grad: grad ? { pct: grad.pct, threshold: grad.threshold } : null,
    })
  }, [launches, supplies, lastPrices, onTopLaunch])

  const refreshOne = async (launch: LaunchInfo) => {
    setRefreshing((r) => ({ ...r, [launch.token]: true }))
    try {
      const pool = await getPoolPricing(launch.curve)
      setLaunches((list) =>
        list.map((l) =>
          l.token === launch.token
            ? {
                ...l,
                status: pool.status,
                baseReserve: pool.baseReserve,
                quoteReserve: pool.quoteReserve,
                sqrtPrice: pool.sqrtPrice,
                migrationQuoteThreshold: pool.migrationQuoteThreshold,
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

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    let list = launches
    if (statusFilter !== 'all') {
      const want = Number(statusFilter)
      list = list.filter((l) => l.status === want)
    }
    if (q !== '') {
      list = list.filter(
        (l) =>
          l.name.toLowerCase().includes(q) ||
          l.symbol.toLowerCase().includes(q) ||
          l.token.toLowerCase().includes(q) ||
          l.creator.toLowerCase().includes(q),
      )
    }
    const mcapOf = (l: LaunchInfo) => mcapWei(l, supplies[l.token], lastPrices)
    const gradOf = (l: LaunchInfo) => graduation(l)?.pct ?? null
    const sorted = [...list]
    switch (sortKey) {
      case 'mcap':
        sorted.sort((a, b) => {
          const ma = mcapOf(a)
          const mb = mcapOf(b)
          if (ma === null && mb === null) return 0
          if (ma === null) return 1
          if (mb === null) return -1
          return ma > mb ? -1 : ma < mb ? 1 : 0
        })
        break
      case 'newest':
        sorted.sort((a, b) => (a.blockNumber > b.blockNumber ? -1 : 1))
        break
      case 'graduation':
        sorted.sort((a, b) => {
          const ga = gradOf(a)
          const gb = gradOf(b)
          if (ga === null && gb === null) return 0
          if (ga === null) return 1
          if (gb === null) return -1
          return gb - ga
        })
        break
      case 'name':
        sorted.sort((a, b) =>
          (a.name || a.symbol || '').localeCompare(b.name || b.symbol || ''),
        )
        break
    }
    return sorted
  }, [launches, query, sortKey, statusFilter, supplies, lastPrices])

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
      <div className="xpl-controls">
        <input
          className="xpl-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, symbol, or address…"
          aria-label="Search launches"
        />
        <label className="xpl-control">
          Sort
          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            aria-label="Sort launches"
          >
            <option value="mcap">Market cap</option>
            <option value="newest">Newest</option>
            <option value="graduation">Graduation %</option>
            <option value="name">Name</option>
          </select>
        </label>
        <label className="xpl-control">
          Status
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'all' | '1' | '3')
            }
            aria-label="Filter by status"
          >
            <option value="all">All</option>
            <option value="1">Active</option>
            <option value="3">Graduated</option>
          </select>
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {loading && launches.length === 0 && (
        <p className="muted">{loadPhase || 'Loading…'}</p>
      )}
      {!loading && launches.length === 0 && !error && (
        <p className="empty-state">No launches found in the scanned range yet.</p>
      )}
      {!loading && launches.length > 0 && visible.length === 0 && (
        <p className="empty-state">
          No launches match this search / filter.
          {resumeFrom !== null &&
            ' Search covers loaded launches only — load more below to search older ones.'}
        </p>
      )}
      <ul className="xpl-grid">
        {visible.map((l) => {
          const price = priceScaled(l, lastPrices)
          const mcap = mcapWei(l, supplies[l.token], lastPrices)
          const grad = graduation(l)
          const isGraduatedPrice = l.status === 3 && launchPriceScaled(l) === null
          return (
            <li key={l.token} className="xpl-card">
              <div className="xpl-top">
                <span className="xpl-id">
                  <a className="xpl-name-link" href={`#/token/${l.token}`}>
                    <span className="xpl-name">{l.name || 'Unnamed token'}</span>
                    {l.symbol && <span className="xpl-symbol">${l.symbol}</span>}
                  </a>
                  <span className="xpl-config">Config #{l.configId.toString()}</span>
                </span>
                <span className={`xpl-badge xpl-badge-${l.status}`}>
                  {statusLabel(l.status)}
                </span>
              </div>

              <div className="xpl-price-block">
                <span className="xpl-price-label">
                  {isGraduatedPrice ? 'Last trade price' : 'Price'}
                </span>
                <span className="xpl-price">
                  {formatPrice(price)}{' '}
                  <span className="xpl-price-unit">WETH</span>
                </span>
              </div>

              <div className="xpl-mcap">
                <span className="xpl-mcap-label">Market cap</span>
                <span className="xpl-mcap-value">
                  {formatWeth(mcap)}
                  {isGraduatedPrice ? ' WETH*' : ' WETH'}
                </span>
              </div>
              {isGraduatedPrice && mcap !== null && (
                <span className="xpl-note">*at last trade price — the curve holds no reserves after graduation.</span>
              )}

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
                    {grad.graduated ? (
                      <>
                        Raised ≥ {formatWeth(grad.threshold)} WETH at
                        graduation
                      </>
                    ) : (
                      <>
                        {formatWeth(l.quoteReserve)} /{' '}
                        {formatWeth(grad.threshold)} WETH
                        {grad.pct < 0.01 && grad.threshold > 0n && (
                          <> — this config&apos;s threshold is very high for a testnet token</>
                        )}
                      </>
                    )}
                  </span>
                </div>
              ) : (
                <span className="xpl-reserves">
                  Curve reserves: {formatUnits(l.baseReserve, l.decimals)}{' '}
                  {l.symbol || 'base'} / {formatWeth(l.quoteReserve)} WETH
                  {' — '}graduation threshold unknown for this curve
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
                <a className="btn btn-ghost xpl-details" href={`#/token/${l.token}`}>
                  Details
                </a>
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
      {launches.length > 0 && !loading && (
        <div className="xpl-more">
          {resumeFrom !== null ? (
            <>
              <button
                className="btn btn-ghost"
                onClick={() => void loadMore()}
                disabled={loadingMore}
              >
                {loadingMore
                  ? (loadPhase || 'Loading…')
                  : 'Load more launches'}
              </button>
              <p className="muted">
                Showing {launches.length} newest launches — older ones load
                on demand.
              </p>
            </>
          ) : (
            <p className="muted">
              Showing all {launches.length} launches found on the factory.
            </p>
          )}
        </div>
      )}
    </section>
  )
}
