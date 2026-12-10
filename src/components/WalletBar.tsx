import { useEffect, useState } from 'react'
import type { Address, WalletClient } from 'viem'
import { formatEther } from 'viem'
import {
  getEthBalance,
  getPublicClient,
  getWethBalance,
} from '../lib/ammora'
import type { DiscoveredWallet } from '../lib/wallet'
import { addGiwaNetwork, connectWallet, discoverWallets } from '../lib/wallet'

export const FAUCET_URL = 'https://faucet.giwa.io'

export interface WalletState {
  address: Address
  walletClient: WalletClient
}

export default function WalletBar({
  wallet,
  onConnect,
  onDisconnect,
}: {
  wallet: WalletState | null
  onConnect: (w: WalletState) => void
  onDisconnect: () => void
}) {
  const [discovered, setDiscovered] = useState<DiscoveredWallet[]>([])
  const [showPicker, setShowPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [eth, setEth] = useState<bigint | null>(null)
  const [weth, setWeth] = useState<bigint | null>(null)
  // Add-network flow state (no wallet connected yet).
  const [networkBusy, setNetworkBusy] = useState(false)
  const [networkMsg, setNetworkMsg] = useState('')
  const [showManualNetwork, setShowManualNetwork] = useState(false)

  useEffect(() => {
    if (!wallet) {
      setEth(null)
      setWeth(null)
      return
    }
    let cancelled = false
    const load = async () => {
      const client = getPublicClient()
      const [e, w] = await Promise.all([
        getEthBalance(wallet.address, client),
        getWethBalance(wallet.address, client),
      ])
      if (!cancelled) {
        setEth(e)
        setWeth(w)
      }
    }
    void load()
    const t = window.setInterval(() => void load(), 30_000)
    // The Trade tab reloads balances right after a trade settles
    // instead of waiting for the 30s tick (GIWA reads lag for
    // several blocks after a receipt).
    const onRefresh = () => void load()
    window.addEventListener('givelaunch:refresh-balances', onRefresh)
    return () => {
      cancelled = true
      window.clearInterval(t)
      window.removeEventListener('givelaunch:refresh-balances', onRefresh)
    }
  }, [wallet])

  const openPicker = async () => {
    setError('')
    setBusy(true)
    const found = await discoverWallets()
    setDiscovered(found)
    setShowPicker(true)
    setBusy(false)
    if (found.length === 0) {
      setError(
        'No EIP-6963 wallet found. Install MetaMask or Rabby, then try again.',
      )
    }
  }

  const pick = async (w: DiscoveredWallet) => {
    setBusy(true)
    setError('')
    try {
      const connected = await connectWallet(w)
      setShowPicker(false)
      onConnect(connected)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Connection failed.')
    } finally {
      setBusy(false)
    }
  }

  // Add GIWA Sepolia to the wallet without connecting: discover
  // injected wallets and register the network on the first one
  // (adding a network is not account-specific — any injected wallet
  // will do; the user picks their wallet at connect time). With no
  // wallet at all, show the network parameters for manual entry.
  const addNetwork = async () => {
    setNetworkMsg('')
    setShowManualNetwork(false)
    setNetworkBusy(true)
    try {
      const found = await discoverWallets()
      if (found.length === 0) {
        setShowManualNetwork(true)
        setNetworkMsg(
          'No wallet found in this browser — add the network manually with the details below.',
        )
        return
      }
      await addGiwaNetwork(found[0].provider)
      setNetworkMsg(
        `GIWA Sepolia added to ${found[0].name}. You can now connect.`,
      )
    } catch (e) {
      setNetworkMsg(
        e instanceof Error
          ? `Could not add the network: ${e.message}`
          : 'Could not add the network.',
      )
    } finally {
      setNetworkBusy(false)
    }
  }

  return (
    <div className="wallet-bar">
      {wallet ? (
        <div className="wallet-connected">
          <span className="wallet-chip" title={wallet.address}>
            {wallet.address.slice(0, 6)}…{wallet.address.slice(-4)}
          </span>
          <span className="wallet-bal">
            {eth !== null ? `${Number(formatEther(eth)).toFixed(4)} ETH` : '…'}
            {' · '}
            {weth !== null
              ? `${Number(formatEther(weth)).toFixed(5)} WETH`
              : '…'}
          </span>
          <a
            className="btn btn-ghost wallet-faucet"
            href={FAUCET_URL}
            target="_blank"
            rel="noreferrer"
            title="Get free GIWA Sepolia ETH for gas and first buys"
          >
            Get testnet ETH
          </a>
          <button className="btn btn-ghost" onClick={onDisconnect}>
            Disconnect
          </button>
        </div>
      ) : (
        <div className="wallet-disconnected">
          <button className="btn btn-primary" onClick={openPicker} disabled={busy}>
            {busy ? 'Looking for wallets…' : 'Connect wallet'}
          </button>
          <a
            className="btn btn-ghost"
            href={FAUCET_URL}
            target="_blank"
            rel="noreferrer"
            title="Get free GIWA Sepolia ETH for gas and first buys"
          >
            Get testnet ETH
          </a>
          <button
            className="btn btn-ghost"
            onClick={() => void addNetwork()}
            disabled={networkBusy}
            title="Register GIWA Sepolia (chain 91342) in your wallet"
          >
            {networkBusy ? 'Adding…' : 'Add GIWA Sepolia to wallet'}
          </button>
        </div>
      )}
      {showPicker && discovered.length > 0 && (
        <div className="wallet-picker">
          {discovered.map((w) => (
            <button
              key={w.uuid}
              className="wallet-option"
              onClick={() => void pick(w)}
              disabled={busy}
            >
              {w.icon && <img src={w.icon} alt="" width={20} height={20} />}
              {w.name}
            </button>
          ))}
        </div>
      )}
      {error && <span className="inline-error">{error}</span>}
      {networkMsg && <span className="inline-note">{networkMsg}</span>}
      {showManualNetwork && (
        <div className="manual-network">
          <strong>Add GIWA Sepolia manually</strong>
          <div>Network name: GIWA Sepolia</div>
          <div>Chain ID: 91342</div>
          <div>RPC URL: https://sepolia-rpc-flashblocks.giwa.io</div>
          <div>Currency symbol: ETH</div>
          <div>Block explorer: https://sepolia-explorer.giwa.io</div>
        </div>
      )}
    </div>
  )
}
