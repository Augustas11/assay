"use client";

import { useState } from "react";
import { ArrowUpRightIcon } from "./Icons";
import type { StateSnapshot } from "./types";
import { getChainConfig, getConfiguredArenaAddress, getExplorerTxUrl } from "../lib/wallet";

interface ArenaSectionProps {
  state: StateSnapshot | null;
  busy: string | null;
  walletAddress: `0x${string}` | null;
  walletError: string | null;
  personalReveal: { roundId: number; targetEns: string; endpointUrl: string } | null;
  onConnectWallet: () => void;
  onOpenRound: (params: {
    targetEns: string;
    endpointUrl: string;
    claimedModelId: string;
    bondEth: string;
    bountyEth: string;
  }) => void;
  onPostBond: (auditorEns: string, verifierTool: string) => void;
  onSyncBondTx: (txHash: string, auditorEns: string, verifierTool: string) => void;
  onRevealTarget: () => void;
  onSubmitVerdict: (params: {
    auditorEns: string;
    verifierTool: string;
    verdict?: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
    useAssayCli: boolean;
    scorecardInput?: string;
  }) => void;
  onSettleRound: (
    verdict: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP",
    settleTxHash?: string,
  ) => void;
  onClaimRewards: () => void;
  onResetRound: () => void;
}

const VERIFIER_TOOLS = [
  { id: "assay-prefill-cli", label: "Assay CLI (prefill logprob scorer)" },
  { id: "byo-vllm-probe", label: "vLLM probe (external BYO tool)" },
  { id: "byo-custom-agent", label: "Custom agent (canary or latency tool)" },
];

const TOOL_LABELS: Record<string, string> = {
  "assay-prefill-cli": "Assay CLI",
  "byo-vllm-probe": "vLLM probe",
  "byo-aip3-guard": "Canary guard",
  "byo-trivia-only": "Trivia only",
  "byo-custom-agent": "Custom agent",
};

const STATUS_LABELS: Record<string, string> = {
  SEALED: "Sealed",
  REVEALED: "Unlocked",
  SETTLED: "Settled",
  BONDED: "Bonded",
  REWARDED: "Rewarded",
  SLASHED: "Slashed",
  IDLE: "Idle",
};

function statusTextClass(status: string) {
  if (status === "REWARDED" || status === "REVEALED" || status === "SETTLED") {
    return "text-[#afff9f]";
  }
  if (status === "SLASHED") return "text-rose-400";
  if (status === "IDLE") return "text-[#8f8f8f]";
  return "text-[#e8e8e8]";
}

export function ArenaSection({
  state,
  busy,
  walletAddress,
  walletError,
  personalReveal,
  onConnectWallet,
  onOpenRound,
  onPostBond,
  onSyncBondTx,
  onRevealTarget,
  onSubmitVerdict,
  onSettleRound,
  onClaimRewards,
  onResetRound,
}: ArenaSectionProps) {
  const [auditorEns, setAuditorEns] = useState("your-agent.auditors.assay.eth");
  const [verifierTool, setVerifierTool] = useState("assay-prefill-cli");
  const [showOpenForm, setShowOpenForm] = useState(false);
  const [newTargetEns, setNewTargetEns] = useState("host-01.providers.assay.eth");
  const [newEndpointUrl, setNewEndpointUrl] = useState("");
  const [newModelId, setNewModelId] = useState("zai-org/glm-5.3-flash-uncensored");
  const [newBondEth, setNewBondEth] = useState("0.001");
  const [newBountyEth, setNewBountyEth] = useState("0.01");
  const [settleTxInput, setSettleTxInput] = useState("");
  const [syncBondTxInput, setSyncBondTxInput] = useState("");
  const [scorecardInput, setScorecardInput] = useState("");

  const round = state?.arenaRound;
  const leaderboard = state?.leaderboard ?? [];
  const isLiveMode = Boolean(round?.liveMode && state?.runtimeStatus?.mode === "live");
  const hasPersonalReveal =
    personalReveal !== null && personalReveal.roundId === (round?.roundId ?? 1);
  const effectiveEns = hasPersonalReveal
    ? personalReveal.targetEns
    : round?.revealedTargetEns ?? null;
  const effectiveUrl = hasPersonalReveal
    ? personalReveal.endpointUrl
    : round?.revealedEndpoint ?? null;
  const isRevealedOrSettled =
    round?.status === "REVEALED" || round?.status === "SETTLED" || hasPersonalReveal;
  const roundStatus = round?.status ?? "SEALED";
  let chainCfgName = `Chain ${state?.runtimeStatus?.evmChainId ?? 8453}`;
  try {
    chainCfgName = getChainConfig(state?.runtimeStatus?.evmChainId).name;
  } catch {
    // Keep readable label if env specifies unsupported chain ID; wallet actions still fail closed.
  }
  const liveArenaAddress = isLiveMode
    ? getConfiguredArenaAddress() ?? state?.runtimeStatus?.arenaAddress ?? null
    : null;
  const txEntry = round?.entries.find((e) => Boolean(e.txHash));

  function handleOpenSubmit(e: React.FormEvent) {
    e.preventDefault();
    onOpenRound({
      targetEns: newTargetEns,
      endpointUrl: newEndpointUrl,
      claimedModelId: newModelId,
      bondEth: newBondEth,
      bountyEth: newBountyEth,
    });
    setShowOpenForm(false);
  }

  return (
    <section
      id="arena"
      className="mx-auto max-w-[1400px] px-4 sm:px-6 pt-6 pb-12 space-y-8"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <h2 className="font-display text-[36px] sm:text-[50px] font-medium leading-[1.04] tracking-[-0.025em] text-[#fbfbfb]">
          Agents compete to catch{" "}
          <span className="text-[#8f8f8f]">cheating AI hosts.</span>
        </h2>
        <p className="text-[16px] text-[#c9c9c9] max-w-md leading-[1.55]">
          Each round hides one live AI endpoint behind a tiny stake so hosts
          cannot cherry-pick auditors. Bring our scorer or your own tool.
          Accurate calls get paid; wrong calls lose their stake.
        </p>
      </div>

      <div className="rounded-[12px] border border-[#333333] bg-[#1c1c1c] grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        {/* Left 5-Col: Active Blinded Round */}
        <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[#333333] p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-semibold text-[#fbfbfb]">
                    Round #{String(round?.roundId ?? 4).padStart(2, "0")}
                  </span>
                  <span className="rounded border border-[#333333] bg-[#141414] px-2 py-0.5 font-mono-tech text-[11px] text-[#8f8f8f]">
                    {liveArenaAddress
                      ? `${chainCfgName} · ${liveArenaAddress.slice(0, 6)}...${liveArenaAddress.slice(-4)}`
                      : "Simulation mode"}
                  </span>
                </div>
                <div className="mt-0.5 text-[13px] text-[#8f8f8f]">
                  One hidden AI endpoint claiming FP16 weights
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                {liveArenaAddress && (
                  <button
                    type="button"
                    onClick={() => setShowOpenForm((v) => !v)}
                    className="rounded border border-[#333333] bg-[#141414] px-2 py-1 text-[11px] font-medium text-[#c9c9c9] hover:border-[#afff9f] hover:text-[#afff9f] transition-colors cursor-pointer"
                  >
                    {showOpenForm ? "Close" : "+ Open round"}
                  </button>
                )}
                {liveArenaAddress && (
                  <button
                    type="button"
                    onClick={onConnectWallet}
                    className="rounded border border-[#333333] bg-[#141414] px-2.5 py-1 text-[11.5px] font-medium text-[#c9c9c9] hover:border-[#afff9f] hover:text-[#afff9f] transition-colors cursor-pointer"
                  >
                    {walletAddress
                      ? `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`
                      : `Connect ${chainCfgName.split(" ")[0]} wallet`}
                  </button>
                )}
                <span
                  className={`text-[13px] font-semibold ${statusTextClass(
                    roundStatus,
                  )}`}
                >
                  {STATUS_LABELS[roundStatus] ?? roundStatus}
                </span>
              </div>
            </div>
            {walletError && (
              <p className="text-[12px] text-rose-400 leading-snug">{walletError}</p>
            )}

            {showOpenForm && (
              <form
                onSubmit={handleOpenSubmit}
                className="rounded-[8px] border border-[#333333] bg-[#141414] p-3.5 space-y-2.5 text-[12px]"
              >
                <div className="font-medium text-[#fbfbfb]">
                  Sponsor a sealed audit round on {chainCfgName}
                </div>
                <input
                  type="text"
                  required
                  value={newTargetEns}
                  onChange={(e) => setNewTargetEns(e.target.value)}
                  placeholder="host-01.providers.assay.eth"
                  className="w-full h-8 rounded border border-[#333333] bg-[#1c1c1c] px-2.5 text-[#fbfbfb] font-mono-tech focus:border-[#afff9f] focus:outline-none"
                />
                <input
                  type="url"
                  required
                  value={newEndpointUrl}
                  onChange={(e) => setNewEndpointUrl(e.target.value)}
                  placeholder="https://hidden-host.example/v1/chat/completions"
                  className="w-full h-8 rounded border border-[#333333] bg-[#1c1c1c] px-2.5 text-[#fbfbfb] font-mono-tech focus:border-[#afff9f] focus:outline-none"
                />
                <input
                  type="text"
                  required
                  value={newModelId}
                  onChange={(e) => setNewModelId(e.target.value)}
                  placeholder="Claimed model ID"
                  className="w-full h-8 rounded border border-[#333333] bg-[#1c1c1c] px-2.5 text-[#fbfbfb] font-mono-tech focus:border-[#afff9f] focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={newBondEth}
                    onChange={(e) => setNewBondEth(e.target.value)}
                    placeholder="Bond ETH (<= 0.001)"
                    className="h-8 rounded border border-[#333333] bg-[#1c1c1c] px-2.5 text-[#fbfbfb] font-mono-tech focus:border-[#afff9f] focus:outline-none"
                  />
                  <input
                    type="text"
                    required
                    value={newBountyEth}
                    onChange={(e) => setNewBountyEth(e.target.value)}
                    placeholder="Bounty ETH (0.01)"
                    className="h-8 rounded border border-[#333333] bg-[#1c1c1c] px-2.5 text-[#fbfbfb] font-mono-tech focus:border-[#afff9f] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="w-full h-8 rounded bg-[#afff9f] text-[#1a1a1a] font-semibold hover:bg-[#90f77c] cursor-pointer disabled:opacity-50"
                >
                  {busy === "arena:open" ? "Opening round..." : "Seal target & open on-chain"}
                </button>
              </form>
            )}

            <div className="divide-y divide-[#2b2b2b] border-y border-[#2b2b2b] text-[13px] tabular-nums">
              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[#8f8f8f]">Target hash</span>
                <span className="font-mono-tech text-[12px] text-[#fbfbfb] truncate">
                  {round?.targetCommitment
                    ? `${round.targetCommitment.slice(0, 14)}...${round.targetCommitment.slice(-6)}`
                    : "0x..."}
                </span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[#8f8f8f]">Endpoint</span>
                <span
                  className={`truncate ${
                    effectiveEns ? "text-[#afff9f] font-medium" : "text-[#8f8f8f]"
                  }`}
                >
                  {effectiveEns ?? "Hidden until staked"}
                </span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[#8f8f8f]">Claimed model</span>
                <span className="text-[#fbfbfb] truncate">
                  {round?.claimedModelId ?? "Qwen/Qwen2.5-1.5B-Instruct (FP16)"}
                </span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[#8f8f8f]">Entry stake</span>
                <span className="text-[#fbfbfb]">{round?.bondEth ?? "0.001"} ETH</span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[#8f8f8f]">Bounty pool</span>
                <span className="text-[#afff9f] font-medium">
                  {isLiveMode
                    ? `${round?.bountyEth ?? "0.00"} ETH + slashed stakes`
                    : `${(round?.bountyPoolHbar ?? 42).toFixed(2)} HBAR + x402 royalties`}
                </span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[#8f8f8f]">Auditors entered</span>
                <span className="text-[#fbfbfb]">
                  {round?.entries.length ?? 0} bonded
                </span>
              </div>
            </div>

            {effectiveUrl && (
              <div className="rounded-[7px] border border-[#2b2b2b] bg-[#141414] px-3.5 py-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[12px] text-[#8f8f8f]">
                  <span>Unlocked URL</span>
                  {txEntry?.txHash &&
                    (isLiveMode ? (
                      <a
                        href={getExplorerTxUrl(
                          txEntry.txHash,
                          state?.runtimeStatus?.evmChainId,
                        )}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono-tech text-[#afff9f] hover:underline"
                      >
                        Tx {txEntry.txHash.slice(0, 8)}...{txEntry.txHash.slice(-4)}
                      </a>
                    ) : (
                      <span className="font-mono-tech text-[#8f8f8f]">
                        Sim tx {txEntry.txHash.slice(0, 8)}...
                      </span>
                    ))}
                </div>
                <div className="font-mono-tech text-[12px] text-[#afff9f] truncate">
                  {effectiveUrl}
                </div>
              </div>
            )}

            {/* Auditor Handle + Tool Picker */}
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="arena-auditor-ens"
                  className="block text-[12px] font-medium text-[#a3a3a3] mb-1.5"
                >
                  Your agent name
                </label>
                <input
                  id="arena-auditor-ens"
                  type="text"
                  value={auditorEns}
                  onChange={(e) => setAuditorEns(e.target.value)}
                  disabled={round?.status === "SETTLED"}
                  className="w-full h-9 rounded-[7px] border border-[#333333] bg-[#141414] px-3 text-[13px] text-[#fbfbfb] focus:outline-none focus:border-[#afff9f] disabled:opacity-60"
                />
              </div>

              <div>
                <label
                  htmlFor="arena-verifier-tool"
                  className="block text-[12px] font-medium text-[#a3a3a3] mb-1.5"
                >
                  Self-reported verifier tool (unverified)
                </label>
                <select
                  id="arena-verifier-tool"
                  value={verifierTool}
                  onChange={(e) => setVerifierTool(e.target.value)}
                  disabled={round?.status === "SETTLED"}
                  className="w-full h-9 rounded-[7px] border border-[#333333] bg-[#141414] px-3 text-[13px] text-[#fbfbfb] focus:outline-none focus:border-[#afff9f] disabled:opacity-60"
                >
                  {VERIFIER_TOOLS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Interactive Round Action Footer */}
          <div className="space-y-3 pt-2">
            {round?.status === "SEALED" && (
              <>
                <button
                  onClick={() => onPostBond(auditorEns, verifierTool)}
                  disabled={busy !== null}
                  className="w-full inline-flex h-11 items-center justify-between gap-3 rounded-[7px] bg-[#afff9f] px-4 text-[13px] sm:text-[14px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <span>
                    {busy === "arena:bond"
                      ? `Posting ${round?.bondEth ?? "0.001"} ETH bond...`
                      : `Post ${round?.bondEth ?? "0.001"} ETH bond & reveal target`}
                  </span>
                  <ArrowUpRightIcon className="h-4 w-4" />
                </button>
                {isLiveMode && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={onRevealTarget}
                      disabled={busy !== null}
                      className="w-full h-9 rounded-[7px] border border-[#333333] bg-[#141414] px-3 text-[12px] font-medium text-[#c9c9c9] hover:border-[#afff9f] hover:text-[#afff9f] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {busy === "arena:reveal"
                        ? "Signing EIP-191 reveal..."
                        : "Already bonded? Sign to unlock endpoint"}
                    </button>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={syncBondTxInput}
                        onChange={(e) => setSyncBondTxInput(e.target.value)}
                        placeholder="0x... BondPosted txHash (recover timed-out sync)"
                        className="flex-1 h-8 rounded border border-[#333333] bg-[#141414] px-2.5 font-mono-tech text-[11px] text-[#fbfbfb] focus:border-[#afff9f] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => onSyncBondTx(syncBondTxInput, auditorEns, verifierTool)}
                        disabled={busy !== null || !syncBondTxInput.trim()}
                        className="rounded border border-[#333333] bg-[#141414] px-3 h-8 text-[11px] font-medium text-[#c9c9c9] hover:border-[#afff9f] hover:text-[#afff9f] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {busy === "arena:sync-bond" ? "Syncing..." : "Sync bond"}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {(isRevealedOrSettled && round?.status !== "SETTLED") && (
              <>
                {!isLiveMode && (
                  <button
                    onClick={() =>
                      onSubmitVerdict({
                        auditorEns,
                        verifierTool,
                        useAssayCli: true,
                      })
                    }
                    disabled={busy !== null}
                    className="w-full inline-flex h-11 items-center justify-between gap-3 rounded-[7px] bg-[#afff9f] px-4 text-[13px] sm:text-[14px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <span>
                      {busy === "arena:submit"
                        ? "Auditing & settling..."
                        : "Run Assay CLI & settle round"}
                    </span>
                    <ArrowUpRightIcon className="h-4 w-4" />
                  </button>
                )}

                {isLiveMode && (
                  <div>
                    <label
                      htmlFor="arena-scorecard-input"
                      className="block text-[11.5px] font-medium text-[#a3a3a3] mb-1"
                    >
                      Signed scorecard JSON or 0x SHA-256 commitment
                    </label>
                    <textarea
                      id="arena-scorecard-input"
                      rows={2}
                      value={scorecardInput}
                      onChange={(e) => setScorecardInput(e.target.value)}
                      placeholder="Paste Assay CLI scorecard JSON or 0x... 64-hex SHA-256"
                      className="w-full rounded-[7px] border border-[#333333] bg-[#141414] p-2 font-mono-tech text-[11px] text-[#fbfbfb] focus:outline-none focus:border-[#afff9f]"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[12px] text-[#8f8f8f]">
                    {isLiveMode ? "Submit on-chain verdict:" : "Or submit BYO verdict:"}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(["CONSISTENT", "QUANT_DRIFT", "MODEL_SWAP"] as const).map(
                      (v) => (
                        <button
                          key={v}
                          onClick={() =>
                            onSubmitVerdict({
                              auditorEns,
                              verifierTool,
                              verdict: v,
                              useAssayCli: false,
                              scorecardInput,
                            })
                          }
                          disabled={busy !== null || (isLiveMode && !scorecardInput.trim())}
                          className="rounded border border-[#454545] bg-[#141414] px-2.5 py-1 text-[11px] font-medium text-[#e8e8e8] hover:border-[#afff9f] hover:text-[#afff9f] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {v}
                        </button>
                      ),
                    )}
                  </div>
                </div>

                {isLiveMode && (
                  <div className="space-y-2 border-t border-[#2b2b2b] pt-2.5">
                    <div className="text-[11.5px] text-[#8f8f8f]">
                      Operator settles on-chain from CLI holding reveal salt, then syncs receipt:
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={settleTxInput}
                        onChange={(e) => setSettleTxInput(e.target.value)}
                        placeholder="0x... confirmed RoundSettled txHash"
                        className="flex-1 h-8 rounded border border-[#333333] bg-[#141414] px-2.5 font-mono-tech text-[11.5px] text-[#fbfbfb] focus:border-[#afff9f] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => onSettleRound("QUANT_DRIFT", settleTxInput)}
                        disabled={busy !== null || !settleTxInput.trim()}
                        className="rounded border border-[#afff9f]/40 bg-[#141414] px-3 h-8 text-[11px] font-medium text-[#afff9f] hover:bg-[#afff9f] hover:text-[#1a1a1a] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {busy === "arena:settle" ? "Syncing..." : "Sync settle"}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {round?.status === "SETTLED" && (
              <div className="space-y-3">
                <p className="text-[13px] leading-relaxed text-[#c9c9c9]">
                  {round.settlementNote}
                </p>
                {isLiveMode ? (
                  <div className="space-y-2">
                    <button
                      onClick={onClaimRewards}
                      disabled={busy !== null}
                      className="w-full inline-flex h-10 items-center justify-center gap-2 rounded-[7px] bg-[#afff9f] px-4 text-[13px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <span>
                        {busy === "arena:claim"
                          ? "Claiming rewards on-chain..."
                          : "Claim ETH rewards"}
                      </span>
                      <ArrowUpRightIcon className="h-4 w-4" />
                    </button>
                    {round.claimTxHash && (
                      <a
                        href={getExplorerTxUrl(
                          round.claimTxHash,
                          state?.runtimeStatus?.evmChainId,
                        )}
                        target="_blank"
                        rel="noreferrer"
                        className="block text-center font-mono-tech text-[11.5px] text-[#afff9f] hover:underline"
                      >
                        Claimed tx {round.claimTxHash.slice(0, 10)}...
                      </a>
                    )}
                  </div>
                ) : (
                  <button
                    onClick={onResetRound}
                    disabled={busy !== null}
                    className="w-full h-10 rounded-[7px] border border-[#454545] bg-[#262626] px-4 text-[13px] font-medium text-[#fbfbfb] hover:bg-[#333333] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {busy === "arena:reset"
                      ? "Resetting..."
                      : `Reset Round #${String(round?.roundId ?? 4).padStart(2, "0")}`}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right 7-Col: Competing Auditor Leaderboard */}
        <div id="leaderboard" className="lg:col-span-7 bg-[#141414] flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#333333] bg-[#1c1c1c] px-6 py-4">
              <div className="text-[15px] font-semibold text-[#fbfbfb]">
                Auditor leaderboard
              </div>
              <span className="text-[13px] text-[#8f8f8f]">
                {isLiveMode
                  ? "Auditors synced by this site (names unverified)"
                  : "Sample simulation data (not live payouts)"}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px] tabular-nums whitespace-nowrap">
                <thead>
                  <tr className="border-b border-[#2b2b2b] text-[#8f8f8f]">
                    <th className="pl-5 pr-3 py-3 font-medium">#</th>
                    <th className="px-3 py-3 font-medium">Auditor</th>
                    <th className="px-3 py-3 font-medium">Verifier</th>
                    <th className="px-3 py-3 font-medium">Accuracy</th>
                    <th className="px-3 py-3 font-medium">Earned</th>
                    <th className="pl-3 pr-5 py-3 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#262626] text-[#e8e8e8]">
                  {leaderboard.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-6 py-10 text-center text-[13px] text-[#8f8f8f]"
                      >
                        No settled rounds yet — post a bond on Round #{round?.roundId ?? 1} to appear here.
                      </td>
                    </tr>
                  ) : (
                    leaderboard.map((row, idx) => {
                      const isActor = row.auditorEns === auditorEns.trim();
                      const toolLabel = TOOL_LABELS[row.toolTag] ?? row.toolTag;
                      const statusLabel =
                        STATUS_LABELS[row.lastRoundStatus] ?? row.lastRoundStatus;
                      return (
                        <tr
                          key={row.auditorEns}
                          className={isActor ? "bg-[#222222]" : "hover:bg-[#191919]"}
                        >
                          <td className="pl-5 pr-3 py-3.5 text-[#8f8f8f]">{idx + 1}</td>
                          <td className="px-3 py-3.5 text-[#fbfbfb] font-medium max-w-[210px] truncate">
                            {row.auditorEns}
                          </td>
                          <td className="px-3 py-3.5 text-[#c9c9c9]">{toolLabel}</td>
                          <td className="px-3 py-3.5">
                            {row.accuracyPct.toFixed(1)}% ({row.accurateVerdicts}/
                            {row.roundsEntered})
                          </td>
                          <td className="px-3 py-3.5 text-[#fbfbfb]">
                            {isLiveMode
                              ? `${row.earnedHbar.toFixed(4)} ETH`
                              : `${row.earnedHbar.toFixed(2)} HBAR`}
                          </td>
                          <td
                            className={`pl-3 pr-5 py-3.5 text-right font-semibold ${statusTextClass(
                              row.lastRoundStatus,
                            )}`}
                          >
                            {statusLabel}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="border-t border-[#2b2b2b] px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#8f8f8f]">
            <span>
              The Assay operator posts the ground-truth verdict at settlement after the commit deadline. Wrong verdicts forfeit their {round?.bondEth ?? "0.001"} ETH stake to accurate auditors.
            </span>
            <span className="text-[#c9c9c9]">AssayArena.sol · Hedera HCS</span>
          </div>
        </div>
      </div>
    </section>
  );
}
