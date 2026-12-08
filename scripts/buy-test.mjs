/**
 * Buy test for the already-launched GVT token (Config 120).
 * Finds the GVT launch from the live explorer scan, then buys a tiny amount
 * (0.00001 WETH) on its active curve via the app's own library.
 * Run: node scripts/buy-test.mjs
 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { encodeFunctionData, erc20Abi, formatEther, parseEther } from 'viem'
import * as lib from './ammora.lib.mjs'

const ACCOUNT = '0xca784a21cd131c46b2029315fee32183d75b6ba8'
const CHAIN_ID = 91342
const TEST_BUY_WETH = parseEther('0.00001')
const GVT_TOKEN = '0xABe75B863B3710cF504f04Eac8FfDc80889dAd12'

const client = lib.getPublicClient()
const VENV_PY = '/home/hatch/workspace/airdrop-agent/.venv/bin/python'
const SIGNER = '/home/hatch/workspace/ammora-launchpad/scripts/sign_tx.py'

const FIRST_LAUNCH = {
  name: 'Giverun',
  symbol: 'GVR',
  token: '0xE6fBc373674B94937B376B5E4AC1CbB813dA0eDD',
  curve: '0x66F8f6FEdDECd740aAa43264A9aB907b898Ebce1',
  configId: '78',
  wrapTxHash:
    '0xdaed1b7fa3a2e5f96a3c48e66658dceb11b05dcfd61440116c51a117eedde372',
  approvalTxHash:
    '0x08f324329d3bfc5a224ca2dce40230ccc40d21c6b5c7defc05695cb0500285ba',
  launchTxHash:
    '0x249834ffe472f16df0e02fc63d99d478393f9c67cfd2e640d6c7fc4d688d4054',
  canonicalPool: '0x5f0e487C420C45A46063a474D56DBb4e3662d35a',
}

async function signAndSend({ to, data, value = 0n, gas }) {
  const nonce = await client.getTransactionCount({
    address: ACCOUNT,
    blockTag: 'pending',
  })
  const gasPrice = await client.getGasPrice()
  const req = {
    nonce: Number(nonce),
    gasPrice: Number(gasPrice),
    gas: Number(gas),
    to,
    value: value.toString(),
    data,
    chainId: CHAIN_ID,
  }
  const r = spawnSync(VENV_PY, [SIGNER], {
    input: JSON.stringify(req),
    encoding: 'utf8',
  })
  if (r.status !== 0) {
    throw new Error(`sign failed: ${r.stderr || r.stdout}`)
  }
  const { raw } = JSON.parse(r.stdout)
  const txHash = await client.sendRawTransaction({
    serializedTransaction: raw,
  })
  const receipt = await client.waitForTransactionReceipt({ hash: txHash })
  if (receipt.status !== 'success') {
    throw new Error(`tx ${txHash} reverted`)
  }
  return { txHash, receipt }
}

async function main() {
  console.log('== GVT buy test ==')
  const launches = await lib.fetchLaunches(12)
  const gvt = launches.find(
    (l) => l.token.toLowerCase() === GVT_TOKEN.toLowerCase(),
  )
  if (!gvt) throw new Error('GVT launch not found in explorer scan')
  console.log(
    `GVT token ${gvt.token} curve ${gvt.curve} config ${gvt.configId} status ${gvt.status}`,
  )
  console.log(`launch tx: ${gvt.txHash}`)

  let status = gvt.status
  for (let i = 0; i < 10 && status !== 1; i++) {
    await new Promise((r) => setTimeout(r, 2000))
    status = (await lib.getCurveState(gvt.curve)).status
  }
  if (status !== 1) throw new Error(`GVT curve not Active (status ${status})`)

  const quote = await lib.prepareTrade({
    curve: gvt.curve,
    tokenIn: lib.WETH,
    amountInRaw: TEST_BUY_WETH,
    payer: ACCOUNT,
    slippageBps: 100,
  })
  console.log(
    `quote: ${formatEther(TEST_BUY_WETH)} WETH -> ${quote.expectedOutRaw} GVT (min ${quote.minimumOutRaw}, fee ${quote.feeRaw})`,
  )
  let buyApprovalTxHash = null
  for (const req of quote.prepared.approvalRequirements) {
    console.log(
      `approving ${req.token} -> ${req.spender} amount ${req.amount}`,
    )
    const { txHash } = await signAndSend({
      to: req.token,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [req.spender, req.amount],
      }),
      value: 0n,
      gas: 100_000n,
    })
    buyApprovalTxHash = txHash
    console.log(`  approval tx: ${txHash}`)
  }
  const { txHash: buyTxHash } = await signAndSend({
    to: quote.prepared.transaction.to,
    data: quote.prepared.transaction.data,
    value: quote.prepared.transaction.value ?? 0n,
    gas: 500_000n,
  })
  console.log(`BUY TX: ${buyTxHash}`)

  const gvtBal = await client.readContract({
    address: gvt.token,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [ACCOUNT],
  })
  console.log(`agent GVT balance after buy: ${gvtBal.toString()} raw`)

  const result = {
    sdkVersion: '0.3.9',
    chainId: CHAIN_ID,
    firstLaunch: {
      ...FIRST_LAUNCH,
      explorerToken: lib.explorerAddress(FIRST_LAUNCH.token),
      explorerLaunchTx: lib.explorerTx(FIRST_LAUNCH.launchTxHash),
      note: 'Curve has since graduated (status 3) to the canonical pool above.',
    },
    testLaunch: {
      name: 'Giverun Test',
      symbol: 'GVT',
      token: gvt.token,
      curve: gvt.curve,
      configId: gvt.configId.toString(),
      launchTxHash: gvt.txHash,
      buyApprovalTxHash,
      buyTxHash,
      firstBuyWeth: '0.0001',
      testBuyWeth: formatEther(TEST_BUY_WETH),
      testBuyOutRaw: quote.expectedOutRaw.toString(),
      agentGvtBalanceRaw: gvtBal.toString(),
      explorerToken: lib.explorerAddress(gvt.token),
      explorerLaunchTx: lib.explorerTx(gvt.txHash),
      explorerBuyTx: lib.explorerTx(buyTxHash),
    },
  }
  writeFileSync(
    '/home/hatch/workspace/ammora-launchpad/scripts/test-result.json',
    JSON.stringify(result, null, 2),
  )
  console.log('\n== DONE ==')
  console.log(JSON.stringify(result, null, 2))
}

main().catch((e) => {
  console.error('FAILED:', e)
  process.exit(1)
})
