import { createPublicClient, http, erc20Abi, defineChain } from 'viem'
import fs from 'node:fs'
const giwaSepolia = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } }, contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } } })
const client = createPublicClient({ chain: giwaSepolia, transport: http('https://sepolia-rpc-flashblocks.giwa.io', { timeout: 30_000 }) })
const tokens = fs.readFileSync('/tmp/tokens40.txt', 'utf8').trim().split('\n')
const contracts = tokens.flatMap((address) => [
  { address, abi: erc20Abi, functionName: 'name' },
  { address, abi: erc20Abi, functionName: 'symbol' },
])
const res = await client.multicall({ contracts })
tokens.forEach((t, i) => console.log(`${t}  ${res[2 * i].result} (${res[2 * i + 1].result})`))
console.log('done')
