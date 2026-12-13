import { createPublicClient, http, parseAbiItem, defineChain, decodeEventLog } from 'viem';
const giwa = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } } });
const client = createPublicClient({ chain: giwa, transport: http() });
const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const MGT = '0xd48524e4e638cde7f6f62392dea3fc7c080f7b1a';
const WETH = '0x4200000000000000000000000000000000000006';
for (const h of ['0xeebe9672ca5e93f317baa2c82b517ee58321532a97b6503742128258af5dfdcd', '0xd40cef92059ea9a4e7b8b5b0d0c0e0f0a0b0c0d0e0f10111213141516171819']) {
  try {
    const rc = await client.getTransactionReceipt({ hash: h });
    console.log(`\n== ${h.slice(0, 18)}… ==`);
    for (const l of rc.logs) {
      const a = l.address.toLowerCase();
      if (a !== MGT.toLowerCase() && a !== WETH.toLowerCase()) continue;
      const d = decodeEventLog({ abi: [transferEvent], topics: l.topics, data: l.data });
      console.log(`  ${a === MGT.toLowerCase() ? 'MGT ' : 'WETH'} ${d.args.from.slice(0, 10)}… -> ${d.args.to.slice(0, 10)}… ${d.args.value.toString()}`);
    }
  } catch (e) { console.log(h, 'ERR', e.message?.slice(0, 100)); }
}
