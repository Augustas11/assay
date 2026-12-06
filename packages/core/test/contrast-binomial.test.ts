import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  binomialUpperTailPValue,
  clopperPearsonUpperBound,
  CONTRAST_LIVE_PROBES,
  createAssayAip3Verifier,
  evaluateContrastBinomialTest,
  normalizeContrastAnswer,
} from "../src/index.js";

const CLI_PATH = resolve(import.meta.dirname, "../dist/probe-cli.js");

function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const { NODE_USE_SYSTEM_CA: _dropSystemCa, ...childEnv } = process.env;
  return new Promise((resolveRun) => {
    execFile(CLI_PATH, args, { encoding: "utf8", env: childEnv }, (error, stdout, stderr) => {
      const code =
        typeof (error as { code?: number } | null)?.code === "number"
          ? (error as { code: number }).code
          : 0;
      resolveRun({ code, stdout, stderr });
    });
  });
}

function baseAnswerForPrompt(prompt: string, indexMap: Map<string, number>): string {
  const idx = indexMap.get(prompt) ?? 0;
  return `token_${idx}`;
}

async function startContrastMockServers(options: {
  refSelfDiffCount: number;
  targetDiffCount: number;
  targetPromptTokens?: number;
  refPromptTokens?: number;
}) {
  const promptIndex = new Map<string, number>();
  CONTRAST_LIVE_PROBES.forEach((p, idx) => promptIndex.set(p.prompt, idx));

  const refSelfDiffSet = new Set(
    Array.from({ length: options.refSelfDiffCount }, (_, i) => i * 7 % CONTRAST_LIVE_PROBES.length),
  );
  const targetDiffSet = new Set(
    Array.from({ length: options.targetDiffCount }, (_, i) => (i * 2 + 1) % CONTRAST_LIVE_PROBES.length),
  );

  let refCalls = 0;
  const refServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      refCalls += 1;
      const parsed = JSON.parse(body || "{}") as {
        model?: string;
        seed?: number;
        messages?: Array<{ content?: string }>;
      };
      const prompt = parsed.messages?.[0]?.content ?? "";
      const idx = promptIndex.get(prompt) ?? 0;
      const isPass2 = typeof parsed.seed === "number" && parsed.seed >= 1_000_000;
      let answer = baseAnswerForPrompt(prompt, promptIndex);
      if (isPass2 && refSelfDiffSet.has(idx)) {
        answer = `alt_self_${idx}`;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: `chatcmpl-ref-${refCalls}`,
          model: parsed.model ?? "claude-sonnet-4.6",
          usage: {
            prompt_tokens: options.refPromptTokens ?? 22,
            completion_tokens: 2,
            total_tokens: (options.refPromptTokens ?? 22) + 2,
          },
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: { role: "assistant", content: answer },
            },
          ],
        }),
      );
    });
  });

  const targetServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}") as {
        model?: string;
        messages?: Array<{ content?: string }>;
      };
      const prompt = parsed.messages?.[0]?.content ?? "";
      const idx = promptIndex.get(prompt) ?? 0;
      const base = baseAnswerForPrompt(prompt, promptIndex);
      const answer = targetDiffSet.has(idx)
        ? `surrogate_${idx}`
        : `**${base}.**`;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: `chatcmpl-target-${idx}`,
          model: parsed.model ?? "claude-sonnet-4.6",
          usage: {
            prompt_tokens: options.targetPromptTokens ?? 22,
            completion_tokens: 2,
            total_tokens: (options.targetPromptTokens ?? 22) + 2,
          },
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: { role: "assistant", content: answer },
            },
          ],
        }),
      );
    });
  });

  await Promise.all([
    new Promise<void>((r) => refServer.listen(0, "127.0.0.1", () => r())),
    new Promise<void>((r) => targetServer.listen(0, "127.0.0.1", () => r())),
  ]);
  const refUrl = `http://127.0.0.1:${(refServer.address() as AddressInfo).port}/v1/chat/completions`;
  const targetUrl = `http://127.0.0.1:${(targetServer.address() as AddressInfo).port}/v1/chat/completions`;

  return {
    refUrl,
    targetUrl,
    getRefCalls: () => refCalls,
    close: async () => {
      await Promise.all([
        new Promise<void>((r) => refServer.close(() => r())),
        new Promise<void>((r) => targetServer.close(() => r())),
      ]);
    },
  };
}

describe("Contrast probes + Clopper-Pearson binomial calibration", () => {
  it("provides 64 unique contrast probes across all 8 categories", () => {
    expect(CONTRAST_LIVE_PROBES.length).toBe(64);
    const ids = new Set(CONTRAST_LIVE_PROBES.map((p) => p.id));
    const cats = new Set(CONTRAST_LIVE_PROBES.map((p) => p.contrastCategory));
    expect(ids.size).toBe(64);
    expect(cats.size).toBe(8);
    expect(CONTRAST_LIVE_PROBES.every((p) => p.comparisonMode === "contrast_exact")).toBe(true);
    expect(CONTRAST_LIVE_PROBES.every((p) => p.includeInDifferential === true)).toBe(true);
  });

  it("computes accurate Clopper-Pearson upper bounds, exact upper-tail binomial p-values, and normalization", () => {
    const expectedZero = 1 - Math.pow(0.005, 1 / 64);
    expect(Math.abs(clopperPearsonUpperBound(0, 64, 0.99) - expectedZero)).toBeLessThan(1e-5);
    expect(clopperPearsonUpperBound(2, 64, 0.99)).toBeGreaterThan(0.11);
    expect(clopperPearsonUpperBound(2, 64, 0.99)).toBeLessThan(0.15);

    expect(binomialUpperTailPValue(64, 24, 0.136)).toBeLessThan(2e-6);
    expect(binomialUpperTailPValue(64, 25, 0.136)).toBeLessThan(1e-6);
    expect(binomialUpperTailPValue(64, 3, 0.136)).toBeGreaterThan(0.95);

    expect(normalizeContrastAnswer("<think>hmm</think>\n`Astana.`")).toBe("astana");
    expect(normalizeContrastAnswer('  "0x49"  ')).toBe("0x49");

    const swapEval = evaluateContrastBinomialTest({
      refPass1: Array.from({ length: 64 }, (_, i) => `a_${i}`),
      refPass2: Array.from({ length: 64 }, (_, i) => (i < 2 ? `b_${i}` : `a_${i}`)),
      targetResponses: Array.from({ length: 64 }, (_, i) => (i < 25 ? `c_${i}` : `a_${i}`)),
    });
    expect(swapEval.verdict).toBe("MODEL_SWAP");
    expect(swapEval.binomialPValue).toBeLessThan(1e-6);
  });

  it("keeps zero false positives on noisy genuine hosts (Azure/Vertex simulation)", async () => {
    const env = await startContrastMockServers({
      refSelfDiffCount: 3,
      targetDiffCount: 4,
    });
    try {
      const verifier = createAssayAip3Verifier();
      const res = await verifier.runAudit({
        modelId: "claude-sonnet-4.6",
        sellerEndpoint: env.targetUrl,
        referenceEndpoint: env.refUrl,
        probeProfile: "contrast",
        concurrency: 8,
        auditSeed: 42,
      });
      expect(res.scorecard.verdict).toBe("CONSISTENT");
      expect(res.verdict).toBe("SAME");
      expect(res.diagnostics.contrastStats?.comparedProbes).toBe(64);
      expect(res.diagnostics.contrastStats?.calibrated).toBe(true);
      expect(res.diagnostics.contrastStats?.binomialPValue).toBeGreaterThan(0.5);
      expect(res.scorecard.probeProfile).toBe("contrast");
      expect(res.scorecard.promptBloatDetected).toBeUndefined();
    } finally {
      await env.close();
    }
  });

  it("decisively catches subtle same-family swap (Claude Max 0.25x style drift)", async () => {
    const env = await startContrastMockServers({
      refSelfDiffCount: 2,
      targetDiffCount: 25,
    });
    try {
      const verifier = createAssayAip3Verifier();
      const res = await verifier.runAudit({
        modelId: "claude-sonnet-4.6",
        sellerEndpoint: env.targetUrl,
        referenceEndpoint: env.refUrl,
        probeProfile: "contrast",
        concurrency: 8,
        auditSeed: 42,
      });
      expect(res.scorecard.verdict).toBe("MODEL_SWAP");
      expect(res.verdict).toBe("DIFF");
      expect(res.diagnostics.contrastStats?.targetHammingCount).toBe(25);
      expect(res.diagnostics.contrastStats?.binomialPValue).toBeLessThan(1e-6);
      expect(res.scorecard.binomialPValue).toBeLessThan(1e-6);
    } finally {
      await env.close();
    }
  });

  it("catches intermediate subtle quantization drift as QUANT_DRIFT", async () => {
    const env = await startContrastMockServers({
      refSelfDiffCount: 1,
      targetDiffCount: 18,
    });
    try {
      const verifier = createAssayAip3Verifier();
      const res = await verifier.runAudit({
        modelId: "claude-sonnet-4.6",
        sellerEndpoint: env.targetUrl,
        referenceEndpoint: env.refUrl,
        probeProfile: "contrast",
        concurrency: 8,
        auditSeed: 42,
      });
      expect(res.scorecard.verdict).toBe("QUANT_DRIFT");
      expect(res.verdict).toBe("DIFF");
      expect(res.diagnostics.contrastStats?.binomialPValue).toBeLessThan(0.001);
    } finally {
      await env.close();
    }
  });

  it("detects hidden prompt-bloat / Codex wrapper billing abuse", async () => {
    const env = await startContrastMockServers({
      refSelfDiffCount: 0,
      targetDiffCount: 0,
      refPromptTokens: 22,
      targetPromptTokens: 5400,
    });
    try {
      const verifier = createAssayAip3Verifier();
      const res = await verifier.runAudit({
        modelId: "gpt-5.4",
        sellerEndpoint: env.targetUrl,
        referenceEndpoint: env.refUrl,
        probeProfile: "contrast",
        concurrency: 8,
        auditSeed: 42,
      });
      expect(res.diagnostics.promptBloat?.detected).toBe(true);
      expect(res.diagnostics.promptBloat?.medianTargetPromptTokens).toBe(5400);
      expect(res.diagnostics.promptBloat?.medianReferencePromptTokens).toBe(22);
      expect(res.diagnostics.promptBloat?.promptTokenRatio).toBeGreaterThan(200);
      expect(res.scorecard.promptBloatDetected).toBe(true);
      expect(res.diagnostics.findings.some((f) => f.includes("prompt-bloat"))).toBe(true);
    } finally {
      await env.close();
    }
  });

  it("runs CLI --contrast --save-reference -> --reference-cache end-to-end with exit codes 0 and 2", async () => {
    const dir = mkdtempSync(join(tmpdir(), "assay-contrast-"));
    const cachePath = join(dir, "ref-contrast.json");
    const genuineEnv = await startContrastMockServers({
      refSelfDiffCount: 2,
      targetDiffCount: 2,
    });
    const swapEnv = await startContrastMockServers({
      refSelfDiffCount: 2,
      targetDiffCount: 25,
    });

    try {
      const r1 = await runCli([
        "--url",
        genuineEnv.targetUrl,
        "--reference-url",
        genuineEnv.refUrl,
        "--model",
        "claude-sonnet-4.6",
        "--contrast",
        "--save-reference",
        cachePath,
        "--fail-on-diff",
        "--json",
      ]);
      expect(r1.code).toBe(0);
      const parsed1 = JSON.parse(r1.stdout);
      expect(parsed1.scorecard.verdict).toBe("CONSISTENT");
      expect(parsed1.diagnostics.contrastStats.comparedProbes).toBe(64);

      const savedCache = JSON.parse(readFileSync(cachePath, "utf8"));
      expect(savedCache.probeProfile).toBe("contrast");
      expect(typeof savedCache.selfDisagreementUpper99).toBe("number");

      const callsBefore = swapEnv.getRefCalls();
      const r2 = await runCli([
        "--url",
        swapEnv.targetUrl,
        "--reference-cache",
        cachePath,
        "--model",
        "claude-sonnet-4.6",
        "--fail-on-diff",
        "--json",
      ]);
      expect(r2.code).toBe(2);
      const parsed2 = JSON.parse(r2.stdout);
      expect(parsed2.scorecard.verdict).toBe("MODEL_SWAP");
      expect(parsed2.diagnostics.contrastStats.calibrated).toBe(true);
      expect(swapEnv.getRefCalls()).toBe(callsBefore);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await genuineEnv.close();
      await swapEnv.close();
    }
  });
});
