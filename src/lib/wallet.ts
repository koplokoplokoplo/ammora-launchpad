/**
 * Wallet connection via EIP-6963 provider discovery.
 * We deliberately do NOT use `window.ethereum` alone — with several wallets
 * installed, another wallet can claim it. EIP-6963 lets the user pick.
 */
import type {
  Address,
  AddEthereumChainParameter,
  EIP1193Provider,
  WalletClient,
} from 'viem'
import { createWalletClient, custom } from 'viem'
import { CHAIN_ID, giwaSepolia } from './ammora'

export interface DiscoveredWallet {
  uuid: string
  name: string
  icon: string
  rdns: string
  provider: EIP1193Provider
}

interface AnnounceEvent extends Event {
  detail: {
    info: { uuid: string; name: string; icon: string; rdns: string }
    provider: EIP1193Provider
  }
}

export function discoverWallets(timeoutMs = 1200): Promise<DiscoveredWallet[]> {
  return new Promise((resolve) => {
    const found = new Map<string, DiscoveredWallet>()
    const onAnnounce = (event: Event) => {
      const e = event as AnnounceEvent
      found.set(e.detail.info.uuid, {
        uuid: e.detail.info.uuid,
        name: e.detail.info.name,
        icon: e.detail.info.icon,
        rdns: e.detail.info.rdns,
        provider: e.detail.provider,
      })
    }
    window.addEventListener('eip6963:announceProvider', onAnnounce)
    window.dispatchEvent(new Event('eip6963:requestProvider'))
    window.setTimeout(() => {
      window.removeEventListener('eip6963:announceProvider', onAnnounce)
      resolve([...found.values()])
    }, timeoutMs)
  })
}

const CHAIN_HEX = `0x${CHAIN_ID.toString(16)}`

export const GIWA_CHAIN_PARAMS: AddEthereumChainParameter = {
  chainId: CHAIN_HEX,
  chainName: 'GIWA Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://sepolia-rpc-flashblocks.giwa.io'],
  blockExplorerUrls: ['https://sepolia-explorer.giwa.io'],
}

/** Add GIWA Sepolia to a wallet (EIP-3085). No account access needed —
 *  this only registers the network, so it works before connecting. */
export async function addGiwaNetwork(
  provider: EIP1193Provider,
): Promise<void> {
  await provider.request({
    method: 'wallet_addEthereumChain',
    params: [GIWA_CHAIN_PARAMS],
  })
}

async function ensureGiwaChain(provider: EIP1193Provider): Promise<void> {
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: CHAIN_HEX }],
    })
  } catch (err) {
    const e = err as { code?: number }
    if (e.code === 4902) {
      await addGiwaNetwork(provider)
    } else {
      throw err
    }
  }
}

export async function connectWallet(
  wallet: DiscoveredWallet,
): Promise<{ address: Address; walletClient: WalletClient }> {
  await ensureGiwaChain(wallet.provider)
  const accounts = (await wallet.provider.request({
    method: 'eth_requestAccounts',
  })) as string[]
  const address = accounts[0] as Address
  const walletClient = createWalletClient({
    account: address,
    chain: giwaSepolia,
    transport: custom(wallet.provider),
  })
  return { address, walletClient }
}
