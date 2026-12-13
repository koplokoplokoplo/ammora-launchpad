import { useCallback, useEffect, useState } from 'react'
import { erc20Abi, formatUnits, isAddress } from 'viem'
import './TokenDetail.css'
import PriceChart from './PriceChart'
import RecentTrades from './RecentTrades'
import TokenStats from './TokenStats'
import TradePanel from './TradePanel'
import type { WalletState } from './WalletBar'
import {
  formatPrice,
  formatWeth,
  graduation,
  mcapWei,
  priceScaled,
  statusLabel,
} from './Explorer'
import {
  explorerAddress,
  explorerTx,
  fetchLaunchByToken,
  getPublicClient,
} from '../lib/ammora'
import type { LaunchInfo } from '../lib/ammora'
import { fetchLastTradePrice } from '../lib/priceHistory'
import { formatDecimal } from '../lib/format'

/**
 * Token detail page — #/token/<address>.
 *
 * Shows ONLY what is actually available:
 *   on-chain (factory LaunchCreated log + curve reads): name/symbol,
 *   status, price, reserves, market cap, graduation progress, creator
 *   and token/curve addresses, launch block + launch tx.
 *   from the app's own trade scan (same source as the Trade tab):
 *   the bonding-curve chart, 24h stats, recent trades.
 *   local only: your token balance (when a wallet is connected).
 * Honestly unavailable (and labelled as such in the UI): a launch
 * date (the factory stores no timestamp — only the launch block),
 * a holder list, and full trade history beyond the range the app
 * scans from the launch block. Prices for graduated tokens use the
 * last trade price — the curve holds no reserves after graduation.
 */
export default function TokenDetail({
  address,
  wallet,
}: {
  address: string
  wallet: WalletState | null
}) {
  const [launch, setLaunch] = useState<LaunchInfo | null>(null)
  const [totalSupply, setTotalSupply] = useState<bigint | null>(null)
  const [lastPrice, setLastPrice] = useState<number | null>(null)
  const [myBalance, setMyBalance] = useState<bigint | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [invalidAddress, setInvalidAddress] = useState(false)
  const [error, setError] = useState('')
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(async () => {
    if (!isAddress(address)) {
      setInvalidAddress(true)
      setNotFound(true)
      setLoading(false)
      return
    }
    setInvalidAddress(false)
    setLoading(true)
    setError('')
    setNotFound(false)
    try {
      const info = await fetchLaunchByToken(address as `0x${string}`)
      if (!info) {
        setNotFound(true)
        setLoading(false)
        return
      }
      setLaunch(info)
      setUpdatedAt(new Date())
      const client = getPublicClient()
      const [supply, last, balance] = await Promise.all([
        client
          .readContract({
            address: info.token,
            abi: erc20Abi,
            functionName: 'totalSupply',
          })
          .catch(() => null) as Promise<bigint | null>,
        info.status === 3
          ? fetchLastTradePrice(
              info.token,
              info.curve,
              info.decimals,
              info.blockNumber,
            ).catch(() => null)
          : Promise.resolve(null),
        wallet
          ? client
              .readContract({
                address: info.token,
                abi: erc20Abi,
                functionName: 'balanceOf',
                args: [wallet.address as `0x${string}`],
              })
              .catch(() => null) as Promise<bigint | null>
          : Promise.resolve(null),
      ])
      setTotalSupply(supply)
      setLastPrice(last)
      setMyBalance(balance)
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Failed to load this token.',
      )
    } finally {
      setLoading(false)
    }
  }, [address, wallet])

  useEffect(() => {
    void load()
  }, [load])

  // Per-token tab title (App sets the home default; this refines it
  // once the token is known, and names the not-found case honestly).
  useEffect(() => {
    document.title = launch
      ? `$${launch.symbol || launch.name} · ${launch.name || 'Unnamed token'} — Giverun Launchpad`
      : notFound
        ? 'Token not found — Giverun Launchpad'
        : 'Token — Giverun Launchpad'
  }, [launch, notFound])

  if (loading) {
    return (
      <main>
        <section className="card detail-panel">
          <p className="muted">Loading token from the factory…</p>
          <div className="detail-skeleton" aria-hidden="true">
            <div className="skeleton-line skeleton-line--wide" />
            <div className="skeleton-line" />
            <div className="skeleton-line skeleton-line--short" />
          </div>
        </section>
      </main>
    )
  }

  if (notFound || !launch) {
    return (
      <main>
        <section className="card detail-panel not-found">
          <h1>{error ? 'Could not load this token.' : 'Token not found.'}</h1>
          <p className="muted">
            {error ||
              (invalidAddress
                ? `“${address}” is not a valid token address.`
                : `There is no launch for ${address} on the Ammora factory — it was never launched here, or the address is wrong.`)}
          </p>
          {error && (
            <button className="btn btn-primary" onClick={() => void load()}>
              Try again
            </button>
          )}{' '}
          <a className="btn btn-primary" href="#explore">
            Back to explore
          </a>
        </section>
      </main>
    )
  }

  const lastPrices: Record<string, number> =
    lastPrice !== null ? { [launch.token]: lastPrice } : {}
  const price = priceScaled(launch, lastPrices)
  const mcap = mcapWei(launch, totalSupply, lastPrices)
  const grad = graduation(launch)
  const isGraduatedPrice =
    launch.status === 3 && price !== null && lastPrice !== null

  return (
    <main>
      <section className="card detail-panel">
        <a href="#explore" className="back-link">
          ← Back to explore
        </a>
        <div className="detail-head">
          <span className="detail-name">{launch.name || 'Unnamed token'}</span>
          {launch.symbol && (
            <span className="detail-symbol">${launch.symbol}</span>
          )}
          <span className={`status status-${launch.status}`}>
            {statusLabel(launch.status)}
          </span>
          <button
            className="btn btn-ghost detail-refresh"
            onClick={() => {
              setRefreshKey((k) => k + 1)
              void load()
            }}
          >
            Refresh
          </button>
        </div>

        <dl className="detail-stats">
          <div>
            <dt>{isGraduatedPrice ? 'Last trade price' : 'Price'}</dt>
            <dd>
              {formatPrice(price)} <span className="muted small">WETH</span>
              {isGraduatedPrice && (
                <span className="muted small detail-sub">
                  at last trade — the curve holds no reserves after graduation
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt>Supply</dt>
            <dd>
              {totalSupply === null
                ? '—'
                : `${formatDecimal(Number(formatUnits(totalSupply, launch.decimals)))} ${launch.symbol || ''}`}
            </dd>
          </div>
          <div>
            <dt>Market cap</dt>
            <dd>
              {formatWeth(mcap)} <span className="muted small">WETH</span>
            </dd>
          </div>
          <div>
            <dt>Base reserve</dt>
            <dd>
              {formatUnits(launch.baseReserve, launch.decimals)}{' '}
              {launch.symbol || 'tokens'}
            </dd>
          </div>
          <div>
            <dt>Quote reserve</dt>
            <dd>{formatWeth(launch.quoteReserve)} WETH</dd>
          </div>
          <div>
            <dt>Graduation</dt>
            <dd>
              {grad ? (
                <>
                  {grad.pct.toFixed(1)}% · {formatWeth(launch.quoteReserve)} /{' '}
                  {formatWeth(grad.threshold)} WETH
                </>
              ) : (
                'Threshold unknown for this curve'
              )}
            </dd>
          </div>
          {wallet && (
            <div>
              <dt>Your balance</dt>
              <dd>
                {myBalance === null
                  ? '…'
                  : `${formatUnits(myBalance, launch.decimals)} ${launch.symbol || ''}`}
              </dd>
            </div>
          )}
          <div>
            <dt>Creator</dt>
            <dd>
              <a href={explorerAddress(launch.creator)} target="_blank" rel="noreferrer">
                {launch.creator}
              </a>
            </dd>
          </div>
          <div>
            <dt>Token</dt>
            <dd>
              <a href={explorerAddress(launch.token)} target="_blank" rel="noreferrer">
                {launch.token}
              </a>
            </dd>
          </div>
          <div>
            <dt>Curve</dt>
            <dd>
              <a href={explorerAddress(launch.curve)} target="_blank" rel="noreferrer">
                {launch.curve}
              </a>
            </dd>
          </div>
          <div>
            <dt>Config</dt>
            <dd>#{launch.configId.toString()}</dd>
          </div>
          <div>
            <dt>Launched</dt>
            <dd>
              Block {launch.blockNumber.toString()} ·{' '}
              <a href={explorerTx(launch.txHash)} target="_blank" rel="noreferrer">
                launch tx
              </a>
            </dd>
          </div>
        </dl>
        {updatedAt && (
          <p className="muted small">
            Live from the factory · last updated{' '}
            {updatedAt.toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              second: '2-digit',
              timeZoneName: 'short',
            })}
          </p>
        )}
        <p className="muted small">
          No launch date is shown because the factory stores no timestamp —
          only the launch block and transaction. Holder and trade counts
          below cover the range this app scans from the launch block; a
          full holder list is not available.
        </p>
        {!wallet && (
          <p className="muted small">
            Connect a wallet to see your balance of this token.
          </p>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Price</h2>
        </div>
        <PriceChart
          token={launch.token}
          curve={launch.curve}
          decimals={launch.decimals}
          symbol={launch.symbol}
          launchBlock={launch.blockNumber}
          refreshKey={refreshKey}
        />
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Stats</h2>
        </div>
        <TokenStats
          token={launch.token}
          curve={launch.curve}
          decimals={launch.decimals}
          symbol={launch.symbol}
          launchBlock={launch.blockNumber}
          status={launch.status}
          migrationQuoteThreshold={launch.migrationQuoteThreshold}
          refreshKey={refreshKey}
        />
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Recent trades</h2>
        </div>
        <RecentTrades
          token={launch.token}
          curve={launch.curve}
          decimals={launch.decimals}
          symbol={launch.symbol}
          launchBlock={launch.blockNumber}
          refreshKey={refreshKey}
        />
      </section>

      {launch.status === 1 ? (
        <TradePanel wallet={wallet} selected={launch} />
      ) : (
        <section className="card">
          <div className="card-head">
            <h2>Trade</h2>
          </div>
          <p className="muted">
            This curve is {statusLabel(launch.status).toLowerCase()} — only
            active curves can be traded here.
            {launch.status === 3 &&
              ' The token now lives in its canonical pool after graduation.'}
          </p>
        </section>
      )}
    </main>
  )
}
