import { useState } from 'react'
import Explorer from './components/Explorer'
import LaunchStudio from './components/LaunchStudio'
import TradePanel from './components/TradePanel'
import WalletBar from './components/WalletBar'
import type { WalletState } from './components/WalletBar'
import type { LaunchInfo } from './lib/ammora'
import { DEPLOYMENT, FACTORY, REGISTRY, WETH, explorerAddress } from './lib/ammora'
import './App.css'

export default function App() {
  const [wallet, setWallet] = useState<WalletState | null>(null)
  const [selected, setSelected] = useState<LaunchInfo | null>(null)
  const [stats, setStats] = useState<{
    total: number
    active: number
    graduated: number
  } | null>(null)

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">G</span>
          <span className="brand-name">Giverun Launchpad</span>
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
        <section className="hero">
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
        </section>

        <Explorer
          onStats={setStats}
          onTrade={(launch) => {
            setSelected(launch)
            document
              .getElementById('trade')
              ?.scrollIntoView({ behavior: 'smooth' })
          }}
        />
        <LaunchStudio wallet={wallet} />
        <TradePanel wallet={wallet} selected={selected} />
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
            href="https://docs.ammora.org/#launchpad-builder"
            target="_blank"
            rel="noreferrer"
          >
            Ammora SDK — Launchpad Builder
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
