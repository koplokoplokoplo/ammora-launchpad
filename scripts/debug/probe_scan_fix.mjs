// Lightweight probe: NEW fetchLaunches scan only (accumulate chunks until 12
// launches). Logs every step incrementally to probe_scan_fix.out so progress
// survives restarts. Read-only.
import { createPublicClient, http, fallback, parseAbiItem, defineChain } from 'viem'
import { giwaSepoliaAutoRouteDeployment } from '@ammora-protocol/sdk'
import fs from 'node:fs'

const OUT = 'scripts/probe_scan_fix.out'
const log = (s) => { fs.appendFileSync(OUT, s + '\n'); console.log(s) }
fs.writeFileSync(OUT, `started ${new Date().toISOString()}\n`)

const giwaSepolia = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io', 'https://sepolia-rpc.giwa.io'] } }, contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } } })
const FACTORY = giwaSepoliaAutoRouteDeployment.contracts.launch.factory
const START_BLOCK = giwaSepoliaAutoRouteDeployment.startBlock
const launchCreatedEvent = parseAbiItem('event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)')
const client = createPublicClient({ chain: giwaSepolia, transport: fallback([http('https://sepolia-rpc-flashblocks.giwa.io', { timeout: 30_000, retryCount: 1 }), http('https://sepolia-rpc.giwa.io', { timeout: 30_000, retryCount: 1 })], { rank: true }) })

const limit = 12
const latest = await client.getBlockNumber()
log(`latest ${latest} START_BLOCK ${START_BLOCK} factory ${FACTORY}`)

let fromBlock = latest
let logs = []
let chunks = 0
while (fromBlock > START_BLOCK && logs.length < limit && chunks < 40) {
  const toBlock = fromBlock
  fromBlock = fromBlock - 9999n > START_BLOCK ? fromBlock - 9999n : START_BLOCK
  const t0 = Date.now()
  const chunk = await client.getLogs({ address: FACTORY, event: launchCreatedEvent, fromBlock, toBlock })
  logs = [...logs, ...chunk]
  chunks++
  log(`chunk ${chunks}: [${fromBlock}..${toBlock}] ${chunk.length} logs in ${Date.now() - t0}ms, total ${logs.length}`)
}
logs = [...logs].sort((a, b) => (a.blockNumber < b.blockNumber ? -1 : 1))
const newest = logs.slice(-limit).reverse()
log(`RESULT: ${chunks} chunks, ${logs.length} total launches, newest ${newest.length}:`)
for (const l of newest) log(`  block ${l.blockNumber} token ${l.args.token} config ${l.args.configId} creator ${l.args.creator}`)
log('done')
