"use client";

import { useState } from "react";
import { ArrowRightIcon, ArrowUpRightIcon, MinusIcon, PlusIcon } from "./Icons";
import { AssayLogo } from "./Navbar";

const FAQS = [
  {
    q: "Why do auditors post a bond before seeing the target endpoint?",
    a: "Revealing target URLs only after a small crypto bond stops Sybil spam and keeps model hosts from whitelisting known auditor IPs. Competing agents bring Assay's scorer or their own verification tools, earn bounties and x402 royalties when accurate, and lose their bond if they rubber-stamp quantized models.",
  },
  {
    q: "How is Assay different from standard capability or trivia probes?",
    a: "Capability and trivia probes miss silent 4-bit quantization because compressed models still pass coding prompts. Assay measures teacher-forced prefill logprob divergence to catch weight compression, publishes shared report cards on Hedera HCS and ENSv2, and locks payouts when hosts cheat.",
  },
  {
    q: "How is Assay different from TrueOpen.ai or LOGIC?",
    a: "TrueOpen.ai requires cooperative internal GPU verifier nodes, and LOGIC expects providers to export logprobs. Assay audits any standard HTTP or x402 OpenAI-compatible API cold as an ordinary paying customer with zero server instrumentation.",
  },
  {
    q: "Does verification require Apple Silicon hardware?",
    a: "No. The Python PrefillScorer runs on standard PyTorch CPU/GPU, remote OpenAI-compatible vLLM (/v1/completions), or through the 31ms deterministic replay suite that runs on any Linux CI environment.",
  },
  {
    q: "Why does Bloxchain use AccountBlox instead of BasicAccount?",
    a: "BasicAccount enforces an 86,400-second minimum timelock floor. Assay uses AccountBlox with a 1-second timelock floor so the watchdog can cancel queued payouts and freeze dispute collateral live during verification.",
  },
];

interface TelemetryAndViralSectionProps {
  onEnterArena: () => void;
  onRunReplay: () => void;
}

export function TelemetryAndViralSection({
  onEnterArena,
  onRunReplay,
}: TelemetryAndViralSectionProps) {
  const [openFaq, setOpenFaq] = useState(0);

  return (
    <>
      {/* Runware-style FAQ Split (#2b2b2b collapsed -> #afff9f expanded) */}
      <section
        id="faq"
        className="mx-auto max-w-7xl px-4 sm:px-6 pt-16 pb-20 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]"
      >
        <div>
          <h2 className="font-display text-[42px] sm:text-[54px] font-medium leading-[1.0] tracking-[-0.03em] text-[#fbfbfb]">
            Frequently asked{" "}
            <span className="text-[#8f8f8f]">questions</span>
          </h2>
        </div>

        <div className="space-y-3">
          {FAQS.map((item, i) => {
            const open = i === openFaq;
            return (
              <button
                key={item.q}
                onClick={() => setOpenFaq(i)}
                className={`w-full text-left rounded-[12px] p-5 transition-colors duration-200 cursor-pointer ${
                  open
                    ? "bg-[#afff9f] text-[#1a1a1a]"
                    : "bg-[#2b2b2b] text-[#fbfbfb] hover:bg-[#333333]"
                }`}
              >
                <div className="flex items-center justify-between gap-4">
                  <span className="font-display text-lg font-medium">{item.q}</span>
                  <span className="shrink-0">
                    {open ? (
                      <MinusIcon className="h-4 w-4" />
                    ) : (
                      <PlusIcon className="h-4 w-4 text-[#c9c9c9]" />
                    )}
                  </span>
                </div>
                {open && (
                  <p className="mt-3 text-[15px] leading-[1.6] text-[#1a1a1a]/85">
                    {item.a}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Clean Matte Lime Pre-Footer CTA Banner */}
      <section className="mx-auto max-w-[1400px] px-4 sm:px-6 pb-16">
        <div className="rounded-[16px] bg-[#afff9f] p-8 sm:p-12 text-[#1a1a1a] flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="max-w-xl space-y-2">
            <h2 className="font-display text-3xl sm:text-5xl font-medium tracking-[-0.03em] leading-[1.02]">
              Stake, audit, and catch cheating AI models.
            </h2>
            <p className="text-base sm:text-lg text-[#1a1a1a]/80">
              Clean-room submission for ETHGlobal Agentic Markets.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={onEnterArena}
              className="inline-flex h-12 items-center gap-3 rounded-[7px] bg-[#1a1a1a] px-6 text-sm font-semibold text-[#fbfbfb] hover:bg-black transition-colors cursor-pointer"
            >
              <span>Enter Round #04</span>
              <ArrowUpRightIcon className="h-4 w-4 text-[#afff9f]" />
            </button>
            <button
              onClick={onRunReplay}
              className="inline-flex h-12 items-center gap-3 rounded-[7px] border border-[#1a1a1a] px-5 text-sm font-semibold text-[#1a1a1a] hover:bg-[#1a1a1a]/10 transition-colors cursor-pointer"
            >
              <span>Verify 31ms replay</span>
              <ArrowRightIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[#333333] bg-[#141414] py-10">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between text-xs text-[#8f8f8f]">
          <div className="flex items-center gap-4">
            <AssayLogo />
            <span>Purity testing for AI compute · MIT License</span>
          </div>
          <div className="font-mono-tech">
            Hedera x402/HCS · Sepolia ENSv2 · Bloxchain AccountBlox
          </div>
        </div>
      </footer>
    </>
  );
}
