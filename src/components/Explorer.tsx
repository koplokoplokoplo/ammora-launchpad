import { useCallback, useEffect, useState } from 'react'
import { formatUnits } from 'viem'
import {
  explorerAddress,
  explorerTx,
  fetchLaunches,
  getCurveState,
} from '../lib/ammora'
import type { LaunchInfo } from '../lib/ammora'

function statusLabel(status: number): string {
  if (status === 1) return 'Active'
  if (status === 2) return 'Ready to migrate'
  if (status === 3) return 'Graduated'
  return 'Unknown'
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

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setLaunches(await fetchLaunches(12))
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
      // Keep the old row; the next full refresh will retry.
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
        first. Prices come straight from each token&apos;s bonding curve.
      </p>
      {error && <p className="error">{error}</p>}
      {loading && launches.length === 0 && <p className="muted">Scanning launch events…</p>}
      {!loading && launches.length === 0 && !error && (
        <p className="muted">No launches found in the scanned range yet.</p>
      )}
      <ul className="launch-list">
        {launches.map((l) => (
          <li key={l.token} className="launch-row">
            <div className="launch-main">
              <span className="launch-name">
                {l.name || 'Unnamed token'}{' '}
                <span className="launch-symbol">{l.symbol || ''}</span>
              </span>
              <span className={`status status-${l.status}`}>
                {statusLabel(l.status)}
              </span>
              <span className="launch-meta">
                Config #{l.configId.toString()} ·{' '}
                <a href={explorerAddress(l.token)} target="_blank" rel="noreferrer">
                  token
                </a>{' '}
                ·{' '}
                <a href={explorerTx(l.txHash)} target="_blank" rel="noreferrer">
                  launch tx
                </a>
              </span>
              <span className="launch-reserves">
                Curve reserves: {formatUnits(l.baseReserve, l.decimals)}{' '}
                {l.symbol || 'base'} /{' '}
                {Number(formatUnits(l.quoteReserve, 18)).toFixed(5)} WETH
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
        ))}
      </ul>
    </section>
  )
}
