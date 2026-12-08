// src/lib/ammora.ts
import {
  AmmoraPortableLifecyclePlanner,
  AmmoraSwapClient,
  AmmoraV4LaunchCurveClient,
  ammoraLaunchConfigRegistryV4Abi,
  ammoraLaunchFactoryV4Abi,
  giwaSepoliaAtomicLaunchDeployment,
  giwaSepoliaAtomicLaunchTargets,
  giwaSepoliaAutoRouteDeployment,
  giwaSepoliaAutoRoutePoolProfiles,
  verifyAmmoraPortableDeploymentAtBlock
} from "@ammora-protocol/sdk";
import {
  createPublicClient,
  defineChain,
  erc20Abi,
  fallback,
  formatEther,
  http,
  parseAbiItem,
  parseEventLogs
} from "viem";
var CHAIN_ID = 91342;
var DEPLOYMENT = giwaSepoliaAutoRouteDeployment;
var FACTORY = DEPLOYMENT.contracts.launch.factory;
var REGISTRY = DEPLOYMENT.contracts.launch.configRegistry;
var WETH = DEPLOYMENT.contracts.tokens.wrappedNative;
var EXPLORER = "https://sepolia-explorer.giwa.io";
var START_BLOCK = DEPLOYMENT.startBlock;
var QUARANTINED_CONFIG_ID = 6n;
var CORE = {
  launchFactory: giwaSepoliaAtomicLaunchDeployment.contracts.launchFactory,
  feePolicy: giwaSepoliaAtomicLaunchDeployment.contracts.feePolicy
};
var giwaSepolia = defineChain({
  id: CHAIN_ID,
  name: "GIWA Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: {
      http: [
        "https://sepolia-rpc-flashblocks.giwa.io",
        "https://sepolia-rpc.giwa.io"
      ]
    }
  },
  blockExplorers: {
    default: { name: "GIWA Explorer", url: EXPLORER }
  },
  contracts: {
    multicall3: {
      address: "0xcA11bde05977b3631167028862bE2a173976CA11"
    }
  },
  testnet: true
});
var publicClientSingleton = null;
function getPublicClient() {
  if (!publicClientSingleton) {
    publicClientSingleton = createPublicClient({
      chain: giwaSepolia,
      transport: fallback(
        [
          http("https://sepolia-rpc-flashblocks.giwa.io", {
            timeout: 6e4,
            retryCount: 3,
            retryDelay: 1200
          }),
          http("https://sepolia-rpc.giwa.io", {
            timeout: 6e4,
            retryCount: 3,
            retryDelay: 1200
          })
        ],
        { rank: true }
      )
    });
  }
  return publicClientSingleton;
}
var swapClientSingleton = null;
async function getSwapClient() {
  if (!swapClientSingleton) {
    swapClientSingleton = await AmmoraSwapClient.create(getPublicClient(), {
      deploymentCatalog: { [CHAIN_ID]: DEPLOYMENT },
      factoryProfiles: giwaSepoliaAutoRoutePoolProfiles
    });
  }
  return swapClientSingleton;
}
function explorerTx(hash) {
  return `${EXPLORER}/tx/${hash}`;
}
function explorerAddress(address) {
  return `${EXPLORER}/address/${address}`;
}
function formatWeth(raw) {
  return formatEther(raw);
}
async function listQualifiedConfigs(client = getPublicClient()) {
  const nextId = await client.readContract({
    address: REGISTRY,
    abi: ammoraLaunchConfigRegistryV4Abi,
    functionName: "nextConfigId"
  });
  const ids = [];
  for (let i = 1n; i < nextId; i++) ids.push(i);
  const qualified = [];
  for (let start = 0; start < ids.length; start += 8) {
    const batch = ids.slice(start, start + 8);
    const results = await client.multicall({
      contracts: batch.flatMap((id) => [
        {
          address: REGISTRY,
          abi: ammoraLaunchConfigRegistryV4Abi,
          functionName: "enabled",
          args: [id]
        },
        {
          address: REGISTRY,
          abi: ammoraLaunchConfigRegistryV4Abi,
          functionName: "configHash",
          args: [id]
        },
        {
          address: REGISTRY,
          abi: ammoraLaunchConfigRegistryV4Abi,
          functionName: "get",
          args: [id]
        }
      ])
    });
    for (let j = 0; j < batch.length; j++) {
      const id = batch[j];
      const enabled = results[j * 3];
      const hash = results[j * 3 + 1];
      const cfg = results[j * 3 + 2];
      if (enabled.status !== "success" || hash.status !== "success" || cfg.status !== "success" || enabled.result !== true) {
        continue;
      }
      const c = cfg.result;
      if (id === QUARANTINED_CONFIG_ID) continue;
      if (c.migrationBaseThreshold !== 0n) continue;
      if (c.quoteToken.toLowerCase() !== WETH.toLowerCase()) continue;
      qualified.push({
        id,
        hash: hash.result,
        totalSupply: c.totalSupply,
        tokenDecimals: c.tokenDecimals,
        poolCreationFee: c.poolCreationFee,
        migrationQuoteThreshold: c.migrationQuoteThreshold
      });
    }
  }
  return qualified.sort((a, b) => a.id < b.id ? -1 : 1);
}
function pickConfig(qualified, requestedSupply, firstBuyRaw) {
  if (qualified.length === 0) return null;
  const minThreshold = (firstBuyRaw ?? 0n) * 10n;
  const roomy = qualified.filter(
    (c) => c.migrationQuoteThreshold >= minThreshold
  );
  const pool = roomy.length > 0 ? roomy : qualified;
  if (!requestedSupply) {
    return [...pool].sort(
      (a, b) => Number(b.migrationQuoteThreshold - a.migrationQuoteThreshold) || Number(a.id - b.id)
    )[0];
  }
  const target = Math.log10(Number(requestedSupply));
  let best = pool[0];
  let bestDist = Math.abs(Math.log10(Number(best.totalSupply)) - target);
  for (const c of pool) {
    const d = Math.abs(Math.log10(Number(c.totalSupply)) - target);
    if (d < bestDist || d === bestDist && c.migrationQuoteThreshold > best.migrationQuoteThreshold) {
      best = c;
      bestDist = d;
    }
  }
  return best;
}
async function getEthBalance(account, client = getPublicClient()) {
  return client.getBalance({ address: account });
}
async function getWethBalance(account, client = getPublicClient()) {
  return await client.readContract({
    address: WETH,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [account]
  });
}
function wrapEthTx(amountWei) {
  return { to: WETH, data: "0xd0e30db0", value: amountWei };
}
async function planLaunch(params, client = getPublicClient()) {
  const block = await client.getBlock();
  const context = await verifyAmmoraPortableDeploymentAtBlock(
    client,
    giwaSepoliaAtomicLaunchDeployment,
    block.number
  );
  const planner = new AmmoraPortableLifecyclePlanner(
    context,
    giwaSepoliaAtomicLaunchTargets
  );
  const metadataURI = `data:application/json,${encodeURIComponent(
    JSON.stringify({
      name: params.name,
      symbol: params.symbol,
      description: params.description
    })
  )}`;
  let maxFee;
  try {
    const fees = await client.estimateFeesPerGas();
    maxFee = fees.maxFeePerGas ?? (block.baseFeePerGas ?? 1000000000n) * 3n;
  } catch {
    maxFee = (block.baseFeePerGas ?? 1000000000n) * 3n;
  }
  const deadline = BigInt(Math.floor(Date.now() / 1e3) + 1800);
  return planner.planExistingConfigAtomicFirstBuy({
    account: params.account,
    configId: params.config.id,
    expectedConfigHash: params.config.hash,
    launch: {
      name: params.name,
      symbol: params.symbol,
      metadataURI,
      creatorMetadataURI: "",
      tokenDecimals: params.config.tokenDecimals
    },
    firstBuys: [
      {
        includedQuoteAmountRaw: params.firstBuyWethRaw,
        minimumBaseAmountOutRaw: 1n,
        allowPartialFill: false,
        recipient: params.account
      }
    ],
    deadline,
    gas: { maxFeePerGasNativeRaw: maxFee, safetyMarginBps: 2000n }
  });
}
async function sendPlanTransaction(walletClient, account, tx, estimatedGasUnits) {
  const hash = await walletClient.sendTransaction({
    account,
    chain: giwaSepolia,
    to: tx.to,
    data: tx.data,
    value: tx.value ?? 0n,
    gas: estimatedGasUnits ? estimatedGasUnits * 130n / 100n : void 0
  });
  return hash;
}
async function executeLaunch(walletClient, params, onStep) {
  const client = getPublicClient();
  onStep?.("Planning the launch\u2026");
  let plan = await planLaunch(params, client);
  let approvalTxHash;
  if (plan.status === "APPROVAL_REQUIRED") {
    onStep?.("Approving WETH for the first-buy executor\u2026");
    approvalTxHash = await sendPlanTransaction(
      walletClient,
      params.account,
      plan.transaction,
      plan.estimatedGasUnits
    );
    await client.waitForTransactionReceipt({ hash: approvalTxHash });
    const executor = giwaSepoliaAtomicLaunchTargets.firstBuyExecutor;
    const needed = plan.totalQuoteAmountRaw;
    for (let i = 0; i < 15; i++) {
      const allowance = await client.readContract({
        address: WETH,
        abi: erc20Abi,
        functionName: "allowance",
        args: [params.account, executor]
      });
      if (allowance >= needed) break;
      await new Promise((r) => setTimeout(r, 2e3));
    }
    onStep?.("Approval confirmed \u2014 re-planning the launch\u2026");
    plan = await planLaunch(params, client);
    if (plan.status !== "READY") {
      throw new Error(
        `Launch plan is still not ready after approval (status: ${plan.status})`
      );
    }
  }
  const finalPlan = plan;
  if (finalPlan.status !== "READY") {
    throw new Error(
      `Unexpected launch plan status: ${finalPlan.status}`
    );
  }
  onStep?.("Sending the launch transaction\u2026");
  const launchTxHash = await sendPlanTransaction(
    walletClient,
    params.account,
    finalPlan.transaction,
    finalPlan.estimatedGasUnits
  );
  const receipt = await client.waitForTransactionReceipt({ hash: launchTxHash });
  let token = finalPlan.predictedToken;
  let curve = finalPlan.predictedCurve;
  try {
    const events = parseEventLogs({
      abi: ammoraLaunchFactoryV4Abi,
      logs: receipt.logs
    });
    const created = events.find((e) => e.eventName === "LaunchCreated");
    if (created) {
      token = created.args.token;
      curve = created.args.curve;
    }
  } catch {
  }
  return {
    token,
    curve,
    configId: params.config.id,
    launchTxHash,
    approvalTxHash
  };
}
var launchCreatedEvent = parseAbiItem(
  "event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)"
);
function parseMetadataURI(uri) {
  try {
    if (uri.startsWith("data:application/json,")) {
      return JSON.parse(
        decodeURIComponent(uri.slice("data:application/json,".length))
      );
    }
  } catch {
    return null;
  }
  return null;
}
async function fetchLaunches(limit = 12, client = getPublicClient()) {
  const latest = await client.getBlockNumber();
  let fromBlock = latest;
  let logs = [];
  while (fromBlock > START_BLOCK && logs.length === 0) {
    const toBlock = fromBlock;
    fromBlock = fromBlock - 9999n > START_BLOCK ? fromBlock - 9999n : START_BLOCK;
    logs = await client.getLogs({
      address: FACTORY,
      event: launchCreatedEvent,
      fromBlock,
      toBlock
    });
  }
  const newest = logs.slice(-limit).reverse();
  const infos = [];
  for (const log of newest) {
    const token = log.args.token;
    const curve = log.args.curve;
    if (!token || !curve) continue;
    let name = "";
    let symbol = "";
    let decimals = 9;
    try {
      const [n, s, d] = await Promise.all([
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "name"
        }),
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "symbol"
        }),
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "decimals"
        })
      ]);
      name = n;
      symbol = s;
      decimals = d;
    } catch {
      const meta = log.args.metadataURI ? parseMetadataURI(log.args.metadataURI) : null;
      name = meta?.name ?? "";
      symbol = meta?.symbol ?? "";
    }
    let status = 0;
    let baseReserve = 0n;
    let quoteReserve = 0n;
    let quoteToken = WETH;
    try {
      const alc = new AmmoraV4LaunchCurveClient(client, curve, CORE);
      const state = await alc.getState();
      status = state.status;
      baseReserve = state.baseReserve;
      quoteReserve = state.quoteReserve;
      quoteToken = state.quoteToken;
    } catch {
    }
    infos.push({
      token,
      curve,
      creator: log.args.creator ?? "0x0000000000000000000000000000000000000000",
      configId: log.args.configId ?? 0n,
      blockNumber: log.blockNumber,
      txHash: log.transactionHash,
      name,
      symbol,
      decimals,
      status,
      baseReserve,
      quoteReserve,
      quoteToken
    });
  }
  return infos;
}
async function getCurveState(curve, client = getPublicClient()) {
  const alc = new AmmoraV4LaunchCurveClient(client, curve, CORE);
  return alc.getState();
}
async function prepareTrade(params) {
  const swaps = await getSwapClient();
  const prepared = await swaps.prepareExactIn({
    model: "dbc",
    pool: params.curve,
    tokenIn: params.tokenIn,
    inputAsset: "erc20",
    amountIn: params.amountInRaw,
    payer: params.payer,
    recipient: params.payer,
    slippageBps: params.slippageBps ?? 100
  });
  return {
    expectedOutRaw: prepared.quote.expectedAmountOut,
    minimumOutRaw: prepared.quote.minimumAmountOut,
    feeRaw: prepared.quote.feeAmount ?? 0n,
    prepared
  };
}
async function executeTrade(walletClient, account, prepared, onStep) {
  const client = getPublicClient();
  for (const req of prepared.approvalRequirements) {
    onStep?.(`Approving ${req.token === WETH ? "WETH" : "token"} for the curve\u2026`);
    const hash2 = await walletClient.writeContract({
      account,
      chain: giwaSepolia,
      address: req.token,
      abi: erc20Abi,
      functionName: "approve",
      args: [req.spender, req.amount]
    });
    await client.waitForTransactionReceipt({ hash: hash2 });
  }
  onStep?.("Sending the swap\u2026");
  const hash = await walletClient.sendTransaction({
    account,
    chain: giwaSepolia,
    to: prepared.transaction.to,
    data: prepared.transaction.data,
    value: prepared.transaction.value ?? 0n
  });
  await client.waitForTransactionReceipt({ hash });
  return hash;
}
export {
  CHAIN_ID,
  CORE,
  DEPLOYMENT,
  EXPLORER,
  FACTORY,
  QUARANTINED_CONFIG_ID,
  REGISTRY,
  START_BLOCK,
  WETH,
  executeLaunch,
  executeTrade,
  explorerAddress,
  explorerTx,
  fetchLaunches,
  formatWeth,
  getCurveState,
  getEthBalance,
  getPublicClient,
  getSwapClient,
  getWethBalance,
  giwaSepolia,
  listQualifiedConfigs,
  pickConfig,
  planLaunch,
  prepareTrade,
  wrapEthTx
};
