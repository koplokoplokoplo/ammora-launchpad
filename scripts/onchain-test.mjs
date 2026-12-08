/**
 * On-chain test for Giverun Launchpad (GIWA Sepolia, chain 91342).
 *
 * Usage:
 *   node scripts/onchain-test.mjs            # dry run: balances, configs, launch plan (no signing)
 *   node scripts/onchain-test.mjs --execute  # real: wrap WETH, launch token, buy a tiny amount
 *
 * Signing goes through scripts/sign_tx.py (aa vault, agent EVM wallet
 * 0xca78…ba8). The key never leaves the vault process. This script uses the
 * app's own bundled library (scripts/ammora.lib.mjs, built from
 * src/lib/ammora.ts) so the test exercises the exact code the UI runs.
 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import {
  encodeFunctionData,
  erc20Abi,
  formatEther,
  parseEther,
  parseEventLogs,
} from 'viem'
import * as lib from './ammora.lib.mjs'
import { ammoraLaunchFactoryV4Abi } from '@ammora-protocol/sdk'

const ACCOUNT = '0xca784a21cd131c46b2029315fee32183d75b6ba8'
const CHAIN_ID = 91342
const EXECUTE = process.argv.includes('--execute')
const FIRST_BUY_WETH = parseEther('0.0001')
const TEST_BUY_WETH = parseEther('0.00001')
const WRAP_AMOUNT = parseEther('0.001')
// First launch (previous run, verified on-chain via its LaunchCreated event):
// Giverun (GVR), Config 78. Its curve has since graduated (status 3) after
// an outside trade pushed it past Config 78's tiny 0.0005 WETH threshold and
// a third party migrated it — normal Ammora behaviour, not an app bug.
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
// Second launch (this run): a test token on a high-threshold config so its
// curve stays active for the buy test.
const TOKEN_NAME = 'Giverun Test'
const TOKEN_SYMBOL = 'GVT'
const TOKEN_DESC =
  'Buy-flow test token for Giverun Launchpad (Ammora SDK, GIWA Sepolia testnet).'

const client = lib.getPublicClient()
const VENV_PY = '/home/hatch/workspace/airdrop-agent/.venv/bin/python'
const SIGNER = '/home/hatch/workspace/ammora-launchpad/scripts/sign_tx.py'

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
  const { raw, hash } = JSON.parse(r.stdout)
  const txHash = await client.sendRawTransaction({
    serializedTransaction: raw,
  })
  if (txHash.toLowerCase() !== hash.toLowerCase()) {
    console.log(`  note: broadcast hash ${txHash} != signed hash ${hash}`)
  }
  const receipt = await client.waitForTransactionReceipt({ hash: txHash })
  if (receipt.status !== 'success') {
    throw new Error(`tx ${txHash} reverted (status ${receipt.status})`)
  }
  return { txHash, receipt }
}

async function main() {
  console.log(`== Giverun Launchpad on-chain test (execute=${EXECUTE}) ==`)
  const eth = await lib.getEthBalance(ACCOUNT)
  const weth = await lib.getWethBalance(ACCOUNT)
  console.log(`agent wallet ${ACCOUNT}`)
  console.log(`  ETH : ${formatEther(eth)}`)
  console.log(`  WETH: ${formatEther(weth)}`)

  console.log('\n-- qualified launch configs --')
  const configs = await lib.listQualifiedConfigs()
  console.log(`  ${configs.length} qualified configs`)
  for (const c of configs.slice(0, 20)) {
    console.log(
      `  #${c.id} supply=${c.totalSupply} dec=${c.tokenDecimals} poolFee=${formatEther(c.poolCreationFee)} ETH hash=${c.hash.slice(0, 12)}…`,
    )
  }
  const config = lib.pickConfig(
    configs,
    2000000n * 10n ** 9n,
    FIRST_BUY_WETH,
  )
  if (!config) throw new Error('no qualified config found')
  console.log(
    `  picked Config #${config.id} (migration threshold ${formatEther(config.migrationQuoteThreshold)} WETH)`,
  )

  console.log('\n-- launch plan (dry) --')
  if (EXECUTE) {
    // The planner checks the WETH balance before planning, so wrap first.
    let wethNow = weth
    if (wethNow < FIRST_BUY_WETH + TEST_BUY_WETH) {
      console.log(
        `\n-- wrapping ${formatEther(WRAP_AMOUNT)} ETH -> WETH (before planning) --`,
      )
      const tx = lib.wrapEthTx(WRAP_AMOUNT)
      const { txHash } = await signAndSend({ ...tx, gas: 100_000n })
      console.log(`  wrap tx: ${txHash}`)
      // The fallback RPC can serve stale balances right after a receipt, so
      // poll until the new WETH balance is visible before planning.
      wethNow = 0n
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 2000))
        wethNow = await lib.getWethBalance(ACCOUNT)
        if (wethNow >= FIRST_BUY_WETH + TEST_BUY_WETH) break
      }
      console.log(`  WETH now: ${formatEther(wethNow)}`)
      if (wethNow < FIRST_BUY_WETH + TEST_BUY_WETH) {
        throw new Error('WETH balance did not update after wrap (stale RPC?)')
      }
    }
  }
  const plan = await lib.planLaunch({
    account: ACCOUNT,
    config,
    name: TOKEN_NAME,
    symbol: TOKEN_SYMBOL,
    description: TOKEN_DESC,
    firstBuyWethRaw: FIRST_BUY_WETH,
  })
  console.log(`  status: ${plan.status}`)
  console.log(`  operation: ${plan.operation}`)
  if (plan.status === 'READY') {
    console.log(`  predicted token: ${plan.predictedToken}`)
    console.log(`  predicted curve: ${plan.predictedCurve}`)
  }
  console.log(`  totalQuoteAmountRaw: ${plan.totalQuoteAmountRaw}`)
  console.log(`  estimatedGasUnits: ${plan.estimatedGasUnits}`)
  console.log(
    `  tx: to=${plan.transaction.to} value=${plan.transaction.value ?? 0n} data=${String(plan.transaction.data).slice(0, 66)}…`,
  )

  if (!EXECUTE) {
    console.log('\nDry run done. Re-run with --execute to launch for real.')
    return
  }

  // ---- real execution (WETH already wrapped above) ----
  console.log('\n-- launch --')
  let livePlan = plan
  let approvalTxHash
  if (livePlan.status === 'APPROVAL_REQUIRED') {
    console.log('  approval required (WETH -> first-buy executor)')
    const { txHash } = await signAndSend({
      to: livePlan.transaction.to,
      data: livePlan.transaction.data,
      value: livePlan.transaction.value ?? 0n,
      gas: (livePlan.estimatedGasUnits * 130n) / 100n,
    })
    approvalTxHash = txHash
    console.log(`  approval tx: ${txHash}`)
    // Poll the allowance until the approval is visible (stale RPC reads).
    for (let i = 0; i < 15; i++) {
      const allowance = await client.readContract({
        address: lib.WETH,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [ACCOUNT, '0x1a19a3b0e69b33db3a2f9b2487866b4be04dd451'],
      })
      if (allowance >= livePlan.totalQuoteAmountRaw) break
      await new Promise((r) => setTimeout(r, 2000))
    }
    livePlan = await lib.planLaunch({
      account: ACCOUNT,
      config,
      name: TOKEN_NAME,
      symbol: TOKEN_SYMBOL,
      description: TOKEN_DESC,
      firstBuyWethRaw: FIRST_BUY_WETH,
    })
    console.log(`  re-planned status: ${livePlan.status}`)
    if (livePlan.status !== 'READY') {
      throw new Error('plan still not READY after approval')
    }
  }
  const { txHash: launchTxHash, receipt: launchReceipt } = await signAndSend({
    to: livePlan.transaction.to,
    data: livePlan.transaction.data,
    value: livePlan.transaction.value ?? 0n,
    gas: (livePlan.estimatedGasUnits * 130n) / 100n,
  })
  console.log(`  LAUNCH TX: ${launchTxHash}`)
  // Resolve the REAL token + curve from the receipt (the planner's
  // predictedToken was wrong for the first launch — never trust it).
  const created = parseEventLogs({
    abi: ammoraLaunchFactoryV4Abi,
    logs: launchReceipt.logs,
  }).find((e) => e.eventName === 'LaunchCreated')
  if (!created) throw new Error('LaunchCreated event not found in receipt')
  const realToken = created.args.token
  const realCurve = created.args.curve
  console.log(`  token (from receipt): ${realToken}`)
  console.log(`  curve (from receipt): ${realCurve}`)
  console.log(`  predicted token was: ${livePlan.predictedToken}`)

  // Wait until the new curve reads as Active (guards against stale RPC —
  // the curve may have no code yet on a lagging backend).
  for (let i = 0; i < 15; i++) {
    try {
      const st = await lib.getCurveState(realCurve)
      console.log(`  curve status poll ${i}: ${st.status}`)
      if (st.status === 1) break
    } catch (e) {
      console.log(
        `  curve status poll ${i}: not readable yet (${(e.shortMessage || e.message || '').split('\n')[0]})`,
      )
    }
    await new Promise((r) => setTimeout(r, 2000))
  }

  console.log('\n-- test buy --')
  const quote = await lib.prepareTrade({
    curve: realCurve,
    tokenIn: lib.WETH,
    amountInRaw: TEST_BUY_WETH,
    payer: ACCOUNT,
    slippageBps: 100,
  })
  console.log(
    `  quote: ${formatEther(TEST_BUY_WETH)} WETH -> ${quote.expectedOutRaw} ${TOKEN_SYMBOL} (min ${quote.minimumOutRaw})`,
  )
  for (const req of quote.prepared.approvalRequirements) {
    console.log(`  approving ${req.token} -> ${req.spender} amount ${req.amount}`)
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
    console.log(`  approval tx: ${txHash}`)
  }
  const { txHash: buyTxHash } = await signAndSend({
    to: quote.prepared.transaction.to,
    data: quote.prepared.transaction.data,
    value: quote.prepared.transaction.value ?? 0n,
    gas: 500_000n,
  })
  console.log(`  BUY TX: ${buyTxHash}`)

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
      name: TOKEN_NAME,
      symbol: TOKEN_SYMBOL,
      token: realToken,
      curve: realCurve,
      configId: config.id.toString(),
      approvalTxHash: approvalTxHash ?? null,
      launchTxHash,
      buyTxHash,
      firstBuyWeth: formatEther(FIRST_BUY_WETH),
      testBuyWeth: formatEther(TEST_BUY_WETH),
      testBuyOutRaw: quote.expectedOutRaw.toString(),
      explorerToken: lib.explorerAddress(realToken),
      explorerLaunchTx: lib.explorerTx(launchTxHash),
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
