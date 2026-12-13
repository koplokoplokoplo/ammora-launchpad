import { useEffect, useState } from 'react'
import Explorer, { formatPrice, formatWeth, statusLabel } from './components/Explorer'
import type { FeaturedLaunch } from './components/Explorer'
import LaunchStudio from './components/LaunchStudio'
import TokenDetail from './components/TokenDetail'
import TradePanel from './components/TradePanel'
import WalletBar from './components/WalletBar'
import type { WalletState } from './components/WalletBar'
import type { LaunchInfo } from './lib/ammora'
import { DEPLOYMENT, FACTORY, REGISTRY, WETH, explorerAddress } from './lib/ammora'
import './App.css'

/** Minimal hash routing for the token detail page: #/token/<address>.
 * The app otherwise uses plain anchor sections (#explore / #launch /
 * #trade), which are NOT routes — only #/token/... switches the view.
 * Plain <a href="#/token/..."> links make detail URLs shareable, and
 * the back button works via the native hashchange event. */
function useTokenRoute(): { token: string | null; hash: string } {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const onChange = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  const m = hash.match(/^#\/token\/([^/]+)$/)
  return { token: m ? m[1] : null, hash }
}

export default function App() {
  const [wallet, setWallet] = useState<WalletState | null>(null)
  const [selected, setSelected] = useState<LaunchInfo | null>(null)
  const [stats, setStats] = useState<{
    total: number
    active: number
    graduated: number
  } | null>(null)
  // Top launch (highest market cap among active), reported by Explorer —
  // the hero shows it in the right column so the hero fills the width.
  const [featured, setFeatured] = useState<FeaturedLaunch | null>(null)
  const { token: detailToken, hash } = useTokenRoute()

  // Home view: keep the default tab title (the detail page sets its
  // own per-token title), and scroll to an anchor section when coming
  // back from the detail page — the sections remount, so the browser's
  // native anchor scroll has nothing to land on yet.
  useEffect(() => {
    if (detailToken) return
    document.title = 'Giverun Launchpad — Ammora SDK on GIWA Sepolia'
    if (hash === '#explore' || hash === '#launch' || hash === '#trade') {
      document.getElementById(hash.slice(1))?.scrollIntoView()
    }
  }, [detailToken, hash])

  const tradeLaunch = (launch: LaunchInfo) => {
    setSelected(launch)
    document.getElementById('trade')?.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <a href="#explore" className="brand-link" aria-label="Giverun Launchpad — back to explore">
            <img className="brand-mark" src="/favicon.svg" alt="" width={34} height={34} />
            <span className="brand-name">Giverun Launchpad</span>
          </a>
          <span className="chain-badge">GIWA Sepolia · 91342</span>
        </div>
        <nav className="topnav">
          <a href="#explore">Explore</a>
          <a href="#launch">Launch</a>
          <a href="#trade">Trade</a>
        </nav>
        <WalletBar
          wallet={wallet}
          onConnect={setWallet}
          onDisconnect={() => setWallet(null)}
        />
      </header>

      <div className="slim-banner" role="note">
        <span className="slim-banner-item slim-banner-item--warn">
          <strong>Testnet only.</strong> GIWA Sepolia ETH and tokens here have
          no real-world value — testnet / burner wallet only, never your main
          wallet.
        </span>
        <span className="slim-banner-item slim-banner-item--weth">
          <strong>First buys settle in WETH, not ETH.</strong> Wrap ETH into
          WETH for first buys and trades; native ETH pays gas and the pool
          creation fee only.
        </span>
      </div>

      <main>
        {detailToken ? (
          <TokenDetail address={detailToken} wallet={wallet} />
        ) : (
          <>
            <section className="hero">
          <div className="hero-copy">
            <p className="hero-eyebrow">Ammora · GIWA Sepolia testnet</p>
            <h1>
              Launch a token.
              <br />
              <span className="hero-grad">Ride the curve.</span>
            </h1>
            <p className="hero-sub">
              Create a token on an Ammora bonding curve, buy the first chunk
              atomically, and trade it — all on-chain, no custody, no backend.
            </p>
            <div className="hero-actions">
              <a className="btn btn-primary" href="#explore">
                Explore launches
              </a>
              <a className="btn btn-ghost" href="#launch">
                Launch a token
              </a>
            </div>
            <div className="stats-strip" aria-label="Live launchpad stats">
              <div className="hero-stat">
                <span className="hero-stat-value">
                  {stats === null ? '—' : stats.total}
                </span>
                <span className="hero-stat-label">Launches</span>
              </div>
              <div className="hero-stat">
                <span className="hero-stat-value">
                  {stats === null ? '—' : stats.active}
                </span>
                <span className="hero-stat-label">Active</span>
              </div>
              <div className="hero-stat">
                <span className="hero-stat-value">
                  {stats === null ? '—' : stats.graduated}
                </span>
                <span className="hero-stat-label">Graduated</span>
              </div>
            </div>
            <p className="hero-stats-note">
              Live on-chain counts from the Ammora factory.
            </p>
          </div>

          <aside className="hero-featured" aria-label="Featured launch">
            <p className="hero-feat-eyebrow">Featured · Live</p>
            {featured === null ? (
              <p className="muted">Loading live token…</p>
            ) : (
              <>
                <div className="hero-feat-top">
                  <span className="hero-feat-name">
                    {featured.launch.name || 'Unnamed token'}
                  </span>
                  {featured.launch.symbol && (
                    <span className="hero-feat-symbol">
                      ${featured.launch.symbol}
                    </span>
                  )}
                  <span
                    className={`hero-feat-badge hero-feat-badge-${featured.launch.status}`}
                  >
                    {statusLabel(featured.launch.status)}
                  </span>
                </div>
                <div className="hero-feat-price-block">
                  <span className="hero-feat-label">Price</span>
                  <span className="hero-feat-price">
                    {formatPrice(featured.price)}{' '}
                    <span className="hero-feat-unit">WETH</span>
                  </span>
                </div>
                <div className="hero-feat-row">
                  <span className="hero-feat-label">Market cap</span>
                  <span className="hero-feat-value">
                    {formatWeth(featured.mcap)} WETH
                  </span>
                </div>
                {featured.grad && (
                  <div className="hero-feat-progress">
                    <div className="hero-feat-progress-head">
                      <span>Graduation</span>
                      <span>{featured.grad.pct.toFixed(1)}%</span>
                    </div>
                    <div className="hero-feat-bar">
                      <div
                        className="hero-feat-bar-fill"
                        style={{ width: `${featured.grad.pct}%` }}
                      />
                    </div>
                    <span className="hero-feat-progress-label">
                      {formatWeth(featured.launch.quoteReserve)} /{' '}
                      {formatWeth(featured.grad.threshold)} WETH
                    </span>
                  </div>
                )}
                <button
                  className="btn btn-primary hero-feat-buy"
                  onClick={() => tradeLaunch(featured.launch)}
                  disabled={featured.launch.status !== 1}
                  title={
                    featured.launch.status !== 1
                      ? 'Only active curves can be traded here'
                      : 'Buy or sell this token'
                  }
                >
                  Buy
                </button>
              </>
            )}
          </aside>
        </section>

        <Explorer
          onStats={setStats}
          onTopLaunch={setFeatured}
          onTrade={tradeLaunch}
        />
        <LaunchStudio wallet={wallet} />
        <TradePanel wallet={wallet} selected={selected} />
          </>
        )}
      </main>

      <footer className="footer">
        <p>
          Built with <code>@ammora-protocol/sdk 0.3.9</code> + viem.
          Deployment slot <code>{DEPLOYMENT.slot}</code> ·{' '}
          <a
            href="https://givelaunch.vercel.app"
            target="_blank"
            rel="noreferrer"
          >
            givelaunch.vercel.app
          </a>
        </p>
        <p className="muted">
          Launch factory{' '}
          <a href={explorerAddress(FACTORY)} target="_blank" rel="noreferrer">
            {FACTORY}
          </a>
          {' · '}Config registry{' '}
          <a href={explorerAddress(REGISTRY)} target="_blank" rel="noreferrer">
            {REGISTRY}
          </a>
          {' · '}WETH{' '}
          <a href={explorerAddress(WETH)} target="_blank" rel="noreferrer">
            {WETH}
          </a>
        </p>
        <p className="muted">
          Docs:{' '}
          <a
            href="https://ammora-docs.vercel.app/guides/launchpad"
            target="_blank"
            rel="noreferrer"
          >
            Ammora Docs — Build a launchpad with SDK 0.3.9
          </a>
          {' · '}
          <a href="https://ammora.org" target="_blank" rel="noreferrer">
            ammora.org
          </a>
        </p>
      </footer>
    </div>
  )
}
