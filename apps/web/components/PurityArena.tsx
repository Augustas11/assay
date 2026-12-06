"use client";

import { useEffect, useState } from "react";
import { ArrowUpRightIcon, CopyIcon, MinusIcon, PlusIcon, ShareIcon } from "./Icons";
import type { StateSnapshot } from "./types";
import { getConfiguredArenaAddress, getExplorerTxUrl } from "../lib/wallet";

const STEPS = [
  {
    id: "arena",
    title: "Bonded blinded rounds",
    summary:
      "Assay posts a hashed target commitment so endpoints stay hidden until auditors post a 0.001 ETH bond. Commit-reveal stops provider whitelisting and Sybil spam while slashing rubber-stampers.",
    spec: "AssayArena.sol · 0.001 ETH max bond · commit-reveal anti-collusion",
  },
  {
    id: "ens",
    title: "ENSv2 discovery",
    summary:
      "Agents resolve readable names under assay.eth on Sepolia to read payment endpoints, claimed weight hashes, and current audit status.",
    spec: "PermissionedRegistry · ENSIP-25 agent-registration · ROLE_SET_TEXT updates",
  },
  {
    id: "x402",
    title: "Cold x402 mystery shopping",
    summary:
      "Assay buys responses via HTTP 402 in HBAR without server cooperation, then sells shared report cards so one audit pays for itself across buyers.",
    spec: "@x402/hedera · Blocky402 testnet facilitator · Hedera HCS P&L topic",
  },
  {
    id: "scorer",
    title: "Portable prefill logprob scoring",
    summary:
      "A teacher-forced prefill pass checks word-level probability divergence to catch silent 4-bit quantization that passes 100% of coding trivia.",
    spec: "PyTorch CPU/GPU · Remote vLLM /v1/completions · 31ms offline replay",
  },
  {
    id: "bloxchain",
    title: "Bloxchain AccountBlox escrow",
    summary:
      "Buyer DAO batch invoices sit behind 1-second AccountBlox timelocks. Consistent providers settle cleanly; caught cheaters trigger automatic dispute freezes.",
    spec: "AccountBlox (0x783eb64d...84c0) · GuardController · AssayEscrowGuard.sol",
  },
];

interface PurityArenaProps {
  state: StateSnapshot | null;
  busy: string | null;
  onProbe: (providerEns: string) => void;
  onBuyScorecard: (providerEns: string) => void;
}

function verdictTextClass(verdict?: string) {
  if (verdict === "CONSISTENT") return "text-[var(--accent-ink)]";
  if (verdict === "QUANT_DRIFT" || verdict === "MODEL_SWAP") {
    return "text-[var(--status-danger)]";
  }
  return "text-[var(--text-muted)]";
}

export function PurityArena({
  state,
  busy,
  onProbe,
  onBuyScorecard,
}: PurityArenaProps) {
  const [selectedProvider, setSelectedProvider] = useState("");
  const [selectedLiveKey, setSelectedLiveKey] = useState("");
  const [rightTab, setRightTab] = useState<"x" | "hcs" | "ens">("x");
  const [copiedX, setCopiedX] = useState(false);
  const [copiedEns, setCopiedEns] = useState(false);
  const [copiedSha, setCopiedSha] = useState(false);
  const [siteOrigin, setSiteOrigin] = useState("https://assay-eth.vercel.app");
  const [openStep, setOpenStep] = useState("scorer");

  useEffect(() => {
    if (typeof window !== "undefined" && window.location?.origin) {
      setSiteOrigin(window.location.origin);
    }
  }, []);

  const isLive = state?.runtimeStatus?.mode === "live";
  const liveVerdicts = (state?.arenaRounds ?? []).flatMap((r) =>
    r.entries
      .filter((e) => Boolean(e.verdict))
      .map((entry) => ({
        key: `r${r.roundId}:${entry.auditorEns.toLowerCase()}`,
        round: r,
        entry,
      })),
  );
  const showLiveWorkbench = isLive && liveVerdicts.length > 0;
  const activeLiveItem =
    liveVerdicts.find((v) => v.key === selectedLiveKey) ?? liveVerdicts[0] ?? null;

  const activeProvider =
    state?.providers.includes(selectedProvider)
      ? selectedProvider
      : state?.providers[0] ?? "";

  const bundle = state?.bundles[activeProvider];
  const envelope = state?.scorecards[activeProvider];
  const escrow = state?.escrows[activeProvider];
  const ensNode = state?.ensFleet[activeProvider];
  const viralCard = state?.viralCards[activeProvider];
  const verdict = envelope?.scorecard.verdict ?? "UNVERIFIED";
  const tokens = bundle?.samples[0]?.tokens.slice(0, 18) ?? [];
  const isSimulated = state?.runtimeStatus?.mode !== "live";

  const liveChainId = state?.runtimeStatus?.evmChainId ?? 84532;
  const liveArenaAddress =
    getConfiguredArenaAddress() ?? state?.runtimeStatus?.arenaAddress ?? null;
  const liveTopicId = state?.runtimeStatus?.scorecardTopicId ?? "0.0.11754483";
  const liveMirrorBase =
    state?.runtimeStatus?.hederaNetwork === "hedera:mainnet"
      ? "https://mainnet-public.mirrornode.hedera.com"
      : "https://testnet.mirrornode.hedera.com";

  const liveRoundEntriesWithVerdict = activeLiveItem
    ? activeLiveItem.round.entries.filter((e) => Boolean(e.verdict))
    : [];
  const consistentCount = liveRoundEntriesWithVerdict.filter(
    (e) => e.verdict === "CONSISTENT",
  ).length;
  const driftCount = liveRoundEntriesWithVerdict.filter(
    (e) => e.verdict === "QUANT_DRIFT",
  ).length;
  const swapCount = liveRoundEntriesWithVerdict.filter(
    (e) => e.verdict === "MODEL_SWAP",
  ).length;
  const consensusTotal = Math.max(1, liveRoundEntriesWithVerdict.length);

  const liveBasescanUrl = activeLiveItem
    ? activeLiveItem.entry.txHash
      ? getExplorerTxUrl(activeLiveItem.entry.txHash, liveChainId)
      : getExplorerTxUrl(
          liveArenaAddress ?? "0x369e86541bcD084CC7B86cBBa3AB073eB84858b3",
          liveChainId,
        ).replace("/tx/", "/address/")
    : "#";
  const liveHcsUrl = activeLiveItem
    ? activeLiveItem.entry.hcsMirrorUrl ??
      `${liveMirrorBase}/api/v1/topics/${liveTopicId}/messages`
    : "#";
  const liveAuditorShort = activeLiveItem
    ? activeLiveItem.entry.auditorEns.startsWith("0x")
      ? `${activeLiveItem.entry.auditorEns.slice(0, 6)}...${activeLiveItem.entry.auditorEns.slice(-4)}`
      : activeLiveItem.entry.auditorEns
    : "";
  const liveXPostText = activeLiveItem
    ? [
        `Assay Arena Round #${String(activeLiveItem.round.roundId).padStart(2, "0")} — Cryptographic Proof Receipt`,
        `Model: ${activeLiveItem.round.claimedModelId}`,
        `Auditor: ${liveAuditorShort} (${activeLiveItem.entry.toolTag})`,
        `Verdict: ${activeLiveItem.entry.verdict} (${activeLiveItem.round.status === "SETTLED" ? `Settled: ${activeLiveItem.round.groundTruthVerdict ?? "CONSENSUS"}` : `${activeLiveItem.round.entries.length} bonded verdicts`})`,
        activeLiveItem.entry.scorecardSha256
          ? `Scorecard SHA-256: ${activeLiveItem.entry.scorecardSha256}`
          : null,
        activeLiveItem.entry.txHash ? `BaseScan: ${liveBasescanUrl}` : null,
        `Hedera HCS: ${liveHcsUrl}`,
        `Verify live: ${siteOrigin}/#arena`,
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  const liveProofJson = activeLiveItem
    ? JSON.stringify(
        {
          network: state?.runtimeStatus?.evmChainName ?? "Base Sepolia",
          arenaContract: liveArenaAddress,
          roundId: activeLiveItem.round.roundId,
          roundStatus: activeLiveItem.round.status,
          targetCommitment: activeLiveItem.round.targetCommitment,
          revealedTargetEns:
            activeLiveItem.round.status === "SETTLED"
              ? activeLiveItem.round.revealedTargetEns
              : null,
          claimedModelId: activeLiveItem.round.claimedModelId,
          auditor: activeLiveItem.entry.auditorEns,
          toolTag: activeLiveItem.entry.toolTag,
          verdict: activeLiveItem.entry.verdict,
          status: activeLiveItem.entry.status,
          scorecardSha256: activeLiveItem.entry.scorecardSha256 ?? null,
          txHash: activeLiveItem.entry.txHash ?? null,
          hcsTopicId: liveTopicId,
          hcsSequence: activeLiveItem.entry.hcsSequence ?? null,
          hcsMirrorUrl: liveHcsUrl,
        },
        null,
        2,
      )
    : "";

  return (
    <>
      {/* Unified Calm 3-Pane Runware-Style Interactive Workbench */}
      <section
        id="workbench"
        className="mx-auto max-w-[1400px] px-4 sm:px-6 py-14 md:py-20 space-y-8"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <h2 className="font-display text-[36px] sm:text-[50px] font-medium leading-[1.04] tracking-[-0.025em] text-[var(--text-primary)]">
            Proof behind every{" "}
            <span className="text-[var(--text-muted)]">verdict.</span>
          </h2>
          <p className="text-[16px] text-[var(--text-secondary)] max-w-md">
            {showLiveWorkbench
              ? "Inspect real on-chain verdicts, scorecard SHA-256 hashes, Base Sepolia transactions, and Hedera HCS Mirror Node proofs from live Arena rounds."
              : "Inspect token logprobs, compare trivia checks against weight drift, and verify receipts buyers pay for over x402."}
          </p>
        </div>

        {showLiveWorkbench && activeLiveItem ? (
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
            {/* Left Pane: Real On-Chain Verdicts Across Live Rounds */}
            <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[var(--border-hairline)] flex flex-col justify-between">
              <div className="divide-y divide-[var(--border-subtle)] max-h-[380px] overflow-y-auto">
                {liveVerdicts.map((item) => {
                  const isSelected = item.key === activeLiveItem.key;
                  const shortAddr = item.entry.auditorEns.startsWith("0x")
                    ? `${item.entry.auditorEns.slice(0, 6)}...${item.entry.auditorEns.slice(-4)}`
                    : item.entry.auditorEns;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setSelectedLiveKey(item.key)}
                      className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-[var(--bg-hover)]"
                          : "hover:bg-[var(--bg-row-active)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tech text-[12.5px] font-medium text-[var(--text-primary)] truncate">
                          {shortAddr}
                        </span>
                        <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-1.5 py-0.5 font-mono-tech text-[10.5px] text-[var(--text-muted)] shrink-0">
                          R#{String(item.round.roundId).padStart(2, "0")}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[12px]">
                        <span className="text-[var(--text-muted)] truncate">
                          {item.entry.toolTag}
                        </span>
                        <span
                          className={`font-semibold shrink-0 ${verdictTextClass(
                            item.entry.verdict ?? undefined,
                          )}`}
                        >
                          {item.entry.verdict}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="border-t border-[var(--border-hairline)] px-5 py-4 space-y-2 text-[13px] tabular-nums">
                <div className="flex justify-between text-[var(--text-muted)]">
                  <span>Live rounds</span>
                  <span className="text-[var(--text-primary)]">
                    {state?.arenaRounds?.length ?? 1}
                  </span>
                </div>
                <div className="flex justify-between text-[var(--text-muted)]">
                  <span>On-chain verdicts</span>
                  <span className="text-[var(--text-primary)]">{liveVerdicts.length}</span>
                </div>
                <div className="flex justify-between text-[var(--text-muted)]">
                  <span>HCS proofs</span>
                  <span className="text-[var(--text-primary)]">
                    {state?.hcsMessages.length ?? 0}
                  </span>
                </div>
                <div className="flex justify-between border-t border-[var(--border-subtle)] pt-2">
                  <span className="text-[var(--text-secondary)]">Active round</span>
                  <span className="font-semibold text-[var(--accent-ink)]">
                    Round #{String(state?.arenaRound.roundId ?? 1).padStart(2, "0")}
                  </span>
                </div>
              </div>
            </div>

            {/* Center Pane: Live Verdict Cryptographic Readout & Actions */}
            <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--border-hairline)] p-6 flex flex-col justify-between space-y-6">
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div
                      title={activeLiveItem.entry.auditorEns}
                      className="font-mono-tech text-[14.5px] font-semibold text-[var(--text-primary)] truncate"
                    >
                      {activeLiveItem.entry.auditorEns}
                    </div>
                    <div className="mt-1 text-[13px] text-[var(--text-muted)] truncate">
                      Round #{String(activeLiveItem.round.roundId).padStart(2, "0")} ·{" "}
                      {activeLiveItem.round.claimedModelId}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 text-[13px] font-semibold ${verdictTextClass(
                      activeLiveItem.entry.verdict ?? undefined,
                    )}`}
                  >
                    {activeLiveItem.entry.verdict}
                  </span>
                </div>

                <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)] text-[13px] tabular-nums">
                  <div className="flex justify-between gap-3 py-2.5">
                    <span className="text-[var(--text-muted)]">Verifier tool</span>
                    <span className="font-mono-tech text-[12.5px] text-[var(--text-primary)] truncate">
                      {activeLiveItem.entry.toolTag}
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-3 py-2.5">
                    <span className="text-[var(--text-muted)]">Scorecard SHA-256</span>
                    {activeLiveItem.entry.scorecardSha256 ? (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(
                            activeLiveItem.entry.scorecardSha256 ?? "",
                          );
                          setCopiedSha(true);
                          setTimeout(() => setCopiedSha(false), 1800);
                        }}
                        title={activeLiveItem.entry.scorecardSha256}
                        className="inline-flex items-center gap-1.5 font-mono-tech text-[12px] text-[var(--accent-ink)] hover:underline cursor-pointer"
                      >
                        <span>
                          {copiedSha
                            ? "Copied SHA-256"
                            : `${activeLiveItem.entry.scorecardSha256.slice(0, 12)}...${activeLiveItem.entry.scorecardSha256.slice(-8)}`}
                        </span>
                        <CopyIcon className="h-3 w-3" />
                      </button>
                    ) : (
                      <span className="text-[var(--text-muted)]">Pending</span>
                    )}
                  </div>
                  <div className="flex justify-between gap-3 py-2.5">
                    <span className="text-[var(--text-muted)]">Target commitment</span>
                    <span className="font-mono-tech text-[12px] text-[var(--text-primary)] truncate">
                      {activeLiveItem.round.status === "SETTLED" &&
                      activeLiveItem.round.revealedTargetEns
                        ? activeLiveItem.round.revealedTargetEns
                        : `${activeLiveItem.round.targetCommitment.slice(0, 12)}... (Sealed)`}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3 py-2.5">
                    <span className="text-[var(--text-muted)]">Round settlement</span>
                    <span
                      className={
                        activeLiveItem.round.status === "SETTLED"
                          ? "text-[var(--accent-ink)] font-medium"
                          : "text-[var(--text-primary)]"
                      }
                    >
                      {activeLiveItem.round.status === "SETTLED"
                        ? `Settled (${activeLiveItem.round.groundTruthVerdict ?? "CONSENSUS"}) · ${activeLiveItem.entry.status}`
                        : `${activeLiveItem.entry.bondEth ?? activeLiveItem.round.bondEth} ETH bonded · Commit open`}
                    </span>
                  </div>
                  {activeLiveItem.entry.submittedAtSec ? (
                    <div className="flex justify-between gap-3 py-2.5">
                      <span className="text-[var(--text-muted)]">Submitted at</span>
                      <span className="font-mono-tech text-[12px] text-[var(--text-secondary)]">
                        {new Date(activeLiveItem.entry.submittedAtSec * 1000)
                          .toISOString()
                          .replace("T", " ")
                          .slice(0, 19)}{" "}
                        UTC
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Real Round Consensus Split */}
                <div className="space-y-2">
                  <div className="flex justify-between text-[12px] text-[var(--text-muted)] tabular-nums">
                    <span>
                      Round #{String(activeLiveItem.round.roundId).padStart(2, "0")} consensus split
                    </span>
                    <span>
                      {consistentCount} CONSISTENT · {driftCount} QUANT_DRIFT · {swapCount} MODEL_SWAP
                    </span>
                  </div>
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
                    {consistentCount > 0 && (
                      <div
                        style={{ width: `${(consistentCount / consensusTotal) * 100}%` }}
                        className="h-full bg-[var(--accent-ink)] opacity-85"
                        title={`${consistentCount} CONSISTENT`}
                      />
                    )}
                    {driftCount > 0 && (
                      <div
                        style={{ width: `${(driftCount / consensusTotal) * 100}%` }}
                        className="h-full bg-[var(--status-warn-text)] opacity-85"
                        title={`${driftCount} QUANT_DRIFT`}
                      />
                    )}
                    {swapCount > 0 && (
                      <div
                        style={{ width: `${(swapCount / consensusTotal) * 100}%` }}
                        className="h-full bg-[var(--status-danger)] opacity-85"
                        title={`${swapCount} MODEL_SWAP`}
                      />
                    )}
                  </div>
                  {activeLiveItem.round.settlementNote && (
                    <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                      {activeLiveItem.round.settlementNote}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <a
                  href={liveBasescanUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[7px] border border-[#141414]/15 bg-[#afff9f] px-3 text-xs font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors"
                >
                  <span>
                    {activeLiveItem.entry.txHash
                      ? "Inspect BaseScan tx"
                      : "Inspect Arena contract"}
                  </span>
                  <ArrowUpRightIcon className="h-3.5 w-3.5" />
                </a>
                <a
                  href={liveHcsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-hover)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-accordion-hover)] transition-colors"
                >
                  <span>
                    {activeLiveItem.entry.hcsSequence
                      ? `Verify HCS #${activeLiveItem.entry.hcsSequence}`
                      : "Verify Hedera HCS topic"}
                  </span>
                  <ArrowUpRightIcon className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            {/* Right Pane: X Receipt / HCS Stream / On-Chain JSON */}
            <div className="lg:col-span-4 bg-[var(--bg-surface-subtle)] flex flex-col justify-between">
              <div className="flex items-center border-b border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => setRightTab("x")}
                  className={`flex-1 py-3 px-2 text-xs font-medium transition-colors cursor-pointer ${
                    rightTab === "x"
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  X Receipt
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("hcs")}
                  className={`flex-1 py-3 px-2 text-xs font-medium border-l border-[var(--border-hairline)] transition-colors cursor-pointer ${
                    rightTab === "hcs"
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  HCS Stream ({state?.hcsMessages.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("ens")}
                  className={`flex-1 py-3 px-2 text-xs font-medium border-l border-[var(--border-hairline)] transition-colors cursor-pointer ${
                    rightTab === "ens"
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  On-Chain JSON
                </button>
              </div>

              {rightTab === "x" ? (
                <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <div className="font-mono-tech text-xs font-semibold text-[var(--accent-ink)]">
                      Live Verified Receipt · Round #
                      {String(activeLiveItem.round.roundId).padStart(2, "0")}
                    </div>
                    <pre className="whitespace-pre-wrap break-words font-sans text-[13.5px] leading-[1.6] text-[var(--text-secondary)]">
                      {liveXPostText}
                    </pre>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(liveXPostText);
                        setCopiedX(true);
                        setTimeout(() => setCopiedX(false), 1800);
                      }}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer"
                    >
                      <CopyIcon className="h-3.5 w-3.5" />
                      <span>{copiedX ? "Copied" : "Copy proof"}</span>
                    </button>
                    <a
                      href={`https://x.com/intent/tweet?text=${encodeURIComponent(liveXPostText)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors"
                    >
                      <ShareIcon className="h-3.5 w-3.5" />
                      <span>Post on X</span>
                    </a>
                  </div>
                </div>
              ) : rightTab === "hcs" ? (
                <div className="p-4 flex-1 max-h-[360px] overflow-y-auto divide-y divide-[var(--border-row)] font-mono-tech text-xs tabular-nums">
                  {state && state.hcsMessages.length > 0 ? (
                    state.hcsMessages.slice(0, 12).map((m, idx) => (
                      <div key={`${m.topicId}-${m.sequence}-${idx}`} className="py-3 space-y-1">
                        <div className="flex justify-between gap-2 text-[var(--text-muted)]">
                          <span>
                            [{m.kind}] {m.topicId} #{m.sequence}
                          </span>
                          <a
                            href={m.mirrorNodeUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-[var(--accent-ink)] hover:underline"
                          >
                            <span>{m.payloadSha256.slice(0, 10)}</span>
                            <ArrowUpRightIcon className="h-3 w-3" />
                          </a>
                        </div>
                        <div className="text-[var(--text-body)]">{m.summary}</div>
                      </div>
                    ))
                  ) : (
                    <div className="py-16 text-center text-sm font-sans text-[var(--text-muted)]">
                      No HCS messages recorded yet.
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                  <pre className="max-h-[300px] overflow-y-auto whitespace-pre-wrap break-all rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono-tech text-[11px] text-[var(--text-body)]">
                    {liveProofJson}
                  </pre>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(liveProofJson);
                      setCopiedEns(true);
                      setTimeout(() => setCopiedEns(false), 1800);
                    }}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer"
                  >
                    <CopyIcon className="h-3.5 w-3.5" />
                    <span>{copiedEns ? "Copied proof JSON" : "Copy proof JSON"}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left Pane: Provider List + Clearinghouse P&L */}
          <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[var(--border-hairline)] flex flex-col justify-between">
            <div className="divide-y divide-[var(--border-subtle)]">
              {(state?.providers ?? []).map((p) => {
                const isSelected = p === activeProvider;
                const pVerdict = state?.scorecards[p]?.scorecard.verdict ?? "UNVERIFIED";
                return (
                  <button
                    key={p}
                    onClick={() => setSelectedProvider(p)}
                    className={`w-full text-left px-5 py-4 transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[var(--bg-hover)]"
                        : "hover:bg-[var(--bg-row-active)]"
                    }`}
                  >
                    <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                      {p.replace(".providers.assay.eth", "")}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[12px]">
                      <span className="text-[var(--text-muted)]">.providers.assay.eth</span>
                      <span className={`font-semibold ${verdictTextClass(pVerdict)}`}>
                        {pVerdict}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="border-t border-[var(--border-hairline)] px-5 py-4 space-y-2 text-[13px] tabular-nums">
              {isSimulated && (
                <div className="text-[11px] uppercase tracking-wider text-[var(--status-warn-text)]">
                  Simulated P&amp;L
                </div>
              )}
              <div className="flex justify-between text-[var(--text-muted)]">
                <span>Probes paid</span>
                <span className="text-[var(--text-primary)]">{state?.pnlSummary.probeCount ?? 0}</span>
              </div>
              <div className="flex justify-between text-[var(--text-muted)]">
                <span>Scorecards sold</span>
                <span className="text-[var(--text-primary)]">
                  {state?.pnlSummary.scorecardSalesCount ?? 0}
                </span>
              </div>
              <div className="flex justify-between border-t border-[var(--border-subtle)] pt-2">
                <span className="text-[var(--text-secondary)]">Net P&amp;L</span>
                <span className="font-semibold text-[var(--accent-ink)]">
                  {state
                    ? `${state.pnlSummary.netProfitHbar >= 0 ? "+" : ""}${state.pnlSummary.netProfitHbar.toFixed(2)} HBAR`
                    : "+0.00 HBAR"}
                </span>
              </div>
            </div>
          </div>

          {/* Center Pane: Flat Hairline Readout & Actions */}
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--border-hairline)] p-6 flex flex-col justify-between space-y-6">
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[15px] font-semibold text-[var(--text-primary)] truncate">
                    {activeProvider}
                  </div>
                  <div className="mt-1 text-[13px] text-[var(--text-muted)]">
                    Claimed artifact: {bundle?.claimedModelId ?? "Qwen/Qwen2.5-1.5B-Instruct"}
                  </div>
                </div>
                <span
                  className={`shrink-0 text-[13px] font-semibold ${verdictTextClass(verdict)}`}
                >
                  {verdict}
                </span>
              </div>

              {/* Key-value hairline rows (zero nested cards) */}
              <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)] text-[13px] tabular-nums">
                <div className="flex justify-between py-2.5">
                  <span className="text-[var(--text-muted)]">Capability trivia probe</span>
                  <span className="text-[var(--text-primary)]">
                    {envelope
                      ? envelope.scorecard.capabilityProbePassed
                        ? isSimulated
                          ? "Fixture pass"
                          : "Pass (100%)"
                        : "Fail"
                      : "Not probed"}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[var(--text-muted)]">Prefill top-1 / mean logprob</span>
                  <span className="text-[var(--text-primary)]">
                    {envelope
                      ? `${(envelope.scorecard.overallTop1Rate * 100).toFixed(1)}% / ${envelope.scorecard.overallMeanLogprob.toFixed(3)}`
                      : "Pending"}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[var(--text-muted)]">
                    {isSimulated ? "Simulated ENSv2 verdict" : "ENSv2 verdict record"}
                  </span>
                  <span className={verdictTextClass(ensNode?.textRecords["assay.latest.verdict"])}>
                    {ensNode?.textRecords["assay.latest.verdict"] ?? "UNVERIFIED"}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[var(--text-muted)]">
                    {isSimulated ? "Simulated AccountBlox escrow" : "AccountBlox escrow"}
                  </span>
                  <span
                    className={
                      escrow?.status === "SETTLED"
                        ? "text-[var(--accent-ink)]"
                        : escrow?.status === "FROZEN_DISPUTE"
                          ? "text-[var(--status-danger)]"
                          : "text-[var(--text-primary)]"
                    }
                  >
                    {escrow?.status ?? "QUEUED_TIMELOCK"} ({escrow?.escrowBalanceEth ?? "0.00"} ETH)
                  </span>
                </div>
              </div>

              {/* Minimal Token Trace */}
              <div className="space-y-2">
                <div className="flex justify-between text-[12px] text-[var(--text-muted)]">
                  <span>Token probability trace</span>
                  <span>18-token sample</span>
                </div>
                <div className="flex h-10 items-end gap-1 rounded-[7px] bg-[var(--bg-surface-subtle)] px-2.5 py-2 border border-[var(--border-subtle)]">
                  {tokens.map((t) => {
                    const heightPct = Math.max(
                      14,
                      Math.min(100, Math.round((1 + t.chosenLogprob / 2.2) * 100)),
                    );
                    return (
                      <div
                        key={t.position}
                        title={`${t.token}: logprob=${t.chosenLogprob}`}
                        style={{ height: `${heightPct}%` }}
                        className={`flex-1 rounded-[1px] ${
                          t.top1Match
                            ? "bg-[var(--accent-ink)] opacity-85"
                            : "bg-[var(--status-danger)] opacity-85"
                        }`}
                      />
                    );
                  })}
                </div>
                {escrow?.lastActionNote && (
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                    {escrow.lastActionNote}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
              <button
                onClick={() => onProbe(activeProvider)}
                disabled={busy !== null}
                className="h-10 rounded-[7px] border border-[#141414]/15 bg-[#afff9f] px-3 text-xs font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy === `probe:${activeProvider}`
                  ? "Probing..."
                  : isSimulated
                    ? "Simulate x402 probe (fixture, no payment)"
                    : "Run x402 probe (-0.05 HBAR)"}
              </button>
              <button
                onClick={() => onBuyScorecard(activeProvider)}
                disabled={busy !== null}
                className="h-10 rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-hover)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-accordion-hover)] transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy === `buy:${activeProvider}`
                  ? "Purchasing..."
                  : isSimulated
                    ? "Simulate shared card (fixture)"
                    : "Buy shared card (+0.02 HBAR)"}
              </button>
            </div>
          </div>

          {/* Right Pane: X Receipt / HCS Stream / ENSv2 Inspector Switcher */}
          <div className="lg:col-span-4 bg-[var(--bg-surface-subtle)] flex flex-col justify-between">
            <div className="flex items-center border-b border-[var(--border-hairline)]">
              <button
                onClick={() => setRightTab("x")}
                className={`flex-1 py-3 px-2 text-xs font-medium transition-colors cursor-pointer ${
                  rightTab === "x"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                X Receipt
              </button>
              <button
                onClick={() => setRightTab("hcs")}
                className={`flex-1 py-3 px-2 text-xs font-medium border-l border-[var(--border-hairline)] transition-colors cursor-pointer ${
                  rightTab === "hcs"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                {isSimulated ? "Simulated HCS" : "HCS Stream"} ({state?.hcsMessages.length ?? 0})
              </button>
              <button
                onClick={() => setRightTab("ens")}
                className={`flex-1 py-3 px-2 text-xs font-medium border-l border-[var(--border-hairline)] transition-colors cursor-pointer ${
                  rightTab === "ens"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                ENSv2 Records
              </button>
            </div>

            {rightTab === "x" ? (
              <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                {viralCard ? (
                  <>
                    <div className="space-y-3">
                      {isSimulated && (
                        <div className="rounded-[6px] border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--status-warn-text)]">
                          Simulated demo fixture — not a live accusation or proof
                        </div>
                      )}
                      <div className="font-mono-tech text-xs font-semibold text-[var(--text-primary)]">
                        {viralCard.headline}
                      </div>
                      <pre className="whitespace-pre-wrap break-words font-sans text-[14px] leading-[1.6] text-[var(--text-secondary)]">
                        {viralCard.postText}
                      </pre>
                    </div>
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(viralCard.postText);
                        setCopiedX(true);
                        setTimeout(() => setCopiedX(false), 1800);
                      }}
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer"
                    >
                      <CopyIcon className="h-3.5 w-3.5" />
                      <span>
                        {copiedX
                          ? "Copied"
                          : isSimulated
                            ? "Copy simulated demo post"
                            : "Copy X proof post"}
                      </span>
                    </button>
                  </>
                ) : (
                  <div className="my-auto text-center text-sm text-[var(--text-muted)] px-4">
                    Run a probe on this provider to generate its signed X proof card.
                  </div>
                )}
              </div>
            ) : rightTab === "hcs" ? (
              <div className="p-4 flex-1 max-h-[360px] overflow-y-auto divide-y divide-[var(--border-row)] font-mono-tech text-xs tabular-nums">
                {state && state.hcsMessages.length > 0 ? (
                  state.hcsMessages.slice(0, 10).map((m, idx) => (
                    <div key={`${m.topicId}-${m.sequence}-${idx}`} className="py-3 space-y-1">
                      <div className="flex justify-between text-[var(--text-muted)]">
                        <span>
                          [{m.kind}] {m.topicId} #{m.sequence}
                        </span>
                        <span>{m.payloadSha256.slice(0, 10)}</span>
                      </div>
                      <div className="text-[var(--text-body)]">{m.summary}</div>
                    </div>
                  ))
                ) : (
                  <div className="py-16 text-center text-sm font-sans text-[var(--text-muted)]">
                    No HCS messages recorded yet.
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div className="max-h-[300px] overflow-y-auto divide-y divide-[var(--border-row)] font-mono-tech text-[11.5px]">
                  {ensNode && Object.keys(ensNode.textRecords).length > 0 ? (
                    Object.entries(ensNode.textRecords).map(([key, value]) => (
                      <div key={key} className="py-2 space-y-0.5">
                        <div className="text-[var(--text-muted)] break-all">{key}</div>
                        <div className="text-[var(--text-body)] break-all">{value}</div>
                      </div>
                    ))
                  ) : (
                    <div className="py-16 text-center text-sm font-sans text-[var(--text-muted)]">
                      No ENSv2 text records loaded.
                    </div>
                  )}
                </div>
                {ensNode && (
                  <button
                    onClick={() => {
                      void navigator.clipboard.writeText(
                        JSON.stringify(ensNode.textRecords, null, 2),
                      );
                      setCopiedEns(true);
                      setTimeout(() => setCopiedEns(false), 1800);
                    }}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer"
                  >
                    <CopyIcon className="h-3.5 w-3.5" />
                    <span>{copiedEns ? "Copied ENSv2 JSON" : "Copy ENSv2 JSON"}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        )}
      </section>

      {/* Editorial Asymmetric How-It-Works Split */}
      <section
        id="how-it-works"
        className="mx-auto max-w-7xl px-4 sm:px-6 py-16 md:py-24 grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)]"
      >
        <div className="space-y-4">
          <h2 className="font-display text-[36px] sm:text-[50px] font-medium leading-[1.04] tracking-[-0.025em] text-[var(--text-primary)]">
            End-to-end verification,{" "}
            <span className="text-[var(--text-muted)]">from probe to escrow.</span>
          </h2>
          <p className="text-[16px] leading-[1.6] text-[var(--text-secondary)] max-w-md">
            Every step produces a cryptographic receipt that buyers, routers, and
            smart accounts verify independently.
          </p>
          <a
            href="#api"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--accent-ink)] hover:underline underline-offset-4"
          >
            <span>Inspect developer integration</span>
            <ArrowUpRightIcon className="h-3.5 w-3.5" />
          </a>
        </div>

        <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
          {STEPS.map((step) => {
            const open = step.id === openStep;
            return (
              <button
                key={step.id}
                onClick={() => setOpenStep(step.id)}
                className="w-full text-left py-5 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-4">
                  <span className="font-display text-xl font-medium text-[var(--text-primary)]">
                    {step.title}
                  </span>
                  <span className="text-[var(--text-muted)]">
                    {open ? (
                      <MinusIcon className="h-4 w-4 text-[var(--accent-ink)]" />
                    ) : (
                      <PlusIcon className="h-4 w-4" />
                    )}
                  </span>
                </div>
                {open && (
                  <div className="mt-3 space-y-2">
                    <p className="text-[15px] leading-[1.6] text-[var(--text-secondary)]">
                      {step.summary}
                    </p>
                    <div className="font-mono-tech text-xs text-[var(--text-muted)]">
                      {step.spec}
                    </div>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </section>
    </>
  );
}
