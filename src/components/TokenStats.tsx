import { formatUnits } from 'viem'
import { useTokenTradeStats } from '../lib/priceHistory'

function formatPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '—'
  if (price >= 1) return price.toFixed(4)
  if (price >= 0.0001) return price.toFixed(6)
  return price.toExponential(3)
}

function formatWeth(raw: bigint): string {
  const value = Number(formatUnits(raw, 18))
  if (value === 0) return '0'
  if (value >= 1000) return value.toLocaleString(undefined, { maximumFractionDigits: 2 })
  if (value >= 1) return value.toFixed(4)
  return value.toPrecision(3)
}

function formatPct(pct: number | null): { text: string; className: string } {
  if (pct === null || !Number.isFinite(pct)) {
    return { text: '—', className: '' }
  }
  const sign = pct > 0 ? '+' : ''
  return {
    text: `${sign}${pct.toFixed(2)}%`,
    className: pct > 0 ? 'stat-pos' : pct < 0 ? 'stat-neg' : '',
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
}: {
  token: `0x${string}`
  curve: `0x${string}`
  decimals: number
  symbol: string
  launchBlock?: bigint
  status: number
}) {
  const { stats, loading, error } = useTokenTradeStats(token, curve, decimals, {
    launchBlock,
  })
  const change = formatPct(stats?.change24hPct ?? null)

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
        <span className="stat-label">24h change</span>
        <span className={`stat-value ${change.className}`}>{loading && !stats ? '…' : change.text}</span>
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
        <span className="stat-value">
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
