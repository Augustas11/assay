import {
  encodeClaimRewardsCalldata,
  encodeOpenRoundCalldata,
  encodePostBondCalldata,
  encodeSettleRoundCalldata,
  encodeSubmitVerdictCalldata,
  parseStrictPositiveEther,
} from "@assay/bloxchain-guard/abi";

export function encodeBrowserOpenRoundCalldata(params: {
  targetCommitment: `0x${string}`;
  claimedModelId: string;
  bondEth: string;
  durationSec: bigint;
}): `0x${string}` {
  return encodeOpenRoundCalldata({
    targetCommitment: params.targetCommitment,
    claimedModelId: params.claimedModelId,
    bondWei: parseStrictPositiveEther(params.bondEth),
    durationSec: params.durationSec,
  });
}

function etherStringToWeiHex(amountEth: string): `0x${string}` {
  return `0x${parseStrictPositiveEther(amountEth).toString(16)}`;
}

/** Browser-safe SHA-256 hex digest using Web Crypto API. */
export async function sha256BrowserHex(input: string): Promise<`0x${string}`> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  const hex = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return `0x${hex}`;
}

export interface EvmChainConfig {
  chainId: number;
  chainHex: `0x${string}`;
  name: string;
  rpcUrl: string;
  explorerUrl: string;
  nativeName: string;
  nativeSymbol: string;
}

const CHAIN_MAP: Record<number, EvmChainConfig> = {
  8453: {
    chainId: 8453,
    chainHex: "0x2105",
    name: "Base Mainnet",
    rpcUrl: "https://mainnet.base.org",
    explorerUrl: "https://basescan.org",
    nativeName: "Ether",
    nativeSymbol: "ETH",
  },
  84532: {
    chainId: 84532,
    chainHex: "0x14a34",
    name: "Base Sepolia",
    rpcUrl: "https://sepolia.base.org",
    explorerUrl: "https://sepolia.basescan.org",
    nativeName: "Sepolia Ether",
    nativeSymbol: "ETH",
  },
  1: {
    chainId: 1,
    chainHex: "0x1",
    name: "Ethereum Mainnet",
    rpcUrl: "https://ethereum-rpc.publicnode.com",
    explorerUrl: "https://etherscan.io",
    nativeName: "Ether",
    nativeSymbol: "ETH",
  },
  295: {
    chainId: 295,
    chainHex: "0x127",
    name: "Hedera Mainnet",
    rpcUrl: "https://mainnet.hashio.io/api",
    explorerUrl: "https://hashscan.io/mainnet",
    nativeName: "HBAR",
    nativeSymbol: "HBAR",
  },
  11155111: {
    chainId: 11155111,
    chainHex: "0xaa36a7",
    name: "Sepolia",
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    explorerUrl: "https://sepolia.etherscan.io",
    nativeName: "Sepolia Ether",
    nativeSymbol: "ETH",
  },
};

interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

function getEthereumProvider(): Eip1193Provider | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { ethereum?: Eip1193Provider };
  return w.ethereum ?? null;
}

export function getChainConfig(chainIdOverride?: number): EvmChainConfig {
  const envId = Number(process.env.NEXT_PUBLIC_ASSAY_CHAIN_ID ?? 8453);
  const id = chainIdOverride ?? (Number.isFinite(envId) && envId > 0 ? envId : 8453);
  const cfg = CHAIN_MAP[id];
  if (!cfg) {
    throw new Error(`Unsupported EVM chain ID: ${id}`);
  }
  return cfg;
}

export function getConfiguredArenaAddress(): `0x${string}` | null {
  const raw = process.env.NEXT_PUBLIC_ASSAY_ARENA_ADDRESS?.trim();
  if (!raw || !/^0x[0-9a-fA-F]{40}$/.test(raw)) return null;
  if (raw === "0x0000000000000000000000000000000000000000") return null;
  return raw as `0x${string}`;
}

export function getExplorerTxUrl(txHash: string, chainId?: number): string {
  const cfg = getChainConfig(chainId);
  return `${cfg.explorerUrl}/tx/${txHash}`;
}

async function ensureChain(provider: Eip1193Provider, cfg: EvmChainConfig): Promise<void> {
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: cfg.chainHex }],
    });
  } catch (err) {
    const code = (err as { code?: number } | null)?.code;
    if (code === 4902) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: cfg.chainHex,
            chainName: cfg.name,
            rpcUrls: [cfg.rpcUrl],
            blockExplorerUrls: [cfg.explorerUrl],
            nativeCurrency: {
              name: cfg.nativeName,
              symbol: cfg.nativeSymbol,
              decimals: 18,
            },
          },
        ],
      });
      return;
    }
    throw err;
  }
}

/** Poll EIP-1193 provider until a broadcasted transaction receipt is mined (up to 30s). */
export async function waitForWalletTxConfirmation(txHash: string): Promise<void> {
  const provider = getEthereumProvider();
  if (!provider) return;
  for (let i = 0; i < 20; i++) {
    const receipt = (await provider.request({
      method: "eth_getTransactionReceipt",
      params: [txHash],
    })) as { status?: string } | null;
    if (receipt) {
      if (receipt.status === "0x0") {
        throw new Error(`On-chain transaction reverted (${txHash.slice(0, 10)}...)`);
      }
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(
    `Timed out waiting for on-chain confirmation (${txHash.slice(0, 10)}...); verify the transaction in your explorer and use Sync existing bond if confirmed`,
  );
}

/** Connect an injected EIP-1193 wallet and switch it to Assay's configured EVM chain (default Base Mainnet). */
export async function connectEvmWallet(chainIdOverride?: number): Promise<`0x${string}`> {
  const provider = getEthereumProvider();
  if (!provider) {
    throw new Error("No browser wallet detected (install MetaMask, Coinbase Wallet, or Rabby)");
  }
  const accounts = (await provider.request({
    method: "eth_requestAccounts",
  })) as string[];
  const address = accounts?.[0];
  if (!address) {
    throw new Error("Wallet did not return an active account");
  }
  await ensureChain(provider, getChainConfig(chainIdOverride));
  return address as `0x${string}`;
}

/** Broadcast `AssayArena.openRound(...)` on-chain with bounty ETH and return txHash. */
export async function sendArenaOpenRoundTx(params: {
  arenaAddress: `0x${string}`;
  from: `0x${string}`;
  targetCommitment: `0x${string}`;
  claimedModelId: string;
  bondEth: string;
  bountyEth: string;
  durationSec: bigint;
  chainId?: number;
}): Promise<string> {
  const provider = getEthereumProvider();
  if (!provider) throw new Error("Browser wallet disconnected");
  await ensureChain(provider, getChainConfig(params.chainId));
  const data = encodeBrowserOpenRoundCalldata({
    targetCommitment: params.targetCommitment,
    claimedModelId: params.claimedModelId,
    bondEth: params.bondEth,
    durationSec: params.durationSec,
  });
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: params.from,
        to: params.arenaAddress,
        value: etherStringToWeiHex(params.bountyEth),
        data,
      },
    ],
  })) as string;
}

/** Broadcast `AssayArena.postBondToEnter(roundId)` on-chain and return the transaction hash. */
export async function sendArenaBondTx(params: {
  arenaAddress: `0x${string}`;
  from: `0x${string}`;
  roundId: bigint;
  bondEth: string;
  chainId?: number;
}): Promise<string> {
  const provider = getEthereumProvider();
  if (!provider) throw new Error("Browser wallet disconnected");
  await ensureChain(provider, getChainConfig(params.chainId));
  const data = encodePostBondCalldata(params.roundId);
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: params.from,
        to: params.arenaAddress,
        value: etherStringToWeiHex(params.bondEth),
        data,
      },
    ],
  })) as string;
}

/** Broadcast `AssayArena.submitVerdict(...)` on-chain and return the transaction hash. */
export async function sendArenaVerdictTx(params: {
  arenaAddress: `0x${string}`;
  from: `0x${string}`;
  roundId: bigint;
  verdictCode: number;
  scorecardSha256: `0x${string}`;
  toolTag: string;
  chainId?: number;
}): Promise<string> {
  const provider = getEthereumProvider();
  if (!provider) throw new Error("Browser wallet disconnected");
  await ensureChain(provider, getChainConfig(params.chainId));
  const data = encodeSubmitVerdictCalldata(params);
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: params.from,
        to: params.arenaAddress,
        data,
      },
    ],
  })) as string;
}

/** Broadcast `AssayArena.settleRound(...)` on-chain from governance and return txHash. */
export async function sendArenaSettleRoundTx(params: {
  arenaAddress: `0x${string}`;
  from: `0x${string}`;
  roundId: bigint;
  groundTruthVerdictCode: number;
  revealedTargetEns: string;
  revealedEndpoint: string;
  revealSalt: `0x${string}`;
  chainId?: number;
}): Promise<string> {
  const provider = getEthereumProvider();
  if (!provider) throw new Error("Browser wallet disconnected");
  await ensureChain(provider, getChainConfig(params.chainId));
  const data = encodeSettleRoundCalldata({
    roundId: params.roundId,
    groundTruthVerdict: params.groundTruthVerdictCode,
    revealedTargetEns: params.revealedTargetEns,
    revealedEndpoint: params.revealedEndpoint,
    revealSalt: params.revealSalt,
  });
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: params.from,
        to: params.arenaAddress,
        data,
      },
    ],
  })) as string;
}

/** Sign a challenge message via EIP-191 `personal_sign` to prove wallet ownership for bonded target reveal. */
export async function signArenaRevealMessage(
  from: `0x${string}`,
  message: string,
): Promise<`0x${string}`> {
  const provider = getEthereumProvider();
  if (!provider) throw new Error("Browser wallet disconnected");
  const bytes = new TextEncoder().encode(message);
  const msgHex = `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  return (await provider.request({
    method: "personal_sign",
    params: [msgHex, from],
  })) as `0x${string}`;
}

/** Broadcast `AssayArena.claimRewards()` on-chain and return txHash. */
export async function sendArenaClaimRewardsTx(params: {
  arenaAddress: `0x${string}`;
  from: `0x${string}`;
  chainId?: number;
}): Promise<string> {
  const provider = getEthereumProvider();
  if (!provider) throw new Error("Browser wallet disconnected");
  await ensureChain(provider, getChainConfig(params.chainId));
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: params.from,
        to: params.arenaAddress,
        data: encodeClaimRewardsCalldata(),
      },
    ],
  })) as string;
}
