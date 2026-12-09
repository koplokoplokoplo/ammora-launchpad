import { useEffect, useMemo, useState } from 'react'
import { formatEther, parseEther } from 'viem'
import {
  executeLaunch,
  explorerAddress,
  explorerTx,
  getEthBalance,
  getPublicClient,
  getWethBalance,
  listQualifiedConfigs,
  pickConfig,
  wrapEthTx,
} from '../lib/ammora'
import type { QualifiedConfig } from '../lib/ammora'
import type { WalletState } from './WalletBar'
import { formatInt } from '../lib/format'

export default function LaunchStudio({ wallet }: { wallet: WalletState | null }) {
  const [name, setName] = useState('')
  const [symbol, setSymbol] = useState('')
  const [description, setDescription] = useState('')
  const [supply, setSupply] = useState('2000000')
  const [firstBuy, setFirstBuy] = useState('0.0001')
  const [configs, setConfigs] = useState<QualifiedConfig[]>([])
  const [configsLoading, setConfigsLoading] = useState(false)
  const [configsProgress, setConfigsProgress] = useState('')
  const [configsError, setConfigsError] = useState('')
  // 'auto' = pick the closest config to the desired supply (previous
  // behaviour); a config id pins that config instead.
  const [configChoice, setConfigChoice] = useState<'auto' | string>('auto')
  const [eth, setEth] = useState<bigint | null>(null)
  const [weth, setWeth] = useState<bigint | null>(null)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<{
    token: string
    curve: string
    configId: bigint
    launchTxHash: string
    approvalTxHash?: string
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    setConfigsLoading(true)
    setConfigsProgress('Reading registry…')
    listQualifiedConfigs(undefined, (scanned, total) => {
      if (!cancelled) setConfigsProgress(`Reading configs… ${scanned}/${total}`)
    })
      .then((list) => {
        if (!cancelled) setConfigs(list)
      })
      .catch((e) => {
        if (!cancelled)
          setConfigsError(e instanceof Error ? e.message : 'Failed to load configs.')
      })
      .finally(() => {
        if (!cancelled) {
          setConfigsLoading(false)
          setConfigsProgress('')
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const refreshBalances = async () => {
    if (!wallet) return
    const client = getPublicClient()
    const [e, w] = await Promise.all([
      getEthBalance(wallet.address, client),
      getWethBalance(wallet.address, client),
    ])
    setEth(e)
    setWeth(w)
  }

  useEffect(() => {
    if (wallet) void refreshBalances()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet])

  const requestedSupplyRaw = useMemo(() => {
    try {
      const n = Number(supply)
      if (!Number.isFinite(n) || n <= 0) return undefined
      return BigInt(Math.round(n)) * 10n ** 9n
    } catch {
      return undefined
    }
  }, [supply])

  const firstBuyRaw = useMemo(() => {
    try {
      return parseEther(firstBuy || '0')
    } catch {
      return 0n
    }
  }, [firstBuy])

  const autoPicked = useMemo(
    () => pickConfig(configs, requestedSupplyRaw, firstBuyRaw),
    [configs, requestedSupplyRaw, firstBuyRaw],
  )

  // Manual choice wins; an unknown/stale id falls back to Auto.
  const picked =
    configChoice === 'auto'
      ? autoPicked
      : (configs.find((c) => c.id.toString() === configChoice) ?? autoPicked)

  const configSupply = (c: QualifiedConfig): string =>
    formatInt(Number(c.totalSupply) / 10 ** c.tokenDecimals)

  const wrap = async () => {
    if (!wallet || firstBuyRaw <= 0n) return
    setBusy(true)
    setError('')
    setStep('')
    try {
      const tx = wrapEthTx(firstBuyRaw)
      const hash = await wallet.walletClient.sendTransaction({
        account: wallet.address,
        chain: wallet.walletClient.chain,
        to: tx.to,
        data: tx.data,
        value: tx.value,
      })
      setStep(`Wrapping… tx ${hash}`)
      await getPublicClient().waitForTransactionReceipt({ hash })
      // Poll until the new WETH balance is visible (RPC backends can lag).
      const before = weth ?? 0n
      for (let i = 0; i < 15; i++) {
        const now = await getWethBalance(
          wallet.address,
          getPublicClient(),
        )
        setWeth(now)
        if (now >= before + firstBuyRaw) break
        await new Promise((r) => setTimeout(r, 2000))
      }
      await refreshBalances()
      setStep(`Wrapped ${firstBuy} ETH into WETH.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Wrap failed.')
    } finally {
      setBusy(false)
    }
  }

  const launch = async () => {
    if (!wallet || !picked) return
    if (!name.trim() || !symbol.trim()) {
      setError('Give your token a name and a symbol.')
      return
    }
    if (firstBuyRaw <= 0n) {
      setError('First buy must be more than 0 WETH.')
      return
    }
    if ((weth ?? 0n) < firstBuyRaw) {
      setError(
        `You need at least ${firstBuy} WETH for the first buy — wrap some ETH first (button above).`,
      )
      return
    }
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const res = await executeLaunch(
        wallet.walletClient,
        {
          account: wallet.address,
          config: picked,
          name: name.trim(),
          symbol: symbol.trim().toUpperCase(),
          description: description.trim(),
          firstBuyWethRaw: firstBuyRaw,
        },
        setStep,
      )
      setResult({
        token: res.token,
        curve: res.curve,
        configId: res.configId,
        launchTxHash: res.launchTxHash,
        approvalTxHash: res.approvalTxHash,
      })
      setStep('Launched!')
      await refreshBalances()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Launch failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card" id="launch">
      <div className="card-head">
        <h2>Launch Studio</h2>
        {configsLoading && (
          <span className="muted">{configsProgress || 'Loading launch configs…'}</span>
        )}
      </div>
      <p className="muted">
        Create a token on an existing Ammora launch config and buy the first
        chunk in the same transaction. The first buy settles in{' '}
        <strong>WETH</strong> — wrap ETH first with the button below. Native
        ETH only pays gas and the pool creation fee.
      </p>
      {configsError && <p className="error">{configsError}</p>}
      {configs.length > 0 && (
        <>
          <label className="config-picker">
            Launch config
            <select
              value={configChoice}
              onChange={(e) =>
                setConfigChoice(e.target.value as 'auto' | string)
              }
              aria-label="Launch config"
            >
              <option value="auto">
                Auto — closest to desired supply
                {autoPicked ? ` (Config #${autoPicked.id.toString()})` : ''}
              </option>
              {configs.map((c) => (
                <option key={c.id.toString()} value={c.id.toString()}>
                  Config #{c.id.toString()} · supply {configSupply(c)} · graduates
                  after ~{formatEther(c.migrationQuoteThreshold)} WETH
                </option>
              ))}
            </select>
          </label>
          <p className="muted config-line">
            {configs.length} launch configs available. Using{' '}
            <strong>Config #{picked?.id.toString() ?? '—'}</strong>, which
            fixes the total supply at{' '}
            <strong>
              {picked ? configSupply(picked) : '—'} tokens
            </strong>{' '}
            ({picked?.tokenDecimals ?? '—'} decimals), pool creation fee{' '}
            {picked ? formatEther(picked.poolCreationFee) : '—'} ETH, and
            graduation after ~{' '}
            {picked ? formatEther(picked.migrationQuoteThreshold) : '—'} WETH
            of buys. The &ldquo;Desired total supply&rdquo; field below only
            picks the closest config in Auto mode — it does not change a
            config&apos;s fixed supply.
          </p>
        </>
      )}
      <div className="form-grid">
        <label>
          Token name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Giverun"
            maxLength={32}
          />
        </label>
        <label>
          Symbol
          <input
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            placeholder="e.g. GVR"
            maxLength={10}
          />
        </label>
        <label className="span-2">
          Description
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this token for?"
            maxLength={200}
          />
        </label>
        <label>
          Desired total supply (tokens)
          <input
            value={supply}
            onChange={(e) => setSupply(e.target.value)}
            inputMode="numeric"
            placeholder="2000000"
          />
          <span className="field-hint">
            Only used to pick the closest config in Auto mode.
          </span>
        </label>
        <label>
          First buy (WETH)
          <input
            value={firstBuy}
            onChange={(e) => setFirstBuy(e.target.value)}
            inputMode="decimal"
            placeholder="0.0001"
          />
        </label>
      </div>
      <div className="balance-row">
        <span className="muted">
          Your balance:{' '}
          {eth !== null ? `${Number(formatEther(eth)).toFixed(4)} ETH` : '—'}
          {' · '}
          {weth !== null ? `${Number(formatEther(weth)).toFixed(5)} WETH` : '—'}
        </span>
        <button
          className="btn btn-ghost"
          onClick={() => void wrap()}
          disabled={!wallet || busy || firstBuyRaw <= 0n}
          title="Wrap native ETH into WETH (needed for the first buy)"
        >
          Wrap {firstBuy || '0'} ETH → WETH
        </button>
      </div>
      <div className="actions">
        <button
          className="btn btn-primary"
          onClick={() => void launch()}
          disabled={!wallet || !picked || busy}
        >
          {busy ? 'Working…' : 'Launch token'}
        </button>
        {!wallet && <span className="muted">Connect your wallet to launch.</span>}
      </div>
      {step && <p className="step">{step}</p>}
      {error && <p className="error">{error}</p>}
      {result && (
        <div className="success">
          <strong>Token launched!</strong>
          <div>
            Token:{' '}
            <a href={explorerAddress(result.token)} target="_blank" rel="noreferrer">
              {result.token}
            </a>
          </div>
          <div>
            Curve:{' '}
            <a href={explorerAddress(result.curve)} target="_blank" rel="noreferrer">
              {result.curve}
            </a>
          </div>
          <div>
            Launch tx:{' '}
            <a href={explorerTx(result.launchTxHash)} target="_blank" rel="noreferrer">
              {result.launchTxHash}
            </a>
          </div>
          {result.approvalTxHash && (
            <div>
              WETH approval tx:{' '}
              <a href={explorerTx(result.approvalTxHash)} target="_blank" rel="noreferrer">
                {result.approvalTxHash}
              </a>
            </div>
          )}
          <div>Config #{result.configId.toString()}</div>
        </div>
      )}
    </section>
  )
}
