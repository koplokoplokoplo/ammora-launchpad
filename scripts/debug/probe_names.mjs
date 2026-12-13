// Resolve name/symbol for the 12 newest launches found by probe_scan_fix,
// to confirm IQ / CPT are among them. Read-only.
import { createPublicClient, http, erc20Abi } from 'viem'
import { defineChain } from 'viem'

const giwaSepolia = defineChain({ id: 91342, name: 'GIWA Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } }, contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } } })
const client = createPublicClient({ chain: giwaSepolia, transport: http('https://sepolia-rpc-flashblocks.giwa.io', { timeout: 30_000 }) })
const tokens = [
  '0xCeE7dc344a23B4d916a4752e39596c270CdC85c0',
  '0x99C74Cd9D71Fe95c2C873491002854E22869Da6f',
  '0xc8ae51aD999C3D108D7c3d1777657B1bc5867aDB',
  '0x2f199b221F01b4EC91C7894fc34988f22586B570',
  '0xE6072Efd90b4fD63fCe630f4D99c0f443F14E3B1',
  '0x39176b27752B8A9cBf78cf09175d0E78CE9517A8',
  '0x5905e49aB90ed4AB6281b28019301cFd741463B5',
  '0x4C3227ea4E5a4F595249427F4C346a6c5454B134',
  '0x74f40e053679335dc4BFad0294659DDc2C4A1F05',
  '0xde1a4BaFF6CdD7bf3A0410Be081b94BFC46BD26a',
  '0xD48524e4e638cDe7f6F62392dEA3fC7C080f7B1A',
  '0x4bEAa25bD701EcaA11dB0Aa4C2d12217215eA4a1',
]
const contracts = tokens.flatMap((address) => [
  { address, abi: erc20Abi, functionName: 'name' },
  { address, abi: erc20Abi, functionName: 'symbol' },
])
const res = await client.multicall({ contracts })
for (let i = 0; i < tokens.length; i++) {
  console.log(`${tokens[i]}  name=${res[2 * i].result}  symbol=${res[2 * i + 1].result}`)
}
console.log('done')
