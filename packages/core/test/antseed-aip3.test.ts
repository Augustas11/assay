import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkModelIdBinding,
  compareWithKbfAuditor,
  computeTextAgreement,
  createAssayAip3Verifier,
  createDemoEvidenceBundles,
  DEFAULT_LIVE_PROBES,
  DEMO_AUDITOR_EVM_KEY,
  generateEd25519Keypair,
  parseCompletionEchoLogprobs,
  scoreEvidenceBundle,
  verifyScorecardEip712,
  type OpenAiCompletionResponse,
} from "../src/index.js";

function makeOpenAiPayload(
  answer: string,
  top1MatchRatio: number,
  chosenLogprob: number,
  options: {
    includeLogprobs?: boolean;
    model?: string;
    reasoningContent?: string;
  } = {},
) {
  const includeLogprobs = options.includeLogprobs ?? true;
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
    model: options.model,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: answer,
          ...(options.reasoningContent
            ? { reasoning_content: options.reasoningContent }
            : {}),
        },
        logprobs: includeLogprobs ? { content: contentLogprobs } : null,
      },
    ],
  };
}

function answerForPrompt(
  prompt: string,
  variant: "exact" | "wrong_gcd" | "drifted" | "swapped" | "cheap_gaming" = "exact",
): string {
  if (variant === "wrong_gcd" && prompt.includes("gcd(84, 30)")) {
    return "The result is 12.";
  }
  if (variant === "cheap_gaming") {
    if (prompt.includes("gcd(84, 30)")) return "The integer result is 6.";
    if (prompt.includes("binary search")) return "Binary search runs in O(log n) time.";
    if (prompt.includes("13 << 2")) return "13 << 2 equals 52 in decimal.";
    if (prompt.includes("hash table")) {
      return "Buckets hold a linked list chain when items collide.";
    }
    if (prompt.includes("TCP")) {
      return "Client sends SYN, host answers SYN-ACK, client replies ACK.";
    }
    if (prompt.includes("MVCC")) {
      return "Readers see an older snapshot version so reads never lock writes.";
    }
    if (prompt.includes("Diffie-Hellman")) {
      return "Ephemeral session keys rotate often so long-term key compromise cannot unlock old sessions.";
    }
    if (prompt.includes("Raft")) {
      return "Leaders need a majority quorum before committing entries so old logs survive elections.";
    }
    return "Each variable is assigned once and phi merges incoming control paths cleanly.";
  }
  if (variant === "swapped") {
    if (prompt.includes("gcd(84, 30)")) return "About six or maybe another factor.";
    if (prompt.includes("binary search")) return "Usually fast, something like O(log n) steps.";
    if (prompt.includes("13 << 2")) return "Bitwise shift gives 52 overall.";
    if (prompt.includes("hash table")) return "Collisions are stored cleanly inside dynamic arrays per slot.";
    if (prompt.includes("TCP")) return "Packets connect using a brief SYN handshake and final ACK.";
    if (prompt.includes("MVCC")) return "Multiple snapshot copies isolate concurrent read and write tasks.";
    if (prompt.includes("Diffie-Hellman")) return "Temporary ephemeral key exchange protects historical session traffic upon compromise.";
    if (prompt.includes("Raft")) return "A leader obtains majority quorum support to safely commit logs.";
    return "Variables take one single assigned name alongside phi selectors for optimizer passes.";
  }
  if (prompt.includes("gcd(84, 30)")) {
    return variant === "drifted" ? "The integer result is 6" : "The integer result is 6.";
  }
  if (prompt.includes("binary search")) {
    return variant === "drifted"
      ? "Binary search has O(log n) time complexity."
      : "Binary search runs in O(log n) time.";
  }
  if (prompt.includes("13 << 2")) {
    return variant === "drifted"
      ? "13 << 2 equals 52 in binary arithmetic."
      : "13 << 2 equals 52 in decimal.";
  }
  if (prompt.includes("TCP")) {
    return variant === "drifted"
      ? "First the client transmits a SYN packet to initiate a connection, and the server responds with SYN-ACK. Then the client sends an ACK packet so both sides confirm sequence numbers."
      : "First the client transmits a SYN packet to initiate a connection, and the server responds with SYN-ACK. Finally the client sends an ACK segment so both endpoints confirm sequence numbers.";
  }
  if (prompt.includes("MVCC")) {
    return variant === "drifted"
      ? "MVCC keeps multiple timestamped tuple versions so each transaction reads from a consistent snapshot without blocking writers. Writers create a new version rather than overwriting rows in place, avoiding read-write lock contention."
      : "MVCC keeps multiple timestamped tuple versions so each transaction reads from a consistent snapshot without blocking writers. Writers append a new version rather than overwriting rows in place, eliminating read-write lock contention.";
  }
  if (prompt.includes("Diffie-Hellman")) {
    return variant === "drifted"
      ? "Ephemeral ECDHE negotiates fresh session key material per handshake and discards the ephemeral secret immediately afterward. Hence future compromise of the static identity key cannot decrypt previously captured session traffic."
      : "Ephemeral ECDHE negotiates fresh session key material per handshake and discards the temporary secret immediately afterward. Therefore future compromise of the static identity key cannot decrypt previously recorded session traffic.";
  }
  if (prompt.includes("Raft")) {
    return variant === "drifted"
      ? "Raft requires a strict majority quorum to ensure that every committed entry survives subsequent leader elections. Any new quorum intersects the previous majority by at least one node holding the latest committed log."
      : "Raft requires a strict majority quorum to guarantee that every committed entry survives subsequent leader elections. Any new quorum intersects the prior majority by at least one node holding the newest committed log.";
  }
  if (prompt.includes("Static Single Assignment")) {
    return variant === "drifted"
      ? "In SSA form each variable is assigned exactly once, converting variable usage directly into explicit def-use chains without mutable variables. At control-flow merges, phi nodes select the active variable version so compiler passes operate globally."
      : "In SSA form each variable is assigned exactly once, converting variable usage directly into explicit def-use chains without mutable registers. At control-flow joins, phi nodes select the active variable version so compiler optimizations operate globally.";
  }
  return variant === "drifted"
    ? "Each hash bucket stores a linked list chain of keys whose hash maps into that specific bucket. Lookups walk only that bucket chain until locating the matching entry."
    : "Each hash bucket stores a linked list chain of keys whose hash indexes into that specific bucket. Lookups traverse only that bucket chain until locating the matching entry.";
}

async function withHttpServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, rawBody: string) => void,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = http.createServer((req, res) => {
    res.setHeader("Connection", "close");
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      handler(req, res, Buffer.concat(chunks).toString("utf8"));
    });
  });
  server.keepAliveTimeout = 0;

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("@assay/core live verifier & AIP-3 adapter", () => {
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

  it("checks response model ID binding accurately across match, underspecified, and swap cases", () => {
    expect(
      checkModelIdBinding(
        "zai-org/glm-5.3-flash-uncensored",
        "z-ai/glm-5-3-flash-uncensored",
      ),
    ).toBe("MATCH");
    expect(
      checkModelIdBinding(
        "zai-org/glm-5.3-flash-uncensored",
        "zai-org/glm-5.3-flash-abliterated",
      ),
    ).toBe("VARIANT_MISMATCH");
    expect(
      checkModelIdBinding("zai-org/glm-5.3-flash-uncensored", "glm-uncensored"),
    ).toBe("UNDERSPECIFIED");
    expect(checkModelIdBinding("zai-org/glm-5.3-flash-uncensored", undefined)).toBe(
      "MISSING",
    );
  });

  it("refuses to award CONSISTENT from self-reported greedy logprobs alone", async () => {
    const verifier = createAssayAip3Verifier();
    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "");
        const payload = makeOpenAiPayload(answer, 1.0, -0.12, {
          includeLogprobs: true,
          model: "Qwen/Qwen2.5-1.5B-Instruct",
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      },
      async (url) => {
        const res = await verifier.runAudit({
          modelId: "Qwen/Qwen2.5-1.5B-Instruct",
          sellerEndpoint: url,
          providerEns: "self-reported-only.providers.assay.eth",
        });
        expect(res.logprobsSupported).toBe(true);
        expect(res.diagnostics.verificationMode).toBe("UNANCHORED_PREFLIGHT");
        expect(res.diagnostics.selfReportedLogprobsIgnored).toBe(true);
        expect(res.diagnostics.modelIdStatus).toBe("MATCH");
        expect(res.verdict).toBe("UNDETERMINED");
        expect(res.scorecard.verdict).toBe("INSUFFICIENT_SAMPLES");
        expect(res.claims["audit.consistent"]).toBe(false);
      },
    );
  });

  it("catches wrong capability answer (gcd=12) as MODEL_SWAP even when self-reported logprobs are greedy", async () => {
    const verifier = createAssayAip3Verifier();
    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "wrong_gcd");
        const payload = makeOpenAiPayload(answer, 1.0, -0.149, {
          includeLogprobs: true,
          model: "zai-org/glm-5.3-flash-uncensored",
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      },
      async (url) => {
        const res = await verifier.runAudit({
          modelId: "zai-org/glm-5.3-flash-uncensored",
          sellerEndpoint: url,
        });
        expect(res.scorecard.capabilityProbePassed).toBe(false);
        expect(res.verdict).toBe("DIFF");
        expect(res.scorecard.verdict).toBe("MODEL_SWAP");
      },
    );
  });

  it("catches advertised-vs-returned model ID mismatch without needing logprobs", async () => {
    const verifier = createAssayAip3Verifier();
    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "");
        const payload = makeOpenAiPayload(answer, 1.0, -0.08, {
          includeLogprobs: false,
          model: "glm-5.3-flash-abliterated",
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      },
      async (url) => {
        const res = await verifier.runAudit({
          modelId: "zai-org/glm-5.3-flash-uncensored",
          sellerEndpoint: url,
        });
        expect(res.diagnostics.modelIdStatus).toBe("VARIANT_MISMATCH");
        expect(res.diagnostics.observedModels).toEqual(["glm-5.3-flash-abliterated"]);
        expect(res.verdict).toBe("DIFF");
        expect(res.scorecard.verdict).toBe("MODEL_SWAP");
      },
    );
  });

  it("probes sequentially to respect strict concurrency=1 caps and retries transient 429s", async () => {
    const verifier = createAssayAip3Verifier();
    let inFlight = 0;
    let maxInFlight = 0;
    let calls = 0;

    await withHttpServer(
      (_req, res, rawBody) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        calls += 1;

        setTimeout(() => {
          try {
            if (inFlight > 1 || calls === 1) {
              res.writeHead(429, {
                "Content-Type": "application/json",
                "Retry-After": "0.05",
              });
              res.end(JSON.stringify({ error: "rate limited" }));
              return;
            }
            const body = JSON.parse(rawBody) as {
              messages?: Array<{ content?: string }>;
            };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "");
            const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "zai-org/glm-5.3-flash-uncensored",
              reasoningContent: `Step-by-step reasoning -> ${answer}`,
            });
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(payload));
          } finally {
            inFlight -= 1;
          }
        }, 15);
      },
      async (url) => {
        const res = await verifier.runAudit({
          modelId: "zai-org/glm-5.3-flash-uncensored",
          sellerEndpoint: url,
          maxRetries: 2,
        });
        expect(maxInFlight).toBe(1);
        expect(calls).toBe(10);
        expect(res.scorecard.capabilityProbePassed).toBe(true);
        expect(res.diagnostics.targetReasoningTraces).toBe(9);
      },
    );
  });

  it("runs REFERENCE_DIFFERENTIAL without logprobs on either side for honest, drifted, and reasoning-missing targets", async () => {
    const verifier = createAssayAip3Verifier();

    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "");
        const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
          includeLogprobs: false,
          model: "zai-org/glm-5.3-flash-uncensored",
          reasoningContent: `Chain-of-thought -> ${answer}`,
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      },
      async (referenceUrl) => {
        // 1. Honest matching target (no logprobs exposed on either side)
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as {
              messages?: Array<{ content?: string }>;
            };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "");
            const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "z-ai/glm-5-3-flash-uncensored",
              reasoningContent: `Chain-of-thought -> ${answer}`,
            });
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(payload));
          },
          async (honestTargetUrl) => {
            const res = await verifier.runAudit({
              modelId: "zai-org/glm-5.3-flash-uncensored",
              sellerEndpoint: honestTargetUrl,
              referenceEndpoint: `${referenceUrl}/v1/chat/completions`,
            });
            expect(res.diagnostics.verificationMode).toBe("REFERENCE_DIFFERENTIAL");
            expect(res.diagnostics.referenceAgreementRate).toBe(1);
            expect(res.diagnostics.exactMatchRate).toBe(1);
            expect(res.diagnostics.reasoningParity).toBe("MATCH");
            expect(res.verdict).toBe("SAME");
            expect(res.scorecard.verdict).toBe("CONSISTENT");
          },
        );

        // 2. Drifted target with reasoning turned off -> QUANT_DRIFT + MISSING_ON_TARGET
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as {
              messages?: Array<{ content?: string }>;
            };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "drifted");
            const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "zai-org/glm-5.3-flash-uncensored",
            });
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(payload));
          },
          async (driftedTargetUrl) => {
            const res = await verifier.runAudit({
              modelId: "zai-org/glm-5.3-flash-uncensored",
              sellerEndpoint: driftedTargetUrl,
              referenceEndpoint: referenceUrl,
            });
            expect(res.diagnostics.verificationMode).toBe("REFERENCE_DIFFERENTIAL");
            expect(res.diagnostics.reasoningParity).toBe("MISSING_ON_TARGET");
            expect(res.diagnostics.referenceAgreementRate).toBeLessThan(
              res.diagnostics.calibratedConsistentThreshold!,
            );
            expect(res.diagnostics.referenceAgreementRate).toBeGreaterThanOrEqual(
              res.diagnostics.calibratedSwapThreshold!,
            );
            expect(res.verdict).toBe("DIFF");
            expect(res.scorecard.verdict).toBe("QUANT_DRIFT");
          },
        );

        // 3. Swapped target -> MODEL_SWAP when agreement collapses below 0.45
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as {
              messages?: Array<{ content?: string }>;
            };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "swapped");
            const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "zai-org/glm-5.3-flash-uncensored",
            });
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(payload));
          },
          async (swappedTargetUrl) => {
            const res = await verifier.runAudit({
              modelId: "zai-org/glm-5.3-flash-uncensored",
              sellerEndpoint: swappedTargetUrl,
              referenceEndpoint: referenceUrl,
            });
            expect(res.diagnostics.verificationMode).toBe("REFERENCE_DIFFERENTIAL");
            expect(res.diagnostics.referenceAgreementRate).toBeLessThan(
              res.diagnostics.calibratedSwapThreshold!,
            );
            expect(res.verdict).toBe("DIFF");
            expect(res.scorecard.verdict).toBe("MODEL_SWAP");
          },
        );
      },
    );

    expect(computeTextAgreement("exact match", "exact match")).toBe(1);
  });

  it("scores target plain-text outputs under reference /v1/completions prefill logprobs (REFERENCE_PREFILL)", async () => {
    const verifier = createAssayAip3Verifier();

    const makePrefillHandler =
      (honest: boolean) =>
      (req: http.IncomingMessage, res: http.ServerResponse, rawBody: string) => {
        if (!req.url?.endsWith("/v1/completions")) {
          res.writeHead(404);
          res.end();
          return;
        }
        const body = JSON.parse(rawBody) as { prompt?: string };
        const fullPrompt = body.prompt ?? "";
        const assistantIdx = fullPrompt.indexOf("\nAssistant: ");
        const prefixLen =
          assistantIdx >= 0
            ? assistantIdx + "\nAssistant: ".length
            : fullPrompt.indexOf("\n") + 1;
        const tokOffsets = [0, prefixLen, prefixLen + 1, prefixLen + 2];
        const lp = honest ? -0.06 : -0.78;
        const payload = {
          id: "cmpl-ref",
          object: "text_completion",
          choices: [
            {
              text: fullPrompt,
              logprobs: {
                tokens: ["prompt", "ans", "_1", "_2"],
                token_logprobs: [null, lp, lp, lp],
                top_logprobs: [
                  null,
                  honest
                    ? { ans: lp, alt: -2.0 }
                    : { fp16_tok: -0.04, ans: lp },
                  honest
                    ? { _1: lp, alt: -2.1 }
                    : { fp16_1: -0.05, _1: lp },
                  honest
                    ? { _2: lp, alt: -2.2 }
                    : { fp16_2: -0.06, _2: lp },
                ],
                text_offset: tokOffsets,
              },
            },
          ],
        };
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };

    // Plain-text target omitting all logprobs
    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "");
        const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
          includeLogprobs: false,
          model: "Qwen/Qwen2.5-1.5B-Instruct",
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      },
      async (targetUrl) => {
        await withHttpServer(makePrefillHandler(true), async (honestRefUrl) => {
          const res = await verifier.runAudit({
            modelId: "Qwen/Qwen2.5-1.5B-Instruct",
            sellerEndpoint: targetUrl,
            referenceEndpoint: honestRefUrl,
          });
          expect(res.logprobsSupported).toBe(false);
          expect(res.diagnostics.verificationMode).toBe("REFERENCE_PREFILL");
          expect(res.scorecard.overallTop1Rate).toBe(1);
          expect(res.scorecard.verdict).toBe("CONSISTENT");
          expect(res.verdict).toBe("SAME");
        });

        await withHttpServer(makePrefillHandler(false), async (driftedRefUrl) => {
          const res = await verifier.runAudit({
            modelId: "Qwen/Qwen2.5-1.5B-Instruct",
            sellerEndpoint: targetUrl,
            referenceEndpoint: driftedRefUrl,
          });
          expect(res.diagnostics.verificationMode).toBe("REFERENCE_PREFILL");
          expect(res.scorecard.overallTop1Rate).toBe(0);
          expect(res.scorecard.verdict).toBe("QUANT_DRIFT");
          expect(res.verdict).toBe("DIFF");
        });
      },
    );
  });

  it("falls back automatically to plain chat completions when a seller rejects logprobs with HTTP 400", async () => {
    const verifier = createAssayAip3Verifier();
    let totalCalls = 0;
    let rejectedCalls = 0;

    await withHttpServer(
      (_req, res, rawBody) => {
        totalCalls += 1;
        const body = JSON.parse(rawBody) as {
          messages?: Array<{ content?: string }>;
          logprobs?: unknown;
          top_logprobs?: unknown;
          seed?: unknown;
        };
        if ("logprobs" in body || "top_logprobs" in body || "seed" in body) {
          rejectedCalls += 1;
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "unsupported parameters: logprobs, top_logprobs" }));
          return;
        }
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "");
        const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
          includeLogprobs: false,
          model: "zai-org/glm-5.3-flash-uncensored",
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      },
      async (url) => {
        const res = await verifier.runAudit({
          modelId: "zai-org/glm-5.3-flash-uncensored",
          sellerEndpoint: url,
        });
        // Probe 1 hits HTTP 400 once, retries cleanly, and probes 2..9 skip logprobs (10 calls total).
        expect(rejectedCalls).toBe(1);
        expect(totalCalls).toBe(10);
        expect(res.scorecard.capabilityProbePassed).toBe(true);
        expect(res.diagnostics.findings.some((f) => f.includes("rejected logprobs"))).toBe(true);
      },
    );
  });

  it("self-calibrates differential thresholds when a reference endpoint varies slightly across runs", async () => {
    const verifier = createAssayAip3Verifier();
    let refCallIdx = 0;

    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const prompt = body.messages?.[0]?.content ?? "";
        const pass = Math.floor(refCallIdx / 9);
        refCallIdx += 1;

        // Pass 0 (target run), Pass 1 (ref pass 1), Pass 2 (ref pass 2) alternate slightly on differential probes -> ~75% self-agreement
        const answer =
          pass % 2 === 0
            ? answerForPrompt(prompt, "exact")
            : answerForPrompt(prompt, "drifted");
        const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
          includeLogprobs: false,
          model: "zai-org/glm-5.3-flash-uncensored",
          reasoningContent: `Thinking -> ${answer}`,
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      },
      async (noisySelfUrl) => {
        // Control run against itself must pass as CONSISTENT despite ~75% ref self-agreement
        const controlRes = await verifier.runAudit({
          modelId: "zai-org/glm-5.3-flash-uncensored",
          sellerEndpoint: noisySelfUrl,
          referenceEndpoint: noisySelfUrl,
        });
        expect(controlRes.diagnostics.verificationMode).toBe("REFERENCE_DIFFERENTIAL");
        expect(controlRes.diagnostics.referenceSelfAgreement).toBeLessThan(0.85);
        expect(controlRes.diagnostics.referenceSelfAgreement).toBeGreaterThanOrEqual(0.55);
        expect(controlRes.diagnostics.calibratedConsistentThreshold).toBeLessThan(0.85);
        expect(controlRes.diagnostics.referenceAgreementRate).toBeGreaterThanOrEqual(
          controlRes.diagnostics.calibratedConsistentThreshold!,
        );
        expect(controlRes.scorecard.verdict).toBe("CONSISTENT");
        expect(controlRes.verdict).toBe("SAME");
      },
    );
  });

  it("flags PARTIAL_MISMATCH when target returns reasoning on 2/9 probes vs 9/9 on reference", async () => {
    const verifier = createAssayAip3Verifier();
    let targetIdx = 0;

    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
        const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
          includeLogprobs: false,
          model: "zai-org/glm-5.3-flash-uncensored",
          reasoningContent: `Ref thinking -> ${answer}`,
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      },
      async (refUrl) => {
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
            const idx = targetIdx++;
            const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "zai-org/glm-5.3-flash-uncensored",
              reasoningContent: idx < 2 ? `Partial thinking -> ${answer}` : undefined,
            });
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(payload));
          },
          async (partialTargetUrl) => {
            const res = await verifier.runAudit({
              modelId: "zai-org/glm-5.3-flash-uncensored",
              sellerEndpoint: partialTargetUrl,
              referenceEndpoint: refUrl,
            });
            expect(res.diagnostics.targetReasoningTraces).toBe(2);
            expect(res.diagnostics.referenceReasoningTraces).toBe(9);
            expect(res.diagnostics.reasoningParity).toBe("PARTIAL_MISMATCH");
            expect(
              res.diagnostics.findings.some((f) => f.includes("2/9") && f.includes("9/9")),
            ).toBe(true);
          },
        );
      },
    );
  });

  it("throws descriptive errors on HTTP 200 API error JSON, empty choices, empty content, and HTML 502 instead of signing MODEL_SWAP", async () => {
    const verifier = createAssayAip3Verifier();

    // 1. HTTP 200 {"error": ...}
    await withHttpServer(
      (_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "quota exceeded", code: "insufficient_quota" } }));
      },
      async (url) => {
        await expect(
          verifier.runAudit({ modelId: "test/model-7b", sellerEndpoint: url }),
        ).rejects.toThrow(/API error: quota exceeded/);
      },
    );

    // 2. HTTP 200 {"choices": []}
    await withHttpServer(
      (_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "cmpl-empty", model: "test/model-7b", choices: [] }));
      },
      async (url) => {
        await expect(
          verifier.runAudit({ modelId: "test/model-7b", sellerEndpoint: url }),
        ).rejects.toThrow(/empty choices array/);
      },
    );

    // 3. HTTP 200 empty content & no reasoning
    await withHttpServer(
      (_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: "cmpl-blank",
            model: "test/model-7b",
            choices: [{ index: 0, message: { role: "assistant", content: "" } }],
          }),
        );
      },
      async (url) => {
        await expect(
          verifier.runAudit({ modelId: "test/model-7b", sellerEndpoint: url }),
        ).rejects.toThrow(/empty completion/);
      },
    );

    // 4. HTTP 200 HTML gateway page
    await withHttpServer(
      (_req, res) => {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html><body>502 Bad Gateway</body></html>");
      },
      async (url) => {
        await expect(
          verifier.runAudit({ modelId: "test/model-7b", sellerEndpoint: url }),
        ).rejects.toThrow(/non-JSON HTTP 200 \(text\/html\)/);
      },
    );
  });

  it("extracts <think> blocks and message.reasoning symmetrically against reasoning_content references", async () => {
    const verifier = createAssayAip3Verifier();

    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
        const payload = makeOpenAiPayload(answer, 1.0, -0.05, {
          includeLogprobs: false,
          model: "deepseek/r1-7b",
          reasoningContent: "Step by step chain of thought.",
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      },
      async (refUrl) => {
        // Target embedding <think>...</think> inside content
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
            const payload = makeOpenAiPayload(
              `<think>Let me analyze carefully.</think>\n${answer}`,
              1.0,
              -0.05,
              { includeLogprobs: false, model: "deepseek/r1-7b" },
            );
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(payload));
          },
          async (thinkTagUrl) => {
            const res = await verifier.runAudit({
              modelId: "deepseek/r1-7b",
              sellerEndpoint: thinkTagUrl,
              referenceEndpoint: refUrl,
            });
            expect(res.diagnostics.referenceAgreementRate).toBe(1);
            expect(res.diagnostics.targetReasoningTraces).toBe(9);
            expect(res.diagnostics.reasoningParity).toBe("MATCH");
            expect(res.scorecard.verdict).toBe("CONSISTENT");
          },
        );

        // Target using OpenRouter/Ollama `message.reasoning`
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                id: "chatcmpl-reason-field",
                object: "chat.completion",
                model: "deepseek/r1-7b",
                choices: [
                  {
                    index: 0,
                    message: {
                      role: "assistant",
                      content: answer,
                      reasoning: "OpenRouter style reasoning trace.",
                    },
                  },
                ],
              }),
            );
          },
          async (reasoningFieldUrl) => {
            const res = await verifier.runAudit({
              modelId: "deepseek/r1-7b",
              sellerEndpoint: reasoningFieldUrl,
              referenceEndpoint: refUrl,
            });
            expect(res.diagnostics.targetReasoningTraces).toBe(9);
            expect(res.diagnostics.reasoningParity).toBe("MATCH");
            expect(res.scorecard.verdict).toBe("CONSISTENT");
          },
        );
      },
    );
  });

  it("includes endpoint label and probe ID on timeout and prefill 404 failures, reuses referenceCache, and supports persistent keys + EIP-712", async () => {
    const verifier = createAssayAip3Verifier();

    // Timeout clarity on Seller probe
    await withHttpServer(
      () => {
        // Deliberately never respond
      },
      async (slowUrl) => {
        await expect(
          verifier.runAudit({
            modelId: "Qwen/Qwen2.5-1.5B-Instruct",
            sellerEndpoint: slowUrl,
            timeoutMs: 120,
            maxRetries: 0,
          }),
        ).rejects.toThrow(/Seller endpoint .* timed out after 120ms on probe 'arith-gcd'/);
      },
    );

    // Forced prefill failure finding + referenceCache reuse + persistent Ed25519 + EIP-712 + unanchored HCS
    let refChatCalls = 0;
    await withHttpServer(
      (req, res, rawBody) => {
        if (req.url?.endsWith("/v1/completions")) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "not implemented" }));
          return;
        }
        refChatCalls += 1;
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify(
            makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "Qwen/Qwen2.5-1.5B-Instruct",
            }),
          ),
        );
      },
      async (chatOnlyRefUrl) => {
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify(
                makeOpenAiPayload(answer, 1.0, -0.05, {
                  includeLogprobs: false,
                  model: "Qwen/Qwen2.5-1.5B-Instruct",
                }),
              ),
            );
          },
          async (targetUrl) => {
            const forcedPrefill = await verifier.runAudit({
              modelId: "Qwen/Qwen2.5-1.5B-Instruct",
              sellerEndpoint: targetUrl,
              referenceEndpoint: chatOnlyRefUrl,
              referenceMode: "prefill",
            });
            expect(forcedPrefill.verdict).toBe("UNDETERMINED");
            expect(forcedPrefill.diagnostics.findings.some((f) => f.includes("HTTP 404"))).toBe(true);
            expect(forcedPrefill.scorecard.hcsTopicId).toBe("unanchored-local");
            expect(forcedPrefill.scorecard.hcsSequence).toBe(0);

            const keypair = generateEd25519Keypair();
            const firstRun = await verifier.runAudit({
              modelId: "Qwen/Qwen2.5-1.5B-Instruct",
              sellerEndpoint: targetUrl,
              referenceEndpoint: chatOnlyRefUrl,
              signingPrivateKeyPem: keypair.privateKeyPem,
              eip712PrivateKey: DEMO_AUDITOR_EVM_KEY,
            });
            expect(firstRun.ed25519PublicKeyPem).toBe(keypair.publicKeyPem);
            expect(firstRun.eip712Attestation).toBeDefined();
            expect(
              await verifyScorecardEip712(
                firstRun.eip712Attestation!,
                firstRun.eip712Signature!,
                firstRun.eip712Signer!,
              ),
            ).toBe(true);
            expect(firstRun.referenceCache?.probes).toHaveLength(9);
            expect(firstRun.scorecard.verificationMode).toBe("REFERENCE_DIFFERENTIAL");
            expect(firstRun.scorecard.referenceHashSha256).toMatch(/^0x[0-9a-f]{64}$/);
            const callsBeforeCacheReuse = refChatCalls;

            const cachedRun = await verifier.runAudit({
              modelId: "Qwen/Qwen2.5-1.5B-Instruct",
              sellerEndpoint: targetUrl,
              referenceCache: firstRun.referenceCache,
              signingPrivateKeyPem: keypair.privateKeyPem,
            });
            expect(refChatCalls).toBe(callsBeforeCacheReuse);
            expect(cachedRun.verdict).toBe("SAME");
            expect(cachedRun.ed25519PublicKeyPem).toBe(keypair.publicKeyPem);

            // Poisoned threshold (0) in cache is clamped to safe floor (>= 0.60 consistent, >= 0.35 swap) and mismatched modelId rejected (P2-6)
            const poisonedCache = {
              ...firstRun.referenceCache!,
              calibratedConsistentThreshold: 0,
              calibratedSwapThreshold: 0,
            };
            const clampedRun = await verifier.runAudit({
              modelId: "Qwen/Qwen2.5-1.5B-Instruct",
              sellerEndpoint: targetUrl,
              referenceCache: poisonedCache,
            });
            expect(clampedRun.diagnostics.calibratedConsistentThreshold).toBeGreaterThanOrEqual(0.6);
            expect(clampedRun.diagnostics.calibratedSwapThreshold).toBeGreaterThanOrEqual(0.35);

            // Tampered cache with no pass2Response and missing/low referenceSelfAgreement cannot bypass floor
            const strippedCache = {
              ...firstRun.referenceCache!,
              probes: firstRun.referenceCache!.probes.map(({ pass2Response: _drop, ...rest }) => rest),
              referenceSelfAgreement: undefined,
            };
            await expect(
              verifier.runAudit({
                modelId: "Qwen/Qwen2.5-1.5B-Instruct",
                sellerEndpoint: targetUrl,
                referenceCache: strippedCache,
              }),
            ).rejects.toThrow(/must include pass2Response/);

            const lowSelfCache = {
              ...firstRun.referenceCache!,
              probes: firstRun.referenceCache!.probes.map(({ pass2Response: _drop, ...rest }) => rest),
              referenceSelfAgreement: 0.4,
            };
            const lowSelfRun = await verifier.runAudit({
              modelId: "Qwen/Qwen2.5-1.5B-Instruct",
              sellerEndpoint: targetUrl,
              referenceCache: lowSelfCache,
            });
            expect(lowSelfRun.scorecard.verdict).toBe("INSUFFICIENT_SAMPLES");

            // Partial pass2Response in referenceCache rejects instead of partially skipping calibration
            const partialPass2Cache = {
              ...firstRun.referenceCache!,
              probes: firstRun.referenceCache!.probes.map((p, idx) =>
                idx === 0 ? { ...p, pass2Response: undefined } : p,
              ),
            };
            await expect(
              verifier.runAudit({
                modelId: "Qwen/Qwen2.5-1.5B-Instruct",
                sellerEndpoint: targetUrl,
                referenceCache: partialPass2Cache,
              }),
            ).rejects.toThrow(/partial pass2Response/);

            await expect(
              verifier.runAudit({
                modelId: "other/wrong-model",
                sellerEndpoint: targetUrl,
                referenceCache: firstRun.referenceCache,
              }),
            ).rejects.toThrow(/does not match target modelId/);
          },
        );
      },
    );
  });

  it("blocks cheap-model gaming when short trivia probes match identically but open-ended prose diverges (P0-8)", async () => {
    const verifier = createAssayAip3Verifier();
    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify(
            makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "Qwen/Qwen2.5-72B-Instruct",
            }),
          ),
        );
      },
      async (refUrl) => {
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "cheap_gaming");
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify(
                makeOpenAiPayload(answer, 1.0, -0.05, {
                  includeLogprobs: false,
                  model: "Qwen/Qwen2.5-72B-Instruct",
                }),
              ),
            );
          },
          async (gamingTargetUrl) => {
            const res = await verifier.runAudit({
              modelId: "Qwen/Qwen2.5-72B-Instruct",
              sellerEndpoint: gamingTargetUrl,
              referenceEndpoint: refUrl,
            });
            expect(res.scorecard.capabilityProbePassed).toBe(true);
            expect(res.scorecard.verdict).not.toBe("CONSISTENT");
            expect(res.verdict).toBe("DIFF");
            expect(["MODEL_SWAP", "QUANT_DRIFT"]).toContain(res.scorecard.verdict);
          },
        );
      },
    );
  });

  it("fails closed as UNDETERMINED when reference self-consistency falls below 0.55 floor (P0-8)", async () => {
    const verifier = createAssayAip3Verifier();
    let refCalls = 0;
    const altPass2Answers = [
      "Buckets store chained pointers inside secondary overflow linked tables.",
      "Connection setup exchanges initial flags prior to acknowledged delivery.",
      "Transactions isolate concurrent readers via timestamped tuple versions without locks.",
      "Short-lived keys ensure past sessions stay safe after server compromise.",
      "Consensus commits require majority agreement across cluster leader voters.",
      "Compilers assign unique variable versions with merge functions across blocks.",
    ];
    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const prompt = body.messages?.[0]?.content ?? "";
        const pass = Math.floor(refCalls / 9);
        refCalls += 1;
        const idx = pass === 0 ? 0 : (refCalls - 1) % altPass2Answers.length;
        const answer =
          pass === 0
            ? answerForPrompt(prompt, "exact")
            : prompt.includes("gcd") || prompt.includes("binary") || prompt.includes("13 <<")
              ? answerForPrompt(prompt, "exact")
              : `Unstable variant ${refCalls}: ${altPass2Answers[idx]}`;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify(
            makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "zai-org/glm-5.3-flash-uncensored",
            }),
          ),
        );
      },
      async (unstableRefUrl) => {
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify(
                makeOpenAiPayload(answer, 1.0, -0.05, {
                  includeLogprobs: false,
                  model: "zai-org/glm-5.3-flash-uncensored",
                }),
              ),
            );
          },
          async (targetUrl) => {
            const res = await verifier.runAudit({
              modelId: "zai-org/glm-5.3-flash-uncensored",
              sellerEndpoint: targetUrl,
              referenceEndpoint: unstableRefUrl,
            });
            expect(res.diagnostics.referenceSelfAgreement).toBeLessThan(0.55);
            expect(res.scorecard.verdict).toBe("INSUFFICIENT_SAMPLES");
            expect(res.verdict).toBe("UNDETERMINED");
            expect(
              res.diagnostics.findings.some((f) => f.includes("55.0% floor")),
            ).toBe(true);
          },
        );
      },
    );
  });

  it("refuses HTTP 302 redirects without following them (P1-6)", async () => {
    const verifier = createAssayAip3Verifier();
    let internalHit = false;
    await withHttpServer(
      (_req, res) => {
        internalHit = true;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(makeOpenAiPayload("secret", 1.0, -0.05)));
      },
      async (internalUrl) => {
        await withHttpServer(
          (_req, res) => {
            res.writeHead(302, { Location: `${internalUrl}/v1/chat/completions` });
            res.end();
          },
          async (redirectUrl) => {
            await expect(
              verifier.runAudit({
                modelId: "Qwen/Qwen2.5-1.5B-Instruct",
                sellerEndpoint: redirectUrl,
              }),
            ).rejects.toThrow(/Redirects are disallowed/);
            expect(internalHit).toBe(false);
          },
        );
      },
    );
  });

  it("requires text_offset on prefill, handles bare </think>, and catches prompt-copy/repetition padding as MODEL_SWAP", async () => {
    const verifier = createAssayAip3Verifier();

    // 1. Bare closing </think> + repetitive/copied padding target -> caught as MODEL_SWAP
    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const prompt = body.messages?.[0]?.content ?? "";
        const answer = answerForPrompt(prompt, "exact");
        const padded = prompt.includes("binary")
          ? `Let me think carefully.</think>\n${answer} ${Array(12).fill("repeat block padding").join(" ")}`
          : `Thinking step.</think>\n${answer}`;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify(
            makeOpenAiPayload(padded, 1.0, -0.05, {
              includeLogprobs: false,
              model: "Qwen/Qwen2.5-1.5B-Instruct",
            }),
          ),
        );
      },
      async (paddedTargetUrl) => {
        const res = await verifier.runAudit({
          modelId: "Qwen/Qwen2.5-1.5B-Instruct",
          sellerEndpoint: paddedTargetUrl,
        });
        expect(res.diagnostics.targetReasoningTraces).toBe(9);
        expect(res.scorecard.capabilityProbePassed).toBe(false);
        expect(res.scorecard.verdict).toBe("MODEL_SWAP");
      },
    );

    // 2. Reference prefill lacking text_offset fails closed in forced prefill mode
    await withHttpServer(
      (req, res, rawBody) => {
        if (req.url?.endsWith("/v1/completions")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              id: "cmpl-no-offset",
              choices: [
                {
                  text: "ok",
                  logprobs: {
                    tokens: ["ok"],
                    token_logprobs: [-0.05],
                    top_logprobs: [{ ok: -0.05 }],
                  },
                },
              ],
            }),
          );
          return;
        }
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(makeOpenAiPayload(answer, 1.0, -0.05, { includeLogprobs: false })));
      },
      async (refNoOffsetUrl) => {
        const res = await verifier.runAudit({
          modelId: "Qwen/Qwen2.5-1.5B-Instruct",
          sellerEndpoint: refNoOffsetUrl,
          referenceEndpoint: refNoOffsetUrl,
          referenceMode: "prefill",
        });
        expect(res.verdict).toBe("UNDETERMINED");
        expect(res.scorecard.verdict).toBe("INSUFFICIENT_SAMPLES");
      },
    );
  });

  it("matches Python scorer prefill parser byte-for-byte on null logprobs, empty top_logprobs, and ties (L1-F3)", () => {
    const fixture = JSON.parse(
      readFileSync(resolve(import.meta.dirname, "fixtures/prefill-parity.json"), "utf8"),
    ) as { promptPrefixLength: number; payload: OpenAiCompletionResponse };
    const tokens = parseCompletionEchoLogprobs(fixture.payload, fixture.promptPrefixLength);
    expect(tokens).not.toBeNull();
    expect(tokens!).toHaveLength(64);
    expect(tokens!.map((t) => t.position)).toEqual(Array.from({ length: 64 }, (_, i) => i));
    // Index 5 (orig i=4? wait: orig i=2 skipped, so w5 -> pos 4, w6 -> pos 5, w8 -> pos 7, w10 -> pos 9, w11 -> pos 10)
    // Top1 match count: 64 total - w6 (empty top & -0.40 <= -0.25) - w10 (tie where 'alt' precedes 'w10') = 62 matches
    const top1Count = tokens!.filter((t) => t.top1Match).length;
    expect(top1Count).toBe(61);
    expect(tokens![4]).toMatchObject({ token: "w5", top1Match: true, margin: 0 });
    expect(tokens![5]).toMatchObject({ token: "w6", top1Match: false, margin: 0 });
    expect(tokens![7]).toMatchObject({ token: "w8", top1Match: true, margin: 0 });
    expect(tokens![9]).toMatchObject({ token: "w10", top1Token: "alt", top1Match: false, margin: 0 });
    expect(tokens![10]).toMatchObject({ token: "w11", top1Token: "w11", top1Match: true, margin: 0 });
    expect(tokens![11]).toMatchObject({ token: "5", top1Token: "5", top1Match: true, margin: 0 });
    expect(tokens![12]).toMatchObject({ token: "a", top1Token: "5", top1Match: false, margin: 0 });
    expect(tokens![13]).toMatchObject({ token: "w14", chosenLogprob: -0.1235, top1Logprob: -0.1235, top1Match: true, margin: 0.8 });
    expect(tokens![18]).toMatchObject({ token: "w20", top1Token: "w20", top1Match: true, margin: 0 });

    // Unicode code-point tie-break: fullwidth U+FF58 sorts BEFORE emoji U+1F600 identically to Python
    const unicodeRes = parseCompletionEchoLogprobs(
      {
        choices: [
          {
            logprobs: {
              tokens: ["😀", "ｘ"],
              text_offset: [0, 2],
              token_logprobs: [-0.5, -0.5],
              top_logprobs: [
                { "😀": -0.5, "ｘ": -0.5 },
                { "😀": -0.5, "ｘ": -0.5 },
              ],
            },
          },
        ],
      },
      0,
    );
    expect(unicodeRes?.[0]).toMatchObject({ token: "😀", top1Token: "ｘ", top1Match: false, margin: 0 });
    expect(unicodeRes?.[1]).toMatchObject({ token: "ｘ", top1Token: "ｘ", top1Match: true, margin: 0 });
  });

  it("calibrates reference pass 2 with a distinct seed, preserves per-probe maxTokens >= 1536 in cache, and accepts org-stripped modelId", async () => {
    const verifier = createAssayAip3Verifier();
    const refSeeds: number[] = [];
    const refMaxTokens: number[] = [];
    const sellerMaxTokens: number[] = [];

    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as {
          messages?: Array<{ content?: string }>;
          seed?: number;
          max_tokens?: number;
        };
        if (typeof body.seed === "number") refSeeds.push(body.seed);
        if (typeof body.max_tokens === "number") refMaxTokens.push(body.max_tokens);
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify(
            makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "glm-5.3-flash-uncensored",
            }),
          ),
        );
      },
      async (refUrl) => {
        await withHttpServer(
          (_req, res, rawBody) => {
            const body = JSON.parse(rawBody) as {
              messages?: Array<{ content?: string }>;
              max_tokens?: number;
            };
            if (typeof body.max_tokens === "number") sellerMaxTokens.push(body.max_tokens);
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify(
                makeOpenAiPayload(answer, 1.0, -0.05, {
                  includeLogprobs: false,
                  model: "zai-org/glm-5.3-flash-uncensored",
                }),
              ),
            );
          },
          async (sellerUrl) => {
            const liveRun = await verifier.runAudit({
              modelId: "zai-org/glm-5.3-flash-uncensored",
              referenceModelId: "glm-5.3-flash-uncensored",
              sellerEndpoint: sellerUrl,
              referenceEndpoint: refUrl,
              referenceMode: "differential",
            });
            expect(liveRun.verdict).toBe("SAME");
            // 9 pass-1 ref calls + 9 pass-2 calibration ref calls -> pass-2 seeds differ from pass-1
            expect(refSeeds).toHaveLength(18);
            for (let i = 0; i < 9; i++) {
              expect(refSeeds[i + 9]).not.toBe(refSeeds[i]);
              expect(refMaxTokens[i]).toBeGreaterThanOrEqual(1536);
              expect(liveRun.referenceCache?.probes[i]?.maxTokens).toBe(refMaxTokens[i]);
            }

            // Reusing saved referenceCache shares exact cached per-probe maxTokens and allows org-prefix variance
            sellerMaxTokens.length = 0;
            const cachedRun = await verifier.runAudit({
              modelId: "zai-org/glm-5.3-flash-uncensored",
              sellerEndpoint: sellerUrl,
              referenceCache: liveRun.referenceCache,
            });
            expect(cachedRun.verdict).toBe("SAME");
            expect(sellerMaxTokens).toEqual(refMaxTokens.slice(0, 9));
          },
        );
      },
    );
  });

  it("retries HTTP 502 transients, preserves partial probe results without awarding CONSISTENT, and retains up to 512-char error bodies", async () => {
    const verifier = createAssayAip3Verifier();

    // 1. Transient HTTP 502 recovers cleanly on retry
    let saw502 = false;
    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        if (!saw502 && (body.messages?.[0]?.content ?? "").includes("gcd")) {
          saw502 = true;
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "temporary bad gateway" }));
          return;
        }
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(makeOpenAiPayload(answer, 1.0, -0.05, { includeLogprobs: false })));
      },
      async (flakyUrl) => {
        const recovered = await verifier.runAudit({
          modelId: "Qwen/Qwen2.5-1.5B-Instruct",
          sellerEndpoint: flakyUrl,
          referenceEndpoint: flakyUrl,
          maxRetries: 1,
        });
        expect(saw502).toBe(true);
        expect(recovered.verdict).toBe("SAME");
      },
    );

    // 2. Partial probe failure (1/9 HTTP 500) preserves 8 results and forces INSUFFICIENT_SAMPLES (never CONSISTENT)
    await withHttpServer(
      (_req, res, rawBody) => {
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(makeOpenAiPayload(answer, 1.0, -0.05, { includeLogprobs: false })));
      },
      async (refUrl) => {
        let count = 0;
        await withHttpServer(
          (_req, res, rawBody) => {
            count += 1;
            if (count === 9) {
              res.writeHead(500, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: "probe 9 crashed" }));
              return;
            }
            const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
            const answer = answerForPrompt(body.messages?.[0]?.content ?? "", "exact");
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(makeOpenAiPayload(answer, 1.0, -0.05, { includeLogprobs: false })));
          },
          async (partialUrl) => {
            const partialRes = await verifier.runAudit({
              modelId: "Qwen/Qwen2.5-1.5B-Instruct",
              sellerEndpoint: partialUrl,
              referenceEndpoint: refUrl,
              maxRetries: 0,
            });
            expect(partialRes.scorecard.verdict).toBe("INSUFFICIENT_SAMPLES");
            expect(partialRes.verdict).toBe("UNDETERMINED");
            expect(partialRes.diagnostics.failedProbes).toHaveLength(1);
            expect(partialRes.diagnostics.probeSummaries).toHaveLength(9);
            expect(partialRes.diagnostics.probeSummaries[8].failed).toBe(true);
          },
        );
      },
    );

    // 3. Long (>160 char) JSON error body is preserved up to 512 chars
    const longErr = `${"A".repeat(180)} Conflicting service selectors: quote_unavailable`;
    await withHttpServer(
      (_req, res) => {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: longErr }));
      },
      async (errUrl) => {
        await expect(
          verifier.runAudit({
            modelId: "zai-org/glm-5.3-flash-uncensored",
            sellerEndpoint: errUrl,
            maxRetries: 0,
          }),
        ).rejects.toThrow(/quote_unavailable/);
      },
    );
  });

  it("auto-excludes <4-token fixed probes, sends custom headers, and tracks x-antseed-peer-id headers", async () => {
    const verifier = createAssayAip3Verifier();
    const customProbes = [
      { id: "short-1", prompt: "200 + 15?", expectedSubstrings: ["215"] },
      { id: "short-2", prompt: "20 * 20?", expectedSubstrings: ["400"] },
      { id: "short-3", prompt: "1 + 2?", expectedSubstrings: ["3"] },
      { id: "short-4", prompt: "40 + 7?", expectedSubstrings: ["47"] },
      ...DEFAULT_LIVE_PROBES.slice(3),
    ];

    const seenPinHeaders: string[] = [];
    let callNum = 0;

    await withHttpServer(
      (req, res, rawBody) => {
        const pin = req.headers["x-antseed-pin"];
        if (typeof pin === "string") seenPinHeaders.push(pin);
        callNum += 1;
        const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
        const prompt = body.messages?.[0]?.content ?? "";
        const answer =
          prompt === "200 + 15?"
            ? "215"
            : prompt === "20 * 20?"
              ? "400"
              : prompt === "1 + 2?"
                ? "3"
                : prompt === "40 + 7?"
                  ? "47"
                  : answerForPrompt(prompt, callNum <= 10 ? "exact" : "exact");
        res.writeHead(200, {
          "Content-Type": "application/json",
          "x-antseed-peer-id": callNum <= 10 ? "peer-1111" : "peer-ref",
          "x-antseed-service": "glm-5.3-flash-uncensored",
        });
        res.end(
          JSON.stringify(
            makeOpenAiPayload(answer, 1.0, -0.05, {
              includeLogprobs: false,
              model: "zai-org/glm-5.3-flash-uncensored",
            }),
          ),
        );
      },
      async (url) => {
        const res = await verifier.runAudit({
          modelId: "zai-org/glm-5.3-flash-uncensored",
          sellerEndpoint: url,
          referenceEndpoint: url,
          referenceMode: "differential",
          probes: customProbes,
          headers: { "X-Antseed-Pin": "peer-1111" },
        });
        expect(seenPinHeaders).toHaveLength(10);
        expect(res.diagnostics.observedPeerIds).toEqual(["peer-1111"]);
        expect(res.diagnostics.observedServices).toEqual(["glm-5.3-flash-uncensored"]);
        expect(
          res.diagnostics.findings.some((f) => f.includes("Auto-excluded 4 short fixed-answer probe")),
        ).toBe(true);
      },
    );
  });
});
