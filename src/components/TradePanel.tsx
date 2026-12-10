import { useEffect, useMemo, useRef, useState } from 'react'
import './TradePanel.css'
import { formatEther, formatUnits, isAddress, parseEther, parseUnits } from 'viem'
import {
  WETH,
  describeSwapRevert,
  executeTrade,
  explorerAddress,
  explorerTx,
  findLaunchBlockForToken,
  getEthBalance,
  getPoolPricing,
  getPublicClient,
  getWethBalance,
  pollUntil,
  prepareTradeWithStaleRetry,
  readTokenBalanceSettle,
  readWethBalanceSettle,
  waitForBlock,
  wrapEthTx,
} from '../lib/ammora'
import type { LaunchInfo, TradeQuote } from '../lib/ammora'
import type { WalletState } from './WalletBar'
import { erc20Abi } from 'viem'
import { FACTORY } from '../lib/ammora'
import PriceChart from './PriceChart'
import TokenStats from './TokenStats'
import RecentTrades from './RecentTrades'

/** Cancellable sleep for the lag tracker below. Resolves early on abort. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve()
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        resolve()
      },
      { once: true },
    )
  })
}

interface TokenSelection {
  token: `0x${string}`
  curve: `0x${string}`
  name: string
  symbol: string
  decimals: number
  status: number
  launchBlock?: bigint
  /** Pool's own migration threshold (ground truth for graduation
   *  progress — the registry's qualified list misses some configs). */
  migrationQuoteThreshold?: bigint | null
}

const FAUCET_URL = 'https://faucet.giwa.io'

const BUY_CHIPS = ['0.0001', '0.001', '0.01']
const SELL_CHIPS = [25, 50, 75, 100]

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
  const [activeChip, setActiveChip] = useState<string | null>(null)
  const [quote, setQuote] = useState<TradeQuote | null>(null)
  const [quoteError, setQuoteError] = useState('')
  // Raw quote error, shown only inside a collapsed Details — same rule
  // as trade errors: the raw viem message is a wall of hex that must
  // never be the notification itself.
  const [quoteErrorDetail, setQuoteErrorDetail] = useState('')
  const [quoting, setQuoting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState('')
  // Block-lag display while a settle poll runs (report2 §4.1): the block
  // the tx was confirmed in vs the newest block the RPC has served, so
  // an advanced user can see the lag instead of just waiting blind.
  // Set when settling starts, cleared when the flow ends (finally /
  // dismiss), never shown after the step flips to a final message.
  const [settleLag, setSettleLag] = useState<{
    receipt: bigint
    seen: bigint | null
  } | null>(null)
  const [error, setError] = useState('')
  // Full raw error, shown only inside a collapsed Details — the raw viem
  // message is a wall of hex that must never be the notification itself.
  const [errorDetail, setErrorDetail] = useState('')
  const [txHash, setTxHash] = useState('')
  const busyRef = useRef(false)
  // AbortController for in-flight settle polls (post-receipt waiting).
  // Aborted when the token changes or the panel unmounts, so a poll
  // for the old token never writes feedback for the new one.
  const settleRef = useRef<AbortController | null>(null)
  // Bumped after a trade settles so the chart, stats strip and recent
  // trades re-fetch (they otherwise only load on token change, and
  // would keep showing pre-trade values).
  const [statsRefreshKey, setStatsRefreshKey] = useState(0)

  const beginSettle = () => {
    settleRef.current?.abort()
    const controller = new AbortController()
    settleRef.current = controller
    return controller.signal
  }
  const abortSettle = () => {
    settleRef.current?.abort()
    settleRef.current = null
  }

  useEffect(() => () => abortSettle(), [])

  // Turn a raw viem/wallet error into one short human line. Wallet
  // rejections are the common case and mean nothing was sent.
  const humanizeTradeError = (e: unknown): string => {
    const info = describeSwapRevert(e)
    if (info) return info.message
    const msg = e instanceof Error ? e.message : 'Trade failed.'
    if (/user rejected/i.test(msg))
      return 'Transaction rejected in your wallet. Nothing was sent.'
    if (/over rate limit/i.test(msg))
      return 'The GIWA RPC is rate-limited right now — wait a moment and try again.'
    if (/insufficient funds/i.test(msg))
      return 'Not enough ETH for gas — top up GIWA Sepolia ETH.'
    if (/nonce/i.test(msg))
      return 'Nonce mismatch — your wallet may have a pending transaction. Try again.'
    return 'Trade failed. Tap Details below for the full error.'
  }

  // Quote failures get the same treatment: one human line on screen,
  // raw error only inside Details.
  const setQuoteFailure = (e: unknown) => {
    const info = describeSwapRevert(e)
    setQuoteError(
      info?.message ??
        'Quote failed. Tap Details below for the full error.',
    )
    setQuoteErrorDetail(e instanceof Error ? e.message : '')
  }

  const clearFeedback = () => {
    setStep('')
    setSettleLag(null)
    setError('')
    setErrorDetail('')
    setTxHash('')
  }

  // Stale trade feedback must not survive a new attempt: as soon as the
  // user changes side, amount or token, drop the old step/error/success.
  // (Previously the old "Approving…" step and the rejection error stayed
  // on screen forever, and with the button disabled by the balance check
  // there was no way to clear them at all.) Skipped while a trade is
  // running so typing mid-execution does not wipe live progress.
  useEffect(() => {
    if (busyRef.current) return
    clearFeedback()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side, amount, token])
  const [ethBalance, setEthBalance] = useState<bigint | null>(null)
  const [wethBalance, setWethBalance] = useState<bigint | null>(null)
  const [tokenBalance, setTokenBalance] = useState<bigint | null>(null)

  useEffect(() => {
    if (selected) {
      // A new token ends any settle poll for the previous one.
      abortSettle()
      setToken({
        token: selected.token,
        curve: selected.curve,
        name: selected.name,
        symbol: selected.symbol,
        decimals: selected.decimals,
        status: selected.status,
        launchBlock: selected.blockNumber,
        migrationQuoteThreshold: selected.migrationQuoteThreshold,
      })
      setQuote(null)
      setTxHash('')
      setActiveChip(null)
    }
  }, [selected])

  const refreshBalances = async () => {
    if (!wallet || !token) return
    const client = getPublicClient()
    const [e, w, t] = await Promise.all([
      getEthBalance(wallet.address, client),
      getWethBalance(wallet.address, client),
      client.readContract({
        address: token.token,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [wallet.address],
      }),
    ])
    setEthBalance(e)
    setWethBalance(w as bigint)
    setTokenBalance(t as bigint)
  }

  useEffect(() => {
    if (!wallet || !token) return
    let cancelled = false
    const load = async () => {
      const client = getPublicClient()
      const [e, w, t] = await Promise.all([
        getEthBalance(wallet.address, client),
        getWethBalance(wallet.address, client),
        client.readContract({
          address: token.token,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [wallet.address],
        }),
      ])
      if (!cancelled) {
        setEthBalance(e)
        setWethBalance(w as bigint)
        setTokenBalance(t as bigint)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  // --- Upfront inline checks: never let the user reach a doomed submit. ---
  const blockReason = useMemo((): string | null => {
    if (!wallet) return 'Connect your wallet to trade.'
    if (!token) return 'Select or load a token first.'
    if (token.status !== 1)
      return 'This token is not Active — it cannot be traded here.'
    if (amountRaw <= 0n) return 'Enter an amount greater than 0.'
    // Fail closed: while the balances are still unknown (RPC read pending
    // or failed), do not let the user reach a submit that may be doomed.
    if (side === 'buy' && (wethBalance === null || ethBalance === null))
      return 'Checking your balances…'
    if (side === 'sell' && tokenBalance === null)
      return 'Checking your balances…'
    if (
      side === 'buy' &&
      wethBalance !== null &&
      ethBalance !== null &&
      amountRaw > wethBalance + ethBalance
    )
      return 'Buy amount exceeds your WETH + ETH balances — top up GIWA Sepolia ETH.'
    if (
      side === 'sell' &&
      tokenBalance !== null &&
      amountRaw > tokenBalance
    )
      return 'Sell amount exceeds your token balance.'
    return null
  }, [wallet, token, amountRaw, side, wethBalance, ethBalance, tokenBalance])

  // Wrap & Buy state (buy side only).
  const shortfall =
    side === 'buy' && token && wethBalance !== null && amountRaw > wethBalance
      ? amountRaw - wethBalance
      : 0n
  const needsWrap = side === 'buy' && amountRaw > 0n && shortfall > 0n
  // True only once the ETH balance is known and is below the shortfall.
  const wrapBlocked =
    needsWrap && ethBalance !== null && ethBalance < shortfall

  // The exact failure from 2026-12-09 (VLQY buy 0x7512c9eb… reverted on
  // 0 WETH despite an approval): surface it prominently, with a wrap
  // action right there, before the user can submit.
  const showZeroWethAlert =
    wallet !== null && token !== null && side === 'buy' && wethBalance === 0n
  const wrapAlertAmount = amountRaw > 0n ? amountRaw : parseEther('0.001')

  const loadByAddress = async () => {
    const addr = manualAddress.trim()
    if (!isAddress(addr)) {
      setQuoteError('Enter a valid token address.')
      setQuoteErrorDetail('')
      return
    }
    setQuoteError('')
    setQuoteErrorDetail('')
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
      const [n, s, d, pool, launchBlock] = await Promise.all([
        client.readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'name' }),
        client.readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'symbol' }),
        client.readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'decimals' }),
        getPoolPricing(curve, client),
        // Without the launch block the price-history scan covers the
        // wrong (ancient) block range and the chart shows "No trades yet"
        // for a token that has trades. A failed lookup leaves it
        // undefined and the stats fall back to the recent window.
        findLaunchBlockForToken(addr as `0x${string}`).catch(() => null),
      ])
      setToken({
        token: addr as `0x${string}`,
        curve,
        name: n as string,
        symbol: s as string,
        decimals: d as number,
        status: pool.status,
        launchBlock: launchBlock ?? undefined,
        migrationQuoteThreshold: pool.migrationQuoteThreshold,
      })
      // A new token ends any settle poll for the previous one.
      abortSettle()
      setQuote(null)
      setTxHash('')
      setActiveChip(null)
    } catch (e) {
      setQuoteError(e instanceof Error ? e.message : 'Failed to load token.')
      setQuoteErrorDetail(e instanceof Error ? e.message : '')
    } finally {
      setQuoting(false)
    }
  }

  // Auto-quote (debounced ~500ms): amount / side / token changes fetch a
  // fresh quote automatically. No "Get quote" click is required to proceed.
  useEffect(() => {
    if (!wallet || !token || amountRaw <= 0n || token.status !== 1) {
      setQuote(null)
      setQuoting(false)
      return
    }
    let cancelled = false
    // Clear the stale quote immediately so a changed amount can never be
    // executed against an old quote.
    setQuote(null)
    setQuoting(true)
    const t = window.setTimeout(() => {
      void (async () => {
        try {
          const q = await prepareTradeWithStaleRetry({
            curve: token.curve,
            tokenIn: side === 'buy' ? WETH : token.token,
            amountInRaw: amountRaw,
            payer: wallet.address,
            slippageBps: 100,
          })
          if (!cancelled) {
            setQuote(q)
            setQuoteError('')
            setQuoteErrorDetail('')
          }
        } catch (e) {
          if (!cancelled) {
            setQuote(null)
            setQuoteFailure(e)
          }
        } finally {
          if (!cancelled) setQuoting(false)
        }
      })()
    }, 500)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [amount, amountRaw, side, token, wallet])

  // Manual refresh affordance only — quoting already happens automatically.
  const getQuote = async () => {
    if (!wallet || !token || amountRaw <= 0n) {
      setQuoteError('Enter an amount greater than 0.')
      return
    }
    setQuoteError('')
    setQuoteErrorDetail('')
    setQuoting(true)
    try {
      const q = await prepareTradeWithStaleRetry({
        curve: token.curve,
        tokenIn: side === 'buy' ? WETH : token.token,
        amountInRaw: amountRaw,
        payer: wallet.address,
        slippageBps: 100,
      })
      setQuote(q)
    } catch (e) {
      setQuote(null)
      setQuoteFailure(e)
    } finally {
      setQuoting(false)
    }
  }

  // Post-receipt settling (GIWA RPC lag, report §4.3): after a receipt,
  // `latest` reads can stay stale for several blocks, so a single
  // refresh can show a successful tx as failed. Poll the affected
  // read — pinned at the receipt block when the node can serve it —
  // until it reflects the receipt, or a ~60s timeout. A timeout is
  // NEVER reported as a failure: the receipt is final, only the
  // network's view is behind.
  //
  // While a settle poll runs, sample the chain head every ~1.5s so the
  // waiting status can show the actual lag: the block the RPC has
  // served vs the block the tx was confirmed in (report2 §4.1). Runs
  // concurrently with the settle polls on the same AbortSignal, so a
  // token change / unmount stops it. Never throws; a failed head read
  // is just a missing sample, not an error.
  const trackLag = async (receiptBlock: bigint, signal: AbortSignal) => {
    const client = getPublicClient()
    setSettleLag({ receipt: receiptBlock, seen: null })
    while (!signal.aborted) {
      try {
        const head = await client.getBlockNumber()
        if (!signal.aborted)
          setSettleLag({ receipt: receiptBlock, seen: head })
      } catch {
        // Missing sample — keep polling.
      }
      await sleep(1500, signal)
    }
  }

  // Poll the WETH balance until it reaches `target`. Returns false on
  // timeout/abort instead of throwing.
  const pollWethUntil = async (
    target: bigint,
    receiptBlock?: bigint,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    if (!wallet) return false
    const client = getPublicClient()
    const read =
      receiptBlock !== undefined
        ? () => readWethBalanceSettle(wallet.address, receiptBlock, client)
        : () => getWethBalance(wallet.address, client)
    const { value, settled } = await pollUntil(read, (now) => now >= target, {
      timeoutMs: 60_000,
      signal,
    })
    if (value !== undefined && !signal?.aborted) setWethBalance(value)
    return settled
  }

  // After a swap receipt: wait until the balance that proves the swap
  // landed (token for buys, WETH for sells) reaches its floor, and the
  // chain has moved past the receipt block so a fresh `latest` read
  // can no longer be the pre-receipt state. Returns false on
  // timeout/abort — the caller reports the swap as confirmed anyway.
  const settleAfterSwap = async (opts: {
    receiptBlock: bigint
    signal: AbortSignal
    /** Expected balance floor after the swap, or null when the
     *  pre-trade balance was unknown (then only the block advance
     *  is waited for). */
    targetBalance: bigint | null
  }): Promise<boolean> => {
    if (!wallet || !token) return false
    const client = getPublicClient()
    if (opts.targetBalance !== null) {
      const readBalance =
        side === 'buy'
          ? () =>
              readTokenBalanceSettle(
                token.token,
                wallet.address,
                opts.receiptBlock,
                client,
              )
          : () =>
              readWethBalanceSettle(
                wallet.address,
                opts.receiptBlock,
                client,
              )
      const { value, settled } = await pollUntil(
        readBalance,
        (now) => now >= (opts.targetBalance as bigint),
        { timeoutMs: 60_000, signal: opts.signal },
      )
      if (value !== undefined && !opts.signal.aborted) {
        if (side === 'buy') setTokenBalance(value)
        else setWethBalance(value)
      }
      if (!settled) return false
    }
    return waitForBlock(opts.receiptBlock + 1n, {
      timeoutMs: 60_000,
      signal: opts.signal,
    })
  }

  // Tell the header wallet bar to reload its balances now instead of
  // waiting for its 30s tick.
  const notifyBalancesChanged = () => {
    window.dispatchEvent(new Event('givelaunch:refresh-balances'))
  }

  // Quiet re-quote after a settled trade: set the fresh quote on
  // success, stay silent on failure — the trade already succeeded,
  // so a still-stale quote must never surface as an error.
  const refreshQuoteQuiet = async () => {
    if (!wallet || !token || amountRaw <= 0n || token.status !== 1) return
    try {
      const q = await prepareTradeWithStaleRetry({
        curve: token.curve,
        tokenIn: side === 'buy' ? WETH : token.token,
        amountInRaw: amountRaw,
        payer: wallet.address,
        slippageBps: 100,
      })
      setQuote(q)
      setQuoteError('')
      setQuoteErrorDetail('')
    } catch {
      // Leave the quote empty; the user can hit Refresh quote.
    }
  }

  // Standalone wrap used by the zero-WETH alert.
  const wrapOnly = async (amt: bigint) => {
    if (!wallet || amt <= 0n) return
    if ((ethBalance ?? 0n) < amt) {
      setError('Not enough ETH to wrap — top up GIWA Sepolia ETH')
      return
    }
    setBusy(true)
    setError('')
    setStep('Wrapping…')
    try {
      const before = wethBalance ?? 0n
      const tx = wrapEthTx(amt)
      const hash = await wallet.walletClient.sendTransaction({
        account: wallet.address,
        chain: wallet.walletClient.chain,
        to: tx.to,
        data: tx.data,
        value: tx.value,
      })
      setStep(`Wrapping… tx ${hash}`)
      const receipt = await getPublicClient().waitForTransactionReceipt({ hash })
      const signal = beginSettle()
      void trackLag(receipt.blockNumber, signal)
      setStep('Waiting for the network to catch up…')
      const ok = await pollWethUntil(before + amt, receipt.blockNumber, signal)
      if (signal.aborted) return
      if (!ok) {
        // The wrap is mined — only the network's view is behind.
        // Never report this as a failure, and never suggest re-wrapping.
        setStep('')
        setError(
          'Wrap confirmed on-chain, but your WETH balance hasn’t caught up yet — it should appear shortly. Nothing was lost.',
        )
        return
      }
      await refreshBalances()
      notifyBalancesChanged()
      setStep(`Wrapped ${formatEther(amt)} ETH into WETH.`)
    } catch (e) {
      // Same rule as the trade catches: clear the step and humanize —
      // a raw viem dump must never be the notification.
      setStep('')
      setError(humanizeTradeError(e))
      setErrorDetail(e instanceof Error ? e.message : '')
    } finally {
      setBusy(false)
      setSettleLag(null)
    }
  }

  const execute = async () => {
    if (!wallet || !token || blockReason) return
    setBusy(true)
    busyRef.current = true
    setError('')
    setErrorDetail('')
    setStep('')
    setTxHash('')
    try {
      let q = quote
      if (!q) {
        setStep('Quoting…')
        q = await prepareTradeWithStaleRetry({
          curve: token.curve,
          tokenIn: side === 'buy' ? WETH : token.token,
          amountInRaw: amountRaw,
          payer: wallet.address,
          slippageBps: 100,
        })
        setQuote(q)
      }
      // Balance floors for the settle poll, captured BEFORE the swap.
      const beforeOut =
        side === 'buy' ? tokenBalance : wethBalance
      const targetBalance =
        beforeOut !== null ? beforeOut + q.minimumOutRaw : null
      const { hash, blockNumber } = await executeTrade(
        wallet.walletClient,
        wallet.address,
        q.prepared,
        setStep,
      )
      setTxHash(hash)
      const signal = beginSettle()
      void trackLag(blockNumber, signal)
      setStep('Waiting for the network to catch up…')
      const settled = await settleAfterSwap({
        receiptBlock: blockNumber,
        signal,
        targetBalance,
      })
      if (signal.aborted) return
      setQuote(null)
      await refreshBalances()
      notifyBalancesChanged()
      setStatsRefreshKey((k) => k + 1)
      if (settled) {
        setStep('Swap confirmed!')
        await refreshQuoteQuiet()
      } else {
        // Receipt is final — the swap happened. Only the network's
        // view is behind; the tx link above is the proof.
        setStep(
          'Swap confirmed on-chain — balances may take a moment to catch up.',
        )
      }
    } catch (e) {
      // Clear the step: without this, "Approving WETH for the curve…"
      // stayed on screen forever after a wallet rejection.
      setStep('')
      setError(humanizeTradeError(e))
      setErrorDetail(e instanceof Error ? e.message : '')
    } finally {
      setBusy(false)
      busyRef.current = false
      setSettleLag(null)
    }
  }

  const wrapAndBuy = async () => {
    if (!wallet || !token || blockReason || !needsWrap) return
    if (wrapBlocked) {
      setError('Not enough ETH to wrap — top up GIWA Sepolia ETH')
      return
    }
    setBusy(true)
    busyRef.current = true
    setError('')
    setErrorDetail('')
    setStep('Wrapping shortfall…')
    setTxHash('')
    try {
      // (a) Wrap exactly the shortfall from native ETH.
      const tx = wrapEthTx(shortfall)
      const hash = await wallet.walletClient.sendTransaction({
        account: wallet.address,
        chain: wallet.walletClient.chain,
        to: tx.to,
        data: tx.data,
        value: tx.value,
      })
      const wrapReceipt = await getPublicClient().waitForTransactionReceipt({ hash })
      const wrapSignal = beginSettle()
      void trackLag(wrapReceipt.blockNumber, wrapSignal)
      setStep('Waiting for the network to catch up…')
      const covered = await pollWethUntil(
        amountRaw,
        wrapReceipt.blockNumber,
        wrapSignal,
      )
      if (wrapSignal.aborted) return
      if (!covered) {
        // The wrap is mined — stop before the swap, calmly, without
        // claiming anything failed. The user retries the buy once the
        // balance shows up; nothing was swapped.
        setStep('')
        setError(
          'Wrap confirmed on-chain, but your WETH balance hasn’t caught up yet — wait a moment and try the buy again. Nothing was swapped.',
        )
        return
      }
      await refreshBalances()
      notifyBalancesChanged()
      // (b) Then run the normal trade execution.
      setStep('Wrap confirmed — swapping…')
      let q = quote
      if (!q) {
        q = await prepareTradeWithStaleRetry({
          curve: token.curve,
          tokenIn: WETH,
          amountInRaw: amountRaw,
          payer: wallet.address,
          slippageBps: 100,
        })
        setQuote(q)
      }
      const beforeToken = tokenBalance
      const targetBalance =
        beforeToken !== null ? beforeToken + q.minimumOutRaw : null
      const { hash: swapHash, blockNumber } = await executeTrade(
        wallet.walletClient,
        wallet.address,
        q.prepared,
        setStep,
      )
      setTxHash(swapHash)
      const signal = beginSettle()
      void trackLag(blockNumber, signal)
      setStep('Waiting for the network to catch up…')
      const settled = await settleAfterSwap({
        receiptBlock: blockNumber,
        signal,
        targetBalance,
      })
      if (signal.aborted) return
      setQuote(null)
      await refreshBalances()
      notifyBalancesChanged()
      setStatsRefreshKey((k) => k + 1)
      if (settled) {
        setStep('Swap confirmed!')
        await refreshQuoteQuiet()
      } else {
        setStep(
          'Swap confirmed on-chain — balances may take a moment to catch up.',
        )
      }
    } catch (e) {
      setStep('')
      setError(humanizeTradeError(e))
      setErrorDetail(e instanceof Error ? e.message : '')
    } finally {
      setBusy(false)
      busyRef.current = false
      setSettleLag(null)
    }
  }

  const applyBuyChip = (value: string) => {
    setAmount(value)
    setActiveChip(`buy-${value}`)
  }

  const applySellChip = (pct: number) => {
    if (!token || tokenBalance === null) return
    const amt =
      pct === 100 ? tokenBalance : (tokenBalance * BigInt(pct)) / 100n
    setAmount(formatUnits(amt, token.decimals))
    setActiveChip(`sell-${pct}`)
  }

  const outDecimals = side === 'buy' ? token?.decimals ?? 9 : 18
  const inLabel = side === 'buy' ? 'WETH' : token?.symbol || 'token'
  const outLabel = side === 'buy' ? token?.symbol || 'token' : 'WETH'
  const launchBlockProps =
    token?.launchBlock !== undefined
      ? { launchBlock: token.launchBlock }
      : {}

  return (
    <section className="card trd-root" id="trade">
      <p className="trd-eyebrow">Trading terminal · GIWA Sepolia</p>
      <div className="card-head trd-head">
        <h2>Trade</h2>
        {token && (
          <span className="muted">
            {token.name || 'Unnamed'} ({token.symbol}) ·{' '}
            {token.status === 1 ? 'Active' : 'Not tradable here'}
          </span>
        )}
      </div>
      <p className="muted trd-intro">
        Buy and sell against the token&apos;s Ammora bonding curve. Trades
        settle in <strong>WETH</strong> (the SDK&apos;s native-ETH route is
        not enabled for this factory, so WETH is used honestly throughout).
        Slippage is fixed at 1%.
      </p>
      <div className="trade-token-row trd-loader-row">
        <input
          value={manualAddress}
          onChange={(e) => setManualAddress(e.target.value)}
          placeholder="Or paste a token address (0x…) and load it"
          aria-label="Token address to load"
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
        <div className="trade-token-info trd-token-info">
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
            {ethBalance !== null &&
              ` · ${Number(formatEther(ethBalance)).toFixed(4)} ETH`}
          </span>
        </div>
      )}
      {showZeroWethAlert && token && (
        <div className="balance-alert trd-zero-weth">
          <div className="wrap-buy-box">
            <strong>Your WETH is 0 — wrap first</strong>
            <p className="muted">
              You hold 0 WETH, so a buy would revert even with an approval.
              Wrap some ETH into WETH first — trades settle in WETH.
            </p>
            <button
              className="btn btn-primary"
              onClick={() => void wrapOnly(wrapAlertAmount)}
              disabled={
                busy ||
                (ethBalance !== null && ethBalance < wrapAlertAmount)
              }
            >
              {busy
                ? 'Working…'
                : `Wrap ${formatEther(wrapAlertAmount)} ETH → WETH`}
            </button>
            {ethBalance !== null && ethBalance < wrapAlertAmount && (
              <p className="error">
                Not enough ETH to wrap — top up GIWA Sepolia ETH at{' '}
                <a href={FAUCET_URL} target="_blank" rel="noreferrer">
                  faucet.giwa.io
                </a>
              </p>
            )}
          </div>
        </div>
      )}
      <div className="trd-main">
        <div className="trd-chart-panel">
          <div className="trd-chart-panel-head">
            <span className="trd-chart-title">
              <span className="trd-live-dot" aria-hidden="true" />
              Price chart
            </span>
            {token ? (
              <span className="trd-chart-symbol">{token.symbol} / WETH</span>
            ) : (
              <span className="muted">No token loaded</span>
            )}
          </div>
          {token ? (
            <PriceChart
              token={token.token}
              curve={token.curve}
              decimals={token.decimals}
              symbol={token.symbol}
              refreshKey={statsRefreshKey}
              {...launchBlockProps}
            />
          ) : (
            <p className="empty-state trd-chart-empty">
              Select a token from the Explorer or paste an address above to
              see its on-chain price chart.
            </p>
          )}
        </div>
        {token && (
          <div className="trd-stats">
            <TokenStats
              token={token.token}
              curve={token.curve}
              decimals={token.decimals}
              symbol={token.symbol}
              status={token.status}
              migrationQuoteThreshold={token.migrationQuoteThreshold}
              refreshKey={statsRefreshKey}
              {...launchBlockProps}
            />
          </div>
        )}
        <div className="trd-trade-panel">
          <div className="trd-trade-head">
            <span>Place order</span>
            <span className="muted">1% slippage · settles in WETH</span>
          </div>
          <div className="trade-controls trd-controls">
        <div className="side-toggle">
          <button
            className={side === 'buy' ? 'active' : ''}
            onClick={() => {
              setSide('buy')
              setQuote(null)
              setActiveChip(null)
            }}
          >
            Buy
          </button>
          <button
            className={side === 'sell' ? 'active' : ''}
            onClick={() => {
              setSide('sell')
              setQuote(null)
              setActiveChip(null)
            }}
          >
            Sell
          </button>
        </div>
        <label>
          Amount ({inLabel})
          <input
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value)
              setActiveChip(null)
            }}
            inputMode="decimal"
            placeholder={side === 'buy' ? '0.0001' : '1000'}
          />
        </label>
        {side === 'buy' ? (
          <div className="chip-row">
            {BUY_CHIPS.map((value) => (
              <button
                key={value}
                type="button"
                className={`chip${activeChip === `buy-${value}` ? ' active' : ''}`}
                onClick={() => applyBuyChip(value)}
                disabled={!token || busy}
              >
                {value} WETH
              </button>
            ))}
          </div>
        ) : (
          <div className="chip-row">
            {SELL_CHIPS.map((pct) => (
              <button
                key={pct}
                type="button"
                className={`chip${activeChip === `sell-${pct}` ? ' active' : ''}`}
                onClick={() => applySellChip(pct)}
                disabled={!token || busy || tokenBalance === null || tokenBalance === 0n}
              >
                {pct === 100 ? 'MAX' : `${pct}%`}
              </button>
            ))}
          </div>
        )}
        <button
          className="btn btn-ghost"
          onClick={() => void getQuote()}
          disabled={!wallet || !token || quoting || busy || token.status !== 1}
          title="Quotes refresh automatically — this just fetches a fresh one now"
        >
          {quoting ? 'Quoting…' : 'Refresh quote'}
        </button>
      </div>
      {quoting && <p className="muted">Quoting…</p>}
      {quoteError && (
        <div className="error trade-error">
          <span>{quoteError}</span>
          {quoteErrorDetail && (
            <details className="error-details">
              <summary>Details</summary>
              <code>{quoteErrorDetail}</code>
            </details>
          )}
        </div>
      )}
      {quote && token && (
        <div className="quote-box trd-quote">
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
        </div>
      )}
      {token && (
        <div className="actions trd-actions">
          {needsWrap ? (
            wrapBlocked ? (
              <p className="error">
                Not enough ETH to wrap — top up GIWA Sepolia ETH at{' '}
                <a href={FAUCET_URL} target="_blank" rel="noreferrer">
                  faucet.giwa.io
                </a>
              </p>
            ) : (
              <button
                className="btn btn-primary"
                onClick={() => void wrapAndBuy()}
                disabled={!wallet || busy || quoting || blockReason !== null || ethBalance === null}
              >
                {busy ? 'Working…' : 'Wrap & Buy'}
              </button>
            )
          ) : (
            <button
              className="btn btn-primary"
              onClick={() => void execute()}
              disabled={!wallet || busy || quoting || blockReason !== null}
            >
              {busy
                ? 'Working…'
                : quoting
                  ? 'Quoting…'
                  : `${side === 'buy' ? 'Buy' : 'Sell'} now`}
            </button>
          )}
          {blockReason && (
            <p className="error">
              {blockReason}{' '}
              {blockReason.includes('top up') && (
                <>
                  Get testnet ETH at{' '}
                  <a href={FAUCET_URL} target="_blank" rel="noreferrer">
                    faucet.giwa.io
                  </a>
                  .
                </>
              )}
            </p>
          )}
          <p className="muted trd-faucet-note">
            Need testnet ETH for gas or wrapping? Get free GIWA Sepolia
            ETH at{' '}
            <a href={FAUCET_URL} target="_blank" rel="noreferrer">
              faucet.giwa.io
            </a>
            .
          </p>
        </div>
      )}
      {step && <p className="step">{step}</p>}
      {settleLag && step.startsWith('Waiting for the network') && (
        <p className="muted trd-lag">
          {settleLag.seen === null
            ? `Tx confirmed at block ${settleLag.receipt.toString()} — checking how far behind the network data is…`
            : settleLag.seen < settleLag.receipt
              ? `Network data at block ${settleLag.seen.toString()} · tx confirmed at block ${settleLag.receipt.toString()} · ${(settleLag.receipt - settleLag.seen).toString()} blocks behind`
              : `Network data at block ${settleLag.seen.toString()} · tx confirmed at block ${settleLag.receipt.toString()} · caught up`}
        </p>
      )}
      {error && (
        <div className="error trade-error">
          <span>{error}</span>
          <button
            type="button"
            className="error-dismiss"
            onClick={clearFeedback}
            aria-label="Dismiss"
          >
            ×
          </button>
          {errorDetail && (
            <details className="error-details">
              <summary>Details</summary>
              <code>{errorDetail}</code>
            </details>
          )}
        </div>
      )}
      {txHash && (
        <p className="success">
          Swap tx:{' '}
          <a href={explorerTx(txHash)} target="_blank" rel="noreferrer">
            {txHash}
          </a>
        </p>
      )}
      </div>
      {token && (
        <div className="trd-recent">
          <RecentTrades
            token={token.token}
            curve={token.curve}
            decimals={token.decimals}
            symbol={token.symbol}
            refreshKey={statsRefreshKey}
            {...launchBlockProps}
          />
        </div>
      )}
      </div>
      {!wallet && <p className="muted">Connect your wallet to trade.</p>}
    </section>
  )
}
