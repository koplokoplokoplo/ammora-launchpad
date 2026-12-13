import { createPublicClient, http, defineChain } from 'viem';
const giwa = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } } });
const client = createPublicClient({ chain: giwa, transport: http() });
const latest = await client.getBlockNumber();
const rc = await client.getTransactionReceipt({ hash: '0x249834ffe472f16df0e02fc63d99d478393f9c67cfd2e640d6c7fc4d688d4054' });
console.log('GVR launch block:', rc.blockNumber.toString(), 'latest:', latest.toString(), 'age blocks:', (latest - rc.blockNumber).toString());
