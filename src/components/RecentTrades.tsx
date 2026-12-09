import { formatUnits } from 'viem'
import { explorerTx } from '../lib/ammora'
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

function formatTokenAmount(raw: bigint, decimals: number): string {
  const value = Number(formatUnits(raw, decimals))
  if (value === 0) return '0'
  if (value >= 1000) return value.toLocaleString(undefined, { maximumFractionDigits: 2 })
  if (value >= 1) return value.toFixed(4)
  return value.toPrecision(3)
}

function formatWhen(timestamp: number, blockNumber: bigint): string {
  if (timestamp > 0) {
    return new Date(timestamp * 1000).toLocaleString()
  }
  return `Block #${blockNumber.toString()}`
}

export default function RecentTrades({
  token,
  curve,
  decimals,
  symbol,
  launchBlock,
}: {
  token: `0x${string}`
  curve: `0x${string}`
  decimals: number
  symbol: string
  launchBlock?: bigint
}) {
  const { stats, loading, error } = useTokenTradeStats(token, curve, decimals, {
    launchBlock,
  })
  // Points arrive ascending by block; newest first, last 10.
  const recent = [...(stats?.points ?? [])].reverse().slice(0, 10)

  return (
    <div className="recent-trades">
      <h3>Recent trades</h3>
      {loading && recent.length === 0 && <p className="empty-state">Loading trades…</p>}
      {error && recent.length === 0 && <p className="empty-state">Trade history unavailable.</p>}
      {!loading && !error && recent.length === 0 && (
        <p className="empty-state">No trades yet — be the first to buy</p>
      )}
      {recent.length > 0 && (
        <ul>
          {recent.map((trade) => (
            <li key={trade.txHash} className="trade-item">
              <span className={`trade-side trade-side-${trade.side}`}>
                {trade.side === 'buy' ? 'Buy' : 'Sell'}
              </span>
              <span className="trade-price">
                {formatPrice(trade.price)} WETH per {symbol}
              </span>
              <span className="trade-amounts">
                {formatWeth(trade.wethAmount)} WETH ·{' '}
                {formatTokenAmount(trade.tokenAmount, decimals)} {symbol}
              </span>
              <span className="trade-when">
                {formatWhen(trade.timestamp, trade.blockNumber)}
              </span>
              <a
                href={explorerTx(trade.txHash)}
                target="_blank"
                rel="noreferrer"
              >
                View tx
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
