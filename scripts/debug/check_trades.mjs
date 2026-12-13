// One-off check: has anyone besides the agent wallet traded GVR / GVT?
// Reads ERC20 Transfer logs on both tokens from their launch block to latest.
import { createPublicClient, http, parseAbiItem, defineChain } from 'viem';

const giwa = defineChain({
  id: 91342,
  name: 'GIWA Sepolia',
  nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } },
});
const client = createPublicClient({ chain: giwa, transport: http() });

const AGENT = '0xca784a21cd131c46b2029315fee32183d75b6ba8';
const tokens = [
  { name: 'GVR', addr: '0xE6fBc373674B94937B376B5E4AC1CbB813dA0eDD', launchTx: '0x249834ffe472f16df0e02fc63d99d478393f9c67cfd2e640d6c7fc4d688d4054', curve: '0x66f8f6feddecd740aaa43264a9ab907b898ebce1', pool: '0x5f0e487c420c45a46063a474d56dbb4e3662d35a' },
  { name: 'GVT', addr: '0xABe75B863B3710cF504f04Eac8FfDc80889dAd12', launchTx: '0xe53a2dca88b9a1760c999c4e1187bbadb67f3e107e409a765a9d66501b14da47', curve: '0xfe358be6e38836df00053a6fc1559a695f310fed', pool: null },
];

const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

for (const t of tokens) {
  const rc = await client.getTransactionReceipt({ hash: t.launchTx });
  const latest = await client.getBlockNumber();
  const logs = [];
  const CHUNK = 9000n;
  for (let from = rc.blockNumber; from <= latest; from += CHUNK) {
    const to = from + CHUNK - 1n > latest ? latest : from + CHUNK - 1n;
    const part = await client.getLogs({ address: t.addr, event: transferEvent, fromBlock: from, toBlock: to });
    logs.push(...part);
  }
  const known = new Set([AGENT, t.curve.toLowerCase(), ...(t.pool ? [t.pool.toLowerCase()] : []), '0x0000000000000000000000000000000000000000']);
  const others = new Set();
  const byAddr = {};
  for (const l of logs) {
    const from = l.args.from.toLowerCase();
    const to = l.args.to.toLowerCase();
    for (const a of [from, to]) {
      if (!known.has(a)) others.add(a);
      byAddr[a] = (byAddr[a] || 0n) + (a === to ? l.args.value : -l.args.value);
    }
  }
  console.log(`\n=== ${t.name} ${t.addr} ===`);
  console.log(`launch block: ${rc.blockNumber}, total Transfer events: ${logs.length}`);
  console.log(`addresses besides agent/curve/pool/zero: ${others.size}`);
  for (const a of others) {
    console.log(`  other: ${a} net balance raw: ${byAddr[a]?.toString()}`);
  }
  console.log('all transfers:');
  for (const l of logs) {
    console.log(`  block ${l.blockNumber} tx ${l.transactionHash.slice(0, 18)}… ${l.args.from.slice(0, 10)}… -> ${l.args.to.slice(0, 10)}… value ${l.args.value.toString()}`);
  }
}
const block = await client.getBlockNumber();
console.log(`\nlatest block: ${block}`);
