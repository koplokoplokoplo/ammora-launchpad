// Live check: run the real fetchTokenTradeStats against GVT + GVR history.
import { fetchTokenTradeStats } from '/tmp/ph.mjs'
import { createPublicClient, http, defineChain, erc20Abi, formatEther } from 'viem'

const giwa = defineChain({
  id: 91342,
  name: 'GIWA Sepolia',
  nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia-rpc-flashblocks.giwa.io'] } },
})
const client = createPublicClient({ chain: giwa, transport: http() })

for (const t of [
  { name: 'GVT', token: '0xABe75B863B3710cF504f04Eac8FfDc80889dAd12', curve: '0xFE358Be6E38836DF00053A6FC1559A695f310fEd', launchBlock: 43393740n },
  { name: 'GVR', token: '0xE6fBc373674B94937B376B5E4AC1CbB813dA0eDD', curve: '0x66F8f6FEdDECd740aAa43264A9aB907b898Ebce1', launchBlock: 43385861n },
]) {
  const decimals = await client.readContract({
    address: t.token, abi: erc20Abi, functionName: 'decimals',
  })
  const stats = await fetchTokenTradeStats(t.token, t.curve, decimals, { launchBlock: t.launchBlock })
  console.log(`\n=== ${t.name} (decimals ${decimals}) ===`)
  console.log(`points: ${stats.points.length}  txCount: ${stats.txCount}  holders: ${stats.holders}`)
  console.log(`spotPrice: ${stats.spotPrice}  change24hPct: ${stats.change24hPct}`)
  console.log(`volumeTotal: ${formatEther(stats.volumeWethTotal)} WETH  volume24h: ${formatEther(stats.volumeWeth24h)} WETH`)
  console.log(`progressPct: ${stats.progressPct}`)
  for (const p of stats.points) {
    console.log(`  #${p.blockNumber} ${p.side} price=${p.price.toExponential(3)} weth=${formatEther(p.wethAmount)} tokenRaw=${p.tokenAmount} tx=${p.txHash.slice(0, 14)}… ts=${p.timestamp}`)
  }
}
