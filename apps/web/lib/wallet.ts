import {
  canonicalizeJson,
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
};

export type AssayScorecardVerdict = "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
const VALID_VERDICTS = new Set<AssayScorecardVerdict>([
  "CONSISTENT",
  "QUANT_DRIFT",
  "MODEL_SWAP",
]);

/** Parse pasted CLI envelope JSON, bare scorecard JSON, or 32-byte 0x hash and compute RFC 8785 JCS SHA-256 matching CLI. */
export async function parseAndHashScorecardInput(
  rawInput: string,
): Promise<{
  scorecardSha256: `0x${string}`;
  parsedVerdict?: AssayScorecardVerdict;
}> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error(
      "Paste your Assay scorecard JSON or 32-byte 0x scorecardSha256 before submitting on-chain",
    );
  }
  if (/^0x[0-9a-fA-F]{64}$/.test(trimmed)) {
    return { scorecardSha256: trimmed as `0x${string}` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error(
      "Scorecard input must be valid JSON (from Assay CLI --out/--json) or a 32-byte 0x... SHA-256 hex digest",
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Scorecard JSON must be an object");
  }

  const obj = parsed as Record<string, unknown>;
  const scorecard =
    obj.scorecard && typeof obj.scorecard === "object" && !Array.isArray(obj.scorecard)
      ? (obj.scorecard as Record<string, unknown>)
      : obj;

  if (
    typeof scorecard.providerEns !== "string" ||
    !scorecard.providerEns.trim() ||
    typeof scorecard.claimedModelId !== "string" ||
    !scorecard.claimedModelId.trim() ||
    typeof scorecard.verdict !== "string" ||
    !VALID_VERDICTS.has(scorecard.verdict as AssayScorecardVerdict)
  ) {
    throw new Error(
      "JSON does not look like a valid Assay scorecard (expected providerEns, claimedModelId, and verdict)",
    );
  }

  const recomputed = await sha256BrowserHex(canonicalizeJson(scorecard));
  if (typeof obj.scorecardSha256 === "string" && obj.scorecardSha256.trim()) {
    if (obj.scorecardSha256.trim().toLowerCase() !== recomputed.toLowerCase()) {
      throw new Error(
        `Embedded scorecardSha256 (${obj.scorecardSha256}) does not match canonicalized scorecard digest (${recomputed})`,
      );
    }
  }
  return {
    scorecardSha256: recomputed,
    parsedVerdict: scorecard.verdict as AssayScorecardVerdict,
  };
}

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

async function verifyWalletReadyForArena(
  provider: Eip1193Provider,
  cfg: EvmChainConfig,
  arenaAddress: `0x${string}`,
): Promise<void> {
  await ensureChain(provider, cfg);
  const activeHex = String(
    (await provider.request({ method: "eth_chainId" })) ?? "",
  ).toLowerCase();
  if (activeHex !== cfg.chainHex.toLowerCase()) {
    throw new Error(
      `Wallet is connected to chain ${activeHex || "unknown"}; expected ${cfg.name} (${cfg.chainHex})`,
    );
  }
  const code = String(
    (await provider.request({
      method: "eth_getCode",
      params: [arenaAddress, "latest"],
    })) ?? "0x",
  ).toLowerCase();
  if (!code || code === "0x" || code === "0x0") {
    throw new Error(
      `No contract code deployed at AssayArena address ${arenaAddress} on ${cfg.name}`,
    );
  }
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
  const cfg = getChainConfig(params.chainId);
  await verifyWalletReadyForArena(provider, cfg, params.arenaAddress);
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
        chainId: cfg.chainHex,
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
  const cfg = getChainConfig(params.chainId);
  await verifyWalletReadyForArena(provider, cfg, params.arenaAddress);
  const data = encodePostBondCalldata(params.roundId);
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: params.from,
        to: params.arenaAddress,
        chainId: cfg.chainHex,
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
  const cfg = getChainConfig(params.chainId);
  await verifyWalletReadyForArena(provider, cfg, params.arenaAddress);
  const data = encodeSubmitVerdictCalldata(params);
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: params.from,
        to: params.arenaAddress,
        chainId: cfg.chainHex,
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
  const cfg = getChainConfig(params.chainId);
  await verifyWalletReadyForArena(provider, cfg, params.arenaAddress);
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
        chainId: cfg.chainHex,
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
  const cfg = getChainConfig(params.chainId);
  await verifyWalletReadyForArena(provider, cfg, params.arenaAddress);
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: params.from,
        to: params.arenaAddress,
        chainId: cfg.chainHex,
        data: encodeClaimRewardsCalldata(),
      },
    ],
  })) as string;
}
