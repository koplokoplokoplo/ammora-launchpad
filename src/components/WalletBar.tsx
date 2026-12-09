import { useEffect, useState } from 'react'
import type { Address, WalletClient } from 'viem'
import { formatEther } from 'viem'
import {
  getEthBalance,
  getPublicClient,
  getWethBalance,
} from '../lib/ammora'
import type { DiscoveredWallet } from '../lib/wallet'
import { connectWallet, discoverWallets } from '../lib/wallet'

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
    return () => {
      cancelled = true
      window.clearInterval(t)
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
          <button className="btn btn-ghost" onClick={onDisconnect}>
            Disconnect
          </button>
        </div>
      ) : (
        <button className="btn btn-primary" onClick={openPicker} disabled={busy}>
          {busy ? 'Looking for wallets…' : 'Connect wallet'}
        </button>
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
    </div>
  )
}
