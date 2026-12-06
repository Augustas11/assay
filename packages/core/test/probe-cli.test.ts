import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createAssayAip3Verifier,
  DEMO_AUDITOR_EVM_KEY,
  generateEd25519Keypair,
} from "../src/index.js";

const CLI_PATH = resolve(import.meta.dirname, "../dist/probe-cli.js");

function serializeAuditJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString() : item));
}

function runCli(
  args: string[],
  envOverrides?: Record<string, string | undefined>,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const { NODE_USE_SYSTEM_CA: _dropSystemCa, ...childEnv } = process.env;
  const mergedEnv: NodeJS.ProcessEnv = { ...childEnv };
  if (envOverrides) {
    for (const [k, v] of Object.entries(envOverrides)) {
      if (v === undefined) delete mergedEnv[k];
      else mergedEnv[k] = v;
    }
  }
  return new Promise((resolveRun) => {
    execFile(CLI_PATH, args, { encoding: "utf8", env: mergedEnv }, (error, stdout, stderr) => {
      const code =
        typeof (error as { code?: number } | null)?.code === "number"
          ? (error as { code: number }).code
          : 0;
      resolveRun({ code, stdout, stderr });
    });
  });
}

function answerForPrompt(prompt: string, mode: "honest" | "swapped" = "honest"): string {
  if (mode === "swapped") {
    if (prompt.includes("gcd(84, 30)")) return "Around twelve probably.";
    if (prompt.includes("binary search")) return "Linear scan time complexity.";
    if (prompt.includes("13 << 2")) return "Bitshift gives 99.";
    if (prompt.includes("hash table")) return "Dynamic open addressing replaces buckets entirely.";
    if (prompt.includes("TCP")) return "Datagrams arrive without any initial handshake flags.";
    if (prompt.includes("MVCC")) return "Global exclusive mutex locks freeze every concurrent table access.";
    if (prompt.includes("Diffie-Hellman")) return "Static long-term RSA certificates decrypt every historic transcript later.";
    if (prompt.includes("Raft")) return "Single minority replicas commit arbitrarily without quorum consensus.";
    return "Mutable global registers overwrite names repeatedly without phi junctions.";
  }
  if (prompt.includes("gcd(84, 30)")) return "The integer result is 6.";
  if (prompt.includes("binary search")) return "Binary search runs in O(log n) time.";
  if (prompt.includes("13 << 2")) return "13 << 2 equals 52 in decimal.";
  if (prompt.includes("TCP")) {
    return "The client sends SYN, the server replies SYN-ACK, and the client returns ACK to synchronize sequence numbers.";
  }
  if (prompt.includes("MVCC")) {
    return "MVCC maintains multiple row snapshot versions so concurrent read and write transactions do not block each other.";
  }
  if (prompt.includes("Diffie-Hellman")) {
    return "Ephemeral ECDHE discards session key material after handshake, protecting old sessions from static key compromise.";
  }
  if (prompt.includes("Raft")) {
    return "A Raft leader requires a strict majority quorum before committing a log entry so elections preserve committed data.";
  }
  if (prompt.includes("Static Single Assignment")) {
    return "In SSA form each variable is assigned once and phi nodes merge incoming values at control-flow joins.";
  }
  return "Each hash bucket stores a linked list of colliding entries appended to that chain.";
}

async function withTestServers(
  fn: (urls: {
    baseUrl: string;
    getRefCalls: () => number;
    resetRefCalls: () => void;
  }) => Promise<void>,
) {
  let refCalls = 0;
  const server = http.createServer((req, res) => {
    res.setHeader("Connection", "close");
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const urlPath = req.url ?? "";
      const bodyRaw = Buffer.concat(chunks).toString("utf8");
      const body = bodyRaw ? (JSON.parse(bodyRaw) as { messages?: Array<{ content?: string }> }) : {};
      const prompt = body.messages?.[0]?.content ?? "";

      if (urlPath.startsWith("/ref")) {
        if (urlPath.endsWith("/v1/completions")) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "completions unsupported" }));
          return;
        }
        refCalls += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: "cmpl-ref",
            object: "chat.completion",
            model: "Qwen/Qwen2.5-1.5B-Instruct",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: answerForPrompt(prompt, "honest") },
              },
            ],
          }),
        );
        return;
      }

      if (urlPath.startsWith("/swap")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: "cmpl-swap",
            object: "chat.completion",
            model: "tiny-swap-0.5b",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: answerForPrompt(prompt, "swapped") },
              },
            ],
          }),
        );
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: "cmpl-honest",
          object: "chat.completion",
          model: "Qwen/Qwen2.5-1.5B-Instruct",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: answerForPrompt(prompt, "honest") },
            },
          ],
        }),
      );
    });
  });

  server.keepAliveTimeout = 0;
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address() as AddressInfo;
  try {
    await fn({
      baseUrl: `http://127.0.0.1:${port}`,
      getRefCalls: () => refCalls,
      resetRefCalls: () => {
        refCalls = 0;
      },
    });
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
}

describe("Assay standalone CLI", () => {
  it("exposes an executable shebang binary with --version and --help", async () => {
    const mode = statSync(CLI_PATH).mode;
    expect(mode & 0o111).toBeGreaterThan(0);

    const ver = await runCli(["--version"]);
    expect(ver.code).toBe(0);
    expect(ver.stdout.trim()).toBe("0.1.0");

    const help = await runCli(["--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("assay verify <scorecard.json>");
  });

  it("rejects unknown or malformed flags strictly and honors the --json error contract", async () => {
    const unknown = await runCli([
      "--url=http://127.0.0.1:9999/v1",
      "--model=Qwen/Qwen2.5-1.5B-Instruct",
      "--ref-url=http://127.0.0.1:9999/v1",
      "--json",
    ]);
    expect(unknown.code).toBe(1);
    const parsedErr = JSON.parse(unknown.stdout) as { ok: boolean; code: string; error: string };
    expect(parsedErr.ok).toBe(false);
    expect(parsedErr.code).toBe("INVALID_ARGS");
    expect(parsedErr.error).toContain("--ref-url");

    const badConc = await runCli([
      "--url",
      "http://127.0.0.1:9999/v1",
      "--model",
      "m",
      "--concurrency",
      "-1",
    ]);
    expect(badConc.code).toBe(1);
    expect(badConc.stderr).toContain("Invalid --concurrency '-1'");
    expect(badConc.stdout).toBe("");
  });

  it("supports --flag=value, --fail-on-diff exit codes, --out, --signing-key, and --eip712-key guards", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "assay-cli-test-"));
    try {
      const keypair = generateEd25519Keypair();
      const keyPath = join(workDir, "auditor.pem");
      const outPath = join(workDir, "scorecard.json");
      writeFileSync(keyPath, keypair.privateKeyPem, "utf8");

      await withTestServers(async ({ baseUrl }) => {
        const missingDomain = await runCli([
          `--url=${baseUrl}/honest/v1`,
          "--model=Qwen/Qwen2.5-1.5B-Instruct",
          `--reference-url=${baseUrl}/ref/v1`,
          "--eip712-key",
          DEMO_AUDITOR_EVM_KEY,
          "--json",
        ]);
        expect(missingDomain.code).toBe(1);
        expect(JSON.parse(missingDomain.stdout).code).toBe("INVALID_ARGS");

        const eip712Contract = "0x1111111111111111111111111111111111111111";
        const blockedPublicEip712 = await runCli([
          `--url=${baseUrl}/honest/v1`,
          "--model=Qwen/Qwen2.5-1.5B-Instruct",
          `--reference-url=${baseUrl}/ref/v1`,
          "--eip712-key",
          DEMO_AUDITOR_EVM_KEY,
          "--eip712-chain-id",
          "8453",
          "--eip712-contract",
          eip712Contract,
          "--json",
        ]);
        expect(blockedPublicEip712.code).toBe(1);
        expect(JSON.parse(blockedPublicEip712.stdout).code).toBe("INVALID_ARGS");

        const honest = await runCli([
          `--url=${baseUrl}/honest/v1`,
          "--model=Qwen/Qwen2.5-1.5B-Instruct",
          `--reference-url=${baseUrl}/ref/v1`,
          "--concurrency=9",
          "--signing-key",
          keyPath,
          "--eip712-key",
          DEMO_AUDITOR_EVM_KEY,
          "--eip712-chain-id",
          "8453",
          "--eip712-contract",
          eip712Contract,
          "--allow-public-probes",
          "--out",
          outPath,
          "--fail-on-diff",
          "--json",
        ]);
        expect(honest.code).toBe(0);
        const honestJson = JSON.parse(honest.stdout) as {
          verdict: string;
          ed25519PublicKeyPem: string;
          eip712Signature?: string;
          scorecard: { hcsTopicId: string; hcsSequence: number };
        };
        expect(honestJson.verdict).toBe("SAME");
        expect(honestJson.ed25519PublicKeyPem).toBe(keypair.publicKeyPem);
        expect(honestJson.eip712Signature).toMatch(/^0x/);
        expect(honestJson.scorecard.hcsTopicId).toBe("unanchored-local");
        expect(honestJson.scorecard.hcsSequence).toBe(0);

        const swap = await runCli([
          "--url",
          `${baseUrl}/swap/v1`,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--reference-url",
          `${baseUrl}/ref/v1`,
          "--concurrency",
          "9",
          "--fail-on-diff",
          "--json",
        ]);
        expect(swap.code).toBe(2);
        expect((JSON.parse(swap.stdout) as { verdict: string }).verdict).toBe("DIFF");

        const undet = await runCli([
          "--url",
          `${baseUrl}/honest/v1`,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--concurrency",
          "9",
          "--fail-on-diff",
          "--json",
        ]);
        expect(undet.code).toBe(3);
      });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("verify subcommand pins trust via --pubkey (file or inline PEM) and --expected-signer + explicit EIP-712 domain", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "assay-cli-verify-"));
    try {
      const keypair = generateEd25519Keypair();
      const pubkeyPath = join(workDir, "auditor.pub.pem");
      const outPath = join(workDir, "scorecard.json");
      writeFileSync(pubkeyPath, keypair.publicKeyPem, "utf8");
      const eip712Contract = "0x1111111111111111111111111111111111111111";

      await withTestServers(async ({ baseUrl }) => {
        const audit = await createAssayAip3Verifier().runAudit({
          modelId: "Qwen/Qwen2.5-1.5B-Instruct",
          sellerEndpoint: `${baseUrl}/honest/v1`,
          referenceEndpoint: `${baseUrl}/ref/v1`,
          concurrency: 9,
          signingPrivateKeyPem: keypair.privateKeyPem,
          eip712PrivateKey: DEMO_AUDITOR_EVM_KEY,
          eip712ChainId: 8453,
          eip712VerifyingContract: eip712Contract,
        });
        writeFileSync(outPath, serializeAuditJson(audit), "utf8");

        const verifyUnpinned = await runCli(["verify", outPath, "--json"]);
        expect(verifyUnpinned.code).toBe(2);
        const verifyUnpinnedJson = JSON.parse(verifyUnpinned.stdout) as {
          verified: boolean;
          trustPinned: boolean;
          selfConsistentOnly: boolean;
        };
        expect(verifyUnpinnedJson.verified).toBe(false);
        expect(verifyUnpinnedJson.trustPinned).toBe(false);
        expect(verifyUnpinnedJson.selfConsistentOnly).toBe(true);

        const verifyInlinePem = await runCli([
          "verify",
          outPath,
          "--pubkey",
          keypair.publicKeyPem,
          "--eip712-chain-id",
          "8453",
          "--eip712-contract",
          eip712Contract,
          "--json",
        ]);
        expect(verifyInlinePem.code).toBe(0);
        expect(JSON.parse(verifyInlinePem.stdout).verified).toBe(true);

        const verifyOk = await runCli([
          "verify",
          outPath,
          "--pubkey",
          pubkeyPath,
          "--eip712-chain-id",
          "8453",
          "--eip712-contract",
          eip712Contract,
          "--json",
        ]);
        expect(verifyOk.code).toBe(0);
        const verifyOkJson = JSON.parse(verifyOk.stdout) as {
          verified: boolean;
          trustPinned: boolean;
          selfConsistentOnly: boolean;
          eip712Valid: boolean;
        };
        expect(verifyOkJson.verified).toBe(true);
        expect(verifyOkJson.trustPinned).toBe(true);
        expect(verifyOkJson.selfConsistentOnly).toBe(false);
        expect(verifyOkJson.eip712Valid).toBe(true);

        const verifySignerOk = await runCli([
          "verify",
          outPath,
          "--expected-signer",
          audit.eip712Signer!,
          "--eip712-chain-id",
          "8453",
          "--eip712-contract",
          eip712Contract,
          "--json",
        ]);
        expect(verifySignerOk.code).toBe(0);
        expect(JSON.parse(verifySignerOk.stdout).verified).toBe(true);

        const wrongChain = await runCli([
          "verify",
          outPath,
          "--pubkey",
          pubkeyPath,
          "--eip712-chain-id",
          "1",
          "--json",
        ]);
        expect(wrongChain.code).toBe(2);
        expect(JSON.parse(wrongChain.stdout).eip712Valid).toBe(false);

        const wrongSigner = await runCli([
          "verify",
          outPath,
          "--expected-signer",
          "0x000000000000000000000000000000000000dead",
          "--eip712-chain-id",
          "8453",
          "--eip712-contract",
          eip712Contract,
          "--json",
        ]);
        expect(wrongSigner.code).toBe(2);
        const wrongSignerJson = JSON.parse(wrongSigner.stdout) as {
          verified: boolean;
          trustPinned: boolean;
          trustAnchorConfigured: boolean;
        };
        expect(wrongSignerJson.verified).toBe(false);
        expect(wrongSignerJson.trustPinned).toBe(false);
        expect(wrongSignerJson.trustAnchorConfigured).toBe(true);
      });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("verify subcommand blocks tampered scorecards, SHA mismatches, cross-binding forgeries, and partial EIP-712 payloads (P0-1)", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "assay-cli-forge-"));
    try {
      const keypair = generateEd25519Keypair();
      const pubkeyPath = join(workDir, "auditor.pub.pem");
      writeFileSync(pubkeyPath, keypair.publicKeyPem, "utf8");
      const eip712Contract = "0x1111111111111111111111111111111111111111";

      let auditPayload!: Awaited<ReturnType<ReturnType<typeof createAssayAip3Verifier>["runAudit"]>>;
      await withTestServers(async ({ baseUrl }) => {
        auditPayload = await createAssayAip3Verifier().runAudit({
          modelId: "Qwen/Qwen2.5-1.5B-Instruct",
          sellerEndpoint: `${baseUrl}/honest/v1`,
          referenceEndpoint: `${baseUrl}/ref/v1`,
          concurrency: 9,
          signingPrivateKeyPem: keypair.privateKeyPem,
          eip712PrivateKey: DEMO_AUDITOR_EVM_KEY,
          eip712ChainId: 8453,
          eip712VerifyingContract: eip712Contract,
        });
      });

      const outPath = join(workDir, "scorecard.json");
      writeFileSync(outPath, serializeAuditJson(auditPayload), "utf8");

      const tampered = JSON.parse(serializeAuditJson(auditPayload)) as {
        scorecard: { overallTop1Rate: number; providerEns: string };
      };
      tampered.scorecard.overallTop1Rate = 0.12;
      const tamperedPath = join(workDir, "tampered.json");
      writeFileSync(tamperedPath, JSON.stringify(tampered), "utf8");
      const verifyBad = await runCli(["verify", tamperedPath, "--pubkey", pubkeyPath, "--json"]);
      expect(verifyBad.code).toBe(2);
      expect((JSON.parse(verifyBad.stdout) as { verified: boolean }).verified).toBe(false);

      const tamperedSha = JSON.parse(serializeAuditJson(auditPayload)) as { scorecardSha256: string };
      tamperedSha.scorecardSha256 = `0x${"00".repeat(32)}`;
      const tamperedShaPath = join(workDir, "tampered-sha.json");
      writeFileSync(tamperedShaPath, JSON.stringify(tamperedSha), "utf8");
      const verifyBadSha = await runCli(["verify", tamperedShaPath, "--pubkey", pubkeyPath, "--json"]);
      expect(verifyBadSha.code).toBe(2);

      const forged = JSON.parse(serializeAuditJson(auditPayload)) as {
        scorecard: Record<string, unknown>;
        scorecardSha256: string;
        ed25519Signature: string;
        ed25519PublicKeyPem: string;
      };
      const attackerKeys = generateEd25519Keypair();
      forged.scorecard.providerEns = "evil-forged.providers.assay.eth";
      const cryptoMod = await import("../src/crypto.js");
      const reSigned = cryptoMod.signScorecardEd25519(
        forged.scorecard as unknown as import("../src/types.js").AssayScorecard,
        attackerKeys.privateKeyPem,
      );
      forged.scorecardSha256 = reSigned.scorecardSha256;
      forged.ed25519Signature = reSigned.signatureHex;
      forged.ed25519PublicKeyPem = attackerKeys.publicKeyPem;
      const forgedPath = join(workDir, "forged-crossbind.json");
      writeFileSync(forgedPath, JSON.stringify(forged), "utf8");
      const verifyForged = await runCli([
        "verify",
        forgedPath,
        "--expected-ens",
        "evil-forged.providers.assay.eth",
        "--expected-signer",
        auditPayload.eip712Signer!,
        "--eip712-chain-id",
        "8453",
        "--eip712-contract",
        eip712Contract,
        "--json",
      ]);
      expect(verifyForged.code).toBe(2);
      const verifyForgedJson = JSON.parse(verifyForged.stdout) as {
        verified: boolean;
        eip712Valid: boolean;
      };
      expect(verifyForgedJson.verified).toBe(false);
      expect(verifyForgedJson.eip712Valid).toBe(false);

      const missingVerifyDomain = await runCli([
        "verify",
        outPath,
        "--expected-signer",
        auditPayload.eip712Signer!,
        "--json",
      ]);
      expect(missingVerifyDomain.code).toBe(2);
      const missingVerifyDomainJson = JSON.parse(missingVerifyDomain.stdout) as {
        verified: boolean;
        eip712Valid?: boolean;
      };
      expect(missingVerifyDomainJson.verified).toBe(false);
      expect(missingVerifyDomainJson.eip712Valid).toBe(false);

      const partialForgedPath = join(workDir, "forged-partial-eip712.json");
      writeFileSync(
        partialForgedPath,
        JSON.stringify({
          scorecard: forged.scorecard,
          scorecardSha256: forged.scorecardSha256,
          ed25519Signature: forged.ed25519Signature,
          ed25519PublicKeyPem: forged.ed25519PublicKeyPem,
          eip712Signature: "0xdead",
        }),
        "utf8",
      );
      const verifyPartialForged = await runCli([
        "verify",
        partialForgedPath,
        "--expected-ens",
        "evil-forged.providers.assay.eth",
        "--expected-signer",
        auditPayload.eip712Signer!,
        "--eip712-chain-id",
        "8453",
        "--eip712-contract",
        eip712Contract,
        "--json",
      ]);
      expect(verifyPartialForged.code).toBe(2);
      const verifyPartialJson = JSON.parse(verifyPartialForged.stdout) as {
        verified: boolean;
        eip712Valid?: boolean;
      };
      expect(verifyPartialJson.verified).toBe(false);
      expect(verifyPartialJson.eip712Valid).toBe(false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("caches reference calibration across runs and batches --targets with zero duplicate reference calls", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "assay-cli-batch-"));
    try {
      const refCachePath = join(workDir, "ref-cache.json");
      const targetsPath = join(workDir, "targets.txt");

      await withTestServers(async ({ baseUrl, getRefCalls, resetRefCalls }) => {
        writeFileSync(
          targetsPath,
          [`${baseUrl}/s1/v1`, `${baseUrl}/s2/v1`, `${baseUrl}/swap/v1`].join("\n"),
          "utf8",
        );

        const first = await runCli([
          "--url",
          `${baseUrl}/honest/v1`,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--reference-url",
          `${baseUrl}/ref/v1`,
          "--concurrency",
          "9",
          "--save-reference",
          refCachePath,
          "--json",
        ]);
        expect(first.code).toBe(0);
        expect(getRefCalls()).toBe(18);

        resetRefCalls();
        const batch = await runCli([
          "--targets",
          targetsPath,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--reference-cache",
          refCachePath,
          "--concurrency",
          "9",
          "--fail-on-diff",
          "--json",
        ]);
        // Contains /swap target -> exit 2, and 0 new reference HTTP calls made!
        expect(batch.code).toBe(2);
        expect(getRefCalls()).toBe(0);
        const batchJson = JSON.parse(batch.stdout) as {
          ok: boolean;
          results: Array<{ verdict: string }>;
        };
        expect(batchJson.ok).toBe(true);
        expect(batchJson.results.map((r) => r.verdict)).toEqual(["SAME", "SAME", "DIFF"]);

        // Mixed batch where 1 seller fails HTTP 500 preserves healthy seller results
        const mixedTargetsPath = join(workDir, "targets-mixed.txt");
        writeFileSync(
          mixedTargetsPath,
          [`${baseUrl}/honest/v1`, `${baseUrl}/swap/v1`, "http://127.0.0.1:1/unreachable/v1"].join(
            "\n",
          ),
          "utf8",
        );
        const mixed = await runCli([
          "--targets",
          mixedTargetsPath,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--reference-cache",
          refCachePath,
          "--concurrency",
          "9",
          "--timeout-ms",
          "500",
          "--fail-on-diff",
          "--json",
        ]);
        expect(mixed.code).toBe(1);
        const mixedJson = JSON.parse(mixed.stdout) as {
          ok: boolean;
          succeeded: number;
          failed: number;
          results: Array<{ ok: boolean; verdict?: string; error?: string }>;
        };
        expect(mixedJson.ok).toBe(false);
        expect(mixedJson.succeeded).toBe(2);
        expect(mixedJson.failed).toBe(1);
        expect(mixedJson.results[0].ok).toBe(true);
        expect(mixedJson.results[1].ok).toBe(true);
        expect(mixedJson.results[2].ok).toBe(false);

        // Reject combining global --api-key with --targets to prevent leaking secrets across hosts (P1-9)
        const leakedKeyBlocked = await runCli([
          "--targets",
          targetsPath,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--api-key",
          "global-secret-token",
          "--json",
        ]);
        expect(leakedKeyBlocked.code).toBe(1);
        const leakedErr = JSON.parse(leakedKeyBlocked.stdout) as {
          ok: boolean;
          code: string;
          error: string;
        };
        expect(leakedErr.ok).toBe(false);
        expect(leakedErr.code).toBe("INVALID_ARGS");
        expect(leakedErr.error).toContain("Global --api-key cannot be combined with --targets");
      });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("supports custom rotating probe pools via --probes-file, --sample-probes, --probe-seed, and enforces min 8 probes", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "assay-cli-probes-"));
    try {
      const probesPath = join(workDir, "custom-probes.json");
      writeFileSync(
        probesPath,
        JSON.stringify([
          { id: "p-1", prompt: "Compute gcd(84, 30).", expectedSubstrings: ["6"] },
          { id: "p-2", prompt: "What is the time complexity of binary search?", expectedSubstrings: ["log"] },
          { id: "p-3", prompt: "Compute 13 << 2.", expectedSubstrings: ["52"] },
          { id: "p-4", prompt: "Explain TCP three-way handshake.", expectedSubstrings: ["SYN"] },
          { id: "p-5", prompt: "Explain MVCC isolation.", expectedSubstrings: ["snapshot"] },
          { id: "p-6", prompt: "Explain ephemeral Diffie-Hellman secrecy.", expectedSubstrings: ["compromise"] },
          { id: "p-7", prompt: "Explain Raft leader quorum.", expectedSubstrings: ["quorum"] },
          { id: "p-8", prompt: "Explain Static Single Assignment phi nodes.", expectedSubstrings: ["phi"] },
        ]),
        "utf8",
      );

      await withTestServers(async ({ baseUrl }) => {
        // Sampling < 8 probes refuses to award CONSISTENT
        const tooFew = await runCli([
          "--url",
          `${baseUrl}/honest/v1`,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--reference-url",
          `${baseUrl}/ref/v1`,
          "--probes-file",
          probesPath,
          "--sample-probes",
          "2",
          "--probe-seed",
          "42",
          "--json",
        ]);
        expect(tooFew.code).toBe(0);
        const tooFewParsed = JSON.parse(tooFew.stdout) as {
          verdict: string;
          scorecard: { verdict: string; auditSeed?: number; probeIds?: string[] };
          diagnostics: { probeSummaries: Array<{ sampleId: string }> };
        };
        expect(tooFewParsed.verdict).toBe("UNDETERMINED");
        expect(tooFewParsed.scorecard.verdict).toBe("INSUFFICIENT_SAMPLES");
        expect(tooFewParsed.diagnostics.probeSummaries).toHaveLength(2);
        expect(typeof tooFewParsed.scorecard.auditSeed).toBe("number");
        expect(tooFewParsed.scorecard.probeIds).toHaveLength(2);

        // Full 8+ custom probe pool produces SAME and stamps randomized auditSeed + probeIds
        const fullRun = await runCli([
          "--url",
          `${baseUrl}/honest/v1`,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--reference-url",
          `${baseUrl}/ref/v1`,
          "--probes-file",
          probesPath,
          "--sample-probes",
          "8",
          "--probe-seed",
          "77",
          "--json",
        ]);
        expect(fullRun.code).toBe(0);
        const fullParsed = JSON.parse(fullRun.stdout) as {
          verdict: string;
          scorecard: { verdict: string; auditSeed?: number; probeIds?: string[] };
        };
        expect(fullParsed.verdict).toBe("SAME");
        expect(fullParsed.scorecard.verdict).toBe("CONSISTENT");
        expect(fullParsed.scorecard.probeIds).toHaveLength(8);
        expect(typeof fullParsed.scorecard.auditSeed).toBe("number");

        // P0 regression: --probes-file WITHOUT expectedSubstrings must NOT fail capability check as MODEL_SWAP on honest sellers
        const noSubstringProbesPath = join(workDir, "probes-no-substrings.json");
        writeFileSync(
          noSubstringProbesPath,
          JSON.stringify([
            { id: "np-1", prompt: "Compute gcd(84, 30)." },
            { id: "np-2", prompt: "What is the time complexity of binary search?" },
            { id: "np-3", prompt: "Compute 13 << 2." },
            { id: "np-4", prompt: "Explain TCP three-way handshake." },
            { id: "np-5", prompt: "Explain MVCC isolation." },
            { id: "np-6", prompt: "Explain ephemeral Diffie-Hellman secrecy." },
            { id: "np-7", prompt: "Explain Raft leader quorum." },
            { id: "np-8", prompt: "Explain Static Single Assignment phi nodes." },
          ]),
          "utf8",
        );
        const noSubRun = await runCli([
          "--url",
          `${baseUrl}/honest/v1`,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--reference-url",
          `${baseUrl}/ref/v1`,
          "--probes-file",
          noSubstringProbesPath,
          "--concurrency",
          "9",
          "--fail-on-diff",
          "--json",
        ]);
        expect(noSubRun.code).toBe(0);
        const noSubParsed = JSON.parse(noSubRun.stdout) as {
          verdict: string;
          scorecard: { verdict: string; capabilityProbePassed: boolean };
        };
        expect(noSubParsed.verdict).toBe("SAME");
        expect(noSubParsed.scorecard.verdict).toBe("CONSISTENT");
        expect(noSubParsed.scorecard.capabilityProbePassed).toBe(true);
      });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("supports keygen, --header, per-target model/headers in --targets, --max-tokens, --eip712-key file/env, and single-run ok:true", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "assay-cli-ux-"));
    try {
      // 1. keygen subcommand writes <prefix>.pem + <prefix>.pub.pem and omits privateKeyPem from stdout JSON
      const prefix = join(workDir, "auditor-ed25519");
      const keygenRes = await runCli(["keygen", "--out-prefix", prefix, "--json"]);
      expect(keygenRes.code).toBe(0);
      const keygenJson = JSON.parse(keygenRes.stdout) as {
        ok: boolean;
        privateKeyPath: string;
        publicKeyPath: string;
        privateKeyPem?: string;
        publicKeyPem: string;
      };
      expect(keygenJson.ok).toBe(true);
      expect(keygenJson.privateKeyPem).toBeUndefined();
      expect(statSync(`${prefix}.pem`).mode & 0o777).toBe(0o600);
      expect(readFileSync(`${prefix}.pem`, "utf8")).toContain("BEGIN PRIVATE KEY");
      expect(readFileSync(`${prefix}.pub.pem`, "utf8")).toBe(keygenJson.publicKeyPem);

      // keygen without --out-prefix prints both PEMs in --json stdout
      const stdoutKeygenRes = await runCli(["keygen", "--json"]);
      expect(stdoutKeygenRes.code).toBe(0);
      const stdoutKeygenJson = JSON.parse(stdoutKeygenRes.stdout) as {
        ok: boolean;
        privateKeyPem: string;
        publicKeyPem: string;
      };
      expect(stdoutKeygenJson.ok).toBe(true);
      expect(stdoutKeygenJson.privateKeyPem).toContain("BEGIN PRIVATE KEY");
      expect(stdoutKeygenJson.publicKeyPem).toContain("BEGIN PUBLIC KEY");

      // 2. --eip712-key from file path and ASSAY_EIP712_KEY env var + --header + --max-tokens + ok:true
      const evmKeyPath = join(workDir, "evm.key");
      writeFileSync(evmKeyPath, `${DEMO_AUDITOR_EVM_KEY}\n`, { encoding: "utf8", mode: 0o600 });
      const eip712Contract = "0x1111111111111111111111111111111111111111";

      await withTestServers(async ({ baseUrl }) => {
        const fileKeyRun = await runCli([
          "--url",
          `${baseUrl}/honest/v1`,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--reference-url",
          `${baseUrl}/ref/v1`,
          "--header",
          "X-Custom-Seller: seller-alpha",
          "--max-tokens",
          "1024",
          "--concurrency",
          "9",
          "--signing-key",
          `${prefix}.pem`,
          "--eip712-key",
          evmKeyPath,
          "--eip712-chain-id",
          "8453",
          "--eip712-contract",
          eip712Contract,
          "--allow-public-probes",
          "--json",
        ]);
        expect(fileKeyRun.code).toBe(0);
        const fileKeyJson = JSON.parse(fileKeyRun.stdout) as {
          ok: boolean;
          verdict: string;
          eip712Signature?: string;
        };
        expect(fileKeyJson.ok).toBe(true);
        expect(fileKeyJson.verdict).toBe("SAME");
        expect(fileKeyJson.eip712Signature).toMatch(/^0x/);

        const envKeyRun = await runCli(
          [
            "--url",
            `${baseUrl}/honest/v1`,
            "--model",
            "Qwen/Qwen2.5-1.5B-Instruct",
            "--reference-url",
            `${baseUrl}/ref/v1`,
            "--concurrency",
            "9",
            "--eip712-chain-id",
            "8453",
            "--eip712-contract",
            eip712Contract,
            "--allow-public-probes",
            "--json",
          ],
          { ASSAY_EIP712_KEY: DEMO_AUDITOR_EVM_KEY },
        );
        expect(envKeyRun.code).toBe(0);
        expect((JSON.parse(envKeyRun.stdout) as { eip712Signature?: string }).eip712Signature).toMatch(
          /^0x/,
        );

        // 3. Batch --targets with per-target model + headers (and global --model omitted)
        const targetsJsonPath = join(workDir, "targets-per-model.json");
        writeFileSync(
          targetsJsonPath,
          JSON.stringify([
            {
              name: "seller-one",
              url: `${baseUrl}/honest/v1`,
              model: "Qwen/Qwen2.5-1.5B-Instruct",
              headers: { "X-Pin-Seller": "one" },
            },
            {
              name: "seller-two",
              url: `${baseUrl}/swap/v1`,
              model: "Qwen/Qwen2.5-1.5B-Instruct",
              headers: { "X-Pin-Seller": "two" },
            },
          ]),
          "utf8",
        );
        const perModelBatch = await runCli([
          "--targets",
          targetsJsonPath,
          "--reference-url",
          `${baseUrl}/ref/v1`,
          "--concurrency",
          "9",
          "--json",
        ]);
        expect(perModelBatch.code).toBe(0);
        const perModelJson = JSON.parse(perModelBatch.stdout) as {
          ok: boolean;
          succeeded: number;
          results: Array<{ ok: boolean; model: string; verdict: string }>;
        };
        expect(perModelJson.ok).toBe(true);
        expect(perModelJson.succeeded).toBe(2);
        expect(perModelJson.results.map((r) => r.verdict)).toEqual(["SAME", "DIFF"]);

        // 4. Reject global --header alongside --targets
        const blockedHeader = await runCli([
          "--targets",
          targetsJsonPath,
          "--header",
          "X-Leak: bad",
          "--json",
        ]);
        expect(blockedHeader.code).toBe(1);
        expect(JSON.parse(blockedHeader.stdout).code).toBe("INVALID_ARGS");

        // 5. Run --zdr-preflight against honest endpoint (completes cleanly with PASS)
        const zdrRun = await runCli([
          "--url",
          `${baseUrl}/honest/v1`,
          "--model",
          "Qwen/Qwen2.5-1.5B-Instruct",
          "--reference-url",
          `${baseUrl}/ref/v1`,
          "--zdr-preflight",
          "--json",
        ]);
        expect(zdrRun.code).toBe(0);
        const zdrJson = JSON.parse(zdrRun.stdout) as {
          ok: boolean;
          zdrPreflight?: {
            assessment: { verdict: string; zdrSubprocessorRisk: string };
          };
        };
        expect(zdrJson.ok).toBe(true);
        expect(zdrJson.zdrPreflight?.assessment.verdict).toBe("CONSISTENT");
        expect(zdrJson.zdrPreflight?.assessment.zdrSubprocessorRisk).toBe("LOW");
      });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);
});
