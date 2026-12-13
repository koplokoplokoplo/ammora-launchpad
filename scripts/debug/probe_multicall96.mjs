// Is the 96-read multicall itself too big, or was the earlier hang the fallback transport?
import { createPublicClient, http, erc20Abi, parseAbiItem, defineChain } from 'viem'
import { ammoraLaunchPoolV4Abi, giwaSepoliaAutoRouteDeployment } from '@ammora-protocol/sdk'
const chain = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } }, contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } } })
const client = createPublicClient({ chain, transport: http('https://sepolia-rpc-flashblocks.giwa.io', { timeout: 30_000, retryCount: 0 }) })
const latest = await client.getBlockNumber()
const FACTORY = giwaSepoliaAutoRouteDeployment.contracts.launch.factory
const START_BLOCK = giwaSepoliaAutoRouteDeployment.startBlock
const ev = parseAbiItem('event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)')
let fromBlock = latest, logs = []
while (fromBlock > START_BLOCK && logs.length === 0) {
  const toBlock = fromBlock
  fromBlock = fromBlock - 9999n > START_BLOCK ? fromBlock - 9999n : START_BLOCK
  logs = await client.getLogs({ address: FACTORY, event: ev, fromBlock, toBlock })
}
const pairs = logs.slice(-12).reverse().map((l) => ({ token: l.args.token, curve: l.args.curve })).filter((p) => p.token && p.curve)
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
console.log(`pairs=${pairs.length} reads=${contracts.length}`)
const t = Date.now()
const res = await client.multicall({ contracts, blockNumber: latest, allowFailure: true })
console.log(`multicall ${contracts.length} reads: ${Date.now() - t}ms, failed=${res.filter((r) => r.status === 'failure').length}`)
