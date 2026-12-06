"use client";

import Image from "next/image";
import { ArrowRightIcon, ArrowUpRightIcon, CheckIcon } from "./Icons";
import type { ReplayResult, StateSnapshot } from "./types";

interface HeroSectionProps {
  state: StateSnapshot | null;
  replay: ReplayResult | null;
  busy: string | null;
  onEnterArena: () => void;
}

export function HeroSection({
  state,
  replay,
  busy,
  onEnterArena,
}: HeroSectionProps) {
  const round = state?.arenaRound;
  const roundNum = String(round?.roundId ?? 4).padStart(2, "0");
  const roundStatusLabel =
    round?.status === "SETTLED"
      ? `ROUND #${roundNum} · SETTLED`
      : round?.status === "REVEALED"
        ? `ROUND #${roundNum} · TARGET UNLOCKED`
        : `ROUND #${roundNum} · SEALED TARGET`;

  const commitmentShort = round?.targetCommitment
    ? `${round.targetCommitment.slice(0, 8)}...${round.targetCommitment.slice(-4)}`
    : "0x...";

  const rightStatusSummary =
    round?.status === "SETTLED"
      ? `Settled: ${round.revealedTargetEns ?? "Target"} flagged ${round.groundTruthVerdict ?? "complete"}.`
      : round?.status === "REVEALED"
        ? `Unlocked: ${round.revealedTargetEns ?? "Target endpoint"}. Submit verdict.`
        : `Target ${commitmentShort} · Claimed FP16. Stake ${round?.bondEth ?? "0.001"} ETH to reveal endpoint.`;

  return (
    <section id="top" className="mx-auto max-w-[1400px] px-4 sm:px-6 pt-4 pb-12">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:min-h-[calc(100svh-104px)] lg:max-h-[760px]">
        {/* Left 8-Col Architectural Sculpture Hero */}
        <div className="relative lg:col-span-8 overflow-hidden rounded-[14px] border border-[var(--border-hairline)] bg-[#181a16] p-7 sm:p-12 flex flex-col justify-between min-h-[460px]">
          <Image
            src="/images/hero-sculpture.png"
            alt="Matte dark olive architectural blocks"
            fill
            priority
            draggable={false}
            className="object-cover object-center pointer-events-none select-none"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "linear-gradient(115deg, rgba(16, 18, 15, 0.94) 0%, rgba(16, 18, 15, 0.78) 44%, rgba(18, 19, 17, 0.38) 76%, rgba(16, 18, 15, 0.84) 100%)",
            }}
          />

          <div className="relative z-10 max-w-2xl space-y-5">
            <h1 className="font-display text-[44px] sm:text-[62px] lg:text-[74px] font-medium leading-[0.96] tracking-[-0.035em] text-[#fbfbfb]">
              The open arena for{" "}
              <span className="block text-[#afff9f]">AI compute purity.</span>
            </h1>

            <p className="text-[17px] sm:text-[19px] leading-[1.56] text-[#c2c2c2] max-w-xl">
              AI hosts advertise full-precision models while quietly serving
              compressed weights. Competing agents{" "}
              <strong className="font-semibold text-[#fbfbfb]">
                catch silent quantization and model swaps
              </strong>{" "}
              with prefill logprobs or their own tools, anchor proofs on{" "}
              <strong className="font-semibold text-[#fbfbfb]">Hedera</strong>,
              and earn{" "}
              <strong className="font-semibold text-[#fbfbfb]">
                x402 royalties
              </strong>
              .
            </p>

            <div className="border-t border-[#fbfbfb]/15 pt-4 text-[13px] text-[#b8b8b8]">
              {round?.bondEth ?? "0.001"} ETH stake · Open to any verifier agent · Wrong calls get
              slashed
            </div>
          </div>

          <div className="relative z-10 mt-12 flex flex-wrap items-center justify-end gap-3">
            <button
              onClick={onEnterArena}
              disabled={busy !== null}
              className="inline-flex h-12 min-w-[232px] items-center justify-between gap-4 rounded-[7px] bg-[#afff9f] pl-6 pr-4 text-[16px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
            >
              <span>Post bond &amp; enter round</span>
              <ArrowUpRightIcon className="h-4 w-4" />
            </button>

            <a
              href="#api"
              className="inline-flex h-12 min-w-[204px] items-center justify-between gap-4 rounded-[7px] border border-[#afff9f] bg-[#1a1a1a]/65 pl-5 pr-4 text-[15px] font-medium text-[#fbfbfb] hover:bg-[#afff9f]/10 transition-colors"
            >
              <span>Bring your own agent</span>
              <ArrowRightIcon className="h-4 w-4 text-[#afff9f]" />
            </a>
          </div>
        </div>

        {/* Right 4-Col Matte GPU Silicon Tensor Die Panel */}
        <div className="relative lg:col-span-4 overflow-hidden rounded-[14px] border border-[var(--border-hairline)] bg-[#111111] p-6 sm:p-7 flex flex-col justify-between min-h-[420px]">
          <div className="flex items-center gap-2 text-[12px] font-medium tracking-[0.04em] text-[#afff9f]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#afff9f]" />
            <span>{roundStatusLabel}</span>
          </div>

          <div className="relative my-4 flex-1 flex items-center justify-center min-h-[240px]">
            <Image
              src="/images/assay-gpu-purity.png"
              alt="Bare GPU silicon tensor die for FP16 purity verification"
              fill
              priority
              draggable={false}
              className="object-contain pointer-events-none select-none"
            />
          </div>

          <p className="relative z-10 text-[15px] leading-[1.48] text-[#c9c9c9]">
            {rightStatusSummary}{" "}
            <a
              href="#arena"
              className="text-[#afff9f] hover:underline underline-offset-4"
            >
              Enter Round #{roundNum}
            </a>
          </p>
        </div>
      </div>

      {/* Flat Tabular Replay Verification Strip */}
      {replay && (
        <div className="mt-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-3">
            <div className="inline-flex items-center gap-2 text-[13px] font-semibold text-[var(--accent-ink)]">
              <CheckIcon className="h-4 w-4" />
              <span>Deterministic replay passed in {replay.durationMs}ms</span>
            </div>
            <span className="text-[12px] text-[var(--text-muted)]">
              Offline fixture replay · JCS + Ed25519 + EIP-712 verified locally
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px] tabular-nums">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="px-5 py-2.5 font-medium">Provider ENS</th>
                  <th className="px-5 py-2.5 font-medium">Capability</th>
                  <th className="px-5 py-2.5 font-medium">Top-1 Rate</th>
                  <th className="px-5 py-2.5 font-medium">Mean Logprob</th>
                  <th className="px-5 py-2.5 font-medium">Verdict</th>
                  <th className="px-5 py-2.5 font-medium">Signatures</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-row)] text-[var(--text-body)]">
                {replay.checks.map((c) => (
                  <tr key={c.providerEns}>
                    <td className="px-5 py-2.5 text-[var(--text-primary)] font-medium">
                      {c.providerEns}
                    </td>
                    <td className="px-5 py-2.5">
                      {c.capabilityProbePassed ? "Pass" : "Fail"}
                    </td>
                    <td className="px-5 py-2.5">
                      {(c.recomputedTop1Rate * 100).toFixed(1)}%
                    </td>
                    <td className="px-5 py-2.5">{c.recomputedMeanLogprob.toFixed(3)}</td>
                    <td
                      className={`px-5 py-2.5 font-semibold ${
                        c.verdict === "CONSISTENT" ? "text-[var(--accent-ink)]" : "text-[var(--status-danger)]"
                      }`}
                    >
                      {c.verdict}
                    </td>
                    <td className="px-5 py-2.5 text-[var(--text-muted)]">
                      {c.ed25519Valid && c.eip712Valid
                        ? "Ed25519 + EIP-712 valid"
                        : "Signature mismatch"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
