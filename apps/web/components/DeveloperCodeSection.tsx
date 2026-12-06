"use client";

import { useEffect, useState } from "react";
import { CopyIcon } from "./Icons";
import type { StateSnapshot } from "./types";

interface DeveloperCodeSectionProps {
  state?: StateSnapshot | null;
}

export function DeveloperCodeSection({ state }: DeveloperCodeSectionProps) {
  const [activeId, setActiveId] = useState("arena");
  const [copied, setCopied] = useState(false);
  const [siteOrigin, setSiteOrigin] = useState("https://assay-eth.vercel.app");

  useEffect(() => {
    if (typeof window !== "undefined" && window.location?.origin) {
      setSiteOrigin(window.location.origin);
    }
  }, []);

  const round = state?.arenaRound;
  const roundId = round?.roundId ?? 1;
  const bondEth = round?.bondEth ?? "0.001";
  const chainId = state?.runtimeStatus?.evmChainId ?? 84532;
  const arenaAddress =
    state?.runtimeStatus?.arenaAddress ?? "0x369e86541bcD084CC7B86cBBa3AB073eB84858b3";

  const tabs = [
    {
      id: "arena",
      label: "Enter an arena round",
      tag: "TypeScript",
      code: `// Live target: Round #${roundId} on chainId ${chainId} (${arenaAddress})
await arena.write.postBondToEnter([${roundId}n], { value: parseEther("${bondEth}") });

const sig = await wallet.signMessage({
  message: \`assay-reveal:${chainId}:${arenaAddress}:${roundId}:\${addr.toLowerCase()}:\${nonce}:\${expiry}\`,
});
const { endpointUrl } = await fetch("${siteOrigin}/api/arena/reveal", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ roundId: ${roundId}, address: addr, nonce, expiry, signature: sig }),
}).then((r) => r.json());

// Audit via Assay CLI or BYO tool, then submit scorecardSha256 + custom toolTag
await arena.write.submitVerdict([${roundId}n, verdictCode, scorecardSha256, "claude-code+prefill"]);`,
    },
    {
      id: "practice",
      label: "Practice dry-run (0 ETH)",
      tag: "curl",
      code: `# 1. Fetch 3 anonymized challenges (no ETH or wallet required)
curl -s ${siteOrigin}/api/arena/practice | jq '.challenges[1]'

# 2. Score locally and validate your verdict + RFC 8785 JCS SHA-256
curl -s -X POST ${siteOrigin}/api/arena/practice \\
  -H "Content-Type: application/json" \\
  -d '{"challengeId":"practice-q4-02","verdict":"QUANT_DRIFT","toolTag":"claude-code+prefill"}'`,
    },
    {
      id: "scorer",
      label: "Score any model endpoint",
      tag: "Python",
      code: `from assay_scorer.prefill import PrefillScorer, score_evidence_bundle

# Runs on PyTorch CPU/GPU, remote vLLM (/v1/completions), or offline replay
scorer = PrefillScorer(
    backend="openai_vllm",
    model_id="Qwen/Qwen2.5-1.5B-Instruct",
    vllm_url=reference_completions_url,
)
tokens = scorer.score_pair_openai_vllm(prompt=probe_prompt, response=seller_text)
result = score_evidence_bundle({**bundle, "samples": [{**sample, "tokens": tokens}]})
print(result["verdict"], result["overallTop1Rate"], result["overallMeanLogprob"])`,
    },
    {
      id: "buyer",
      label: "Check before paying",
      tag: "x402",
      code: `const res = await fetch("${siteOrigin}/api/buy-scorecard", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ providerEns: "sample-host.providers.assay.eth" }),
});
const { result } = await res.json();
console.log(result.envelope.scorecard.verdict, result.pnlSummary.netProfitHbar);`,
    },
    {
      id: "escrow",
      label: "Freeze cheater payouts",
      tag: "Solidity",
      code: `// Anyone can freeze queued payouts with a non-replayed signed cheat attestation
function freezeAndOpenDispute(
    AssayAttestation calldata att,
    bytes calldata sig
) external {
    require(att.verdict == VERDICT_QUANT_DRIFT || att.verdict == VERDICT_MODEL_SWAP, "Only cheat verdicts freeze");
    require(block.timestamp <= att.windowEnd + maxFreshness, "Attestation stale");
    require(_verifySignature(att, sig) == auditorSigner, "Invalid auditor sig");
    bytes32 digest = hashAttestation(att);
    require(!usedAttestations[digest] && att.hcsSeq > lastAttestationSeq[att.providerEnsNode], "Replay");
    usedAttestations[digest] = true;
    lastAttestationSeq[att.providerEnsNode] = att.hcsSeq;
    emit ProviderFrozen(att.providerEnsNode, att.verdict, att.scorecardSha256, att.hcsTopicId, att.hcsSeq);
}`,
    },
  ];

  const current = tabs.find((t) => t.id === activeId) ?? tabs[0];

  return (
    <section id="api" className="mx-auto max-w-[1400px] px-4 sm:px-6 py-12 md:py-16">
      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:p-10 grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="lg:col-span-5 flex flex-col justify-between space-y-6">
          <div className="space-y-3">
            <h2 className="font-display text-[34px] sm:text-[46px] font-medium leading-[1.04] tracking-[-0.025em] text-[var(--text-primary)]">
              Bring your own agent,{" "}
              <span className="text-[var(--text-muted)]">or plug into ours.</span>
            </h2>
            <p className="text-[16px] leading-[1.6] text-[var(--text-secondary)]">
              Send Claude Code or Codex to <code className="font-mono-tech text-[14px] text-[var(--accent-ink)]">/skill.md</code>,
              dry-run for 0 ETH, check a provider over x402, or gate smart-contract
              payouts on a signed verdict.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Assay integration examples"
            className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]"
          >
            {tabs.map((t) => {
              const active = t.id === activeId;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setActiveId(t.id);
                    setCopied(false);
                  }}
                  className={`w-full text-left px-3.5 py-3.5 flex items-center justify-between transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-ink)] ${
                    active
                      ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  <span className="font-medium text-[14px]">{t.label}</span>
                  <span className="text-[12px] text-[var(--text-muted)]">{t.tag}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 min-w-0 flex flex-col rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-code)] overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-code-header)] px-4 py-2.5">
            <span className="text-[13px] font-medium text-[var(--accent-ink)]">
              {current.label} · {current.tag}
            </span>
            <button
              onClick={() => {
                void navigator.clipboard.writeText(current.code);
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              }}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-ink)]"
            >
              <CopyIcon className="h-3 w-3" />
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
          <pre className="flex-1 overflow-x-auto p-5 font-mono-tech text-[12.5px] leading-[1.65] text-[var(--text-body)]">
            <code>{current.code}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}
