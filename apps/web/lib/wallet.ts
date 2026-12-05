const POST_BOND_SELECTOR = "0xe8271fc5";
const SUBMIT_VERDICT_SELECTOR = "0x6f2dc8d3";

function padWordHex(value: bigint | number): string {
  return BigInt(value).toString(16).padStart(64, "0");
}

function encodeBrowserPostBondCalldata(roundId: bigint): `0x${string}` {
  return `${POST_BOND_SELECTOR}${padWordHex(roundId)}`;
}

function encodeBrowserSubmitVerdictCalldata(params: {
  roundId: bigint;
  verdictCode: number;
  scorecardSha256: `0x${string}`;
  toolTag: string;
}): `0x${string}` {
  const bytes = new TextEncoder().encode(params.toolTag);
  const strHex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const paddedLen = Math.max(64, Math.ceil(strHex.length / 64) * 64);
  const sha = params.scorecardSha256.replace(/^0x/, "").padStart(64, "0");
  return `${SUBMIT_VERDICT_SELECTOR}${padWordHex(params.roundId)}${padWordHex(params.verdictCode)}${sha}${padWordHex(128)}${padWordHex(bytes.length)}${strHex.padEnd(paddedLen, "0")}`;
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
  return CHAIN_MAP[id] ?? CHAIN_MAP[8453];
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

function etherStringToWeiHex(amountEth: string): `0x${string}` {
  const parts = amountEth.trim().split(".");
  const whole = BigInt(parts[0] || "0");
  const fracPadded = (parts[1] || "").padEnd(18, "0").slice(0, 18);
  const wei = whole * 10n ** 18n + BigInt(fracPadded);
  return `0x${wei.toString(16)}`;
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

/** Broadcast `AssayArena.postBondToEnter(roundId)` on-chain and return the transaction hash. */
export async function sendArenaBondTx(params: {
  arenaAddress: `0x${string}`;
  from: `0x${string}`;
  roundId: bigint;
  bondEth: string;
  chainId?: number;
}): Promise<string> {
  const provider = getEthereumProvider();
  if (!provider) {
    throw new Error("Browser wallet disconnected");
  }
  await ensureChain(provider, getChainConfig(params.chainId));
  const data = encodeBrowserPostBondCalldata(params.roundId);
  const txHash = (await provider.request({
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
  return txHash;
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
  if (!provider) {
    throw new Error("Browser wallet disconnected");
  }
  await ensureChain(provider, getChainConfig(params.chainId));
  const data = encodeBrowserSubmitVerdictCalldata(params);
  const txHash = (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: params.from,
        to: params.arenaAddress,
        data,
      },
    ],
  })) as string;
  return txHash;
}
