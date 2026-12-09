import { useTokenTradeStats } from '../lib/priceHistory'

/** Adaptive price formatting: WETH per token is usually tiny. */
function formatPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '—'
  if (price >= 1) return price.toFixed(4)
  if (price >= 0.0001) return price.toFixed(6)
  return price.toExponential(3)
}

const WIDTH = 600
const HEIGHT = 240
const PAD_LEFT = 8
const PAD_RIGHT = 8
const PAD_TOP = 16
const PAD_BOTTOM = 28

export default function PriceChart({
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
  const points = stats?.points ?? []
  const currentPrice = stats?.spotPrice ?? (points.length > 0 ? points[points.length - 1].price : null)

  const chartBody = () => {
    if (loading && points.length === 0) {
      return <p className="empty-state">Loading price history…</p>
    }
    if (error && points.length === 0) {
      return <p className="empty-state">Price history unavailable.</p>
    }
    if (points.length === 0) {
      return <p className="empty-state">No trades yet — be the first to buy</p>
    }
    if (points.length === 1) {
      const only = points[0]
      return (
        <div>
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            width="100%"
            role="img"
            aria-label={`Price chart for ${symbol}: one trade so far`}
          >
            <circle
              cx={WIDTH / 2}
              cy={HEIGHT / 2}
              r={5}
              fill="currentColor"
            />
          </svg>
          <p className="muted">
            1 trade · price {formatPrice(only.price)} WETH per {symbol}
          </p>
        </div>
      )
    }

    const prices = points.map((p) => p.price)
    let min = Math.min(...prices)
    let max = Math.max(...prices)
    if (min === max) {
      min = min * 0.99
      max = max * 1.01
    }
    const times = points.map((p) => (p.timestamp > 0 ? p.timestamp : 0))
    const timeMin = Math.min(...times)
    const timeMax = Math.max(...times)
    const xFor = (index: number, timestamp: number): number => {
      const span = timeMax > timeMin ? timeMax - timeMin : 0
      const t = span > 0 ? (timestamp - timeMin) / span : index / (points.length - 1)
      return PAD_LEFT + t * (WIDTH - PAD_LEFT - PAD_RIGHT)
    }
    const yFor = (price: number): number => {
      const t = (price - min) / (max - min)
      return PAD_TOP + (1 - t) * (HEIGHT - PAD_TOP - PAD_BOTTOM)
    }
    const coords = points.map((p, i) => ({
      x: xFor(i, p.timestamp),
      y: yFor(p.price),
    }))
    const linePath = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(2)},${c.y.toFixed(2)}`)
      .join(' ')
    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(2)},${HEIGHT - PAD_BOTTOM} L${coords[0].x.toFixed(2)},${HEIGHT - PAD_BOTTOM} Z`
    const firstTime = points[0].timestamp > 0 ? new Date(points[0].timestamp * 1000).toLocaleDateString() : ''
    const lastTime = points[points.length - 1].timestamp > 0
      ? new Date(points[points.length - 1].timestamp * 1000).toLocaleDateString()
      : ''

    return (
      <div>
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          width="100%"
          role="img"
          aria-label={`Price chart for ${symbol}: ${points.length} trades`}
        >
          <path d={areaPath} fill="currentColor" opacity={0.12} />
          <path
            d={linePath}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle
            cx={coords[coords.length - 1].x}
            cy={coords[coords.length - 1].y}
            r={4}
            fill="currentColor"
          />
          <text x={PAD_LEFT} y={PAD_TOP - 4} fontSize={11} fill="currentColor" opacity={0.7}>
            {formatPrice(max)} WETH
          </text>
          <text x={PAD_LEFT} y={HEIGHT - 6} fontSize={11} fill="currentColor" opacity={0.7}>
            {firstTime}
          </text>
          <text
            x={WIDTH - PAD_RIGHT}
            y={HEIGHT - 6}
            fontSize={11}
            fill="currentColor"
            opacity={0.7}
            textAnchor="end"
          >
            {lastTime}
          </text>
        </svg>
        <p className="muted">
          {points.length} trades · low {formatPrice(min)} WETH · high{' '}
          {formatPrice(max)} WETH
        </p>
      </div>
    )
  }

  return (
    <div className="chart-wrap">
      <div className="chart-head">
        <span>
          {symbol} price
        </span>{' '}
        {currentPrice !== null && (
          <strong>
            {formatPrice(currentPrice)} WETH per {symbol}
          </strong>
        )}
      </div>
      {chartBody()}
    </div>
  )
}
