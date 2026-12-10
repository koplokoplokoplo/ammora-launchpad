import { useTokenTradeStats } from '../lib/priceHistory'
import { formatDecimal, formatWethAmount } from '../lib/format'

function formatPrice(price: number): string {
  return formatDecimal(price)
}

function formatWeth(raw: bigint): string {
  return formatWethAmount(raw)
}

function formatPct(pct: number | null, basis: '24h' | 'since-first-trade' | null): { text: string; className: string; title: string } {
  if (pct === null || !Number.isFinite(pct)) {
    return {
      text: '—',
      className: '',
      title: 'No reference trade yet — need at least two trades to show a change.',
    }
  }
  const sign = pct > 0 ? '+' : ''
  return {
    text: `${sign}${pct.toFixed(2)}%`,
    className: pct > 0 ? 'stat-pos' : pct < 0 ? 'stat-neg' : '',
    title:
      basis === '24h'
        ? 'Change vs the trade ~24h before the last trade.'
        : 'No trade is 24h old yet — change vs the first trade.',
  }
}

function statusLabel(status: number): string {
  if (status === 1) return 'Active'
  if (status === 2) return 'Ready to migrate'
  if (status === 3) return 'Graduated'
  return 'Unknown'
}

export default function TokenStats({
  token,
  curve,
  decimals,
  symbol,
  launchBlock,
  status,
  migrationQuoteThreshold,
  refreshKey,
}: {
  token: `0x${string}`
  curve: `0x${string}`
  decimals: number
  symbol: string
  launchBlock?: bigint
  status: number
  migrationQuoteThreshold?: bigint | null
  refreshKey?: number
}) {
  const { stats, loading, error } = useTokenTradeStats(token, curve, decimals, {
    launchBlock,
    migrationQuoteThreshold: migrationQuoteThreshold ?? undefined,
    refreshKey,
  })
  const change = formatPct(stats?.change24hPct ?? null, stats?.changeBasis ?? null)

  return (
    <div className="stats-row">
      <div className="stat">
        <span className="stat-label">Status</span>
        <span className="stat-value">{statusLabel(status)}</span>
      </div>
      <div className="stat">
        <span className="stat-label">Price</span>
        <span className="stat-value">
          {loading && !stats
            ? '…'
            : stats?.spotPrice !== null && stats?.spotPrice !== undefined
              ? `${formatPrice(stats.spotPrice)} WETH`
              : '—'}
        </span>
      </div>
      <div className="stat">
        <span className="stat-label">
          24h change
          {stats?.changeBasis === 'since-first-trade' && (
            <span className="stat-basis"> · since first trade</span>
          )}
        </span>
        <span className={`stat-value ${change.className}`} title={change.title}>
          {loading && !stats ? '…' : change.text}
        </span>
      </div>
      <div className="stat">
        <span className="stat-label">Volume 24h</span>
        <span className="stat-value">
          {loading && !stats ? '…' : `${formatWeth(stats?.volumeWeth24h ?? 0n)} WETH`}
        </span>
      </div>
      <div className="stat">
        <span className="stat-label">Holders</span>
        <span className="stat-value">{loading && !stats ? '…' : (stats?.holders ?? 0).toString()}</span>
      </div>
      <div className="stat">
        <span className="stat-label">Trades</span>
        <span className="stat-value">{loading && !stats ? '…' : (stats?.txCount ?? 0).toString()}</span>
      </div>
      <div className="stat">
        <span className="stat-label">Progress to graduation</span>
        <span
          className="stat-value"
          title={
            stats?.progressPct === null || stats?.progressPct === undefined
              ? 'Graduation threshold unknown for this curve.'
              : status === 3
                ? 'Graduated — the threshold was reached at migration.'
                : undefined
          }
        >
          {loading && !stats
            ? '…'
            : stats?.progressPct !== null && stats?.progressPct !== undefined
              ? `${Math.min(stats.progressPct, 100).toFixed(1)}%`
              : '—'}
        </span>
      </div>
      {error && !stats && <span className="stat-label">{error}</span>}
      {error && stats && <span className="stat-label">Showing last loaded stats.</span>}
      {!loading && stats && stats.txCount === 0 && (
        <span className="stat-label">No trades yet for {symbol}.</span>
      )}
    </div>
  )
}
