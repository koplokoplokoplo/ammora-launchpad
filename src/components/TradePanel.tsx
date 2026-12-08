import { useEffect, useMemo, useState } from 'react'
import { formatUnits, isAddress, parseEther, parseUnits } from 'viem'
import {
  WETH,
  executeTrade,
  explorerAddress,
  explorerTx,
  getCurveState,
  getPublicClient,
  getWethBalance,
  prepareTrade,
} from '../lib/ammora'
import type { LaunchInfo, TradeQuote } from '../lib/ammora'
import type { WalletState } from './WalletBar'
import { erc20Abi } from 'viem'
import { FACTORY } from '../lib/ammora'

interface TokenSelection {
  token: `0x${string}`
  curve: `0x${string}`
  name: string
  symbol: string
  decimals: number
  status: number
}

export default function TradePanel({
  wallet,
  selected,
}: {
  wallet: WalletState | null
  selected: LaunchInfo | null
}) {
  const [token, setToken] = useState<TokenSelection | null>(null)
  const [manualAddress, setManualAddress] = useState('')
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [amount, setAmount] = useState('0.0001')
  const [quote, setQuote] = useState<TradeQuote | null>(null)
  const [quoteError, setQuoteError] = useState('')
  const [quoting, setQuoting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState('')
  const [error, setError] = useState('')
  const [txHash, setTxHash] = useState('')
  const [wethBalance, setWethBalance] = useState<bigint | null>(null)
  const [tokenBalance, setTokenBalance] = useState<bigint | null>(null)

  useEffect(() => {
    if (selected) {
      setToken({
        token: selected.token,
        curve: selected.curve,
        name: selected.name,
        symbol: selected.symbol,
        decimals: selected.decimals,
        status: selected.status,
      })
      setQuote(null)
      setTxHash('')
    }
  }, [selected])

  useEffect(() => {
    if (!wallet || !token) return
    let cancelled = false
    const load = async () => {
      const client = getPublicClient()
      const [w, t] = await Promise.all([
        getWethBalance(wallet.address, client),
        client.readContract({
          address: token.token,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [wallet.address],
        }),
      ])
      if (!cancelled) {
        setWethBalance(w as bigint)
        setTokenBalance(t as bigint)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [wallet, token])

  const amountRaw = useMemo(() => {
    if (!token) return 0n
    try {
      return side === 'buy'
        ? parseEther(amount || '0')
        : parseUnits(amount || '0', token.decimals)
    } catch {
      return 0n
    }
  }, [amount, side, token])

  const loadByAddress = async () => {
    const addr = manualAddress.trim()
    if (!isAddress(addr)) {
      setQuoteError('Enter a valid token address.')
      return
    }
    setQuoteError('')
    setQuoting(true)
    try {
      const client = getPublicClient()
      const curve = (await client.readContract({
        address: FACTORY,
        abi: [
          {
            name: 'curveForToken',
            type: 'function',
            stateMutability: 'view',
            inputs: [{ name: 'token', type: 'address' }],
            outputs: [{ name: '', type: 'address' }],
          },
        ] as const,
        functionName: 'curveForToken',
        args: [addr as `0x${string}`],
      })) as `0x${string}`
      if (curve === '0x0000000000000000000000000000000000000000') {
        throw new Error('No Ammora curve found for this token.')
      }
      const [n, s, d, state] = await Promise.all([
        client.readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'name' }),
        client.readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'symbol' }),
        client.readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'decimals' }),
        getCurveState(curve, client),
      ])
      setToken({
        token: addr as `0x${string}`,
        curve,
        name: n as string,
        symbol: s as string,
        decimals: d as number,
        status: state.status,
      })
      setQuote(null)
      setTxHash('')
    } catch (e) {
      setQuoteError(e instanceof Error ? e.message : 'Failed to load token.')
    } finally {
      setQuoting(false)
    }
  }

  const getQuote = async () => {
    if (!wallet || !token || amountRaw <= 0n) {
      setQuoteError('Enter an amount greater than 0.')
      return
    }
    setQuoteError('')
    setQuoting(true)
    try {
      const q = await prepareTrade({
        curve: token.curve,
        tokenIn: side === 'buy' ? WETH : token.token,
        amountInRaw: amountRaw,
        payer: wallet.address,
        slippageBps: 100,
      })
      setQuote(q)
    } catch (e) {
      setQuote(null)
      setQuoteError(e instanceof Error ? e.message : 'Quote failed.')
    } finally {
      setQuoting(false)
    }
  }

  const execute = async () => {
    if (!wallet || !token || !quote) return
    setBusy(true)
    setError('')
    setStep('')
    setTxHash('')
    try {
      const hash = await executeTrade(
        wallet.walletClient,
        wallet.address,
        quote.prepared,
        setStep,
      )
      setTxHash(hash)
      setStep('Swap confirmed!')
      setQuote(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Swap failed.')
    } finally {
      setBusy(false)
    }
  }

  const outDecimals = side === 'buy' ? token?.decimals ?? 9 : 18
  const inLabel = side === 'buy' ? 'WETH' : token?.symbol || 'token'
  const outLabel = side === 'buy' ? token?.symbol || 'token' : 'WETH'

  return (
    <section className="card" id="trade">
      <div className="card-head">
        <h2>Trade</h2>
        {token && (
          <span className="muted">
            {token.name || 'Unnamed'} ({token.symbol}) ·{' '}
            {token.status === 1 ? 'Active' : 'Not tradable here'}
          </span>
        )}
      </div>
      <p className="muted">
        Buy and sell against the token&apos;s Ammora bonding curve. Trades
        settle in <strong>WETH</strong> (the SDK&apos;s native-ETH route is
        not enabled for this factory, so WETH is used honestly throughout).
        Slippage is fixed at 1%.
      </p>
      <div className="trade-token-row">
        <input
          value={manualAddress}
          onChange={(e) => setManualAddress(e.target.value)}
          placeholder="Or paste a token address (0x…) and load it"
        />
        <button
          className="btn btn-ghost"
          onClick={() => void loadByAddress()}
          disabled={quoting}
        >
          Load token
        </button>
      </div>
      {token && (
        <div className="trade-token-info">
          <a href={explorerAddress(token.token)} target="_blank" rel="noreferrer">
            {token.token}
          </a>{' '}
          · curve{' '}
          <a href={explorerAddress(token.curve)} target="_blank" rel="noreferrer">
            {token.curve.slice(0, 10)}…
          </a>
          <span className="muted">
            {' '}
            · your balance:{' '}
            {side === 'buy'
              ? wethBalance !== null
                ? `${Number(formatUnits(wethBalance, 18)).toFixed(5)} WETH`
                : '—'
              : tokenBalance !== null
                ? `${formatUnits(tokenBalance, token.decimals)} ${token.symbol}`
                : '—'}
          </span>
        </div>
      )}
      <div className="trade-controls">
        <div className="side-toggle">
          <button
            className={side === 'buy' ? 'active' : ''}
            onClick={() => {
              setSide('buy')
              setQuote(null)
            }}
          >
            Buy
          </button>
          <button
            className={side === 'sell' ? 'active' : ''}
            onClick={() => {
              setSide('sell')
              setQuote(null)
            }}
          >
            Sell
          </button>
        </div>
        <label>
          Amount ({inLabel})
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder={side === 'buy' ? '0.0001' : '1000'}
          />
        </label>
        <button
          className="btn btn-ghost"
          onClick={() => void getQuote()}
          disabled={!wallet || !token || quoting || token.status !== 1}
        >
          {quoting ? 'Quoting…' : 'Get quote'}
        </button>
      </div>
      {quoteError && <p className="error">{quoteError}</p>}
      {quote && token && (
        <div className="quote-box">
          <div>
            You receive (est.):{' '}
            <strong>
              {formatUnits(quote.expectedOutRaw, outDecimals)} {outLabel}
            </strong>
          </div>
          <div>
            Minimum out (1% slippage):{' '}
            {formatUnits(quote.minimumOutRaw, outDecimals)} {outLabel}
          </div>
          <div>
            Protocol fee:{' '}
            {formatUnits(quote.feeRaw, side === 'buy' ? 18 : token.decimals)}{' '}
            {side === 'buy' ? 'WETH' : token.symbol}
          </div>
          <button
            className="btn btn-primary"
            onClick={() => void execute()}
            disabled={!wallet || busy}
          >
            {busy ? 'Working…' : `${side === 'buy' ? 'Buy' : 'Sell'} now`}
          </button>
        </div>
      )}
      {step && <p className="step">{step}</p>}
      {error && <p className="error">{error}</p>}
      {txHash && (
        <p className="success">
          Swap tx:{' '}
          <a href={explorerTx(txHash)} target="_blank" rel="noreferrer">
            {txHash}
          </a>
        </p>
      )}
      {!wallet && <p className="muted">Connect your wallet to trade.</p>}
    </section>
  )
}
