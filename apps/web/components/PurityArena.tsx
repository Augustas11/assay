"use client";

import { useState } from "react";
import { ArrowUpRightIcon, CopyIcon, MinusIcon, PlusIcon } from "./Icons";
import type { StateSnapshot } from "./types";

const STEPS = [
  {
    id: "arena",
    title: "Bonded blinded rounds",
    summary:
      "Assay posts a hashed target commitment so endpoints stay hidden until auditors post a 0.005 ETH bond. Commit-reveal stops provider whitelisting and Sybil spam while slashing rubber-stampers.",
    spec: "AssayArena.sol · 0.005 ETH bond · commit-reveal anti-collusion",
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
  if (verdict === "CONSISTENT") return "text-[#afff9f]";
  if (verdict === "QUANT_DRIFT" || verdict === "MODEL_SWAP") return "text-rose-400";
  return "text-[#8f8f8f]";
}

export function PurityArena({
  state,
  busy,
  onProbe,
  onBuyScorecard,
}: PurityArenaProps) {
  const [selectedProvider, setSelectedProvider] = useState("cutrate-q4.providers.assay.eth");
  const [rightTab, setRightTab] = useState<"x" | "hcs" | "ens">("x");
  const [copiedX, setCopiedX] = useState(false);
  const [copiedEns, setCopiedEns] = useState(false);
  const [openStep, setOpenStep] = useState("scorer");

  const activeProvider =
    state?.providers.includes(selectedProvider)
      ? selectedProvider
      : state?.providers[0] ?? "cutrate-q4.providers.assay.eth";

  const bundle = state?.bundles[activeProvider];
  const envelope = state?.scorecards[activeProvider];
  const escrow = state?.escrows[activeProvider];
  const ensNode = state?.ensFleet[activeProvider];
  const viralCard = state?.viralCards[activeProvider];
  const verdict = envelope?.scorecard.verdict ?? "UNVERIFIED";
  const tokens = bundle?.samples[0]?.tokens.slice(0, 18) ?? [];
  const isSimulated = state?.runtimeStatus?.mode !== "live";

  return (
    <>
      {/* Unified Calm 3-Pane Runware-Style Interactive Workbench */}
      <section
        id="workbench"
        className="mx-auto max-w-[1400px] px-4 sm:px-6 py-14 md:py-20 space-y-8"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <h2 className="font-display text-[36px] sm:text-[50px] font-medium leading-[1.04] tracking-[-0.025em] text-[#fbfbfb]">
            Proof behind every{" "}
            <span className="text-[#8f8f8f]">verdict.</span>
          </h2>
          <p className="text-[16px] text-[#c9c9c9] max-w-md">
            Inspect token logprobs, compare trivia checks against weight drift,
            and verify receipts buyers pay for over x402.
          </p>
        </div>

        <div className="rounded-[12px] border border-[#333333] bg-[#1c1c1c] grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left Pane: Provider List + Clearinghouse P&L */}
          <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[#333333] flex flex-col justify-between">
            <div className="divide-y divide-[#2b2b2b]">
              {(state?.providers ?? [
                "honest-fp16.providers.assay.eth",
                "cutrate-q4.providers.assay.eth",
                "bait-small.providers.assay.eth",
              ]).map((p) => {
                const isSelected = p === activeProvider;
                const pVerdict = state?.scorecards[p]?.scorecard.verdict ?? "UNVERIFIED";
                return (
                  <button
                    key={p}
                    onClick={() => setSelectedProvider(p)}
                    className={`w-full text-left px-5 py-4 transition-colors cursor-pointer ${
                      isSelected ? "bg-[#262626]" : "hover:bg-[#222222]"
                    }`}
                  >
                    <div className="text-[14px] font-medium text-[#fbfbfb] truncate">
                      {p.replace(".providers.assay.eth", "")}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[12px]">
                      <span className="text-[#8f8f8f]">.providers.assay.eth</span>
                      <span className={`font-semibold ${verdictTextClass(pVerdict)}`}>
                        {pVerdict}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="border-t border-[#333333] px-5 py-4 space-y-2 text-[13px] tabular-nums">
              {isSimulated && (
                <div className="text-[11px] uppercase tracking-wider text-amber-300/90">
                  Simulated P&amp;L
                </div>
              )}
              <div className="flex justify-between text-[#8f8f8f]">
                <span>Probes paid</span>
                <span className="text-[#fbfbfb]">{state?.pnlSummary.probeCount ?? 0}</span>
              </div>
              <div className="flex justify-between text-[#8f8f8f]">
                <span>Scorecards sold</span>
                <span className="text-[#fbfbfb]">
                  {state?.pnlSummary.scorecardSalesCount ?? 0}
                </span>
              </div>
              <div className="flex justify-between border-t border-[#2b2b2b] pt-2">
                <span className="text-[#c9c9c9]">Net P&amp;L</span>
                <span className="font-semibold text-[#afff9f]">
                  {state
                    ? `${state.pnlSummary.netProfitHbar >= 0 ? "+" : ""}${state.pnlSummary.netProfitHbar.toFixed(2)} HBAR`
                    : "+0.00 HBAR"}
                </span>
              </div>
            </div>
          </div>

          {/* Center Pane: Flat Hairline Readout & Actions */}
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[#333333] p-6 flex flex-col justify-between space-y-6">
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[15px] font-semibold text-[#fbfbfb] truncate">
                    {activeProvider}
                  </div>
                  <div className="mt-1 text-[13px] text-[#8f8f8f]">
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
              <div className="divide-y divide-[#2b2b2b] border-y border-[#2b2b2b] text-[13px] tabular-nums">
                <div className="flex justify-between py-2.5">
                  <span className="text-[#8f8f8f]">Capability trivia probe</span>
                  <span className="text-[#fbfbfb]">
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
                  <span className="text-[#8f8f8f]">Prefill top-1 / mean logprob</span>
                  <span className="text-[#fbfbfb]">
                    {envelope
                      ? `${(envelope.scorecard.overallTop1Rate * 100).toFixed(1)}% / ${envelope.scorecard.overallMeanLogprob.toFixed(3)}`
                      : "Pending"}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[#8f8f8f]">
                    {isSimulated ? "Simulated ENSv2 verdict" : "ENSv2 verdict record"}
                  </span>
                  <span className={verdictTextClass(ensNode?.textRecords["assay.latest.verdict"])}>
                    {ensNode?.textRecords["assay.latest.verdict"] ?? "UNVERIFIED"}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[#8f8f8f]">
                    {isSimulated ? "Simulated AccountBlox escrow" : "AccountBlox escrow"}
                  </span>
                  <span
                    className={
                      escrow?.status === "SETTLED"
                        ? "text-[#afff9f]"
                        : escrow?.status === "FROZEN_DISPUTE"
                          ? "text-rose-400"
                          : "text-[#fbfbfb]"
                    }
                  >
                    {escrow?.status ?? "QUEUED_TIMELOCK"} ({escrow?.escrowBalanceEth ?? "0.00"} ETH)
                  </span>
                </div>
              </div>

              {/* Minimal Token Trace */}
              <div className="space-y-2">
                <div className="flex justify-between text-[12px] text-[#8f8f8f]">
                  <span>Token probability trace</span>
                  <span>18-token sample</span>
                </div>
                <div className="flex h-10 items-end gap-1 rounded-[7px] bg-[#141414] px-2.5 py-2 border border-[#2b2b2b]">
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
                          t.top1Match ? "bg-[#afff9f]/85" : "bg-rose-500/85"
                        }`}
                      />
                    );
                  })}
                </div>
                {escrow?.lastActionNote && (
                  <p className="text-xs text-[#8f8f8f] leading-relaxed">
                    {escrow.lastActionNote}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
              <button
                onClick={() => onProbe(activeProvider)}
                disabled={busy !== null}
                className="h-10 rounded-[7px] bg-[#afff9f] px-3 text-xs font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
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
                className="h-10 rounded-[7px] border border-[#454545] bg-[#262626] px-3 text-xs font-medium text-[#fbfbfb] hover:bg-[#333333] transition-colors cursor-pointer disabled:opacity-50"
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
          <div className="lg:col-span-4 bg-[#141414] flex flex-col justify-between">
            <div className="flex items-center border-b border-[#333333]">
              <button
                onClick={() => setRightTab("x")}
                className={`flex-1 py-3 px-2 text-xs font-medium transition-colors cursor-pointer ${
                  rightTab === "x"
                    ? "bg-[#1c1c1c] text-[#fbfbfb]"
                    : "text-[#8f8f8f] hover:text-[#c9c9c9]"
                }`}
              >
                X Receipt
              </button>
              <button
                onClick={() => setRightTab("hcs")}
                className={`flex-1 py-3 px-2 text-xs font-medium border-l border-[#333333] transition-colors cursor-pointer ${
                  rightTab === "hcs"
                    ? "bg-[#1c1c1c] text-[#fbfbfb]"
                    : "text-[#8f8f8f] hover:text-[#c9c9c9]"
                }`}
              >
                {isSimulated ? "Simulated HCS" : "HCS Stream"} ({state?.hcsMessages.length ?? 0})
              </button>
              <button
                onClick={() => setRightTab("ens")}
                className={`flex-1 py-3 px-2 text-xs font-medium border-l border-[#333333] transition-colors cursor-pointer ${
                  rightTab === "ens"
                    ? "bg-[#1c1c1c] text-[#fbfbfb]"
                    : "text-[#8f8f8f] hover:text-[#c9c9c9]"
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
                        <div className="rounded-[6px] border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] font-medium text-amber-200">
                          Simulated demo fixture — not a live accusation or proof
                        </div>
                      )}
                      <div className="font-mono-tech text-xs font-semibold text-[#fbfbfb]">
                        {viralCard.headline}
                      </div>
                      <pre className="whitespace-pre-wrap break-words font-sans text-[14px] leading-[1.6] text-[#c9c9c9]">
                        {viralCard.postText}
                      </pre>
                    </div>
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(viralCard.postText);
                        setCopiedX(true);
                        setTimeout(() => setCopiedX(false), 1800);
                      }}
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-[7px] border border-[#454545] bg-[#1c1c1c] px-3.5 text-xs font-medium text-[#fbfbfb] hover:border-[#afff9f] hover:text-[#afff9f] transition-colors cursor-pointer"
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
                  <div className="my-auto text-center text-sm text-[#8f8f8f] px-4">
                    Run a probe on this provider to generate its signed X proof card.
                  </div>
                )}
              </div>
            ) : rightTab === "hcs" ? (
              <div className="p-4 flex-1 max-h-[360px] overflow-y-auto divide-y divide-[#262626] font-mono-tech text-xs tabular-nums">
                {state && state.hcsMessages.length > 0 ? (
                  state.hcsMessages.slice(0, 10).map((m, idx) => (
                    <div key={`${m.topicId}-${m.sequence}-${idx}`} className="py-3 space-y-1">
                      <div className="flex justify-between text-[#8f8f8f]">
                        <span>
                          [{m.kind}] {m.topicId} #{m.sequence}
                        </span>
                        <span>{m.payloadSha256.slice(0, 10)}</span>
                      </div>
                      <div className="text-[#e8e8e8]">{m.summary}</div>
                    </div>
                  ))
                ) : (
                  <div className="py-16 text-center text-sm font-sans text-[#8f8f8f]">
                    No HCS messages recorded yet.
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div className="max-h-[300px] overflow-y-auto divide-y divide-[#262626] font-mono-tech text-[11.5px]">
                  {ensNode && Object.keys(ensNode.textRecords).length > 0 ? (
                    Object.entries(ensNode.textRecords).map(([key, value]) => (
                      <div key={key} className="py-2 space-y-0.5">
                        <div className="text-[#8f8f8f] break-all">{key}</div>
                        <div className="text-[#e8e8e8] break-all">{value}</div>
                      </div>
                    ))
                  ) : (
                    <div className="py-16 text-center text-sm font-sans text-[#8f8f8f]">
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
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-[7px] border border-[#454545] bg-[#1c1c1c] px-3.5 text-xs font-medium text-[#fbfbfb] hover:border-[#afff9f] hover:text-[#afff9f] transition-colors cursor-pointer"
                  >
                    <CopyIcon className="h-3.5 w-3.5" />
                    <span>{copiedEns ? "Copied ENSv2 JSON" : "Copy ENSv2 JSON"}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Editorial Asymmetric How-It-Works Split */}
      <section
        id="how-it-works"
        className="mx-auto max-w-7xl px-4 sm:px-6 py-16 md:py-24 grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)]"
      >
        <div className="space-y-4">
          <h2 className="font-display text-[36px] sm:text-[50px] font-medium leading-[1.04] tracking-[-0.025em] text-[#fbfbfb]">
            End-to-end verification,{" "}
            <span className="text-[#8f8f8f]">from probe to escrow.</span>
          </h2>
          <p className="text-[16px] leading-[1.6] text-[#c9c9c9] max-w-md">
            Every step produces a cryptographic receipt that buyers, routers, and
            smart accounts verify independently.
          </p>
          <a
            href="#api"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#afff9f] hover:underline underline-offset-4"
          >
            <span>Inspect developer integration</span>
            <ArrowUpRightIcon className="h-3.5 w-3.5" />
          </a>
        </div>

        <div className="divide-y divide-[#333333] border-y border-[#333333]">
          {STEPS.map((step) => {
            const open = step.id === openStep;
            return (
              <button
                key={step.id}
                onClick={() => setOpenStep(step.id)}
                className="w-full text-left py-5 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-4">
                  <span className="font-display text-xl font-medium text-[#fbfbfb]">
                    {step.title}
                  </span>
                  <span className="text-[#8f8f8f]">
                    {open ? (
                      <MinusIcon className="h-4 w-4 text-[#afff9f]" />
                    ) : (
                      <PlusIcon className="h-4 w-4" />
                    )}
                  </span>
                </div>
                {open && (
                  <div className="mt-3 space-y-2">
                    <p className="text-[15px] leading-[1.6] text-[#c9c9c9]">
                      {step.summary}
                    </p>
                    <div className="font-mono-tech text-xs text-[#8f8f8f]">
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
