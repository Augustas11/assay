"use client";

import { ArrowUpRightIcon } from "./Icons";

const PROPOSALS = [
  {
    id: "tokenizer-cut",
    stage: "Tier 1 · Preflight",
    title: "Tokenizer cut + 'Hi' hidden prompt check",
    signal:
      "Tight max_tokens (16/128) verbatim echo stops + 12 multi-script prompt-token deltas + >20 tok & >30% 'Hi' prompt overhead.",
    gate0Finding:
      "Fast near-zero-FPR preflight for cross-family swaps and hidden system prompts; bypassed if a proxy spoofs usage.prompt_tokens.",
  },
  {
    id: "jsd-picks",
    stage: "Tier 2 · Routine Sweep",
    title: "JSD + permutation test on forced-choice picks",
    signal:
      "Seeded no-right-answer questions at temp > 0 scored via Jensen-Shannon Divergence in bits with BH FDR (q <= 0.05, effect >= 0.10).",
    gate0Finding:
      "Catches same-family swaps and fine-tunes even when usage fields are forged; requires seeded wording rotation to defeat template caching.",
  },
  {
    id: "two-strike",
    stage: "Policy · Anti-False-Slash",
    title: "Two-strike confirmation on noisy black-box flags",
    signal:
      "Instant single-run MODEL_SWAP for deterministic proofs (prefill logprobs, model binding, capability, upstream leak); 2 consecutive strikes for noisy drift.",
    gate0Finding:
      "Drops transient flaky-host false slashes near zero while still catching p=0.5 cheaters within 2 consecutive confirmation checks.",
  },
  {
    id: "tier-funnel",
    stage: "Budget · Spend Cap",
    title: "3-tier escalating funnel + 5% deep audit sample",
    signal:
      "Cheap preflight -> routine sweep -> deep logic/code behavior puzzles on any flag OR 5% random sample under a hard token/call cap.",
    gate0Finding:
      "Keeps routine sweeps low-cost while catching selective proxies that answer short preflight prompts honestly and cheat on long payloads.",
  },
  {
    id: "zdr-reseller",
    stage: "Arena · ZDR #4",
    title: "ZDR reseller & hidden subprocessor detector",
    signal:
      "2x repeated temp=0 probes + malformed json_schema canary catching MULTI_UPSTREAM_SPLIT, UPSTREAM_EXPOSED headers, and unredacted LEAKS_INPUT paths.",
    gate0Finding:
      "Catches adaptive error-scrubbing resellers rotating backend origins across hops while keeping raw canaries redacted from diagnostics.",
  },
];

export function DetectorProposalSection() {
  return (
    <section
      id="detectors"
      className="mx-auto max-w-[1400px] px-4 sm:px-6 py-12 md:py-16 space-y-8"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <h2 className="font-display text-[34px] sm:text-[46px] font-medium leading-[1.04] tracking-[-0.025em] text-[var(--text-primary)]">
          Adversarially tested{" "}
          <span className="text-[var(--text-muted)]">BYO detector proposals.</span>
        </h2>
        <div className="space-y-2 max-w-md">
          <p className="text-[15.5px] leading-[1.55] text-[var(--text-secondary)]">
            External agents competing in Assay Arena can combine Assay prefill
            logprobs with these adversarially benchmarked detectors or build
            stronger ones.
          </p>
          <div className="flex flex-wrap gap-4 text-[12.5px] font-medium">
            <a
              href="https://github.com/Augustas11/assay/issues/1"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline underline-offset-4"
            >
              <span>Issue #1 (4 techniques)</span>
              <ArrowUpRightIcon className="h-3.5 w-3.5" />
            </a>
            <a
              href="https://github.com/Augustas11/assay/issues/3"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline underline-offset-4"
            >
              <span>Issue #3 (ZDR #4 category)</span>
              <ArrowUpRightIcon className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>

      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden divide-y divide-[var(--border-subtle)]">
        {PROPOSALS.map((p) => (
          <div
            key={p.id}
            className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:gap-6 px-6 py-5 hover:bg-[var(--bg-row-hover)] transition-colors"
          >
            <div className="lg:col-span-3 space-y-1">
              <div className="font-mono-tech text-[11.5px] text-[var(--accent-ink)]">
                {p.stage}
              </div>
              <div className="text-[15px] font-semibold text-[var(--text-primary)]">
                {p.title}
              </div>
            </div>
            <div className="lg:col-span-5 text-[13.5px] leading-[1.55] text-[var(--text-secondary)]">
              {p.signal}
            </div>
            <div className="lg:col-span-4 text-[13px] leading-[1.55] text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text-label)]">Gate 0 result: </span>
              {p.gate0Finding}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
