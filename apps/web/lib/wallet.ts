const OPEN_ROUND_SELECTOR = "0x2d7d2695";
const POST_BOND_SELECTOR = "0xe8271fc5";
const SUBMIT_VERDICT_SELECTOR = "0x6f2dc8d3";
const SETTLE_ROUND_SELECTOR = "0x01d2adca";
const CLAIM_REWARDS_SELECTOR = "0x372500ab";

function padWordHex(value: bigint | number): string {
  return BigInt(value).toString(16).padStart(64, "0");
}

function encodeDynamicString(str: string): { hex: string; byteSize: number } {
  const bytes = new TextEncoder().encode(str);
  const strHex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const paddedDataLen = bytes.length === 0 ? 0 : Math.ceil(strHex.length / 64) * 64;
  const fullHex = `${padWordHex(bytes.length)}${strHex.padEnd(paddedDataLen, "0")}`;
  return { hex: fullHex, byteSize: fullHex.length / 2 };
}

function etherStringToWeiBigInt(amountEth: string): bigint {
  const parts = amountEth.trim().split(".");
  const whole = BigInt(parts[0] || "0");
  const fracPadded = (parts[1] || "").padEnd(18, "0").slice(0, 18);
  return whole * 10n ** 18n + BigInt(fracPadded);
}

function etherStringToWeiHex(amountEth: string): `0x${string}` {
  return `0x${etherStringToWeiBigInt(amountEth).toString(16)}`;
}

export function encodeBrowserOpenRoundCalldata(params: {
  targetCommitment: `0x${string}`;
  claimedModelId: string;
  bondEth: string;
  durationSec: bigint;
}): `0x${string}` {
  const commitment = params.targetCommitment.replace(/^0x/, "").padStart(64, "0");
  const modelEncoded = encodeDynamicString(params.claimedModelId);
  const bondWei = etherStringToWeiBigInt(params.bondEth);
  return `${OPEN_ROUND_SELECTOR}${commitment}${padWordHex(128)}${padWordHex(bondWei)}${padWordHex(params.durationSec)}${modelEncoded.hex}`;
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
  const sha = params.scorecardSha256.replace(/^0x/, "").padStart(64, "0");
  const toolEncoded = encodeDynamicString(params.toolTag);
  return `${SUBMIT_VERDICT_SELECTOR}${padWordHex(params.roundId)}${padWordHex(params.verdictCode)}${sha}${padWordHex(128)}${toolEncoded.hex}`;
}

export function encodeBrowserSettleRoundCalldata(params: {
  roundId: bigint;
  groundTruthVerdictCode: number;
  revealedTargetEns: string;
  revealedEndpoint: string;
  revealSalt: `0x${string}`;
}): `0x${string}` {
  const ensEncoded = encodeDynamicString(params.revealedTargetEns);
  const urlEncoded = encodeDynamicString(params.revealedEndpoint);
  const salt = params.revealSalt.replace(/^0x/, "").padStart(64, "0");
  const ensOffset = 160;
  const urlOffset = ensOffset + ensEncoded.byteSize;
  return `${SETTLE_ROUND_SELECTOR}${padWordHex(params.roundId)}${padWordHex(params.groundTruthVerdictCode)}${padWordHex(ensOffset)}${padWordHex(urlOffset)}${salt}${ensEncoded.hex}${urlEncoded.hex}`;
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
  const data = encodeBrowserPostBondCalldata(params.roundId);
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
  const data = encodeBrowserSubmitVerdictCalldata(params);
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
  const data = encodeBrowserSettleRoundCalldata(params);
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
        data: CLAIM_REWARDS_SELECTOR,
      },
    ],
  })) as string;
}
