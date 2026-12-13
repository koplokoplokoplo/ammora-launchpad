// One-off: who sent the non-agent buy/sell txs on GVR/GVT curves?
import { createPublicClient, http, defineChain, formatEther, parseAbiItem } from 'viem';

const giwa = defineChain({
  id: 91342,
  name: 'GIWA Sepolia',
  nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } },
});
const client = createPublicClient({ chain: giwa, transport: http() });
const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

const AGENT = '0xca784a21cd131c46b2029315fee32183d75b6ba8';
const tokens = [
  { addr: '0xE6fBc373674B94937B376B5E4AC1CbB813dA0eDD', from: 43385861n },
  { addr: '0xABe75B863B3710cF504f04Eac8FfDc80889dAd12', from: 43393740n },
];
const latest = await client.getBlockNumber();
const seen = new Set();
for (const t of tokens) {
  const CHUNK = 9000n;
  for (let from = t.from; from <= latest; from += CHUNK) {
    const to = from + CHUNK - 1n > latest ? latest : from + CHUNK - 1n;
    const logs = await client.getLogs({ address: t.addr, event: transferEvent, fromBlock: from, toBlock: to });
    for (const l of logs) seen.add(l.transactionHash);
  }
}
for (const h of [...seen].sort()) {
  const tx = await client.getTransaction({ hash: h });
  const rc = await client.getTransactionReceipt({ hash: h });
  const mark = tx.from.toLowerCase() === AGENT ? ' <-- AGENT (us)' : '';
  console.log(`${h.slice(0, 18)}… from ${tx.from} to ${tx.to} value ${formatEther(tx.value)} ETH status ${rc.status}${mark}`);
}
