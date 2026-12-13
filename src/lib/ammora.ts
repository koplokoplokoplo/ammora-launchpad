/**
 * Giverun Launchpad — Ammora SDK helpers (GIWA Sepolia, chain 91342).
 *
 * All addresses come from the SDK's built-in deployment catalog
 * (giwaSepoliaAutoRouteDeployment, slot v4-auto-route-20260917) — nothing
 * is hardcoded except the RPC/explorer URLs and the quarantined Config 6.
 *
 * Key facts (verified against SDK 0.3.9 + the live deployment):
 * - Launch = planExistingConfigAtomicFirstBuy via AmmoraPortableLifecyclePlanner.
 * - The atomic first buy settles in WETH, never native ETH. Native ETH pays
 *   gas + the pool creation fee only. The planner never wraps automatically.
 * - Trading that works today is WETH / erc20 via AmmoraSwapClient (model dbc).
 *   The native-ETH route is registry-blocked for this factory.
 * - Config 6 is quarantined (can sell all base inventory yet fail migration).
 *   Never use it. Qualified configs: enabled AND migrationBaseThreshold == 0
 *   AND id != 6 AND quoteToken == WETH.
 */
import {
  AmmoraPortableLifecyclePlanner,
  AmmoraSwapClient,
  AmmoraV4LaunchCurveClient,
  ammoraLaunchConfigRegistryV4Abi,
  ammoraLaunchFactoryV4Abi,
  ammoraLaunchPoolV4Abi,
  giwaSepoliaAtomicLaunchDeployment,
  giwaSepoliaAtomicLaunchTargets,
  giwaSepoliaAutoRouteDeployment,
  giwaSepoliaAutoRoutePoolProfiles,
  verifyAmmoraPortableDeploymentAtBlock,
} from '@ammora-protocol/sdk'
import type { Address, Hex, PublicClient, WalletClient } from 'viem'
import {
  createPublicClient,
  defineChain,
  erc20Abi,
  fallback,
  formatEther,
  http,
  parseAbiItem,
  parseEventLogs,
} from 'viem'

export const CHAIN_ID = 91342
export const DEPLOYMENT = giwaSepoliaAutoRouteDeployment
export const FACTORY = DEPLOYMENT.contracts.launch.factory as Address
export const REGISTRY = DEPLOYMENT.contracts.launch.configRegistry as Address
export const WETH = DEPLOYMENT.contracts.tokens.wrappedNative as Address
export const EXPLORER = 'https://sepolia-explorer.giwa.io'
export const START_BLOCK = DEPLOYMENT.startBlock as bigint
export const QUARANTINED_CONFIG_ID = 6n
/** Core addresses the V4 curve client needs for provenance checks. */
export const CORE = {
  launchFactory:
    giwaSepoliaAtomicLaunchDeployment.contracts.launchFactory as Address,
  feePolicy: giwaSepoliaAtomicLaunchDeployment.contracts.feePolicy as Address,
}

export const giwaSepolia = defineChain({
  id: CHAIN_ID,
  name: 'GIWA Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: {
      http: [
        'https://sepolia-rpc-flashblocks.giwa.io',
        'https://sepolia-rpc.giwa.io',
      ],
    },
  },
  blockExplorers: {
    default: { name: 'GIWA Explorer', url: EXPLORER },
  },
  contracts: {
    multicall3: {
      address: '0xcA11bde05977b3631167028862bE2a173976CA11',
    },
  },
  testnet: true,
})

let publicClientSingleton: PublicClient | null = null
export function getPublicClient(): PublicClient {
  if (!publicClientSingleton) {
    publicClientSingleton = createPublicClient({
      chain: giwaSepolia,
      transport: fallback(
        [
          http('https://sepolia-rpc-flashblocks.giwa.io', {
            timeout: 60_000,
            retryCount: 3,
            retryDelay: 1200,
          }),
          http('https://sepolia-rpc.giwa.io', {
            timeout: 60_000,
            retryCount: 3,
            retryDelay: 1200,
          }),
        ],
        { rank: true },
      ),
    })
  }
  return publicClientSingleton
}

let swapClientSingleton: AmmoraSwapClient | null = null
export async function getSwapClient(): Promise<AmmoraSwapClient> {
  if (!swapClientSingleton) {
    swapClientSingleton = await AmmoraSwapClient.create(getPublicClient(), {
      deploymentCatalog: { [CHAIN_ID]: DEPLOYMENT },
      factoryProfiles: giwaSepoliaAutoRoutePoolProfiles,
    })
  }
  return swapClientSingleton
}

export function explorerTx(hash: string): string {
  return `${EXPLORER}/tx/${hash}`
}
export function explorerAddress(address: string): string {
  return `${EXPLORER}/address/${address}`
}

export function formatWeth(raw: bigint): string {
  return formatEther(raw)
}

/* ------------------------------------------------------------------ */
/* Configs                                                             */
/* ------------------------------------------------------------------ */

export interface QualifiedConfig {
  id: bigint
  hash: Hex
  totalSupply: bigint
  tokenDecimals: number
  poolCreationFee: bigint
  migrationQuoteThreshold: bigint
}

export async function listQualifiedConfigs(
  client: PublicClient = getPublicClient(),
  onProgress?: (scanned: number, total: number) => void,
): Promise<QualifiedConfig[]> {
  const nextId = (await client.readContract({
    address: REGISTRY,
    abi: ammoraLaunchConfigRegistryV4Abi,
    functionName: 'nextConfigId',
  })) as bigint

  const ids: bigint[] = []
  for (let i = 1n; i < nextId; i++) ids.push(i)

  const qualified: QualifiedConfig[] = []
  // One multicall per batch of 30 ids (90 reads) — the old batch of 8
  // needed ~23 sequential round trips for 180 configs, which is why
  // "Loading launch configs…" took 10+ seconds. Batches run 3 at a
  // time: full parallelism timed out this RPC in the past.
  const BATCH_IDS = 30
  const CONCURRENCY = 3
  let scanned = 0
  for (let start = 0; start < ids.length; start += BATCH_IDS * CONCURRENCY) {
    const groups: bigint[][] = []
    for (let g = start; g < Math.min(start + BATCH_IDS * CONCURRENCY, ids.length); g += BATCH_IDS) {
      groups.push(ids.slice(g, g + BATCH_IDS))
    }
    const groupResults = await Promise.all(
      groups.map(async (batch) => {
        const results = (await client.multicall({
          contracts: batch.flatMap((id) => [
            {
              address: REGISTRY,
              abi: ammoraLaunchConfigRegistryV4Abi,
              functionName: 'enabled',
              args: [id],
            },
            {
              address: REGISTRY,
              abi: ammoraLaunchConfigRegistryV4Abi,
              functionName: 'configHash',
              args: [id],
            },
            {
              address: REGISTRY,
              abi: ammoraLaunchConfigRegistryV4Abi,
              functionName: 'get',
              args: [id],
            },
          ]),
        })) as Array<{ status: 'success' | 'failure'; result?: unknown }>
        return { batch, results }
      }),
    )
    for (const { batch, results } of groupResults) {
      for (let j = 0; j < batch.length; j++) {
        const id = batch[j]
        const enabled = results[j * 3]
        const hash = results[j * 3 + 1]
        const cfg = results[j * 3 + 2]
        if (
          enabled.status !== 'success' ||
          hash.status !== 'success' ||
          cfg.status !== 'success' ||
          enabled.result !== true
        ) {
          continue
        }
        const c = cfg.result as {
          quoteToken: Address
          poolCreationFee: bigint
          totalSupply: bigint
          tokenDecimals: number
          migrationQuoteThreshold: bigint
          migrationBaseThreshold: bigint
        }
        if (id === QUARANTINED_CONFIG_ID) continue
        if (c.migrationBaseThreshold !== 0n) continue
        if (c.quoteToken.toLowerCase() !== WETH.toLowerCase()) continue
        qualified.push({
          id,
          hash: hash.result as Hex,
          totalSupply: c.totalSupply,
          tokenDecimals: c.tokenDecimals,
          poolCreationFee: c.poolCreationFee,
          migrationQuoteThreshold: c.migrationQuoteThreshold,
        })
      }
    }
    scanned += groups.flat().length
    onProgress?.(scanned, ids.length)
  }
  return qualified.sort((a, b) => (a.id < b.id ? -1 : 1))
}

/** Pick the qualified config for a launch.
 *  Prefer configs whose migration threshold is at least 10x the first buy
 *  (so the token does not graduate on the first trade — Config 78's 0.0005
 *  WETH threshold graduated the GVR token within minutes), then the total
 *  supply closest to the requested supply on a log10 scale; ties break
 *  toward the highest threshold, then the lowest id. Defaults to the
 *  highest-threshold config when no supply is requested. */
export function pickConfig(
  qualified: QualifiedConfig[],
  requestedSupply?: bigint,
  firstBuyRaw?: bigint,
): QualifiedConfig | null {
  if (qualified.length === 0) return null
  const minThreshold = (firstBuyRaw ?? 0n) * 10n
  const roomy = qualified.filter(
    (c) => c.migrationQuoteThreshold >= minThreshold,
  )
  const pool = roomy.length > 0 ? roomy : qualified
  if (!requestedSupply) {
    return [...pool].sort(
      (a, b) =>
        Number(b.migrationQuoteThreshold - a.migrationQuoteThreshold) ||
        Number(a.id - b.id),
    )[0]
  }
  const target = Math.log10(Number(requestedSupply))
  let best = pool[0]
  let bestDist = Math.abs(Math.log10(Number(best.totalSupply)) - target)
  for (const c of pool) {
    const d = Math.abs(Math.log10(Number(c.totalSupply)) - target)
    if (
      d < bestDist ||
      (d === bestDist &&
        c.migrationQuoteThreshold > best.migrationQuoteThreshold)
    ) {
      best = c
      bestDist = d
    }
  }
  return best
}

/* ------------------------------------------------------------------ */
/* Balances + WETH wrap                                               */
/* ------------------------------------------------------------------ */

export async function getEthBalance(
  account: Address,
  client: PublicClient = getPublicClient(),
  /** Pin the read at this block when given (see pollUntil): the GIWA
   *  RPC can serve eth_call state several blocks behind `latest`
   *  right after a receipt, so a pinned read is the only way to ask
   *  for the post-tx state directly. Throws when the node cannot
   *  serve that block yet — callers fall back to `latest`. */
  blockNumber?: bigint,
): Promise<bigint> {
  return client.getBalance({ address: account, blockNumber })
}

export async function getWethBalance(
  account: Address,
  client: PublicClient = getPublicClient(),
  /** See getEthBalance — pin at the receipt block when possible. */
  blockNumber?: bigint,
): Promise<bigint> {
  return (await client.readContract({
    address: WETH,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [account],
    blockNumber,
  })) as bigint
}

/** WETH deposit() calldata — wraps native ETH into WETH. */
export function wrapEthTx(amountWei: bigint): {
  to: Address
  data: Hex
  value: bigint
} {
  return { to: WETH, data: '0xd0e30db0', value: amountWei }
}

/* ------------------------------------------------------------------ */
/* Launch                                                              */
/* ------------------------------------------------------------------ */

export interface LaunchParams {
  account: Address
  config: QualifiedConfig
  name: string
  symbol: string
  description: string
  firstBuyWethRaw: bigint
}

export type LaunchPlan = Awaited<
  ReturnType<
    AmmoraPortableLifecyclePlanner['planExistingConfigAtomicFirstBuy']
  >
>

export async function planLaunch(
  params: LaunchParams,
  client: PublicClient = getPublicClient(),
): Promise<LaunchPlan> {
  const block = await client.getBlock()
  const context = await verifyAmmoraPortableDeploymentAtBlock(
    client,
    giwaSepoliaAtomicLaunchDeployment,
    block.number,
  )
  const planner = new AmmoraPortableLifecyclePlanner(
    context,
    giwaSepoliaAtomicLaunchTargets,
  )
  const metadataURI = `data:application/json,${encodeURIComponent(
    JSON.stringify({
      name: params.name,
      symbol: params.symbol,
      description: params.description,
    }),
  )}`
  let maxFee: bigint
  try {
    const fees = await client.estimateFeesPerGas()
    maxFee = fees.maxFeePerGas ?? (block.baseFeePerGas ?? 1_000_000_000n) * 3n
  } catch {
    maxFee = (block.baseFeePerGas ?? 1_000_000_000n) * 3n
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800)
  return planner.planExistingConfigAtomicFirstBuy({
    account: params.account,
    configId: params.config.id,
    expectedConfigHash: params.config.hash,
    launch: {
      name: params.name,
      symbol: params.symbol,
      metadataURI,
      creatorMetadataURI: '',
      tokenDecimals: params.config.tokenDecimals,
    },
    firstBuys: [
      {
        includedQuoteAmountRaw: params.firstBuyWethRaw,
        minimumBaseAmountOutRaw: 1n,
        allowPartialFill: false,
        recipient: params.account,
      },
    ],
    deadline,
    gas: { maxFeePerGasNativeRaw: maxFee, safetyMarginBps: 2000n },
  })
}

async function sendPlanTransaction(
  walletClient: WalletClient,
  account: Address,
  tx: { to: Address; data: Hex; value?: bigint },
  estimatedGasUnits?: bigint,
): Promise<Hex> {
  const hash = await walletClient.sendTransaction({
    account,
    chain: giwaSepolia,
    to: tx.to,
    data: tx.data,
    value: tx.value ?? 0n,
    gas: estimatedGasUnits
      ? (estimatedGasUnits * 130n) / 100n
      : undefined,
  })
  return hash
}

export interface LaunchResult {
  token: Address
  curve: Address
  configId: bigint
  launchTxHash: Hex
  approvalTxHash?: Hex
}

/** Full launch flow: plan -> WETH approval if required (then re-plan) ->
 *  atomic create+first-buy tx. Returns the launched token + curve. */
export async function executeLaunch(
  walletClient: WalletClient,
  params: LaunchParams,
  onStep?: (step: string) => void,
): Promise<LaunchResult> {
  const client = getPublicClient()
  onStep?.('Planning the launch…')
  let plan = await planLaunch(params, client)
  let approvalTxHash: Hex | undefined
  if (plan.status === 'APPROVAL_REQUIRED') {
    onStep?.('Approving WETH for the first-buy executor…')
    approvalTxHash = await sendPlanTransaction(
      walletClient,
      params.account,
      plan.transaction,
      plan.estimatedGasUnits,
    )
    await client.waitForTransactionReceipt({ hash: approvalTxHash })
    // The approval is on-chain, but RPC backends can serve stale allowance
    // reads right after the receipt. Poll until it is visible, otherwise the
    // re-plan below would wrongly demand another approval.
    const executor = giwaSepoliaAtomicLaunchTargets.firstBuyExecutor as Address
    const needed = plan.totalQuoteAmountRaw
    for (let i = 0; i < 15; i++) {
      const allowance = (await client.readContract({
        address: WETH,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [params.account, executor],
      })) as bigint
      if (allowance >= needed) break
      await new Promise((r) => setTimeout(r, 2000))
    }
    onStep?.('Approval confirmed — re-planning the launch…')
    plan = await planLaunch(params, client)
    if (plan.status !== 'READY') {
      throw new Error(
        `Launch plan is still not ready after approval (status: ${plan.status})`,
      )
    }
  }
  // After the approval branch, TS narrows `plan` to READY; cast back to the
  // union so the runtime re-check below still type-checks.
  const finalPlan = plan as LaunchPlan
  if (finalPlan.status !== 'READY') {
    throw new Error(
      `Unexpected launch plan status: ${finalPlan.status}`,
    )
  }
  onStep?.('Sending the launch transaction…')
  const launchTxHash = await sendPlanTransaction(
    walletClient,
    params.account,
    finalPlan.transaction,
    finalPlan.estimatedGasUnits,
  )
  const receipt = await client.waitForTransactionReceipt({ hash: launchTxHash })
  // The planner's predicted token address is NOT reliable (it predicted a
  // wrong token for the GVR launch). Resolve the real token + curve from the
  // receipt's LaunchCreated event; fall back to the prediction if parsing
  // fails.
  let token = finalPlan.predictedToken
  let curve = finalPlan.predictedCurve
  try {
    const events = parseEventLogs({
      abi: ammoraLaunchFactoryV4Abi,
      logs: receipt.logs,
    })
    const created = events.find((e) => e.eventName === 'LaunchCreated')
    if (created) {
      token = created.args.token as Address
      curve = created.args.curve as Address
    }
  } catch {
    // Keep the predicted addresses.
  }
  return {
    token,
    curve,
    configId: params.config.id,
    launchTxHash,
    approvalTxHash,
  }
}

/* ------------------------------------------------------------------ */
/* Explorer — live LaunchCreated scan                                  */
/* ------------------------------------------------------------------ */

const launchCreatedEvent = parseAbiItem(
  'event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)',
)

export interface LaunchInfo {
  token: Address
  curve: Address
  creator: Address
  configId: bigint
  blockNumber: bigint
  txHash: Hex
  name: string
  symbol: string
  decimals: number
  status: number // 1 = Active, 2 = ReadyToMigrate, 3 = Migrated/Graduated
  baseReserve: bigint
  quoteReserve: bigint
  quoteToken: Address
  /** Pool sqrtPrice (Q64 fixed point). The marginal spot price — see
   *  priceScaledFromSqrt. Null when unreadable. For graduated curves
   *  the value is frozen at migration and must NOT be used as the
   *  price; use the last trade price instead. */
  sqrtPrice: bigint | null
  /** Migration quote threshold read from the pool itself (ground truth
   *  for this launch — the registry's qualified-config list misses
   *  configs whose migrationBaseThreshold != 0, e.g. #174). Null when
   *  unreadable. */
  migrationQuoteThreshold: bigint | null
  // Populated by the multicall fast path in fetchLaunches (null =
  // unreadable). Undefined on the slow fallback path — the Explorer
  // then reads it itself.
  totalSupply?: bigint | null
}

/**
 * Marginal spot price in WETH per token, scaled by 1e18 (bigint-safe).
 *
 * The pool is a concentrated sqrt-price curve, NOT a constant-product
 * AMM: quoteReserve/baseReserve is the *average* price across the
 * whole curve, which sits far below the marginal price (IQ: 6.79e-10
 * vs ~2.46e-9 from trades; Yas: 3.29e-18 vs ~1.0e-9). Displaying the
 * reserve ratio as "the price" made the header disagree with the
 * chart, and made market cap (≈ quoteReserve when base ≈ supply)
 * plunge whenever a sell drained WETH from the curve.
 *
 * price = (sqrtPrice / 2^64)^2 * 10^(decimals - 18), so scaled by 1e18:
 *   priceScaled = sqrtPrice^2 * 10^decimals / 2^128
 * Verified on-chain: IQ 2.457e-9 (last trades 2.44–2.53e-9),
 * Yas 1.000e-9 (last trades 0.99–1.01e-9).
 */
export function priceScaledFromSqrt(
  sqrtPrice: bigint,
  decimals: number,
): bigint {
  return (sqrtPrice * sqrtPrice * 10n ** BigInt(decimals)) / 2n ** 128n
}

/** Spot price for a launch: sqrtPrice marginal price when available.
 *  Returns null for graduated curves (frozen sqrtPrice) and when the
 *  pool holds no price — callers fall back to the last trade price. */
export function launchPriceScaled(l: LaunchInfo): bigint | null {
  if (l.status === 3) return null
  if (l.sqrtPrice === null || l.sqrtPrice === 0n) return null
  return priceScaledFromSqrt(l.sqrtPrice, l.decimals)
}

function parseMetadataURI(
  uri: string,
): { name?: string; symbol?: string } | null {
  try {
    if (uri.startsWith('data:application/json,')) {
      return JSON.parse(
        decodeURIComponent(uri.slice('data:application/json,'.length)),
      )
    }
  } catch {
    return null
  }
  return null
}

export async function fetchLaunches(
  limit = 12,
  opts: { beforeBlock?: bigint; exclude?: Set<string> } = {},
  client: PublicClient = getPublicClient(),
): Promise<{ launches: LaunchInfo[]; resumeFrom: bigint | null }> {
  const latest = await client.getBlockNumber()
  // Scan backwards in 9,999-block chunks (RPC caps eth_getLogs at 10,000).
  // Accumulate across chunks until `limit` launches are found (or the
  // deployment start is reached). An earlier version stopped at the
  // first chunk containing ANY log, so older launches silently vanished
  // from Explore (and from the hero) as soon as the newest 10k-block
  // window slid past them — IQ / MGT / CPT disappeared from the site
  // overnight for exactly this reason (verified live 2026-12-10 03:00
  // WIB: 4 launches shown, 0 graduated, IQ/MGT/CPT unsearchable).
  //
  // Paging: `beforeBlock` resumes the scan at (and including) the given
  // block, and `exclude` skips tokens already loaded, so a "Load more"
  // button can walk the whole factory history instead of the newest
  // page going stale. `resumeFrom` is the block to resume from, or null
  // when the deployment start was reached (no more pages). The resume
  // block is inclusive: a launch sharing that block with the page's
  // oldest launch is re-scanned, but the exclude set keeps it from
  // being added twice.
  const exclude = opts.exclude ?? new Set<string>()
  let fromBlock = opts.beforeBlock ?? latest
  let logs: {
    args: {
      token?: Address
      curve?: Address
      creator?: Address
      configId?: bigint
      metadataURI?: string
    }
    blockNumber: bigint
    transactionHash: Hex
  }[] = []
  while (fromBlock > START_BLOCK && logs.length < limit) {
    const toBlock = fromBlock
    fromBlock =
      fromBlock - 9999n > START_BLOCK ? fromBlock - 9999n : START_BLOCK
    const chunk = (await client.getLogs({
      address: FACTORY,
      event: launchCreatedEvent,
      fromBlock,
      toBlock,
    })) as unknown as typeof logs
    for (const log of chunk) {
      const token = log.args.token?.toLowerCase()
      if (token && !exclude.has(token)) logs.push(log)
    }
  }
  // Chunks were scanned newest-first; restore chronological order so the
  // newest `limit` launches are taken below.
  logs = [...logs].sort((a, b) =>
    a.blockNumber < b.blockNumber ? -1 : a.blockNumber > b.blockNumber ? 1 : 0,
  )
  const newest = logs.slice(-limit).reverse()
  // Fast path: ONE multicall carries every read for every launch —
  // token name/symbol/decimals/totalSupply + curve status/baseReserve/
  // quoteReserve/quoteToken/sqrtPrice/migrationQuoteThreshold (10 reads
  // x 12 launches = 120 reads in a single eth_call, pinned at the
  // scan's latest block). sqrtPrice + the pool's own threshold are read
  // here because they are the ground truth per launch: the reserve
  // ratio is NOT the price (see priceScaledFromSqrt), and the
  // registry's qualified-config list misses configs with a base
  // threshold (e.g. #174, threshold 4.19 WETH).
  //
  // Why: the SDK's getState() fires 18 separate readContracts per
  // curve (plus a getBlockNumber), so per-launch enrichment is ~22 RPC
  // requests. At ~600ms GIWA RPC latency, sequential enrichment costs
  // ~12s for 12 launches; 12-way parallel times out the RPC, and
  // batches of 3 measured even slower (36s — the RPC queues concurrent
  // load). Multicall collapses the whole enrichment to one round trip.
  // If it fails, fall back to the slow sequential path so the Explorer
  // still loads.
  let infos: LaunchInfo[] | null = null
  try {
    infos = await fetchLaunchesMulticall(client, newest, latest)
  } catch {
    infos = null
  }
  if (!infos) {
    infos = []
    for (const log of newest) {
      const info = await enrichLaunchSequential(client, log)
      if (info) infos.push(info)
    }
  }
  // null = the scan reached the deployment start: there are no more pages.
  // Otherwise resume from the page's oldest launch block (inclusive).
  const resumeFrom =
    fromBlock <= START_BLOCK
      ? null
      : newest.length > 0
        ? newest[newest.length - 1].blockNumber
        : null
  return { launches: infos, resumeFrom }
}

type LaunchLog = {
  args: {
    token?: Address
    curve?: Address
    creator?: Address
    configId?: bigint
    metadataURI?: string
  }
  blockNumber: bigint
  transactionHash: Hex
}

/** One multicall for every launch's metadata + curve state + supply. */
async function fetchLaunchesMulticall(
  client: PublicClient,
  newest: LaunchLog[],
  latest: bigint,
): Promise<LaunchInfo[]> {
  const pairs = newest
    .map((log) => ({ log, token: log.args.token, curve: log.args.curve }))
    .filter(
      (p): p is { log: LaunchLog; token: Address; curve: Address } =>
        Boolean(p.token && p.curve),
    )
  if (pairs.length === 0) return []
  const contracts = pairs.flatMap(({ token, curve }) => [
    { address: token, abi: erc20Abi, functionName: 'name' },
    { address: token, abi: erc20Abi, functionName: 'symbol' },
    { address: token, abi: erc20Abi, functionName: 'decimals' },
    { address: token, abi: erc20Abi, functionName: 'totalSupply' },
    { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'status' },
    {
      address: curve,
      abi: ammoraLaunchPoolV4Abi,
      functionName: 'baseReserve',
    },
    {
      address: curve,
      abi: ammoraLaunchPoolV4Abi,
      functionName: 'quoteReserve',
    },
    {
      address: curve,
      abi: ammoraLaunchPoolV4Abi,
      functionName: 'quoteToken',
    },
    {
      address: curve,
      abi: ammoraLaunchPoolV4Abi,
      functionName: 'sqrtPrice',
    },
    {
      address: curve,
      abi: ammoraLaunchPoolV4Abi,
      functionName: 'migrationQuoteThreshold',
    },
  ])
  const results = (await client.multicall({
    contracts: contracts as never,
    blockNumber: latest,
    allowFailure: true,
  })) as { status: 'success' | 'failure'; result?: unknown }[]
  return pairs.map(({ log, token, curve }, i) => {
    const at = (k: number) => results[i * 10 + k]
    const ok = (k: number) =>
      at(k).status === 'success' ? at(k).result : undefined
    let name = (ok(0) as string | undefined) ?? ''
    let symbol = (ok(1) as string | undefined) ?? ''
    const decimals = (ok(2) as number | undefined) ?? 9
    if (name === '' && symbol === '') {
      const meta = log.args.metadataURI
        ? parseMetadataURI(log.args.metadataURI)
        : null
      name = meta?.name ?? ''
      symbol = meta?.symbol ?? ''
    }
    return {
      token,
      curve,
      creator: log.args.creator ?? '0x0000000000000000000000000000000000000000',
      configId: log.args.configId ?? 0n,
      blockNumber: log.blockNumber,
      txHash: log.transactionHash,
      name,
      symbol,
      decimals,
      status: (ok(4) as number | undefined) ?? 0,
      baseReserve: (ok(5) as bigint | undefined) ?? 0n,
      quoteReserve: (ok(6) as bigint | undefined) ?? 0n,
      quoteToken: (ok(7) as Address | undefined) ?? WETH,
      sqrtPrice: (ok(8) as bigint | undefined) ?? null,
      migrationQuoteThreshold:
        (ok(9) as bigint | undefined) ?? null,
      totalSupply: (ok(3) as bigint | undefined) ?? null,
    } satisfies LaunchInfo
  })
}

/**
 * Slow path: one launch at a time, same data as the multicall path.
 * Used only when the multicall itself fails.
 */
async function enrichLaunchSequential(
  client: PublicClient,
  log: LaunchLog,
): Promise<LaunchInfo | null> {
  const token = log.args.token
  const curve = log.args.curve
  if (!token || !curve) return null
  let name = ''
  let symbol = ''
  let decimals = 9
  try {
    const [n, s, d] = await Promise.all([
      client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'name',
      }),
      client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'symbol',
      }),
      client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'decimals',
      }),
    ])
    name = n as string
    symbol = s as string
    decimals = d as number
  } catch {
    const meta = log.args.metadataURI
      ? parseMetadataURI(log.args.metadataURI)
      : null
    name = meta?.name ?? ''
    symbol = meta?.symbol ?? ''
  }
  let status = 0
  let baseReserve = 0n
  let quoteReserve = 0n
  let quoteToken = WETH
  let sqrtPrice: bigint | null = null
  let migrationQuoteThreshold: bigint | null = null
  try {
    const alc = new AmmoraV4LaunchCurveClient(client, curve, CORE)
    const state = await alc.getState()
    status = state.status
    baseReserve = state.baseReserve
    quoteReserve = state.quoteReserve
    quoteToken = state.quoteToken
  } catch {
    // Curve unreadable — keep defaults, still list the token.
  }
  try {
    const [s, t] = await Promise.all([
      client.readContract({
        address: curve,
        abi: ammoraLaunchPoolV4Abi,
        functionName: 'sqrtPrice',
      }),
      client.readContract({
        address: curve,
        abi: ammoraLaunchPoolV4Abi,
        functionName: 'migrationQuoteThreshold',
      }),
    ])
    sqrtPrice = s as bigint
    migrationQuoteThreshold = t as bigint
  } catch {
    // Pricing/threshold stay null; the card shows reserves only.
  }
  return {
    token,
    curve,
    creator: log.args.creator ?? '0x0000000000000000000000000000000000000000',
    configId: log.args.configId ?? 0n,
    blockNumber: log.blockNumber,
    txHash: log.transactionHash,
    name,
    symbol,
    decimals,
    status,
    baseReserve,
    quoteReserve,
    quoteToken,
    sqrtPrice,
    migrationQuoteThreshold,
  }
}

/**
 * Pool pricing + graduation threshold for one curve, in a single
 * multicall. Used by the Trade tab's load-by-address path and by the
 * trade-history stats (spot price + progress need the same values the
 * Explorer already carries in LaunchInfo).
 */
export interface PoolPricing {
  status: number
  baseReserve: bigint
  quoteReserve: bigint
  sqrtPrice: bigint | null
  migrationQuoteThreshold: bigint | null
}

export async function getPoolPricing(
  curve: Address,
  client: PublicClient = getPublicClient(),
  /** Pin the multicall at this block when given (see getEthBalance). */
  blockNumber?: bigint,
): Promise<PoolPricing> {
  const results = (await client.multicall({
    contracts: [
      { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'status' },
      { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'baseReserve' },
      { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'quoteReserve' },
      { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'sqrtPrice' },
      {
        address: curve,
        abi: ammoraLaunchPoolV4Abi,
        functionName: 'migrationQuoteThreshold',
      },
    ],
    blockNumber,
    allowFailure: true,
  })) as { status: 'success' | 'failure'; result?: unknown }[]
  const ok = (k: number) =>
    results[k].status === 'success' ? results[k].result : undefined
  return {
    status: (ok(0) as number | undefined) ?? 0,
    baseReserve: (ok(1) as bigint | undefined) ?? 0n,
    quoteReserve: (ok(2) as bigint | undefined) ?? 0n,
    sqrtPrice: (ok(3) as bigint | undefined) ?? null,
    migrationQuoteThreshold: (ok(4) as bigint | undefined) ?? null,
  }
}

/**
 * Find the block a token was launched in, via the factory's LaunchCreated
 * logs, scanning backwards from latest. Recent launches are found in the
 * first chunk or two. Capped at 300 chunks (~3M blocks) so a token that
 * was never launched through this factory returns null instead of
 * scanning the whole chain. Needed by the Trade tab's load-by-address
 * path, which otherwise has no launch block and scans the wrong range.
 */
export async function findLaunchBlockForToken(
  token: Address,
): Promise<bigint | null> {
  const client = getPublicClient()
  const latest = await client.getBlockNumber()
  const tokenLower = token.toLowerCase()
  let fromBlock = latest
  let chunks = 0
  while (fromBlock > START_BLOCK && chunks < 300) {
    const toBlock = fromBlock
    fromBlock =
      fromBlock - 9999n > START_BLOCK ? fromBlock - 9999n : START_BLOCK
    chunks++
    const logs = (await client.getLogs({
      address: FACTORY,
      event: launchCreatedEvent,
      fromBlock,
      toBlock,
    })) as unknown as { args: { token?: Address }; blockNumber: bigint }[]
    const hit = logs.find(
      (l) => l.args.token?.toLowerCase() === tokenLower,
    )
    if (hit) return hit.blockNumber
  }
  return null
}

/**
 * Full LaunchInfo for one token, by address — the token detail view's
 * loader. Finds the launch block (same backwards scan as
 * findLaunchBlockForToken), re-reads that block's factory logs for the
 * token's own LaunchCreated event, and enriches it the same way the
 * Explorer's slow path does. Returns null when the address never
 * launched through this factory (or the address is not a token at
 * all). A token launched long ago costs one backwards scan, same as
 * the Trade tab's load-by-address path.
 */
export async function fetchLaunchByToken(
  token: Address,
  client: PublicClient = getPublicClient(),
): Promise<LaunchInfo | null> {
  const block = await findLaunchBlockForToken(token)
  if (block === null) return null
  const logs = (await client.getLogs({
    address: FACTORY,
    event: launchCreatedEvent,
    fromBlock: block,
    toBlock: block,
  })) as unknown as LaunchLog[]
  const hit = logs.find(
    (l) => l.args.token?.toLowerCase() === token.toLowerCase(),
  )
  if (!hit) return null
  return enrichLaunchSequential(client, hit)
}

export async function getCurveState(
  curve: Address,
  client: PublicClient = getPublicClient(),
) {
  const alc = new AmmoraV4LaunchCurveClient(client, curve, CORE)
  return alc.getState()
}

/* ------------------------------------------------------------------ */
/* Trading (WETH / erc20 — the path that works today)                  */
/* ------------------------------------------------------------------ */

export interface TradeQuote {
  expectedOutRaw: bigint
  minimumOutRaw: bigint
  feeRaw: bigint
  prepared: Awaited<
    ReturnType<AmmoraSwapClient['prepareExactIn']>
  >
}

export async function prepareTrade(params: {
  curve: Address
  tokenIn: Address
  amountInRaw: bigint
  payer: Address
  slippageBps?: number
}): Promise<TradeQuote> {
  const swaps = await getSwapClient()
  const prepared = await swaps.prepareExactIn({
    model: 'dbc',
    pool: params.curve,
    tokenIn: params.tokenIn,
    inputAsset: 'erc20',
    amountIn: params.amountInRaw,
    payer: params.payer,
    recipient: params.payer,
    slippageBps: params.slippageBps ?? 100,
  })
  return {
    expectedOutRaw: prepared.quote.expectedAmountOut,
    minimumOutRaw: prepared.quote.minimumAmountOut,
    feeRaw: prepared.quote.feeAmount ?? 0n,
    prepared,
  }
}

export async function executeTrade(
  walletClient: WalletClient,
  account: Address,
  prepared: TradeQuote['prepared'],
  onStep?: (step: string) => void,
): Promise<{ hash: Hex; blockNumber: bigint }> {
  const client = getPublicClient()
  for (const req of prepared.approvalRequirements) {
    onStep?.(`Approving ${req.token === WETH ? 'WETH' : 'token'} for the curve…`)
    const hash = await walletClient.writeContract({
      account,
      chain: giwaSepolia,
      address: req.token,
      abi: erc20Abi,
      functionName: 'approve',
      args: [req.spender, req.amount],
    })
    await client.waitForTransactionReceipt({ hash })
    // The approval is on-chain, but the GIWA RPC can serve stale
    // allowance reads for several blocks after the receipt. Wait until
    // the approval is actually visible before sending the swap — the
    // swap itself does not re-check allowance off-chain, but every
    // read after it (quotes, balances) would otherwise be taken
    // against a stale view. Best-effort only: a timeout here must NOT
    // fail the trade, the approval is already mined.
    onStep?.('Approval sent — waiting for the network to catch up…')
    await waitForAllowance(
      client,
      req.token,
      account,
      req.spender,
      req.amount,
      { timeoutMs: 60_000 },
    )
  }
  onStep?.('Sending the swap…')
  const hash = await walletClient.sendTransaction({
    account,
    chain: giwaSepolia,
    to: prepared.transaction.to,
    data: prepared.transaction.data,
    value: prepared.transaction.value ?? 0n,
  })
  const receipt = await client.waitForTransactionReceipt({ hash })
  return { hash, blockNumber: receipt.blockNumber }
}

/* ------------------------------------------------------------------ */
/* Settling after a receipt — the GIWA RPC lags `latest` reads        */
/* ------------------------------------------------------------------ */

/**
 * Why this exists (verified 2026-12-10, report §4.3): after a tx
 * receipt, GIWA `eth_call`/`latest` reads stay stale for several
 * blocks — WETH read 0 after a successful wrap, a swap simulation
 * reverted on stale state, IQ read 0 after a successful swap. Correct
 * values appeared only tens of seconds later. The same lag is the
 * likely root cause of the earlier price/chart mismatch (QA bug 1/2)
 * and the Yas drop with no visible trade (bug 8).
 *
 * The rule everywhere below: a receipt is ground truth, a single
 * `latest` read is not. After a receipt, poll the affected read
 * until it reflects the receipt (or a ~60s timeout), preferring a
 * read pinned at the receipt block (viem's `blockNumber` option),
 * and never let one stale read tell the user a successful tx failed
 * or trigger a duplicate tx.
 */

export interface PollOptions {
  /** Wall-clock budget; default 60_000. */
  timeoutMs?: number
  /** Abort early (unmount / token change). */
  signal?: AbortSignal
}

export interface PollOutcome<T> {
  value: T | undefined
  settled: boolean
}

function sleepCancellable(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal || signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Poll `read` until `check(value)` is true. Reads that throw (e.g. a
 * pinned block the node cannot serve yet) count as "not settled yet",
 * not as failures. Backoff: 1s, 1.5s, 2.25s … capped at 5s.
 * Bounded by `timeoutMs` (default 60s) and cancellable via `signal`.
 */
export async function pollUntil<T>(
  read: () => Promise<T>,
  check: (value: T) => boolean,
  opts: PollOptions = {},
): Promise<PollOutcome<T>> {
  const timeoutMs = opts.timeoutMs ?? 60_000
  const start = Date.now()
  let delayMs = 1000
  let last: T | undefined
  for (;;) {
    if (opts.signal?.aborted) return { value: last, settled: false }
    try {
      const value = await read()
      last = value
      if (check(value)) return { value, settled: true }
    } catch {
      // Stale/unservable read — keep polling, do not throw.
    }
    if (opts.signal?.aborted) return { value: last, settled: false }
    if (Date.now() - start >= timeoutMs) return { value: last, settled: false }
    await sleepCancellable(
      Math.min(delayMs, timeoutMs - (Date.now() - start)),
      opts.signal,
    )
    delayMs = Math.min(delayMs * 1.5, 5000)
  }
}

/** Wait until the chain's head reaches `targetBlock` (the node has the
 *  block), then return true; false on timeout/abort. */
export async function waitForBlock(
  targetBlock: bigint,
  opts: PollOptions = {},
  client: PublicClient = getPublicClient(),
): Promise<boolean> {
  const { settled } = await pollUntil(
    () => client.getBlockNumber(),
    (latest) => latest >= targetBlock,
    opts,
  )
  return settled
}

/**
 * Poll an ERC-20 allowance until it reaches `needed`. Best-effort:
 * returns false on timeout/abort instead of throwing — the approval
 * tx is already mined, so a timeout must never fail the flow.
 */
export async function waitForAllowance(
  client: PublicClient,
  token: Address,
  owner: Address,
  spender: Address,
  needed: bigint,
  opts: PollOptions = {},
): Promise<boolean> {
  const { settled } = await pollUntil(
    () =>
      client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [owner, spender],
      }) as Promise<bigint>,
    (allowance) => allowance >= needed,
    opts,
  )
  return settled
}

/**
 * Read a balance pinned at `blockNumber` when the node can serve it,
 * falling back to `latest` when the pinned read throws (the lagging
 * RPC cannot always serve a just-mined block for eth_call yet). The
 * caller still checks the returned value — pinning is a best effort,
 * the value check is the ground truth.
 */
export async function readWethBalanceSettle(
  account: Address,
  receiptBlock: bigint,
  client: PublicClient = getPublicClient(),
): Promise<bigint> {
  try {
    return await getWethBalance(account, client, receiptBlock)
  } catch {
    return getWethBalance(account, client)
  }
}

export async function readTokenBalanceSettle(
  token: Address,
  account: Address,
  receiptBlock: bigint,
  client: PublicClient = getPublicClient(),
): Promise<bigint> {
  try {
    return (await client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [account],
      blockNumber: receiptBlock,
    })) as bigint
  } catch {
    return (await client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [account],
    })) as bigint
  }
}

/* ------------------------------------------------------------------ */
/* Swap-revert translation                                             */
/* ------------------------------------------------------------------ */

/**
 * Custom errors from the Ammora V4 pool / router ABIs (SDK 0.3.9),
 * keyed by 4-byte selector. 0xfb6339a4 was identified by computing
 * keccak256 over every `error` entry in the SDK's exported ABIs:
 * it is TokenTransferCallFailed(address,address,address) — the
 * simulated transferFrom of the input token failed. On the lagging
 * GIWA RPC that is the stale-state signature: the wrap/approval is
 * mined, but the simulating node still sees the old balance or
 * allowance. `stale` marks the errors worth retrying after a pause
 * instead of failing immediately.
 */
export interface SwapRevertInfo {
  message: string
  /** True when the failure plausibly means "the node hasn't caught
   *  up yet" — callers should retry after a pause, not fail. */
  stale: boolean
}

const SWAP_REVERT_MAP: Record<string, SwapRevertInfo> = {
  '0xfb6339a4': {
    message:
      "The swap couldn't move the input token — your balance or allowance hasn't caught up on the network yet. Wait a few seconds and refresh the quote.",
    stale: true,
  },
  '0x8199f5f3': {
    message:
      'The price moved past your 1% slippage limit. Refresh the quote and try again.',
    stale: false,
  },
  '0x1ab7da6b': {
    message:
      'The quote expired before it could be used. Refresh the quote and try again.',
    stale: false,
  },
  '0xee5bf51d': {
    message:
      'The transfer amount didn’t match what the curve expected — the on-chain state may be stale. Wait a few seconds and refresh.',
    stale: true,
  },
  '0x7939f424': {
    message:
      'The token transfer failed — your balance or approval may not have caught up yet. Wait a few seconds and try again.',
    stale: true,
  },
  '0x90b8ec18': {
    message: 'The token transfer failed. Check your balance and try again.',
    stale: false,
  },
  '0xee20c618': {
    message:
      'The transfer delivered a different amount than expected. Refresh and try again.',
    stale: false,
  },
  '0xbb55fd27': {
    message:
      'Not enough liquidity in the curve for this amount. Try a smaller amount.',
    stale: false,
  },
  '0x8ac4bc73': {
    message: 'Not enough credit for this swap. Try a smaller amount.',
    stale: false,
  },
  '0x296ce993': {
    message: 'Insufficient token balance for this swap.',
    stale: false,
  },
  '0x7f122001': {
    message:
      'The curve isn’t approved to spend this token yet — the approval may still be catching up. Wait a few seconds and try again.',
    stale: true,
  },
  '0x6eed12ff': {
    message:
      'No quote is available for this amount right now. Try a different amount.',
    stale: false,
  },
  '0xf4b3b1bc': {
    message:
      'The native ETH transfer failed. Check your balance and try again.',
    stale: false,
  },
}

const SWAP_REVERT_NAMES: Record<string, SwapRevertInfo> = {
  tokentransfercallfailed: SWAP_REVERT_MAP['0xfb6339a4'],
  slippageexceeded: SWAP_REVERT_MAP['0x8199f5f3'],
  deadlineexpired: SWAP_REVERT_MAP['0x1ab7da6b'],
  tokenbalancedeltamismatch: SWAP_REVERT_MAP['0xee5bf51d'],
  transferfromfailed: SWAP_REVERT_MAP['0x7939f424'],
  transferfailed: SWAP_REVERT_MAP['0x90b8ec18'],
  inexacttransfer: SWAP_REVERT_MAP['0xee20c618'],
  insufficientliquidity: SWAP_REVERT_MAP['0xbb55fd27'],
  insufficientcredit: SWAP_REVERT_MAP['0x8ac4bc73'],
}

/** Map a swap/quote failure to plain English, or null when unknown.
 *  Matches the 4-byte selector in the raw revert data first, then a
 *  decoded error name (viem sometimes includes it). A bare hex revert
 *  with no known selector gets the generic stale-state line — right
 *  after a transaction that is the most common cause, and the raw
 *  error stays available in Details. */
export function describeSwapRevert(e: unknown): SwapRevertInfo | null {
  const msg = e instanceof Error ? e.message : ''
  if (!msg) return null
  const lower = msg.toLowerCase()
  for (const [selector, info] of Object.entries(SWAP_REVERT_MAP)) {
    if (lower.includes(selector)) return info
  }
  for (const [name, info] of Object.entries(SWAP_REVERT_NAMES)) {
    if (lower.includes(name)) return info
  }
  if (/0x[0-9a-f]{8}/.test(lower) && /revert|simulation|execution reverted/.test(lower)) {
    return {
      message:
        'The swap simulation reverted (see Details). This often happens right after a transaction, while the network is still catching up — wait a few seconds and refresh the quote.',
      stale: true,
    }
  }
  return null
}

/**
 * Quote with a stale-state retry: when the simulation reverts with a
 * `stale` error (balance/allowance not yet visible on the lagging
 * node), wait 2s, then 4s, and try again before giving up. Bounded:
 * at most 2 retries. Throws the last error when all attempts fail.
 */
export async function prepareTradeWithStaleRetry(params: {
  curve: Address
  tokenIn: Address
  amountInRaw: bigint
  payer: Address
  slippageBps?: number
}): Promise<TradeQuote> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prepareTrade(params)
    } catch (e) {
      lastError = e
      const info = describeSwapRevert(e)
      if (!info?.stale || attempt === 2) throw e
      await new Promise((r) => setTimeout(r, attempt === 0 ? 2000 : 4000))
    }
  }
  throw lastError
}
