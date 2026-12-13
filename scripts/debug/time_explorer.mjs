// Time the Explorer's load path: log scan + per-launch enrichment (sequential vs parallel).
import { createPublicClient, http, parseAbiItem, defineChain, erc20Abi } from 'viem';
import { AmmoraV4LaunchCurveClient, giwaSepoliaAutoRouteDeployment, giwaSepoliaAtomicLaunchDeployment } from '@ammora-protocol/sdk';

const giwa = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } } });
const client = createPublicClient({ chain: giwa, transport: http() });
const FACTORY = giwaSepoliaAutoRouteDeployment.contracts.launch.factory;
const START_BLOCK = giwaSepoliaAutoRouteDeployment.startBlock;
const CORE = { launchFactory: giwaSepoliaAtomicLaunchDeployment.contracts.launchFactory, feePolicy: giwaSepoliaAtomicLaunchDeployment.contracts.feePolicy };
const launchCreatedEvent = parseAbiItem('event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)');
const now = () => Date.now();

const t0 = now();
const latest = await client.getBlockNumber();
console.log(`getBlockNumber: ${now() - t0}ms (latest ${latest})`);

// 1) backwards scan
let logs = [], fromBlock = latest, chunks = 0;
const t1 = now();
while (fromBlock > START_BLOCK && logs.length === 0) {
  const toBlock = fromBlock;
  fromBlock = fromBlock - 9999n > START_BLOCK ? fromBlock - 9999n : START_BLOCK;
  chunks++;
  logs = await client.getLogs({ address: FACTORY, event: launchCreatedEvent, fromBlock, toBlock });
}
console.log(`log scan: ${now() - t1}ms, ${chunks} chunk(s), ${logs.length} launches in chunk`);
const newest = logs.slice(-12).reverse();

// 2) sequential enrichment (current code)
async function enrich(log) {
  const token = log.args.token, curve = log.args.curve;
  const [n, s, d] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: 'name' }),
    client.readContract({ address: token, abi: erc20Abi, functionName: 'symbol' }),
    client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
  ]);
  const alc = new AmmoraV4LaunchCurveClient(client, curve, CORE);
  const state = await alc.getState();
  return { token, name: n, symbol: s, decimals: d, status: state.status };
}
const t2 = now();
const seqResults = [];
for (const log of newest) {
  const s = now();
  seqResults.push(await enrich(log));
  console.log(`  seq enrich ${seqResults.length}: ${now() - s}ms (${seqResults[seqResults.length-1].symbol || '?'})`);
}
console.log(`SEQUENTIAL total for ${newest.length} launches: ${now() - t2}ms`);

// 3) batched enrichment (3 at a time — the fix)
async function mapBatched(items, batchSize, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += batchSize) {
    out.push(...await Promise.all(items.slice(i, i + batchSize).map(fn)));
  }
  return out;
}
const t3 = now();
const batResults = await mapBatched(newest, 3, enrich);
console.log(`BATCHED-3 total for ${newest.length} launches: ${now() - t3}ms (first: ${batResults[0].symbol})`);

// 4) totalSupply x12 in parallel
const t4 = now();
await Promise.allSettled(newest.map((log) => client.readContract({ address: log.args.token, abi: erc20Abi, functionName: 'totalSupply' })));
console.log(`totalSupply x${newest.length} parallel: ${now() - t4}ms`);
console.log(`TOTAL wall time: ${now() - t0}ms`);
