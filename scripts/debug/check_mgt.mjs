// One-off check: does MGT have any trades, or is the empty chart correct?
// 1) Find MGT launch (LaunchCreated on factory) -> curve + launch block.
// 2) Scan MGT Transfer logs from launch block -> latest; pair WETH legs.
// 3) Cross-check: totalSupply vs curve balance.
import { createPublicClient, http, parseAbiItem, defineChain, parseAbi } from 'viem';

const giwa = defineChain({
  id: 91342,
  name: 'GIWA Sepolia',
  nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } },
});
const client = createPublicClient({ chain: giwa, transport: http() });

const FACTORY = '0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA';
const MGT = '0xD48524e4e638cDe7f6F62392dEA3fC7C080f7B1A';
const WETH = '0x4200000000000000000000000000000000000006';
const ZERO = '0x0000000000000000000000000000000000000000';

const launchCreated = parseAbiItem(
  'event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)',
);
const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

const latest = await client.getBlockNumber();
console.log('latest block:', latest.toString());

// 1) find MGT launch, scanning backwards in 9999-block chunks
let launch = null;
let fromBlock = latest;
const START = 31903962n; // deployment start block (lower bound)
while (fromBlock > START && !launch) {
  const toBlock = fromBlock;
  fromBlock = fromBlock - 9999n > START ? fromBlock - 9999n : START;
  const logs = await client.getLogs({ address: FACTORY, event: launchCreated, fromBlock, toBlock });
  for (const l of logs) {
    if (l.args.token.toLowerCase() === MGT.toLowerCase()) {
      launch = { curve: l.args.curve, block: l.blockNumber, tx: l.transactionHash, configId: l.args.configId };
      break;
    }
  }
}
if (!launch) {
  console.log('MGT launch NOT FOUND in factory logs');
  process.exit(1);
}
console.log('MGT launch: curve', launch.curve, 'block', launch.block.toString(), 'tx', launch.tx, 'configId', launch.configId.toString());

// 2) scan MGT transfers from launch block
const logs = [];
const CHUNK = 9000n;
for (let from = launch.block; from <= latest; from += CHUNK) {
  const to = from + CHUNK - 1n > latest ? latest : from + CHUNK - 1n;
  const part = await client.getLogs({ address: MGT, event: transferEvent, fromBlock: from, toBlock: to });
  logs.push(...part);
}
console.log(`MGT Transfer events since launch: ${logs.length}`);
const txs = [...new Set(logs.map((l) => l.transactionHash))];
console.log(`distinct txs touching MGT: ${txs.length}`);
for (const l of logs) {
  console.log(`  block ${l.blockNumber} tx ${l.transactionHash.slice(0, 18)}… ${l.args.from.slice(0, 10)}… -> ${l.args.to.slice(0, 10)}… value ${l.args.value.toString()}`);
}

// pair WETH legs per tx to classify trades
let trades = 0;
for (const h of txs) {
  const rc = await client.getTransactionReceipt({ hash: h });
  const wethLogs = rc.logs.filter((l) => l.address.toLowerCase() === WETH.toLowerCase());
  if (wethLogs.length > 0) {
    trades++;
    console.log(`  TRADE-CANDIDATE tx ${h.slice(0, 18)}… has ${wethLogs.length} WETH Transfer log(s)`);
  }
}
console.log(`txs with a WETH leg (trades): ${trades}`);

// 3) cross-check: totalSupply vs curve balance
const erc20 = parseAbi(['function totalSupply() view returns (uint256)', 'function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)']);
const [supply, curveBal, dec] = await Promise.all([
  client.readContract({ address: MGT, abi: erc20, functionName: 'totalSupply' }),
  client.readContract({ address: MGT, abi: erc20, functionName: 'balanceOf', args: [launch.curve] }),
  client.readContract({ address: MGT, abi: erc20, functionName: 'decimals' }),
]);
console.log(`decimals ${dec}, totalSupply raw ${supply.toString()}, curve balance raw ${curveBal.toString()}`);
console.log(`tokens held outside the curve: raw ${(supply - curveBal).toString()}`);
