// Minimal probe: does a small multicall work on this RPC, and how fast?
import { createPublicClient, http, erc20Abi, defineChain } from 'viem'
import { ammoraLaunchPoolV4Abi } from '@ammora-protocol/sdk'
const chain = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } }, contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } } })
const client = createPublicClient({ chain, transport: http('https://sepolia-rpc-flashblocks.giwa.io', { timeout: 30_000, retryCount: 1 }) })
const t0 = Date.now()
const latest = await client.getBlockNumber()
console.log(`getBlockNumber: ${Date.now() - t0}ms latest=${latest}`)
const token = '0xD48524e4e638cDe7f6F62392dEA3fC7C080f7B1A' // MGT
const curve = '0xc5fBC21e16C0606c12Df9Ce7c06857338ACFA466'
const t1 = Date.now()
const res = await client.multicall({
  contracts: [
    { address: token, abi: erc20Abi, functionName: 'name' },
    { address: token, abi: erc20Abi, functionName: 'symbol' },
    { address: token, abi: erc20Abi, functionName: 'decimals' },
    { address: token, abi: erc20Abi, functionName: 'totalSupply' },
    { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'status' },
    { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'baseReserve' },
    { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'quoteReserve' },
    { address: curve, abi: ammoraLaunchPoolV4Abi, functionName: 'quoteToken' },
  ],
  blockNumber: latest,
  allowFailure: true,
})
console.log(`multicall 8 reads: ${Date.now() - t1}ms ->`, res.map((r) => r.status === 'success' ? String(r.result).slice(0, 20) : 'FAIL'))
