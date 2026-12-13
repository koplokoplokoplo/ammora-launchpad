# Giverun Launchpad

Live: https://givelaunch.vercel.app

A launchpad built with the [Ammora SDK](https://docs.ammora.org/#launchpad-builder)
(`@ammora-protocol/sdk` v0.3.9) on **GIWA Sepolia** testnet (chain ID 91342).
Built for the Ammora Season 2 Builder mission.

> **Testnet only.** Nothing here touches mainnet or real funds. Use a
> testnet/burner wallet only — never your main wallet.

## What it does

- **Token explorer** — lists tokens launched through the Ammora V4 factory.
- **Token detail** — one page per token (`#/token/<address>`, shareable):
  price, supply, reserves, market cap, graduation progress, creator and
  contract addresses, bonding-curve chart, stats, recent trades, and the
  trade panel for active curves. Honest about what is not available: no
  launch date (the factory stores no timestamp), no holder list, no full
  trade history beyond the scanned range.
- **Launch Studio** — create a token and launch it on an Ammora launch curve,
  with a cost preview before you sign.
- **Buy / Sell** — trade a launched token against its curve, with a quote
  preview and slippage guard.

One honest note, stated the same way in the app: the SDK's atomic first buy
is settled by the protocol in its quote asset (WETH) and needs a WETH
approval; your native ETH covers gas and the pool creation fee only.
The app never relabels WETH as ETH.

## Stack

React 19 + TypeScript + Vite + viem + `@ammora-protocol/sdk` 0.3.9.
The SDK plans transactions; your wallet is the only thing that signs them.

## Live on-chain test (GIWA Sepolia)

Verified with the agent testnet wallet before this deploy:

| Token | Address | Launch tx |
| --- | --- | --- |
| Giverun (GVR) | [0xE6fBc373674B94937B376B5E4AC1CbB813dA0eDD](https://sepolia-explorer.giwa.io/address/0xE6fBc373674B94937B376B5E4AC1CbB813dA0eDD) | [0x249834ff…](https://sepolia-explorer.giwa.io/tx/0x249834ffe472f16df0e02fc63d99d478393f9c67cfd2e640d6c7fc4d688d4054) |
| Giverun Test (GVT) | [0xABe75B863B3710cF504f04Eac8FfDc80889dAd12](https://sepolia-explorer.giwa.io/address/0xABe75B863B3710cF504f04Eac8FfDc80889dAd12) | [0xe53a2dca…](https://sepolia-explorer.giwa.io/tx/0xe53a2dca88b9a1760c999c4e1187bbadb67f3e107e409a765a9d66501b14da47) |

GVR's curve has since graduated to its canonical pool. A test buy of 0.00001
WETH on GVT succeeded
([buy tx](https://sepolia-explorer.giwa.io/tx/0x712e24645396f2d845e7766d7eaad22ec07bcbb5699e6afb6c77d374608878db)).
Full test record: `scripts/test-result.json`.

## Run it locally

```bash
npm install
npm run dev
```

## Deploy

The production build outputs to `docs/` and is served by GitHub Pages.
Pushes to `main` also deploy to Vercel at https://givelaunch.vercel.app.
