// Verify the Explorer multicall fast path against the live RPC:
// one eth_call carrying 8 reads x 12 launches (name/symbol/decimals/
// totalSupply + curve status/baseReserve/quoteReserve/quoteToken).
import { createPublicClient, http, fallback, erc20Abi, parseAbiItem, defineChain } from 'viem'
import { ammoraLaunchPoolV4Abi, giwaSepoliaAutoRouteDeployment } from '@ammora-protocol/sdk'

const giwaSepolia = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io', 'https://sepolia-rpc.giwa.io'] } }, contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } } })
const FACTORY = giwaSepoliaAutoRouteDeployment.contracts.launch.factory
const START_BLOCK = giwaSepoliaAutoRouteDeployment.startBlock
const launchCreatedEvent = parseAbiItem('event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)')

const client = createPublicClient({ chain: giwaSepolia, transport: fallback([http('https://sepolia-rpc-flashblocks.giwa.io', { timeout: 60_000, retryCount: 3, retryDelay: 1200 }), http('https://sepolia-rpc.giwa.io', { timeout: 60_000, retryCount: 3, retryDelay: 1200 })], { rank: true }) })
const t0 = Date.now()
const latest = await client.getBlockNumber()
console.log(`getBlockNumber: ${Date.now() - t0}ms (latest ${latest})`)
const t1 = Date.now()
let fromBlock = latest, logs = []
while (fromBlock > START_BLOCK && logs.length === 0) {
  const toBlock = fromBlock
  fromBlock = fromBlock - 9999n > START_BLOCK ? fromBlock - 9999n : START_BLOCK
  logs = await client.getLogs({ address: FACTORY, event: launchCreatedEvent, fromBlock, toBlock })
}
console.log(`log scan: ${Date.now() - t1}ms, ${logs.length} launches in chunk`)
const newest = logs.slice(-12).reverse()
const pairs = newest.map((l) => ({ token: l.args.token, curve: l.args.curve })).filter((p) => p.token && p.curve)
const contracts = pairs.flatMap(({ token, curve }) => [
  { address: token, abi: erc20Abi, functionName: 'name' },
  { address: token, abi: erc20Abi, functionName: 'symbol' },
  { address: token, abi: erc20Abi, functionName: 'decimals' },
  { address: token, abi: erc20Abi, functionName: 'totalSupply' },
  { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'status' },
  { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'baseReserve' },
  { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'quoteReserve' },
  { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'quoteToken' },
])
const t2 = Date.now()
const results = await client.multicall({ contracts, blockNumber: latest, allowFailure: true })
const ms = Date.now() - t2
const failed = results.filter((r) => r.status === 'failure').length
console.log(`MULTICALL ${contracts.length} reads in 1 call: ${ms}ms, failed: ${failed}`)
for (let i = 0; i < Math.min(pairs.length, 4); i++) {
  const r = results.slice(i * 8, i * 8 + 8)
  console.log(`  ${r[1].result ?? '?'} status=${r[4].result} base=${r[5].result} quote=${r[6].result} supply=${r[3].result}`)
}
console.log(`TOTAL (scan + multicall): ${Date.now() - t0}ms — vs ~12.8s sequential`)
