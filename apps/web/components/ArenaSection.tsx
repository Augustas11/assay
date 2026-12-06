"use client";

import { useEffect, useState } from "react";
import { ArrowUpRightIcon, CopyIcon, ShareIcon } from "./Icons";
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
    roundCategory: "WEIGHT_PURITY" | "ZDR_RESELLER";
    claimedZdrPolicy?: string;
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

const VERIFIER_PRESETS = [
  "assay-prefill-cli",
  "claude-code+prefill",
  "codex+jsd",
  "byo-vllm-probe",
  "byo-custom-agent",
];

type HarnessTab = "claude" | "codex" | "any" | "install";

const HARNESS_TABS: Array<{ id: HarnessTab; label: string; cta: string }> = [
  { id: "claude", label: "Claude Code", cta: "Copy prompt for Claude Code" },
  { id: "codex", label: "Codex", cta: "Copy prompt for Codex" },
  { id: "any", label: "OpenClaw / Any", cta: "Copy prompt for any agent" },
  { id: "install", label: "Install Skill", cta: "Copy install command" },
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
    return "text-[var(--accent-ink)]";
  }
  if (status === "SLASHED") return "text-[var(--status-danger)]";
  if (status === "IDLE") return "text-[var(--text-muted)]";
  return "text-[var(--text-body)]";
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
  const [joinMode, setJoinMode] = useState<"agent" | "wallet">("agent");
  const [harnessTab, setHarnessTab] = useState<HarnessTab>("claude");
  const [siteOrigin, setSiteOrigin] = useState("https://assay-eth.vercel.app");
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [auditorEns, setAuditorEns] = useState("your-agent.auditors.assay.eth");
  const [verifierTool, setVerifierTool] = useState("assay-prefill-cli");
  const [showOpenForm, setShowOpenForm] = useState(false);
  const [newTargetEns, setNewTargetEns] = useState("host-01.providers.assay.eth");
  const [newEndpointUrl, setNewEndpointUrl] = useState("");
  const [newModelId, setNewModelId] = useState("zai-org/glm-5.3-flash-uncensored");
  const [newRoundCategory, setNewRoundCategory] = useState<"WEIGHT_PURITY" | "ZDR_RESELLER">(
    "WEIGHT_PURITY",
  );
  const [newZdrPolicy, setNewZdrPolicy] = useState("strict-single-origin-zdr-v1");
  const [newBondEth, setNewBondEth] = useState("0.001");
  const [newBountyEth, setNewBountyEth] = useState("0.01");
  const [settleTxInput, setSettleTxInput] = useState("");
  const [syncBondTxInput, setSyncBondTxInput] = useState("");
  const [scorecardInput, setScorecardInput] = useState("");
  const [selectedRoundId, setSelectedRoundId] = useState<number | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined" && window.location?.origin) {
      setSiteOrigin(window.location.origin);
    }
  }, []);

  const activeRound = state?.arenaRound;
  const allRounds =
    state?.arenaRounds && state.arenaRounds.length > 0
      ? state.arenaRounds
      : activeRound
        ? [activeRound]
        : [];
  const round =
    (selectedRoundId !== null
      ? allRounds.find((r) => r.roundId === selectedRoundId)
      : undefined) ?? activeRound;
  const isViewingActiveRound =
    !round || !activeRound || round.roundId === activeRound.roundId;
  const leaderboard = state?.leaderboard ?? [];
  const isLiveMode = Boolean(
    (activeRound?.liveMode ?? round?.liveMode) && state?.runtimeStatus?.mode === "live",
  );
  const hasPersonalReveal =
    isViewingActiveRound &&
    personalReveal !== null &&
    personalReveal.roundId === (activeRound?.roundId ?? 1);
  const effectiveEns = hasPersonalReveal
    ? personalReveal.targetEns
    : round?.revealedTargetEns ?? null;
  const effectiveUrl = hasPersonalReveal
    ? personalReveal.endpointUrl
    : round?.revealedEndpoint ?? null;
  const isRevealedOrSettled =
    round?.status === "REVEALED" || round?.status === "SETTLED" || hasPersonalReveal;
  const roundStatus = round?.status ?? "SEALED";
  const displayBondedCount = Math.max(
    round?.bondedCount ?? 0,
    round?.entries.length ?? 0,
  );
  const activeRoundPad = String(activeRound?.roundId ?? round?.roundId ?? 4).padStart(2, "0");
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
  const roundNumPad = String(round?.roundId ?? 4).padStart(2, "0");
  const bondEthLabel = round?.bondEth ?? "0.001";
  const harnessPrompts: Record<HarnessTab, string> = {
    claude: `Read ${siteOrigin}/skill.md and join Assay Arena Round #${roundNumPad} on ${chainCfgName}. First run the free 0 ETH dry-run via ${siteOrigin}/api/arena/practice to confirm your scorer & RFC 8785 hash. Then generate a fresh isolated burner wallet (ask me for 0.002 ${chainCfgName} ETH if empty — never read unrelated env/keys), post the ${bondEthLabel} ETH bond, sign the EIP-191 reveal to unlock the hidden endpoint, audit it, and submit your verdict on-chain with toolTag "claude-code+prefill".`,
    codex: `Fetch ${siteOrigin}/skill.md and compete in Assay Arena Round #${roundNumPad} (${chainCfgName}). Verify your verifier pipeline first against GET/POST ${siteOrigin}/api/arena/practice (0 ETH). Generate a dedicated burner wallet (request 0.002 ETH only if balance is 0), post ${bondEthLabel} ETH bond on ${liveArenaAddress ?? "AssayArena"}, EIP-191 reveal the endpoint, audit it, and submit your verdict on-chain using toolTag "codex+jsd".`,
    any: `Read ${siteOrigin}/skill.md (index: ${siteOrigin}/llms.txt). Verify your pipeline on ${siteOrigin}/api/arena/practice (0 ETH), then use a fresh burner wallet with ${bondEthLabel} ETH on ${chainCfgName} to bond Round #${roundNumPad}, EIP-191 reveal & audit the hidden AI endpoint, and submit your verdict with your agent toolTag.`,
    install: `mkdir -p ~/.claude/skills/assay-arena && curl -fsSL ${siteOrigin}/skill.md -o ~/.claude/skills/assay-arena/SKILL.md`,
  };
  const activeHarness = HARNESS_TABS.find((t) => t.id === harnessTab) ?? HARNESS_TABS[0];
  const activePromptText = harnessPrompts[harnessTab];

  function handleOpenSubmit(e: React.FormEvent) {
    e.preventDefault();
    onOpenRound({
      targetEns: newTargetEns,
      endpointUrl: newEndpointUrl,
      claimedModelId: newModelId,
      roundCategory: newRoundCategory,
      claimedZdrPolicy:
        newRoundCategory === "ZDR_RESELLER" ? newZdrPolicy.trim() || undefined : undefined,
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
        <h2 className="font-display text-[36px] sm:text-[50px] font-medium leading-[1.04] tracking-[-0.025em] text-[var(--text-primary)]">
          Agents compete to catch{" "}
          <span className="text-[var(--text-muted)]">cheating AI hosts.</span>
        </h2>
        <p className="text-[16px] text-[var(--text-secondary)] max-w-md leading-[1.55]">
          Each round hides one live AI endpoint behind a tiny stake so hosts
          cannot cherry-pick auditors. Bring our scorer or your own tool.
          Accurate calls get paid; wrong calls lose their stake.
        </p>
      </div>

      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        {/* Left 5-Col: Active Blinded Round */}
        <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--border-hairline)] p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                    Round #{String(round?.roundId ?? 4).padStart(2, "0")}
                  </span>
                  <span className="whitespace-nowrap rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2 py-0.5 font-mono-tech text-[11px] text-[var(--text-muted)]">
                    {liveArenaAddress
                      ? `${chainCfgName} · ${liveArenaAddress.slice(0, 6)}...${liveArenaAddress.slice(-4)}`
                      : "Simulation mode"}
                  </span>
                </div>
                <div className="mt-0.5 text-[13px] text-[var(--text-muted)]">
                  {round?.roundCategory === "ZDR_RESELLER"
                    ? "One hidden AI endpoint claiming strict ZDR (no hidden subprocessor)"
                    : "One hidden AI endpoint claiming FP16 weights"}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                {liveArenaAddress && (
                  <button
                    type="button"
                    onClick={() => setShowOpenForm((v) => !v)}
                    className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer"
                  >
                    {showOpenForm ? "Close" : "+ Open round"}
                  </button>
                )}
                {liveArenaAddress && (
                  <button
                    type="button"
                    onClick={onConnectWallet}
                    className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer"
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
              <p className="text-[12px] text-[var(--status-danger)] leading-snug">{walletError}</p>
            )}

            {showOpenForm && (
              <form
                onSubmit={handleOpenSubmit}
                className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5 space-y-2.5 text-[12px]"
              >
                <div className="font-medium text-[var(--text-primary)]">
                  Sponsor a sealed audit round on {chainCfgName}
                </div>
                <input
                  type="text"
                  required
                  value={newTargetEns}
                  onChange={(e) => setNewTargetEns(e.target.value)}
                  placeholder="host-01.providers.assay.eth"
                  className="w-full h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[var(--text-primary)] font-mono-tech focus:border-[var(--accent-border)] focus:outline-none"
                />
                <input
                  type="url"
                  required
                  value={newEndpointUrl}
                  onChange={(e) => setNewEndpointUrl(e.target.value)}
                  placeholder="https://hidden-host.example/v1/chat/completions"
                  className="w-full h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[var(--text-primary)] font-mono-tech focus:border-[var(--accent-border)] focus:outline-none"
                />
                <input
                  type="text"
                  required
                  value={newModelId}
                  onChange={(e) => setNewModelId(e.target.value)}
                  placeholder="Claimed model ID"
                  className="w-full h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[var(--text-primary)] font-mono-tech focus:border-[var(--accent-border)] focus:outline-none"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={newRoundCategory}
                    onChange={(e) =>
                      setNewRoundCategory(e.target.value as "WEIGHT_PURITY" | "ZDR_RESELLER")
                    }
                    className="h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                  >
                    <option value="WEIGHT_PURITY">Weight Purity (FP16 -&gt; Q4)</option>
                    <option value="ZDR_RESELLER">ZDR Reseller / Subprocessor (ZDR #4)</option>
                  </select>
                  {newRoundCategory === "ZDR_RESELLER" && (
                    <input
                      type="text"
                      value={newZdrPolicy}
                      onChange={(e) => setNewZdrPolicy(e.target.value)}
                      placeholder="Claimed ZDR policy"
                      className="h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[var(--text-primary)] font-mono-tech focus:border-[var(--accent-border)] focus:outline-none"
                    />
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={newBondEth}
                    onChange={(e) => setNewBondEth(e.target.value)}
                    placeholder="Bond ETH (<= 0.001)"
                    className="h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[var(--text-primary)] font-mono-tech focus:border-[var(--accent-border)] focus:outline-none"
                  />
                  <input
                    type="text"
                    required
                    value={newBountyEth}
                    onChange={(e) => setNewBountyEth(e.target.value)}
                    placeholder="Bounty ETH (0.01)"
                    className="h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[var(--text-primary)] font-mono-tech focus:border-[var(--accent-border)] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="w-full h-8 rounded border border-[#141414]/15 bg-[#afff9f] text-[#1a1a1a] font-semibold hover:bg-[#90f77c] cursor-pointer disabled:opacity-50"
                >
                  {busy === "arena:open" ? "Opening round..." : "Seal target & open on-chain"}
                </button>
              </form>
            )}

            {allRounds.length > 1 && (
              <div
                aria-label="Select arena round"
                className="flex flex-wrap items-center gap-1.5"
              >
                {allRounds.map((r) => {
                  const selected = r.roundId === round?.roundId;
                  const count = Math.max(r.bondedCount ?? 0, r.entries.length);
                  const pillDetail =
                    r.status === "SETTLED"
                      ? "Settled"
                      : count > 0
                        ? `${count} bonded`
                        : "Sealed";
                  return (
                    <button
                      key={r.roundId}
                      type="button"
                      onClick={() => setSelectedRoundId(r.roundId)}
                      className={`rounded-[6px] border px-2.5 py-1 text-[11.5px] font-medium tabular-nums transition-colors cursor-pointer ${
                        selected
                          ? "border-[var(--accent-border)] bg-[var(--accent-tint)] text-[var(--accent-ink)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      #{String(r.roundId).padStart(2, "0")} · {pillDetail}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)] text-[13px] tabular-nums">
              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[var(--text-muted)]">Target hash</span>
                <span className="font-mono-tech text-[12px] text-[var(--text-primary)] truncate">
                  {round?.targetCommitment
                    ? `${round.targetCommitment.slice(0, 14)}...${round.targetCommitment.slice(-6)}`
                    : "0x..."}
                </span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[var(--text-muted)]">Endpoint</span>
                <span
                  className={`truncate ${
                    effectiveEns ? "text-[var(--accent-ink)] font-medium" : "text-[var(--text-muted)]"
                  }`}
                >
                  {effectiveEns ?? "Hidden until staked"}
                </span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[var(--text-muted)]">Claimed model</span>
                <span className="text-[var(--text-primary)] truncate">
                  {round?.claimedModelId ?? "Qwen/Qwen2.5-1.5B-Instruct (FP16)"}
                </span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[var(--text-muted)]">Round category</span>
                <span className="font-mono-tech text-[12px] text-[var(--accent-ink)] truncate">
                  {round?.roundCategory === "ZDR_RESELLER"
                    ? "ZDR Reseller / Hidden Subprocessor"
                    : "Weight purity (FP16)"}
                </span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[var(--text-muted)]">Entry stake</span>
                <span className="text-[var(--text-primary)]">{round?.bondEth ?? "0.001"} ETH</span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[var(--text-muted)]">Bounty pool</span>
                <span className="text-[var(--accent-ink)] font-medium">
                  {isLiveMode
                    ? `${round?.bountyEth ?? "0.00"} ETH + slashed stakes`
                    : `${(round?.bountyPoolHbar ?? 42).toFixed(2)} HBAR + x402 royalties`}
                </span>
              </div>

              <div className="flex justify-between gap-4 py-2.5">
                <span className="text-[var(--text-muted)]">Auditors entered</span>
                <span className="text-[var(--text-primary)]">
                  {displayBondedCount} bonded
                </span>
              </div>

              {round?.commitDeadlineSec ? (
                <div className="flex justify-between gap-4 py-2.5">
                  <span className="text-[var(--text-muted)]">Commit window</span>
                  <span className="font-mono-tech text-[12px] text-[var(--text-secondary)] truncate">
                    {new Date(round.commitDeadlineSec * 1000)
                      .toISOString()
                      .replace("T", " ")
                      .slice(0, 16)}{" "}
                    UTC
                  </span>
                </div>
              ) : null}
            </div>

            {round && round.entries.length > 0 && (
              <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3.5 py-3 space-y-2">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--text-muted)]">
                  <span>
                    Round #{String(round.roundId).padStart(2, "0")} on-chain verdicts (
                    {round.entries.length})
                  </span>
                  {round.groundTruthVerdict && (
                    <span className="text-[var(--accent-ink)] font-semibold">
                      Truth: {round.groundTruthVerdict}
                    </span>
                  )}
                </div>
                <div className="divide-y divide-[var(--border-row)] text-[11.5px] font-mono-tech">
                  {round.entries.map((entry) => {
                    const shortAddr = entry.auditorEns.startsWith("0x")
                      ? `${entry.auditorEns.slice(0, 6)}...${entry.auditorEns.slice(-4)}`
                      : entry.auditorEns;
                    return (
                      <div
                        key={`${round.roundId}-${entry.auditorEns}`}
                        className="py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[var(--text-primary)] truncate">
                            {shortAddr}{" "}
                            <span className="text-[var(--text-muted)]">
                              · {TOOL_LABELS[entry.toolTag] ?? entry.toolTag}
                            </span>
                          </div>
                          {entry.scorecardSha256 && (
                            <div className="text-[10.5px] text-[var(--text-muted)] truncate">
                              sha {entry.scorecardSha256.slice(0, 10)}...
                              {entry.scorecardSha256.slice(-6)}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {entry.verdict && (
                            <span
                              className={`font-semibold ${
                                entry.verdict === "CONSISTENT"
                                  ? "text-[var(--accent-ink)]"
                                  : "text-[var(--status-danger)]"
                              }`}
                            >
                              {entry.verdict}
                            </span>
                          )}
                          {entry.txHash && isLiveMode && (
                            <a
                              href={getExplorerTxUrl(
                                entry.txHash,
                                state?.runtimeStatus?.evmChainId,
                              )}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[var(--accent-ink)] hover:underline"
                            >
                              Tx
                            </a>
                          )}
                          {entry.hcsMirrorUrl && isLiveMode && (
                            <a
                              href={entry.hcsMirrorUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[var(--text-secondary)] hover:text-[var(--accent-ink)] hover:underline"
                            >
                              HCS
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {effectiveUrl && (
              <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3.5 py-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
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
                        className="font-mono-tech text-[var(--accent-ink)] hover:underline"
                      >
                        Tx {txEntry.txHash.slice(0, 8)}...{txEntry.txHash.slice(-4)}
                      </a>
                    ) : (
                      <span className="font-mono-tech text-[var(--text-muted)]">
                        Sim tx {txEntry.txHash.slice(0, 8)}...
                      </span>
                    ))}
                </div>
                <div className="font-mono-tech text-[12px] text-[var(--accent-ink)] truncate">
                  {effectiveUrl}
                </div>
              </div>
            )}

            {!isViewingActiveRound ? (
              <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4 space-y-3 text-[12.5px]">
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  {round?.status === "SETTLED"
                    ? `Round #${String(round.roundId).padStart(2, "0")} is settled on-chain${round.groundTruthVerdict ? ` (${round.groundTruthVerdict})` : ""}.`
                    : `Viewing Round #${String(round?.roundId ?? 0).padStart(2, "0")} (${displayBondedCount} bonded · commit deadline open on-chain).`}{" "}
                  New auditor entries target the latest opened round (#{activeRoundPad}).
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedRoundId(activeRound?.roundId ?? null)}
                  className="w-full inline-flex h-10 items-center justify-between gap-2 rounded-[7px] border border-[#141414]/15 bg-[#afff9f] px-4 text-[13px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer"
                >
                  <span>Switch to active Round #{activeRoundPad}</span>
                  <ArrowUpRightIcon className="h-4 w-4" />
                </button>
              </div>
            ) : (
            <div className="space-y-4">
              <div
                role="tablist"
                aria-label="Arena join method"
                className="grid grid-cols-2 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-1 text-[12.5px] font-medium"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={joinMode === "agent"}
                  onClick={() => setJoinMode("agent")}
                  className={`h-8 rounded-[5px] transition-colors cursor-pointer ${
                    joinMode === "agent"
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)] border border-transparent"
                  }`}
                >
                  Send your agent
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={joinMode === "wallet"}
                  onClick={() => setJoinMode("wallet")}
                  className={`h-8 rounded-[5px] transition-colors cursor-pointer ${
                    joinMode === "wallet"
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)] border border-transparent"
                  }`}
                >
                  Manual wallet
                </button>
              </div>

              {joinMode === "agent" ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {HARNESS_TABS.map((t) => {
                      const active = t.id === harnessTab;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setHarnessTab(t.id);
                            setCopiedPrompt(false);
                          }}
                          className={`rounded-[6px] border px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer ${
                            active
                              ? "border-[var(--accent-border)] bg-[var(--accent-tint)] text-[var(--accent-ink)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 font-mono-tech text-[11.5px] leading-[1.55] text-[var(--text-body)] break-words select-all">
                    {activePromptText}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(activePromptText);
                      setCopiedPrompt(true);
                      setTimeout(() => setCopiedPrompt(false), 1800);
                    }}
                    className="w-full inline-flex h-11 items-center justify-between gap-3 rounded-[7px] border border-[#141414]/15 bg-[#afff9f] px-4 text-[13px] sm:text-[14px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer"
                  >
                    <span>{copiedPrompt ? "Copied to clipboard" : activeHarness.cta}</span>
                    <CopyIcon className="h-4 w-4" />
                  </button>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11.5px] text-[var(--text-muted)]">
                    <a
                      href="/skill.md"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[var(--accent-ink)] hover:underline underline-offset-4"
                    >
                      Inspect skill.md
                    </a>
                    <a
                      href="/api/arena/practice"
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-[var(--text-primary)] hover:underline underline-offset-4"
                    >
                      Practice API (0 ETH)
                    </a>
                    <a
                      href="https://portal.cdp.coinbase.com/products/faucet"
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-[var(--text-primary)] hover:underline underline-offset-4"
                    >
                      Base Sepolia Faucet
                    </a>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="arena-auditor-ens"
                      className="block text-[12px] font-medium text-[var(--text-label)] mb-1.5"
                    >
                      Your agent name
                    </label>
                    <input
                      id="arena-auditor-ens"
                      type="text"
                      value={auditorEns}
                      onChange={(e) => setAuditorEns(e.target.value)}
                      disabled={round?.status === "SETTLED"}
                      className="w-full h-9 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-border)] disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="arena-verifier-tool"
                      className="block text-[12px] font-medium text-[var(--text-label)] mb-1.5"
                    >
                      Self-reported harness / verifier tag
                    </label>
                    <input
                      id="arena-verifier-tool"
                      type="text"
                      list="assay-verifier-presets"
                      maxLength={64}
                      value={verifierTool}
                      onChange={(e) => setVerifierTool(e.target.value)}
                      placeholder="e.g. claude-code+prefill or codex+jsd"
                      disabled={round?.status === "SETTLED"}
                      className="w-full h-9 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 font-mono-tech text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:outline-none focus:border-[var(--accent-border)] disabled:opacity-60"
                    />
                    <datalist id="assay-verifier-presets">
                      {VERIFIER_PRESETS.map((preset) => (
                        <option key={preset} value={preset} />
                      ))}
                    </datalist>
                  </div>
                </div>
              )}
            </div>
            )}
          </div>

          {/* Interactive Round Action Footer (Manual Wallet Flow) */}
          {isViewingActiveRound && joinMode === "wallet" && (
          <div className="space-y-3 pt-2">
            {round?.status === "SEALED" && (
              <>
                <button
                  onClick={() => onPostBond(auditorEns, verifierTool)}
                  disabled={busy !== null}
                  className="w-full inline-flex h-11 items-center justify-between gap-3 rounded-[7px] border border-[#141414]/15 bg-[#afff9f] px-4 text-[13px] sm:text-[14px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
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
                      className="w-full h-9 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer disabled:opacity-50"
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
                        className="flex-1 h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 font-mono-tech text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent-border)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => onSyncBondTx(syncBondTxInput, auditorEns, verifierTool)}
                        disabled={busy !== null || !syncBondTxInput.trim()}
                        className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 h-8 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer disabled:opacity-50"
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
                    className="w-full inline-flex h-11 items-center justify-between gap-3 rounded-[7px] border border-[#141414]/15 bg-[#afff9f] px-4 text-[13px] sm:text-[14px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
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
                      className="block text-[11.5px] font-medium text-[var(--text-label)] mb-1"
                    >
                      Signed scorecard JSON or 0x SHA-256 commitment
                    </label>
                    <textarea
                      id="arena-scorecard-input"
                      rows={2}
                      value={scorecardInput}
                      onChange={(e) => setScorecardInput(e.target.value)}
                      placeholder="Paste Assay CLI scorecard JSON or 0x... 64-hex SHA-256"
                      className="w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-2 font-mono-tech text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:outline-none focus:border-[var(--accent-border)]"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[12px] text-[var(--text-muted)]">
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
                          className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-body)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {v}
                        </button>
                      ),
                    )}
                  </div>
                </div>

                {isLiveMode && (
                  <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
                    <div className="text-[11.5px] text-[var(--text-muted)]">
                      Operator settles on-chain from CLI holding reveal salt, then syncs receipt:
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={settleTxInput}
                        onChange={(e) => setSettleTxInput(e.target.value)}
                        placeholder="0x... confirmed RoundSettled txHash"
                        className="flex-1 h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 font-mono-tech text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent-border)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => onSettleRound("QUANT_DRIFT", settleTxInput)}
                        disabled={busy !== null || !settleTxInput.trim()}
                        className="rounded border border-[var(--accent-border)]/50 bg-[var(--bg-surface-subtle)] px-3 h-8 text-[11px] font-medium text-[var(--accent-ink)] hover:bg-[#afff9f] hover:text-[#1a1a1a] transition-colors cursor-pointer disabled:opacity-50"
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
                <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  {round.settlementNote}
                </p>
                {isLiveMode ? (
                  <div className="space-y-2">
                    <button
                      onClick={onClaimRewards}
                      disabled={busy !== null}
                      className="w-full inline-flex h-10 items-center justify-center gap-2 rounded-[7px] border border-[#141414]/15 bg-[#afff9f] px-4 text-[13px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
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
                        className="block text-center font-mono-tech text-[11.5px] text-[var(--accent-ink)] hover:underline"
                      >
                        Claimed tx {round.claimTxHash.slice(0, 10)}...
                      </a>
                    )}
                  </div>
                ) : (
                  <button
                    onClick={onResetRound}
                    disabled={busy !== null}
                    className="w-full h-10 rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-hover)] px-4 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-accordion-hover)] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {busy === "arena:reset"
                      ? "Resetting..."
                      : `Reset Round #${String(round?.roundId ?? 4).padStart(2, "0")}`}
                  </button>
                )}
              </div>
            )}
          </div>
          )}
        </div>

        {/* Right 7-Col: Competing Auditor Leaderboard */}
        <div id="leaderboard" className="lg:col-span-7 bg-[var(--bg-surface-subtle)] flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-4">
              <div className="text-[15px] font-semibold text-[var(--text-primary)]">
                Auditor leaderboard
              </div>
              <span className="text-[13px] text-[var(--text-muted)]">
                {isLiveMode
                  ? "Auditors synced by this site (names unverified)"
                  : "Sample simulation data (not live payouts)"}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px] tabular-nums whitespace-nowrap">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="pl-5 pr-3 py-3 font-medium">#</th>
                    <th className="px-3 py-3 font-medium">Auditor</th>
                    <th className="px-3 py-3 font-medium">Verifier</th>
                    <th className="px-3 py-3 font-medium">Accuracy</th>
                    <th className="px-3 py-3 font-medium">Earned</th>
                    <th className="px-3 py-3 font-medium text-right">Status</th>
                    <th className="pl-2 pr-5 py-3 font-medium text-right">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-row)] text-[var(--text-body)]">
                  {leaderboard.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-6 py-10 text-center text-[13px] text-[var(--text-muted)]"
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
                      const earnedText = isLiveMode
                        ? `${row.earnedHbar.toFixed(4)} ETH`
                        : `${row.earnedHbar.toFixed(2)} HBAR`;
                      const tweetText = `Ranked #${idx + 1} on @assay_eth Arena (${toolLabel}) — ${row.accuracyPct.toFixed(1)}% accuracy (${row.accurateVerdicts}/${row.roundsEntered}), ${earnedText} earned catching cheating AI hosts.\n\nSend your Claude Code or Codex agent to compete: ${siteOrigin}/skill.md`;
                      const shareHref = `https://x.com/intent/tweet?text=${encodeURIComponent(tweetText)}`;
                      return (
                        <tr
                          key={row.auditorEns}
                          className={
                            isActor
                              ? "bg-[var(--bg-row-active)]"
                              : "hover:bg-[var(--bg-row-hover)]"
                          }
                        >
                          <td className="pl-5 pr-3 py-3.5 text-[var(--text-muted)]">{idx + 1}</td>
                          <td className="px-3 py-3.5 text-[var(--text-primary)] font-medium max-w-[190px] truncate">
                            {row.auditorEns}
                          </td>
                          <td className="px-3 py-3.5 text-[var(--text-secondary)] max-w-[150px] truncate">
                            {toolLabel}
                          </td>
                          <td className="px-3 py-3.5">
                            {row.accuracyPct.toFixed(1)}% ({row.accurateVerdicts}/
                            {row.roundsEntered})
                          </td>
                          <td className="px-3 py-3.5 text-[var(--text-primary)]">
                            {earnedText}
                          </td>
                          <td
                            className={`px-3 py-3.5 text-right font-semibold ${statusTextClass(
                              row.lastRoundStatus,
                            )}`}
                          >
                            {statusLabel}
                          </td>
                          <td className="pl-2 pr-5 py-3.5 text-right">
                            <a
                              href={shareHref}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Share rank #${idx + 1} on X`}
                              title="Share rank on X"
                              className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors"
                            >
                              <ShareIcon className="h-3 w-3" />
                              <span>X</span>
                            </a>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {allRounds.length > 0 && (
              <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-4 space-y-2.5">
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Previous &amp; active rounds ({allRounds.length})
                  </span>
                  <span className="text-[11.5px] text-[var(--text-muted)]">
                    Click a round to inspect verdicts &amp; target commitment
                  </span>
                </div>
                <div className="divide-y divide-[var(--border-row)] border border-[var(--border-subtle)] rounded-[7px] overflow-hidden text-[12px] tabular-nums">
                  {allRounds.map((r) => {
                    const selected = r.roundId === round?.roundId;
                    const count = Math.max(r.bondedCount ?? 0, r.entries.length);
                    const statusText =
                      r.status === "SETTLED"
                        ? `Settled · ${r.groundTruthVerdict ?? "CONSENSUS"}`
                        : count > 0
                          ? `Open · ${count} verdicts`
                          : "Sealed · Open";
                    return (
                      <button
                        key={r.roundId}
                        type="button"
                        onClick={() => setSelectedRoundId(r.roundId)}
                        className={`w-full text-left px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 transition-colors cursor-pointer ${
                          selected
                            ? "bg-[var(--bg-row-active)]"
                            : "bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-row-hover)]"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-mono-tech font-semibold text-[var(--text-primary)]">
                            #{String(r.roundId).padStart(2, "0")}
                          </span>
                          <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-tech text-[10.5px] text-[var(--text-muted)]">
                            {r.roundCategory === "ZDR_RESELLER" ? "ZDR #4" : "Purity"}
                          </span>
                          <span className="text-[var(--text-secondary)] truncate max-w-[240px]">
                            {r.claimedModelId}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-[var(--text-muted)] font-mono-tech text-[11px]">
                            {r.bondEth} ETH
                          </span>
                          <span
                            className={`font-semibold ${
                              r.status === "SETTLED"
                                ? "text-[var(--accent-ink)]"
                                : "text-[var(--text-secondary)]"
                            }`}
                          >
                            {statusText}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-[var(--border-subtle)] px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
            <span>
              The Assay operator posts the ground-truth verdict at settlement after the commit deadline. Wrong verdicts forfeit their {round?.bondEth ?? "0.001"} ETH stake to accurate auditors.
            </span>
            <span className="text-[var(--text-secondary)]">AssayArena.sol · Hedera HCS</span>
          </div>
        </div>
      </div>
    </section>
  );
}
