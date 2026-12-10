/**
 * Price history + trade stats — on-chain only (GIWA Sepolia, chain 91342).
 *
 * Source of truth is the chain: ERC20 Transfer logs on the token, plus the
 * full transaction receipts of the txs that moved tokens, so each trade's
 * WETH leg and token leg can be paired and priced. No backend, no invented
 * data — when history is unavailable the caller gets empty points / nulls.
 *
 * Trade derivation (per distinct tx that touched the token):
 * - buy:  tokens move curve -> buyer AND WETH moves buyer -> curve
 * - sell: tokens move buyer -> curve AND WETH moves curve -> buyer
 * Legs are summed per tx (a tx may split a leg across several Transfers).
 * price = (wethRaw / 1e18) / (tokenRaw / 10^decimals)  [WETH per 1 token]
 * A tx is skipped when either leg is zero, when both directions appear
 * (ambiguous / migration-like), or when the receipt cannot be read.
 *
 * Scan windows are <= 9,000 blocks: the GIWA RPC rejects eth_getLogs
 * ranges over 10,000 blocks (same chunking as fetchLaunches in ammora.ts).
 */
import { useEffect, useState } from 'react'
import type { Address, Hex, PublicClient } from 'viem'
import { decodeEventLog, formatUnits, parseAbiItem } from 'viem'
import {
  START_BLOCK,
  WETH,
  getPoolPricing,
  getPublicClient,
  priceScaledFromSqrt,
} from './ammora'

export interface TradePoint {
  blockNumber: bigint
  timestamp: number
  price: number
  side: 'buy' | 'sell'
  wethAmount: bigint
  tokenAmount: bigint
  txHash: `0x${string}`
}

export interface TokenTradeStats {
  points: TradePoint[]
  spotPrice: number | null
  change24hPct: number | null
  /** What the change is measured against: the trade ~24h before the
   *  last trade ('24h'), or the first trade when no trade is old
   *  enough ('since-first-trade'), or null when there is no reference
   *  trade at all (0–1 trades). Callers must label the non-24h case
   *  instead of showing a bare number. */
  changeBasis: '24h' | 'since-first-trade' | null
  volumeWeth24h: bigint
  volumeWethTotal: bigint
  holders: number
  txCount: number
  progressPct: number | null
}

export interface TradeStatsOptions {
  launchBlock?: bigint
  maxBlocks?: bigint
  migrationQuoteThreshold?: bigint
}

/** Max trade txs kept (newest first when there are more). */
const MAX_TRADE_TXS = 200
/** eth_getLogs chunk size — RPC caps ranges at 10,000 blocks. */
const LOG_CHUNK = 9000n
const DEFAULT_MAX_BLOCKS = 100_000n
const DAY_SECONDS = 86_400
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

const transferEvent = parseAbiItem(
  'event Transfer(address indexed from, address indexed to, uint256 value)',
)

type TradeSide = 'buy' | 'sell'

interface ParsedTrade {
  side: TradeSide
  wethAmount: bigint
  tokenAmount: bigint
}

function lower(address: string): string {
  return address.toLowerCase()
}

/** Sum the Transfer legs of one receipt into a buy or a sell, or null.
 *
 * Legs are paired by counterparty: the token leg and the WETH leg must
 * belong to the same trader. Pairing by totals alone misprices sells:
 * every trade also pays a 1.25% fee to a third-party recipient
 * (WETH curve -> fee recipient), which the old totals-only sum counted
 * as part of the seller's proceeds, inflating every sell price by
 * ~1.25%. The fee leg has no matching token leg, so counterparty
 * pairing drops it.
 *
 * Aggregate fallback: the atomic launch tx routes the first buy's WETH
 * through the first-buy executor, so the WETH leg's sender (executor)
 * differs from the token leg's recipient (buyer) and no counterparty
 * matches. When no counterparty pair exists, fall back to the totals
 * (which are unambiguous there: the mint leg is zero-address and the
 * fee leg has no token counterpart). */
function parseReceiptTrade(
  receiptLogs: readonly {
    address: string
    topics: readonly `0x${string}`[]
    data: `0x${string}`
  }[],
  token: Address,
  curve: Address,
): ParsedTrade | null {
  const tokenLower = lower(token)
  const wethLower = lower(WETH)
  const curveLower = lower(curve)
  // Per-counterparty legs (excluding the zero address and the curve).
  const legs = new Map<
    string,
    { tokenOut: bigint; tokenIn: bigint; wethIn: bigint; wethOut: bigint }
  >()
  const legFor = (addr: string) => {
    let l = legs.get(addr)
    if (!l) {
      l = { tokenOut: 0n, tokenIn: 0n, wethIn: 0n, wethOut: 0n }
      legs.set(addr, l)
    }
    return l
  }
  let tokenOut = 0n // curve -> someone (buy leg)
  let tokenIn = 0n // someone -> curve (sell leg)
  let wethIn = 0n // someone -> curve (buy payment)
  let wethOut = 0n // curve -> someone (sell payout)
  for (const log of receiptLogs) {
    const addressLower = lower(log.address)
    if (addressLower !== tokenLower && addressLower !== wethLower) continue
    let decoded: { args: { from: Address; to: Address; value: bigint } }
    try {
      decoded = decodeEventLog({
        abi: [transferEvent],
        topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
        data: log.data,
      }) as typeof decoded
    } catch {
      continue
    }
    const from = lower(decoded.args.from)
    const to = lower(decoded.args.to)
    const value = decoded.args.value
    // Zero-address legs are mints/burns, not trades: the launch tx mints
    // the full supply to the curve (zero -> curve), which must not count
    // as a sell leg, or the atomic first buy in the same tx is skipped
    // as "both directions". Same guard on the WETH side.
    if (addressLower === tokenLower) {
      if (from === curveLower && to !== ZERO_ADDRESS) {
        tokenOut += value
        legFor(to).tokenOut += value
      }
      if (to === curveLower && from !== ZERO_ADDRESS) {
        tokenIn += value
        legFor(from).tokenIn += value
      }
    } else {
      if (to === curveLower && from !== ZERO_ADDRESS) {
        wethIn += value
        legFor(from).wethIn += value
      }
      if (from === curveLower && to !== ZERO_ADDRESS) {
        wethOut += value
        legFor(to).wethOut += value
      }
    }
  }
  // Counterparty-matched trades first (excludes the fee leg).
  let buyWeth = 0n
  let buyTokens = 0n
  let sellWeth = 0n
  let sellTokens = 0n
  for (const l of legs.values()) {
    if (l.tokenOut > 0n && l.wethIn > 0n) {
      buyWeth += l.wethIn
      buyTokens += l.tokenOut
    }
    if (l.tokenIn > 0n && l.wethOut > 0n) {
      sellWeth += l.wethOut
      sellTokens += l.tokenIn
    }
  }
  const matchedBuy =
    buyWeth > 0n && buyTokens > 0n
      ? { side: 'buy' as const, wethAmount: buyWeth, tokenAmount: buyTokens }
      : null
  const matchedSell =
    sellWeth > 0n && sellTokens > 0n
      ? { side: 'sell' as const, wethAmount: sellWeth, tokenAmount: sellTokens }
      : null
  // Both directions in one tx (e.g. a migration) is ambiguous — skip it.
  if (matchedBuy && matchedSell) return null
  if (matchedBuy) return matchedBuy
  if (matchedSell) return matchedSell
  // No counterparty pair (e.g. the atomic first buy via the executor):
  // fall back to the totals.
  const isBuy = tokenOut > 0n && wethIn > 0n
  const isSell = tokenIn > 0n && wethOut > 0n
  if (isBuy === isSell) return null
  if (isBuy) return { side: 'buy', wethAmount: wethIn, tokenAmount: tokenOut }
  return { side: 'sell', wethAmount: wethOut, tokenAmount: tokenIn }
}

/** Run async jobs in small parallel batches, keeping results in order. */
async function mapBatched<T, R>(
  items: readonly T[],
  batchSize: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize)
    out.push(...(await Promise.all(batch.map(fn))))
  }
  return out
}

export async function fetchTokenTradeStats(
  token: `0x${string}`,
  curve: `0x${string}`,
  decimals: number,
  opts?: {
    launchBlock?: bigint
    maxBlocks?: bigint
    migrationQuoteThreshold?: bigint
  },
): Promise<TokenTradeStats> {
  const client: PublicClient = getPublicClient()
  const maxBlocks = opts?.maxBlocks ?? DEFAULT_MAX_BLOCKS
  const latest = await client.getBlockNumber()
  // With a known launch block, scan the whole life of the token up to
  // latest: capping the window at launchBlock + maxBlocks silently drops
  // the newest trades of any token launched more than maxBlocks ago
  // (e.g. GVR, launched 103,944 blocks before latest at the time of the
  // fix). Without a launch block, scan the most recent maxBlocks window
  // instead of [START_BLOCK, START_BLOCK + maxBlocks), which never
  // contains a recent launch and returns an empty history.
  const fromBlock =
    opts?.launchBlock ??
    (latest - maxBlocks + 1n > START_BLOCK
      ? latest - maxBlocks + 1n
      : START_BLOCK)
  const scanEnd = latest

  // 1. Scan token Transfer logs in <= 9,000-block windows.
  type TokenLog = {
    args: { from: Address; to: Address; value: bigint }
    blockNumber: bigint
    transactionHash: Hex
  }
  const tokenLogs: TokenLog[] = []
  if (scanEnd >= fromBlock) {
    for (let from = fromBlock; from <= scanEnd; from += LOG_CHUNK) {
      const to = from + LOG_CHUNK - 1n > scanEnd ? scanEnd : from + LOG_CHUNK - 1n
      const part = (await client.getLogs({
        address: token as Address,
        event: transferEvent,
        fromBlock: from,
        toBlock: to,
      })) as unknown as TokenLog[]
      tokenLogs.push(...part)
    }
  }

  // 2. Holders: distinct addresses with net token balance > 0,
  //    excluding the zero address and the curve address.
  const curveLower = lower(curve)
  const balances = new Map<string, bigint>()
  for (const log of tokenLogs) {
    const from = lower(log.args.from)
    const to = lower(log.args.to)
    const value = log.args.value
    balances.set(from, (balances.get(from) ?? 0n) - value)
    balances.set(to, (balances.get(to) ?? 0n) + value)
  }
  let holders = 0
  for (const [address, balance] of balances) {
    if (balance > 0n && address !== ZERO_ADDRESS && address !== curveLower) {
      holders++
    }
  }

  // 3. Distinct trade txs, newest first, capped at MAX_TRADE_TXS.
  const txBlock = new Map<string, bigint>()
  for (const log of tokenLogs) {
    const prev = txBlock.get(log.transactionHash)
    if (prev === undefined || log.blockNumber > prev) {
      txBlock.set(log.transactionHash, log.blockNumber)
    }
  }
  const newestTxHashes = [...txBlock.entries()]
    .sort((a, b) => (a[1] > b[1] ? -1 : a[1] < b[1] ? 1 : 0))
    .slice(0, MAX_TRADE_TXS)
    .map(([hash]) => hash)

  // 4. Parse each tx's receipt for its WETH + token legs.
  const parsed = await mapBatched(newestTxHashes, 10, async (hash) => {
    try {
      const receipt = await client.getTransactionReceipt({
        hash: hash as Hex,
      })
      const trade = parseReceiptTrade(receipt.logs, token as Address, curve as Address)
      if (!trade) return null
      const price =
        Number(formatUnits(trade.wethAmount, 18)) /
        Number(formatUnits(trade.tokenAmount, decimals))
      if (!Number.isFinite(price) || price <= 0) return null
      return {
        blockNumber: receipt.blockNumber,
        timestamp: 0,
        price,
        side: trade.side,
        wethAmount: trade.wethAmount,
        tokenAmount: trade.tokenAmount,
        txHash: hash as `0x${string}`,
      } satisfies TradePoint
    } catch {
      return null
    }
  })
  const points: TradePoint[] = parsed.filter(
    (p): p is TradePoint => p !== null,
  )

  // 5. Timestamps: one getBlock per distinct block that has trades.
  const distinctBlocks = [...new Set(points.map((p) => p.blockNumber))]
  const blockTimes = new Map<bigint, number>()
  await mapBatched(distinctBlocks, 10, async (blockNumber) => {
    try {
      const block = await client.getBlock({ blockNumber })
      blockTimes.set(blockNumber, Number(block.timestamp))
    } catch {
      // Timestamp stays unknown (0) for this block.
    }
  })
  for (const point of points) {
    point.timestamp = blockTimes.get(point.blockNumber) ?? 0
  }
  // Ascending by block for the chart / stats.
  points.sort((a, b) => (a.blockNumber < b.blockNumber ? -1 : 1))

  // 6. Volumes + 24h change (reference time = now; unknown timestamps
  //    count toward the total only, never toward the 24h window).
  const nowSeconds = Math.floor(Date.now() / 1000)
  const cutoff24h = nowSeconds - DAY_SECONDS
  let volumeWeth24h = 0n
  let volumeWethTotal = 0n
  for (const point of points) {
    volumeWethTotal += point.wethAmount
    if (point.timestamp > 0 && point.timestamp >= cutoff24h) {
      volumeWeth24h += point.wethAmount
    }
  }
  let change24hPct: number | null = null
  let changeBasis: TokenTradeStats['changeBasis'] = null
  const last = points.length > 0 ? points[points.length - 1] : null
  if (last && last.timestamp > 0 && last.price > 0) {
    const referenceCutoff = last.timestamp - DAY_SECONDS
    let older: TradePoint | null = null
    for (const point of points) {
      if (point.timestamp > 0 && point.timestamp <= referenceCutoff) {
        older = point
      }
    }
    if (older && older.price > 0) {
      change24hPct = ((last.price - older.price) / older.price) * 100
      changeBasis = '24h'
    } else if (points.length >= 2 && points[0].price > 0) {
      // Every trade is younger than 24h (the normal case for a fresh
      // testnet token): measure against the first trade and say so,
      // instead of a bare "—" that looks like missing data.
      change24hPct =
        ((last.price - points[0].price) / points[0].price) * 100
      changeBasis = 'since-first-trade'
    }
  }

  // 7. Spot price + graduation progress from the live pool.
  //
  // Spot price is the sqrtPrice marginal price (see priceScaledFromSqrt
  // in ammora.ts) — the reserve ratio is an average, not a price, and
  // disagreed with every trade (IQ 6.79e-10 vs trades at 2.44–2.53e-9).
  // A graduated curve's sqrtPrice is frozen at migration, so graduated
  // tokens use the last trade's price instead (same fallback the chart
  // header already used).
  let spotPrice: number | null = null
  let progressPct: number | null = null
  try {
    const pool = await getPoolPricing(curve as Address, client)
    const threshold = opts?.migrationQuoteThreshold ?? pool.migrationQuoteThreshold
    if (pool.status === 3) {
      // Graduated: the threshold was reached by definition, and the
      // curve holds no reserves (quoteReserve is 0, so a ratio would
      // read "0 / threshold" and look like nothing was ever raised).
      progressPct = 100
    } else if (threshold !== undefined && threshold !== null && threshold > 0n) {
      const pct =
        (Number(formatUnits(pool.quoteReserve, 18)) /
          Number(formatUnits(threshold, 18))) *
        100
      progressPct = Number.isFinite(pct) ? pct : null
    }
    if (pool.status !== 3 && pool.sqrtPrice !== null && pool.sqrtPrice > 0n) {
      const scaled = priceScaledFromSqrt(pool.sqrtPrice, decimals)
      const spot = Number(formatUnits(scaled, 18))
      spotPrice = Number.isFinite(spot) && spot > 0 ? spot : null
    }
  } catch {
    // Pool unreadable — spot price and progress fall through to the
    // last-trade fallback below.
  }

  // No live marginal price (graduated, or the sqrtPrice read failed):
  // fall back to the last trade's price, the most recent known price.
  if (spotPrice === null && points.length > 0) {
    spotPrice = points[points.length - 1].price
  }

  return {
    points,
    spotPrice,
    change24hPct,
    changeBasis,
    volumeWeth24h,
    volumeWethTotal,
    holders,
    txCount: points.length,
    progressPct,
  }
}

/**
 * The most recent trade's price for one token, or null when there is
 * no parseable trade. Lightweight version of fetchTokenTradeStats for
 * graduated Explorer cards, which have no live price (reserves are 0)
 * and need the last trade price instead of "—".
 */
export async function fetchLastTradePrice(
  token: `0x${string}`,
  curve: `0x${string}`,
  decimals: number,
  launchBlock?: bigint,
): Promise<number | null> {
  const client: PublicClient = getPublicClient()
  const maxBlocks = DEFAULT_MAX_BLOCKS
  const latest = await client.getBlockNumber()
  const fromBlock =
    launchBlock ??
    (latest - maxBlocks + 1n > START_BLOCK
      ? latest - maxBlocks + 1n
      : START_BLOCK)
  if (latest < fromBlock) return null
  type TokenLog = {
    args: { from: Address; to: Address; value: bigint }
    blockNumber: bigint
    transactionHash: Hex
  }
  const tokenLogs: TokenLog[] = []
  for (let from = fromBlock; from <= latest; from += LOG_CHUNK) {
    const to = from + LOG_CHUNK - 1n > latest ? latest : from + LOG_CHUNK - 1n
    const part = (await client.getLogs({
      address: token as Address,
      event: transferEvent,
      fromBlock: from,
      toBlock: to,
    })) as unknown as TokenLog[]
    tokenLogs.push(...part)
  }
  const txBlock = new Map<string, bigint>()
  for (const log of tokenLogs) {
    const prev = txBlock.get(log.transactionHash)
    if (prev === undefined || log.blockNumber > prev) {
      txBlock.set(log.transactionHash, log.blockNumber)
    }
  }
  const newest = [...txBlock.entries()]
    .sort((a, b) => (a[1] > b[1] ? -1 : a[1] < b[1] ? 1 : 0))
    .map(([hash]) => hash)
  // Walk newest-first until one parses as a trade (the newest tx may be
  // a migration or a plain transfer).
  for (const hash of newest.slice(0, 10)) {
    try {
      const receipt = await client.getTransactionReceipt({ hash: hash as Hex })
      const trade = parseReceiptTrade(receipt.logs, token as Address, curve as Address)
      if (!trade) continue
      const price =
        Number(formatUnits(trade.wethAmount, 18)) /
        Number(formatUnits(trade.tokenAmount, decimals))
      if (Number.isFinite(price) && price > 0) return price
    } catch {
      continue
    }
  }
  return null
}

export function useTokenTradeStats(
  token: `0x${string}` | null,
  curve: `0x${string}` | null,
  decimals: number,
  opts?: {
    launchBlock?: bigint
    maxBlocks?: bigint
    migrationQuoteThreshold?: bigint
    /** Bump to re-fetch (e.g. after a trade settles — the GIWA RPC
     *  serves stale reads for several blocks after a receipt, so the
     *  Trade tab re-fetches chart/stats/trades once the settle poll
     *  says the network has caught up). */
    refreshKey?: number
  },
): { stats: TokenTradeStats | null; loading: boolean; error: string } {
  const [stats, setStats] = useState<TokenTradeStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const launchBlock = opts?.launchBlock
  const maxBlocks = opts?.maxBlocks
  const migrationQuoteThreshold = opts?.migrationQuoteThreshold

  useEffect(() => {
    if (!token || !curve) {
      setStats(null)
      setLoading(false)
      setError('')
      return
    }
    let cancelled = false
    setLoading(true)
    setError('')
    void fetchTokenTradeStats(token, curve, decimals, {
      launchBlock,
      maxBlocks,
      migrationQuoteThreshold,
    })
      .then((result) => {
        if (!cancelled) setStats(result)
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setStats(null)
          setError(
            e instanceof Error ? e.message : 'Failed to load trade history.',
          )
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // Stringify bigints for stable deps (bigint identity is fine too, but
    // opts is a fresh object each render, so depend on the primitives).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    token,
    curve,
    decimals,
    launchBlock?.toString(),
    maxBlocks?.toString(),
    migrationQuoteThreshold?.toString(),
    opts?.refreshKey,
  ])

  return { stats, loading, error }
}
