// One-off: diagnose failed VLQY buy tx 0x7512c9eb...
import { createPublicClient, http, defineChain, formatEther, parseAbiItem } from 'viem';

const giwa = defineChain({
  id: 91342,
  name: 'GIWA Sepolia',
  nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } },
});
const client = createPublicClient({ chain: giwa, transport: http() });

const HASH = '0x7512c9eba35fc359d1243f76254c22b7f668c35d5b65c48ce569d5ed5e5567e4';
const WETH = '0x4200000000000000000000000000000000000006';

const tx = await client.getTransaction({ hash: HASH });
console.log('from:', tx.from);
console.log('to:', tx.to);
console.log('value (ETH):', formatEther(tx.value));
console.log('gas:', tx.gas?.toString(), 'gasPrice:', tx.gasPrice?.toString());
console.log('input:', tx.input);
console.log('block:', tx.blockNumber?.toString());

const rc = await client.getTransactionReceipt({ hash: HASH });
console.log('status:', rc.status, '| gasUsed:', rc.gasUsed.toString(), '| logs:', rc.logs.length);
console.log('blockNumber:', rc.blockNumber.toString());

// WETH balance + allowance of sender to the tx target
const bal = await client.readContract({
  address: WETH,
  abi: [parseAbiItem('function balanceOf(address) view returns (uint256)')],
  functionName: 'balanceOf',
  args: [tx.from],
});
console.log('sender WETH balance:', formatEther(bal));
const allow = await client.readContract({
  address: WETH,
  abi: [parseAbiItem('function allowance(address,address) view returns (uint256)')],
  functionName: 'allowance',
  args: [tx.from, tx.to],
});
console.log('sender WETH allowance to tx target:', formatEther(allow));

// Re-run the call at the tx block to capture the revert reason
try {
  const out = await client.call({
    account: tx.from,
    to: tx.to,
    data: tx.input,
    value: tx.value,
    blockNumber: tx.blockNumber - 1n,
  });
  console.log('replay call succeeded unexpectedly:', out);
} catch (e) {
  console.log('replay revert:', e.shortMessage || e.message);
  console.log('full:', String(e).slice(0, 1500));
}
