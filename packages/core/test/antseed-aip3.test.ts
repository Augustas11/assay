import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import {
  compareWithKbfAuditor,
  createAssayAip3Verifier,
  createDemoEvidenceBundles,
  scoreEvidenceBundle,
} from "../src/index.js";

function makeOpenAiPayload(
  answer: string,
  top1MatchRatio: number,
  chosenLogprob: number,
  includeLogprobs = true,
) {
  const tokenCount = 4;
  const contentLogprobs = Array.from({ length: tokenCount }, (_, idx) => {
    const isMatch = idx / tokenCount < top1MatchRatio;
    const token = idx === 0 ? answer : `_${idx}`;
    return {
      token,
      logprob: chosenLogprob,
      top_logprobs: isMatch
        ? [
            { token, logprob: chosenLogprob },
            { token: `alt_${idx}`, logprob: chosenLogprob - 1.2 },
          ]
        : [
            { token: `fp16_expected_${idx}`, logprob: -0.08 },
            { token, logprob: chosenLogprob },
          ],
    };
  });

  return {
    id: "chatcmpl-test",
    object: "chat.completion",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: answer },
        logprobs: includeLogprobs ? { content: contentLogprobs } : null,
      },
    ],
  };
}

async function withMockSeller(
  mode: "honest" | "quantized" | "no_logprobs" | "reasoning_only_no_logprobs",
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        messages?: Array<{ content?: string }>;
        max_tokens?: number;
      };
      const prompt = body.messages?.[0]?.content ?? "";
      let answer = "6";
      if (prompt.includes("binary search")) answer = "O(log n)";
      else if (prompt.includes("13 << 2")) answer = "52";

      const payload =
        mode === "honest"
          ? makeOpenAiPayload(answer, 1.0, -0.07, true)
          : mode === "quantized"
            ? makeOpenAiPayload(answer, 0.25, -0.82, true)
            : mode === "reasoning_only_no_logprobs"
              ? {
                  id: "chatcmpl-reason",
                  object: "chat.completion",
                  choices: [
                    {
                      index: 0,
                      message: {
                        role: "assistant",
                        content: (body.max_tokens ?? 0) >= 256 ? answer : "",
                        reasoning_content: `Reasoning trace leading to ${answer}`,
                      },
                      logprobs: null,
                    },
                  ],
                }
              : makeOpenAiPayload(answer, 1.0, -0.07, false);

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("@assay/core AntSeed AIP-3 adapter & live HTTP probe", () => {
  it("flags divergence when KBF behavioral checks pass on a QUANT_DRIFT host", () => {
    const bundles = createDemoEvidenceBundles();
    const honestCard = scoreEvidenceBundle(bundles[0]);
    const driftCard = scoreEvidenceBundle(bundles[1]);
    const swapCard = scoreEvidenceBundle(bundles[2]);

    const honestCmp = compareWithKbfAuditor(honestCard);
    expect(honestCmp.kbfVerdict).toBe("SAME");
    expect(honestCmp.assayVerdict).toBe("SAME");
    expect(honestCmp.divergent).toBe(false);

    const driftCmp = compareWithKbfAuditor(driftCard);
    expect(driftCmp.kbfVerdict).toBe("SAME");
    expect(driftCmp.assayVerdict).toBe("DIFF");
    expect(driftCmp.divergent).toBe(true);
    expect(driftCmp.explanation).toContain("QUANT_DRIFT");

    const swapCmp = compareWithKbfAuditor(swapCard);
    expect(swapCmp.kbfVerdict).toBe("DIFF");
    expect(swapCmp.assayVerdict).toBe("DIFF");
    expect(swapCmp.divergent).toBe(false);
  });

  it("audits a live honest AntSeed seller over HTTP as SAME / CONSISTENT", async () => {
    const verifier = createAssayAip3Verifier();
    await withMockSeller("honest", async (url) => {
      const res = await verifier.runAudit({
        modelId: "Qwen/Qwen2.5-1.5B-Instruct",
        sellerEndpoint: url,
        providerEns: "honest-seller.providers.assay.eth",
      });
      expect(res.verifierId).toBe("assay-prefill-verifier");
      expect(res.logprobsSupported).toBe(true);
      expect(res.verdict).toBe("SAME");
      expect(res.scorecard.verdict).toBe("CONSISTENT");
      expect(res.claims["audit.signature"]).toBe(true);
      expect(res.claims["audit.consistent"]).toBe(true);
      expect(res.comparison.divergent).toBe(false);
    });
  });

  it("catches silent quantization on a live HTTP seller that passes capability probes", async () => {
    const verifier = createAssayAip3Verifier();
    await withMockSeller("quantized", async (url) => {
      const res = await verifier.runAudit({
        modelId: "Qwen/Qwen2.5-1.5B-Instruct",
        sellerEndpoint: url,
        providerEns: "q4-seller.providers.assay.eth",
      });
      expect(res.logprobsSupported).toBe(true);
      expect(res.verdict).toBe("DIFF");
      expect(res.scorecard.verdict).toBe("QUANT_DRIFT");
      expect(res.comparison.kbfVerdict).toBe("SAME");
      expect(res.comparison.assayVerdict).toBe("DIFF");
      expect(res.comparison.divergent).toBe(true);
    });
  });

  it("fails closed with UNDETERMINED when a seller omits token logprobs", async () => {
    const verifier = createAssayAip3Verifier();
    await withMockSeller("no_logprobs", async (url) => {
      const res = await verifier.runAudit({
        modelId: "Qwen/Qwen2.5-1.5B-Instruct",
        sellerEndpoint: url,
      });
      expect(res.logprobsSupported).toBe(false);
      expect(res.verdict).toBe("UNDETERMINED");
      expect(res.scorecard.verdict).toBe("INSUFFICIENT_SAMPLES");
    });
  });

  it("allocates 256-token budget for reasoning_content models and passes capability check", async () => {
    const verifier = createAssayAip3Verifier();
    await withMockSeller("reasoning_only_no_logprobs", async (url) => {
      const res = await verifier.runAudit({
        modelId: "zai-org/glm-5.3-flash-uncensored",
        sellerEndpoint: url,
      });
      expect(res.logprobsSupported).toBe(false);
      expect(res.scorecard.capabilityProbePassed).toBe(true);
      expect(res.comparison.kbfVerdict).toBe("SAME");
      expect(res.verdict).toBe("UNDETERMINED");
    });
  });
});
