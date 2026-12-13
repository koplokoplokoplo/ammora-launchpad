// Decode MGT + WETH Transfer legs for every tx that touched MGT since launch.
import { createPublicClient, http, parseAbiItem, defineChain, decodeEventLog } from 'viem';
const giwa = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } } });
const client = createPublicClient({ chain: giwa, transport: http() });
const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const MGT = '0xd48524e4e638cde7f6f62392dea3fc7c080f7b1a';
const WETH = '0x4200000000000000000000000000000000000006';
const LAUNCH_BLOCK = 43489404n;
const latest = await client.getBlockNumber();
const logs = [];
for (let from = LAUNCH_BLOCK; from <= latest; from += 9000n) {
  const to = from + 9000n - 1n > latest ? latest : from + 9000n - 1n;
  logs.push(...await client.getLogs({ address: MGT, event: transferEvent, fromBlock: from, toBlock: to }));
}
const txs = [...new Set(logs.map((l) => l.transactionHash))];
for (const h of txs) {
  const rc = await client.getTransactionReceipt({ hash: h });
  console.log(`\n== tx ${h} block ${rc.blockNumber} ==`);
  for (const l of rc.logs) {
    if (l.topics[0]?.toLowerCase() !== TRANSFER_TOPIC) continue;
    const a = l.address.toLowerCase();
    if (a !== MGT.toLowerCase() && a !== WETH.toLowerCase()) continue;
    const d = decodeEventLog({ abi: [transferEvent], topics: l.topics, data: l.data });
    console.log(`  ${a === MGT.toLowerCase() ? 'MGT ' : 'WETH'} ${d.args.from} -> ${d.args.to}  ${d.args.value.toString()}`);
  }
}
