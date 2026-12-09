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

      <main>
        <section className="hero">
          <p className="hero-eyebrow">Ammora · GIWA Sepolia testnet</p>
          <h1>
            Launch tokens on <span className="accent">GIWA Sepolia</span>.
          </h1>
          <p>
            A launchpad built on the Ammora SDK: create a token on an Ammora
            launch curve, buy the first chunk atomically, and trade it — all
            against real on-chain contracts. No custody, no backend: your
            wallet signs every transaction.
          </p>
          <div className="notices">
            <p className="notice notice-testnet">
              <strong>Testnet only.</strong> GIWA Sepolia ETH and every token
              here have no real-world value. Use a testnet / burner wallet
              only — never your main wallet.
            </p>
            <p className="notice notice-weth">
              <strong>First buys settle in WETH, not ETH.</strong> The Ammora
              SDK (v0.3.9) has no native-ETH first buy: wrap ETH into WETH
              for the first buy and for trades. Native ETH pays gas and the
              pool creation fee only. Amounts labelled WETH are WETH.
            </p>
          </div>
        </section>

        <Explorer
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
