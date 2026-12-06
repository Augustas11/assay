#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  createAssayAip3Verifier,
  DEFAULT_LIVE_PROBES,
  type Aip3AuditResult,
  type LiveProbePrompt,
  type ReferenceDifferentialCache,
} from "./antseed-aip3.js";
import {
  CONTRAST_LIVE_PROBES,
  type ProbeProfile,
} from "./contrast-probes.js";
import {
  buildEip712Attestation,
  canonicalizeJson,
  generateEd25519Keypair,
  sha256Hex,
  verifyScorecardEip712,
} from "./crypto.js";
import { verifyStapledScorecard } from "./stats.js";
import type { AssayEip712Attestation, AssayScorecard } from "./types.js";
import { redactErrorForZdr, runZdrResellerPreflight } from "./zdr-reseller.js";

const ASSAY_CLI_VERSION = "0.1.0";

class CliArgError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliArgError";
  }
}

interface BatchTargetEntry {
  name?: string;
  url: string;
  model?: string;
  ens?: string;
  apiKey?: string;
  headers?: Record<string, string>;
}

interface ProbeCliArgs {
  url?: string;
  targetsFile?: string;
  model?: string;
  ens: string;
  apiKey?: string;
  headers?: Record<string, string>;
  referenceUrl?: string;
  referenceModel?: string;
  referenceApiKey?: string;
  referenceMode: "auto" | "differential" | "prefill";
  calibrateReference: boolean;
  saveReferencePath?: string;
  referenceCachePath?: string;
  probeProfile: ProbeProfile;
  probesFile?: string;
  allowPublicProbes: boolean;
  sampleProbes?: number;
  probeSeed?: number;
  maxTokens?: number;
  outPath?: string;
  signingKey?: string;
  eip712KeyRaw?: string;
  eip712ChainId?: number;
  eip712Contract?: `0x${string}`;
  hcsTopicId?: string;
  hcsSequence?: number;
  concurrency: number;
  concurrencyExplicit: boolean;
  timeoutMs: number;
  zdrPreflight: boolean;
  claimedProvider?: string;
  claimedEngine?: string;
  unsafeDebugLogs: boolean;
  failOnDiff: boolean;
  json: boolean;
  help: boolean;
  version: boolean;
}

interface VerifyCliArgs {
  filePath?: string;
  expectedEns?: string;
  expectedModel?: string;
  expectedSigner?: string;
  eip712ChainId?: number;
  eip712Contract?: `0x${string}`;
  pubkeyPath?: string;
  maxAgeSec: number;
  allowDiff: boolean;
  json: boolean;
  help: boolean;
}

interface KeygenCliArgs {
  outPrefix?: string;
  json: boolean;
  help: boolean;
}

function serializeJson(value: unknown): string {
  return JSON.stringify(
    value,
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  );
}

function writeJsonFile(filePath: string, value: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${serializeJson(value)}\n`, "utf8");
}

function validateHttpUrl(rawUrl: string, flagName: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new CliArgError(`Invalid URL for ${flagName}: ${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new CliArgError(
      `Unsupported protocol '${parsed.protocol}' for ${flagName}; expected http: or https:`,
    );
  }
  return parsed.toString();
}

function resolveSigningKeyPem(rawOrPath?: string): string | undefined {
  const val = rawOrPath?.trim();
  if (!val) return undefined;
  if (val.includes("BEGIN") && val.includes("PRIVATE KEY")) {
    return val;
  }
  try {
    return readFileSync(val, "utf8");
  } catch (err) {
    throw new CliArgError(
      `Unable to read --signing-key file '${val}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function resolveEip712Key(rawOrPath?: string): `0x${string}` | undefined {
  const val = rawOrPath?.trim();
  if (!val) return undefined;
  if (/^0x[0-9a-fA-F]{64}$/.test(val)) {
    return val as `0x${string}`;
  }
  if (/^0x/i.test(val) && !val.includes("/") && !val.includes("\\")) {
    throw new CliArgError("Invalid --eip712-key; expected 0x-prefixed 32-byte hex private key or file path");
  }
  let fileContent: string;
  try {
    fileContent = readFileSync(val, "utf8").trim();
  } catch (err) {
    throw new CliArgError(
      `Invalid --eip712-key; expected 0x-prefixed 32-byte hex private key or readable key file '${val}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(fileContent)) {
    throw new CliArgError(
      `Invalid key contents in --eip712-key file '${val}'; expected 0x-prefixed 32-byte hex private key`,
    );
  }
  return fileContent as `0x${string}`;
}

function parseHeaderString(raw: string, contextLabel: string): { name: string; value: string } {
  const colonIdx = raw.indexOf(":");
  if (colonIdx <= 0) {
    throw new CliArgError(`Invalid ${contextLabel} '${raw}'; expected 'Header-Name: value'`);
  }
  const name = raw.slice(0, colonIdx).trim();
  const value = raw.slice(colonIdx + 1).trim();
  if (!name || /[\r\n:]/.test(name)) {
    throw new CliArgError(`Invalid header name in ${contextLabel} '${raw}'`);
  }
  if (/[\r\n]/.test(value)) {
    throw new CliArgError(`Invalid CR/LF in header value for '${name}' (${contextLabel})`);
  }
  return { name, value };
}

function validateHeaderRecord(rawHeaders: unknown, contextLabel: string): Record<string, string> {
  if (!rawHeaders || typeof rawHeaders !== "object" || Array.isArray(rawHeaders)) {
    throw new CliArgError(`Invalid headers object at ${contextLabel}; expected { "Header-Name": "value" }`);
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawHeaders as Record<string, unknown>)) {
    const name = k.trim();
    if (!name || /[\r\n:]/.test(name)) {
      throw new CliArgError(`Invalid header name '${k}' at ${contextLabel}`);
    }
    if (typeof v !== "string" || /[\r\n]/.test(v)) {
      throw new CliArgError(`Invalid string header value for '${name}' at ${contextLabel}`);
    }
    out[name] = v;
  }
  return out;
}

function tokenizeArgv(argv: string[]): Array<{ flag: string; inlineVal?: string; isPositional: boolean }> {
  const out: Array<{ flag: string; inlineVal?: string; isPositional: boolean }> = [];
  for (const token of argv) {
    if (token === "--") continue;
    const isNegativeNum = /^-\d+(?:\.\d+)?$/.test(token);
    const isPemBlock = token.startsWith("-----BEGIN ");
    if (token.startsWith("--") && !isPemBlock) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        out.push({
          flag: token.slice(0, eqIdx),
          inlineVal: token.slice(eqIdx + 1),
          isPositional: false,
        });
      } else {
        out.push({ flag: token, isPositional: false });
      }
    } else if (token.startsWith("-") && token.length > 1 && !isNegativeNum && !isPemBlock) {
      out.push({ flag: token, isPositional: false });
    } else {
      out.push({ flag: token, isPositional: true });
    }
  }
  return out;
}

function consumeValue(
  tokens: Array<{ flag: string; inlineVal?: string; isPositional: boolean }>,
  index: number,
  flagName: string,
): { value: string; nextIndex: number } {
  const cur = tokens[index];
  if (cur.inlineVal !== undefined) {
    if (!cur.inlineVal.trim()) {
      throw new CliArgError(`Empty value provided for ${flagName}`);
    }
    return { value: cur.inlineVal, nextIndex: index };
  }
  const next = tokens[index + 1];
  if (!next || !next.isPositional) {
    throw new CliArgError(`Missing value for ${flagName}`);
  }
  return { value: next.flag, nextIndex: index + 1 };
}

function parseProbeArgs(argv: string[]): ProbeCliArgs {
  const envRefMode = process.env.ASSAY_REFERENCE_MODE;
  if (
    envRefMode &&
    envRefMode !== "auto" &&
    envRefMode !== "differential" &&
    envRefMode !== "prefill"
  ) {
    throw new CliArgError(
      `Invalid ASSAY_REFERENCE_MODE '${envRefMode}'; expected auto | differential | prefill`,
    );
  }

  const args: ProbeCliArgs = {
    url: process.env.ASSAY_TARGET_URL,
    model: process.env.ASSAY_TARGET_MODEL,
    ens: "live-seller.providers.assay.eth",
    apiKey: process.env.ASSAY_TARGET_API_KEY,
    referenceUrl: process.env.ASSAY_REFERENCE_URL,
    referenceModel: process.env.ASSAY_REFERENCE_MODEL,
    referenceApiKey: process.env.ASSAY_REFERENCE_API_KEY,
    referenceMode:
      envRefMode === "differential" || envRefMode === "prefill"
        ? envRefMode
        : "auto",
    probeProfile: "fast",
    calibrateReference: true,
    allowPublicProbes: false,
    signingKey: process.env.ASSAY_SIGNING_KEY_PEM,
    eip712KeyRaw: process.env.ASSAY_EIP712_KEY ?? process.env.ASSAY_EIP712_PRIVATE_KEY,
    eip712ChainId: process.env.ASSAY_EIP712_CHAIN_ID
      ? Number(process.env.ASSAY_EIP712_CHAIN_ID)
      : undefined,
    eip712Contract: process.env.ASSAY_EIP712_CONTRACT as `0x${string}` | undefined,
    concurrency: 1,
    concurrencyExplicit: false,
    timeoutMs: 30_000,
    zdrPreflight: false,
    unsafeDebugLogs: false,
    failOnDiff: false,
    json: false,
    help: false,
    version: false,
  };

  const tokens = tokenizeArgv(argv);
  for (let i = 0; i < tokens.length; i++) {
    const { flag, isPositional } = tokens[i];
    if (isPositional) {
      throw new CliArgError(
        `Unexpected positional argument '${flag}'. Run 'assay --help' for usage.`,
      );
    }

    switch (flag) {
      case "--help":
      case "-h":
        args.help = true;
        break;
      case "--version":
      case "-v":
        args.version = true;
        break;
      case "--json":
        args.json = true;
        break;
      case "--no-calibrate":
        args.calibrateReference = false;
        break;
      case "--contrast":
        args.probeProfile = "contrast";
        break;
      case "--deep":
        args.probeProfile = "deep";
        break;
      case "--probe-profile": {
        const res = consumeValue(tokens, i, "--probe-profile");
        if (
          res.value !== "fast" &&
          res.value !== "contrast" &&
          res.value !== "deep"
        ) {
          throw new CliArgError(
            `Invalid --probe-profile '${res.value}'; expected fast | contrast | deep`,
          );
        }
        args.probeProfile = res.value;
        i = res.nextIndex;
        break;
      }
      case "--allow-public-probes":
        args.allowPublicProbes = true;
        break;
      case "--fail-on-diff":
      case "--strict-exit":
        args.failOnDiff = true;
        break;
      case "--zdr-preflight":
        args.zdrPreflight = true;
        break;
      case "--unsafe-debug-logs":
        args.unsafeDebugLogs = true;
        break;
      case "--claimed-provider": {
        const res = consumeValue(tokens, i, "--claimed-provider");
        args.claimedProvider = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--claimed-engine": {
        const res = consumeValue(tokens, i, "--claimed-engine");
        args.claimedEngine = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--url": {
        const res = consumeValue(tokens, i, "--url");
        args.url = validateHttpUrl(res.value, "--url");
        i = res.nextIndex;
        break;
      }
      case "--targets": {
        const res = consumeValue(tokens, i, "--targets");
        args.targetsFile = res.value;
        i = res.nextIndex;
        break;
      }
      case "--model": {
        const res = consumeValue(tokens, i, "--model");
        args.model = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--ens": {
        const res = consumeValue(tokens, i, "--ens");
        args.ens = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--api-key": {
        const res = consumeValue(tokens, i, "--api-key");
        args.apiKey = res.value;
        i = res.nextIndex;
        break;
      }
      case "--header":
      case "--seller-header": {
        const res = consumeValue(tokens, i, flag);
        const parsed = parseHeaderString(res.value, flag);
        args.headers = { ...(args.headers ?? {}), [parsed.name]: parsed.value };
        i = res.nextIndex;
        break;
      }
      case "--max-tokens": {
        const res = consumeValue(tokens, i, "--max-tokens");
        const parsed = Number(res.value);
        if (!Number.isInteger(parsed) || parsed < 64 || parsed > 16_384) {
          throw new CliArgError(`Invalid --max-tokens '${res.value}'; expected integer in [64, 16384]`);
        }
        args.maxTokens = parsed;
        i = res.nextIndex;
        break;
      }
      case "--reference-url": {
        const res = consumeValue(tokens, i, "--reference-url");
        args.referenceUrl = validateHttpUrl(res.value, "--reference-url");
        i = res.nextIndex;
        break;
      }
      case "--reference-model": {
        const res = consumeValue(tokens, i, "--reference-model");
        args.referenceModel = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--reference-api-key": {
        const res = consumeValue(tokens, i, "--reference-api-key");
        args.referenceApiKey = res.value;
        i = res.nextIndex;
        break;
      }
      case "--reference-mode": {
        const res = consumeValue(tokens, i, "--reference-mode");
        if (
          res.value !== "auto" &&
          res.value !== "differential" &&
          res.value !== "prefill"
        ) {
          throw new CliArgError(
            `Invalid --reference-mode '${res.value}'; expected auto | differential | prefill`,
          );
        }
        args.referenceMode = res.value;
        i = res.nextIndex;
        break;
      }
      case "--save-reference": {
        const res = consumeValue(tokens, i, "--save-reference");
        args.saveReferencePath = res.value;
        i = res.nextIndex;
        break;
      }
      case "--reference-cache": {
        const res = consumeValue(tokens, i, "--reference-cache");
        args.referenceCachePath = res.value;
        i = res.nextIndex;
        break;
      }
      case "--probes-file": {
        const res = consumeValue(tokens, i, "--probes-file");
        args.probesFile = res.value;
        i = res.nextIndex;
        break;
      }
      case "--sample-probes": {
        const res = consumeValue(tokens, i, "--sample-probes");
        const parsed = Number(res.value);
        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new CliArgError(`Invalid --sample-probes '${res.value}'; expected positive integer`);
        }
        args.sampleProbes = parsed;
        i = res.nextIndex;
        break;
      }
      case "--probe-seed": {
        const res = consumeValue(tokens, i, "--probe-seed");
        const parsed = Number(res.value);
        if (!Number.isInteger(parsed)) {
          throw new CliArgError(`Invalid --probe-seed '${res.value}'; expected integer`);
        }
        args.probeSeed = parsed;
        i = res.nextIndex;
        break;
      }
      case "--out":
      case "-o": {
        const res = consumeValue(tokens, i, flag);
        args.outPath = res.value;
        i = res.nextIndex;
        break;
      }
      case "--signing-key": {
        const res = consumeValue(tokens, i, "--signing-key");
        args.signingKey = res.value;
        i = res.nextIndex;
        break;
      }
      case "--eip712-key": {
        const res = consumeValue(tokens, i, "--eip712-key");
        args.eip712KeyRaw = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--eip712-chain-id": {
        const res = consumeValue(tokens, i, "--eip712-chain-id");
        const parsed = Number(res.value);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          throw new CliArgError(`Invalid --eip712-chain-id '${res.value}'; expected positive integer`);
        }
        args.eip712ChainId = parsed;
        i = res.nextIndex;
        break;
      }
      case "--eip712-contract": {
        const res = consumeValue(tokens, i, "--eip712-contract");
        const trimmed = res.value.trim();
        if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
          throw new CliArgError("Invalid --eip712-contract; expected 0x-prefixed 20-byte EVM address");
        }
        args.eip712Contract = trimmed as `0x${string}`;
        i = res.nextIndex;
        break;
      }
      case "--hcs-topic": {
        const res = consumeValue(tokens, i, "--hcs-topic");
        args.hcsTopicId = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--hcs-seq": {
        const res = consumeValue(tokens, i, "--hcs-seq");
        const parsed = Number(res.value);
        if (!Number.isInteger(parsed) || parsed < 0) {
          throw new CliArgError(`Invalid --hcs-seq '${res.value}'; expected non-negative integer`);
        }
        args.hcsSequence = parsed;
        i = res.nextIndex;
        break;
      }
      case "--concurrency": {
        const res = consumeValue(tokens, i, "--concurrency");
        const parsed = Number(res.value);
        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new CliArgError(`Invalid --concurrency '${res.value}'; expected integer >= 1`);
        }
        args.concurrency = parsed;
        args.concurrencyExplicit = true;
        i = res.nextIndex;
        break;
      }
      case "--timeout-ms": {
        const res = consumeValue(tokens, i, "--timeout-ms");
        const parsed = Number(res.value);
        if (!Number.isFinite(parsed) || parsed < 100) {
          throw new CliArgError(`Invalid --timeout-ms '${res.value}'; expected number >= 100`);
        }
        args.timeoutMs = parsed;
        i = res.nextIndex;
        break;
      }
      default:
        throw new CliArgError(`Unknown flag: ${flag}`);
    }
  }

  if (args.url) {
    args.url = validateHttpUrl(args.url, "--url");
  }
  if (args.referenceUrl) {
    args.referenceUrl = validateHttpUrl(args.referenceUrl, "--reference-url");
  }
  return args;
}

function parseVerifyArgs(argv: string[]): VerifyCliArgs {
  const args: VerifyCliArgs = {
    maxAgeSec: 7 * 86400,
    allowDiff: false,
    json: false,
    help: false,
  };
  const tokens = tokenizeArgv(argv);
  for (let i = 0; i < tokens.length; i++) {
    const { flag, isPositional } = tokens[i];
    if (isPositional) {
      if (!args.filePath) {
        args.filePath = flag;
        continue;
      }
      throw new CliArgError(`Unexpected positional argument '${flag}'`);
    }
    switch (flag) {
      case "--help":
      case "-h":
        args.help = true;
        break;
      case "--json":
        args.json = true;
        break;
      case "--allow-diff":
        args.allowDiff = true;
        break;
      case "--file": {
        const res = consumeValue(tokens, i, "--file");
        args.filePath = res.value;
        i = res.nextIndex;
        break;
      }
      case "--expected-ens": {
        const res = consumeValue(tokens, i, "--expected-ens");
        args.expectedEns = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--expected-model": {
        const res = consumeValue(tokens, i, "--expected-model");
        args.expectedModel = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--expected-signer": {
        const res = consumeValue(tokens, i, "--expected-signer");
        args.expectedSigner = res.value.trim();
        i = res.nextIndex;
        break;
      }
      case "--eip712-chain-id": {
        const res = consumeValue(tokens, i, "--eip712-chain-id");
        const parsed = Number(res.value);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          throw new CliArgError(`Invalid --eip712-chain-id '${res.value}'; expected positive integer`);
        }
        args.eip712ChainId = parsed;
        i = res.nextIndex;
        break;
      }
      case "--eip712-contract": {
        const res = consumeValue(tokens, i, "--eip712-contract");
        const trimmed = res.value.trim();
        if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
          throw new CliArgError("Invalid --eip712-contract; expected 0x-prefixed 20-byte EVM address");
        }
        args.eip712Contract = trimmed as `0x${string}`;
        i = res.nextIndex;
        break;
      }
      case "--pubkey":
      case "--expected-pubkey": {
        const res = consumeValue(tokens, i, flag);
        args.pubkeyPath = res.value;
        i = res.nextIndex;
        break;
      }
      case "--max-age-sec": {
        const res = consumeValue(tokens, i, "--max-age-sec");
        const parsed = Number(res.value);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new CliArgError(`Invalid --max-age-sec '${res.value}'; expected positive number`);
        }
        args.maxAgeSec = parsed;
        i = res.nextIndex;
        break;
      }
      default:
        throw new CliArgError(`Unknown verify flag: ${flag}`);
    }
  }
  return args;
}

function printProbeUsage(stream: "stdout" | "stderr" = "stdout"): void {
  const write = stream === "stderr" ? console.error : console.log;
  write(
    [
      `Assay CLI v${ASSAY_CLI_VERSION}`,
      "Usage:",
      "  node packages/core/dist/probe-cli.js [probe] --url <url> --model <id> [options]",
      "  node packages/core/dist/probe-cli.js verify <scorecard.json> --pubkey <pem> [--expected-ens <ens>] [--expected-model <id>] [--json]",
      "  node packages/core/dist/probe-cli.js verify <scorecard.json> --expected-signer <0x-addr> --eip712-chain-id <n> --eip712-contract <0x-addr> [--json]",
      "  node packages/core/dist/probe-cli.js keygen [--out-prefix <path>] [--json]",
      "  (Or: pnpm -s run probe -- ...  |  assay verify <scorecard.json>  via pnpm --filter @assay/core exec assay)",
      "",
      "Probe Options:",
      "  --url <url>                   Target OpenAI-compatible base or /v1/chat/completions URL (or ASSAY_TARGET_URL)",
      "  --targets <path>              Batch JSON/lines targets file (see schema below)",
      "  --model <id>                  Claimed model ID (or ASSAY_TARGET_MODEL; optional if every --targets item sets model)",
      "  --header, --seller-header <h> Repeatable custom header ('Name: Value'); cannot be combined with --targets",
      "  --reference-url <url>         Trusted reference URL (or ASSAY_REFERENCE_URL). Note: exact /v1/chat/completions skips /v1/completions auto-prefill",
      "  --reference-model <id>        Model ID on reference endpoint if different (or ASSAY_REFERENCE_MODEL)",
      "  --reference-api-key <key>     Optional Bearer API key for reference endpoint (or ASSAY_REFERENCE_API_KEY)",
      "  --reference-mode <mode>       auto | differential | prefill (default: auto)",
      "  --probe-profile <name>        fast (9 probes) | contrast (64 contrast + binomial p-value) | deep (73)",
      "  --contrast                    Shortcut for --probe-profile contrast (best for same-family swap checks)",
      "  --deep                        Shortcut for --probe-profile deep (9 classic + 64 contrast probes)",
      "  --no-calibrate                Skip second reference pass in differential mode (use static 90%/60% cutoffs)",
      "  --save-reference <path>       Save differential reference responses & calibration to JSON cache file",
      "  --reference-cache <path>      Reuse cached reference baseline from JSON (zero duplicate reference calls)",
      "  --probes-file <path>          Custom JSON array of { id, prompt, expectedSubstrings?, includeInDifferential? } (>= 8 probes for CONSISTENT; required with --eip712-key)",
      "                                Short fixed-answer probes (<4 ref tokens) are auto-excluded from text agreement when includeInDifferential is omitted",
      "  --allow-public-probes         Dev/test only: allow EIP-712 attestation using the public 9-probe bank",
      "  --sample-probes <n>           Sample n probes from the active probe pool (rotates probe subset)",
      "  --probe-seed <int>            Optional PRNG seed for reproducible probe shuffling/sampling",
      "  --max-tokens <n>              Base completion token budget [64..16384] (default: 1536)",
      "  --signing-key <path-or-pem>   Persistent Ed25519 PKCS#8 private key for repeatable auditor identity (generate via 'keygen' or openssl)",
      "  --eip712-key <path-or-0x-hex> Optional EVM private key file path or 0x hex (or ASSAY_EIP712_KEY / ASSAY_EIP712_PRIVATE_KEY)",
      "  --eip712-chain-id <n>         Required with --eip712-key: EVM chain ID for EIP-712 domain",
      "  --eip712-contract <0x-addr>   Required with --eip712-key: AssayEscrowGuard address for EIP-712 domain",
      "  --hcs-topic <id>              Optional HCS topic ID stamp (default: unanchored-local)",
      "  --hcs-seq <n>                 Optional HCS sequence number (default: 0)",
      "  --concurrency <n>             Max concurrent probe requests per endpoint (default: 1)",
      "  --ens <name>                  Provider ENS identifier (default: live-seller.providers.assay.eth)",
      "  --api-key <key>               Optional Bearer API key for target seller (or ASSAY_TARGET_API_KEY)",
      "  --timeout-ms <ms>             Per-probe timeout in milliseconds (default: 30000)",
      "  --zdr-preflight               Run ZDR #4 hidden-subprocessor & error-redaction canary preflight",
      "  --claimed-provider <name>     Expected origin vendor name when running --zdr-preflight",
      "  --claimed-engine <name>       Expected engine signature (e.g. sglang-hardened, vllm)",
      "  --unsafe-debug-logs           Print unredacted error bodies locally (disabled by default)",
      "  --fail-on-diff                Semantic exit codes: 0=SAME, 2=DIFF, 3=UNDETERMINED, 1=error",
      "  --out, -o <path>              Write clean JSON output to file",
      "  --json                        Emit strict JSON (both success and error payloads go to stdout)",
      "  -v, --version                 Print CLI version",
      "  -h, --help                    Show this help message",
      "",
      "Batch --targets JSON Schema:",
      "  [ { \"name\": \"seller-a\", \"url\": \"https://...\", \"model\": \"...\", \"ens\": \"...\", \"apiKey\": \"...\", \"headers\": { \"X-Peer\": \"...\" } } ]",
      "  Or newline-separated URLs. Global --api-key/--header are disallowed with --targets; set per-target apiKey/headers instead.",
      "",
      "Generate Auditor Ed25519 Keypair:",
      "  node packages/core/dist/probe-cli.js keygen --out-prefix ./auditor-ed25519",
      "  Or: openssl genpkey -algorithm ED25519 -out auditor.pem && openssl pkey -in auditor.pem -pubout -out auditor.pub.pem",
    ].join("\n"),
  );
}

function printVerifyUsage(stream: "stdout" | "stderr" = "stdout"): void {
  const write = stream === "stderr" ? console.error : console.log;
  write(
    [
      "Usage: node packages/core/dist/probe-cli.js verify <scorecard.json> [options]",
      "",
      "Options:",
      "  --file <path>                 Scorecard JSON file path (if not passed positionally)",
      "  --expected-ens <ens>          Assert provider ENS binding (defaults to scorecard.providerEns)",
      "  --expected-model <id>         Assert claimed model ID binding (defaults to scorecard.claimedModelId)",
      "  --expected-signer <0x-addr>   Require EIP-712 signature recovered from this EVM address",
      "  --eip712-chain-id <n>         EIP-712 chain ID (overrides/validates scorecard eip712Domain)",
      "  --eip712-contract <0x-addr>   EIP-712 verifying contract address",
      "  --pubkey, --expected-pubkey   Expected Ed25519 SPKI public key PEM file or inline PEM",
      "  --max-age-sec <n>             Max scorecard age in seconds (default: 604800 / 7d)",
      "  --allow-diff                  Exit 0 if signature+binding+fresh pass even when verdict != CONSISTENT",
      "  --json                        Emit JSON verification report",
      "  -h, --help                    Show verify help",
    ].join("\n"),
  );
}

function printKeygenUsage(stream: "stdout" | "stderr" = "stdout"): void {
  const write = stream === "stderr" ? console.error : console.log;
  write(
    [
      "Usage: node packages/core/dist/probe-cli.js keygen [options]",
      "",
      "Options:",
      "  --out-prefix <path>           Write <path>.pem (0600) and <path>.pub.pem (0644)",
      "  --json                        Emit JSON keypair output",
      "  -h, --help                    Show keygen help",
    ].join("\n"),
  );
}

function loadBatchTargets(filePath: string): BatchTargetEntry[] {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (err) {
    throw new CliArgError(
      `Unable to read --targets file '${filePath}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new CliArgError(`Batch --targets file '${filePath}' is empty`);
  }

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      throw new CliArgError(
        `Invalid JSON in --targets file '${filePath}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const rawList = Array.isArray(parsed)
      ? parsed
      : (parsed as { targets?: unknown[] }).targets;
    if (!Array.isArray(rawList) || rawList.length === 0) {
      throw new CliArgError(`No targets found in JSON '${filePath}'`);
    }
    return rawList.map((item, idx) => {
      if (typeof item === "string") {
        return { name: `target-${idx + 1}`, url: validateHttpUrl(item, `--targets[${idx}]`) };
      }
      const obj = item as Partial<BatchTargetEntry>;
      if (!obj.url) {
        throw new CliArgError(`Missing url at --targets[${idx}]`);
      }
      if (obj.model !== undefined && (typeof obj.model !== "string" || !obj.model.trim())) {
        throw new CliArgError(`Invalid model at --targets[${idx}].model; expected non-empty string`);
      }
      return {
        name: obj.name ?? `target-${idx + 1}`,
        url: validateHttpUrl(obj.url, `--targets[${idx}].url`),
        ...(obj.model ? { model: obj.model.trim() } : {}),
        ens: obj.ens,
        apiKey: obj.apiKey,
        ...(obj.headers !== undefined
          ? { headers: validateHeaderRecord(obj.headers, `--targets[${idx}].headers`) }
          : {}),
      };
    });
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  if (lines.length === 0) {
    throw new CliArgError(`No target URLs found in '${filePath}'`);
  }
  return lines.map((line, idx) => ({
    name: `target-${idx + 1}`,
    url: validateHttpUrl(line, `--targets line ${idx + 1}`),
  }));
}

function loadReferenceCache(filePath: string): ReferenceDifferentialCache {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (err) {
    throw new CliArgError(
      `Unable to read --reference-cache '${filePath}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  let parsed: Partial<ReferenceDifferentialCache>;
  try {
    parsed = JSON.parse(raw) as Partial<ReferenceDifferentialCache>;
  } catch {
    throw new CliArgError(`Invalid JSON in --reference-cache '${filePath}'`);
  }
  if (parsed.version !== 1 || !Array.isArray(parsed.probes) || parsed.probes.length === 0) {
    throw new CliArgError(`Invalid ReferenceDifferentialCache structure in '${filePath}'`);
  }
  return parsed as ReferenceDifferentialCache;
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function loadAndSelectProbes(
  probeProfile: ProbeProfile,
  probesFile?: string,
  sampleProbes?: number,
  probeSeed?: number,
): LiveProbePrompt[] | undefined {
  let pool: LiveProbePrompt[];
  if (probesFile) {
    let raw: string;
    try {
      raw = readFileSync(probesFile, "utf8");
    } catch (err) {
      throw new CliArgError(
        `Unable to read --probes-file '${probesFile}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CliArgError(`Invalid JSON in --probes-file '${probesFile}'`);
    }
    const items = Array.isArray(parsed)
      ? parsed
      : (parsed as { probes?: unknown[] } | null)?.probes;
    if (!Array.isArray(items) || items.length === 0) {
      throw new CliArgError(`No probes found in --probes-file '${probesFile}'`);
    }
    const seenIds = new Set<string>();
    pool = items.map((entry, idx) => {
      const obj = entry as Partial<LiveProbePrompt>;
      if (
        !obj ||
        typeof obj.id !== "string" ||
        !obj.id.trim() ||
        typeof obj.prompt !== "string" ||
        !obj.prompt.trim()
      ) {
        throw new CliArgError(
          `Probe at index ${idx} in '${probesFile}' must have non-empty string id and prompt`,
        );
      }
      const id = obj.id.trim();
      if (seenIds.has(id)) {
        throw new CliArgError(`Duplicate probe id '${id}' in '${probesFile}'`);
      }
      seenIds.add(id);
      const expectedSubstrings = Array.isArray(obj.expectedSubstrings)
        ? obj.expectedSubstrings.filter((s): s is string => typeof s === "string")
        : [];
      return {
        id,
        prompt: obj.prompt,
        expectedSubstrings,
        ...(obj.includeInDifferential === false ? { includeInDifferential: false } : {}),
      };
    });
  } else {
    if (sampleProbes === undefined && probeSeed === undefined) {
      return undefined;
    }
    pool =
      probeProfile === "contrast"
        ? [...CONTRAST_LIVE_PROBES]
        : probeProfile === "deep"
          ? [...DEFAULT_LIVE_PROBES, ...CONTRAST_LIVE_PROBES]
          : [...DEFAULT_LIVE_PROBES];
  }

  if (sampleProbes !== undefined || probeSeed !== undefined) {
    const rng = mulberry32(probeSeed ?? Date.now());
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    if (sampleProbes !== undefined && sampleProbes < pool.length) {
      pool = pool.slice(0, sampleProbes);
    }
  }

  return pool;
}

function printHumanAudit(url: string, model: string, result: Aip3AuditResult, refUrl?: string): void {
  const d = result.diagnostics;
  console.log("=== ASSAY LIVE ENDPOINT VERIFIER ===");
  console.log(`Target:             ${url}`);
  if (refUrl) {
    console.log(`Reference:          ${refUrl}`);
  }
  console.log(`Claimed Model:      ${model}`);
  console.log(
    `Observed Model(s):  ${d.observedModels.length > 0 ? d.observedModels.join(", ") : "<omitted>"} (${d.modelIdStatus})`,
  );
  if (d.observedPeerIds && d.observedPeerIds.length > 0) {
    console.log(`Observed Peer(s):   ${d.observedPeerIds.join(", ")}`);
  }
  if (d.observedServices && d.observedServices.length > 0) {
    console.log(`Observed Service:   ${d.observedServices.join(", ")}`);
  }
  if (d.failedProbes && d.failedProbes.length > 0) {
    console.log(
      `Failed Probes:      ${d.failedProbes.length} (${d.failedProbes.map((f) => f.sampleId).join(", ")})`,
    );
  }
  console.log(`Verification Mode:  ${d.verificationMode}`);
  console.log(`Latency:            ${result.latencyMs}ms`);
  console.log(
    `Logprobs Exposed:   ${result.logprobsSupported}${d.selfReportedLogprobsIgnored ? " (self-reported greedy logprobs ignored)" : ""}`,
  );
  if (d.reasoningParity) {
    console.log(
      `Reasoning Parity:   ${d.reasoningParity} (target=${d.targetReasoningTraces}/${d.probeSummaries.length}, ref=${d.referenceReasoningTraces ?? 0}/${d.probeSummaries.length})`,
    );
  }
  if (typeof d.referenceAgreementRate === "number") {
    console.log(
      `Ref Agreement:      ${(d.referenceAgreementRate * 100).toFixed(1)}% (exact=${((d.exactMatchRate ?? 0) * 100).toFixed(1)}%)`,
    );
  }
  if (typeof d.referenceSelfAgreement === "number") {
    console.log(
      `Ref Self-Check:     ${(d.referenceSelfAgreement * 100).toFixed(1)}% (consistent>=${((d.calibratedConsistentThreshold ?? 0.8) * 100).toFixed(1)}%, swap<${((d.calibratedSwapThreshold ?? 0.45) * 100).toFixed(1)}%)`,
    );
  }
  if (d.contrastStats && d.contrastStats.comparedProbes > 0) {
    const cs = d.contrastStats;
    const pText = cs.binomialPValue < 0.0001
      ? cs.binomialPValue.toExponential(2)
      : cs.binomialPValue.toFixed(4);
    const selfText =
      typeof cs.selfDisagreementUpper99 === "number"
        ? `self99<=${(cs.selfDisagreementUpper99 * 100).toFixed(1)}%`
        : `p0=${(cs.nullDisagreementP0 * 100).toFixed(1)}%`;
    console.log(
      `Contrast Binomial:  ${cs.targetHammingCount}/${cs.comparedProbes} (${(cs.targetHammingRate * 100).toFixed(1)}%), ${selfText}, p=${pText} -> ${cs.verdict}`,
    );
  }
  if (d.promptBloat?.detected) {
    console.log(
      `Prompt Bloat:       DETECTED (${d.promptBloat.reason ?? `median ${d.promptBloat.medianTargetPromptTokens ?? "?"} prompt_tokens`})`,
    );
  }
  console.log(`Capability Check:   ${result.scorecard.capabilityProbePassed ? "PASS" : "FAIL"} (${result.comparison.kbfVerdict})`);
  console.log(`Assay Purity Call:  ${result.scorecard.verdict}`);
  console.log(`AIP-3 Verdict:      ${result.verdict}`);
  console.log(`Summary:            ${result.comparison.explanation}`);
  if (d.verificationMode === "REFERENCE_PREFILL") {
    const greedyTokens = result.scorecard.byClass.greedy?.tokenCount ?? 0;
    if (greedyTokens > 0) {
      console.log(
        `Prefill Metrics:    top1=${(result.scorecard.overallTop1Rate * 100).toFixed(1)}% | mean_logprob=${result.scorecard.overallMeanLogprob.toFixed(4)} (${greedyTokens} tokens)`,
      );
    } else {
      console.log(
        "Prefill Metrics:    0 tokens scored (reference prefill unavailable)",
      );
    }
  }
  if (d.findings.length > 0) {
    console.log("Findings:");
    for (const finding of d.findings) {
      console.log(`  - ${finding}`);
    }
  }
  console.log(`Scorecard SHA-256:  ${result.scorecardSha256}`);
}

function exitCodeForVerdict(verdict: string, failOnDiff: boolean): number {
  if (!failOnDiff) return 0;
  if (verdict === "SAME") return 0;
  if (verdict === "DIFF") return 2;
  return 3;
}

async function runVerifySubcommand(rawArgv: string[]): Promise<void> {
  const jsonRequested = rawArgv.includes("--json");
  let args: VerifyCliArgs;
  try {
    args = parseVerifyArgs(rawArgv);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (jsonRequested) {
      console.log(serializeJson({ ok: false, code: "INVALID_ARGS", error: msg }));
    } else {
      console.error(`Error: ${msg}`);
      printVerifyUsage("stderr");
    }
    process.exit(1);
  }

  if (args.help) {
    printVerifyUsage("stdout");
    process.exit(0);
  }
  if (!args.filePath) {
    const msg = "Scorecard JSON file path is required for 'assay verify <file>'";
    if (args.json) {
      console.log(serializeJson({ ok: false, code: "INVALID_ARGS", error: msg }));
    } else {
      console.error(`Error: ${msg}`);
      printVerifyUsage("stderr");
    }
    process.exit(1);
  }

  let parsed: Partial<Aip3AuditResult>;
  try {
    parsed = JSON.parse(readFileSync(args.filePath, "utf8")) as Partial<Aip3AuditResult>;
  } catch (err) {
    const msg = `Failed to read/parse '${args.filePath}': ${err instanceof Error ? err.message : String(err)}`;
    if (args.json) {
      console.log(serializeJson({ ok: false, code: "VERIFY_ERROR", error: msg }));
    } else {
      console.error(`Verify failed: ${msg}`);
    }
    process.exit(1);
  }

  const scorecard = parsed.scorecard as AssayScorecard | undefined;
  const sig = parsed.ed25519Signature;
  const pinnedPubkey = args.pubkeyPath
    ? args.pubkeyPath.includes("BEGIN PUBLIC KEY")
      ? args.pubkeyPath
      : readFileSync(args.pubkeyPath, "utf8")
    : undefined;
  const embeddedPubkey = parsed.ed25519PublicKeyPem;
  const pubkey = pinnedPubkey ?? embeddedPubkey;

  if (!scorecard || !sig || !pubkey) {
    const msg = "File does not contain scorecard, ed25519Signature, and ed25519PublicKeyPem";
    if (args.json) {
      console.log(serializeJson({ ok: false, code: "VERIFY_ERROR", error: msg }));
    } else {
      console.error(`Verify failed: ${msg}`);
    }
    process.exit(1);
  }

  const recomputedSha256 = sha256Hex(canonicalizeJson(scorecard));
  const shaMatch =
    !parsed.scorecardSha256 ||
    parsed.scorecardSha256.toLowerCase() === recomputedSha256.toLowerCase();

  const expectedEns = args.expectedEns ?? scorecard.providerEns;
  const expectedModel = args.expectedModel ?? scorecard.claimedModelId;
  const claims = verifyStapledScorecard(
    scorecard,
    sig,
    pubkey,
    expectedEns,
    expectedModel,
    Math.floor(Date.now() / 1000),
    args.maxAgeSec,
  );
  if (!shaMatch) {
    claims.reasons.push(
      `scorecardSha256 mismatch (claimed ${parsed.scorecardSha256}, expected ${recomputedSha256})`,
    );
  }
  if (
    pinnedPubkey &&
    embeddedPubkey &&
    pinnedPubkey.trim() !== embeddedPubkey.trim()
  ) {
    claims.reasons.push("Embedded Ed25519 public key does not match pinned --expected-pubkey");
  }

  const hasAnyEip712Field = Boolean(
    parsed.eip712Attestation || parsed.eip712Signature || parsed.eip712Signer,
  );
  let eip712Valid: boolean | null = null;
  if (args.expectedSigner && (!parsed.eip712Attestation || !parsed.eip712Signature)) {
    eip712Valid = false;
    claims.reasons.push(
      "Expected EIP-712 signer specified, but scorecard is missing eip712Attestation or eip712Signature",
    );
  } else if (args.expectedSigner && (!args.eip712ChainId || !args.eip712Contract)) {
    eip712Valid = false;
    claims.reasons.push(
      "Expected EIP-712 signer specified without --eip712-chain-id and --eip712-contract",
    );
  } else if (hasAnyEip712Field) {
    if (
      !parsed.eip712Attestation ||
      !parsed.eip712Signature ||
      (!args.expectedSigner && !parsed.eip712Signer)
    ) {
      eip712Valid = false;
      claims.reasons.push(
        "Incomplete EIP-712 attestation fields in scorecard (eip712Attestation, eip712Signature, and signer required)",
      );
    } else {
      const rawAtt = parsed.eip712Attestation as AssayEip712Attestation & {
        hcsSeq: bigint | string | number;
        windowEnd: bigint | string | number;
      };
      const expectedAttestation = buildEip712Attestation(scorecard, recomputedSha256);
      const attFieldsMatch =
        rawAtt.providerEnsNode?.toLowerCase() === expectedAttestation.providerEnsNode.toLowerCase() &&
        rawAtt.modelIdHash?.toLowerCase() === expectedAttestation.modelIdHash.toLowerCase() &&
        rawAtt.artifactSha256?.toLowerCase() === expectedAttestation.artifactSha256.toLowerCase() &&
        Number(rawAtt.top1RateBps) === expectedAttestation.top1RateBps &&
        Number(rawAtt.meanLogprobScaled) === expectedAttestation.meanLogprobScaled &&
        Number(rawAtt.verdict) === expectedAttestation.verdict &&
        rawAtt.hcsTopicId === expectedAttestation.hcsTopicId &&
        BigInt(rawAtt.hcsSeq) === expectedAttestation.hcsSeq &&
        rawAtt.scorecardSha256?.toLowerCase() === expectedAttestation.scorecardSha256.toLowerCase() &&
        BigInt(rawAtt.windowEnd) === expectedAttestation.windowEnd;

      const signerMatch =
        !args.expectedSigner ||
        !parsed.eip712Signer ||
        parsed.eip712Signer.toLowerCase() === args.expectedSigner.toLowerCase();

      // When --expected-signer pins trust, require explicit --eip712-chain-id and --eip712-contract CLI flags (no fallback to untrusted file metadata).
      const effectiveChainId = args.expectedSigner
        ? args.eip712ChainId
        : (args.eip712ChainId ?? parsed.eip712Domain?.chainId);
      const effectiveContract = args.expectedSigner
        ? args.eip712Contract
        : (args.eip712Contract ?? parsed.eip712Domain?.verifyingContract);
      const domainConflict =
        (args.eip712ChainId !== undefined &&
          parsed.eip712Domain?.chainId !== undefined &&
          args.eip712ChainId !== parsed.eip712Domain.chainId) ||
        (args.eip712Contract !== undefined &&
          parsed.eip712Domain?.verifyingContract !== undefined &&
          args.eip712Contract.toLowerCase() !==
            parsed.eip712Domain.verifyingContract.toLowerCase());

      if (domainConflict) {
        eip712Valid = false;
        claims.reasons.push("EIP-712 domain flags conflict with embedded scorecard eip712Domain");
      } else if (!effectiveChainId || !effectiveContract) {
        eip712Valid = false;
        claims.reasons.push(
          "EIP-712 signature present without domain (--eip712-chain-id and --eip712-contract required)",
        );
      } else {
        const recoveryTarget = (args.expectedSigner ?? parsed.eip712Signer) as `0x${string}`;
        const sigOk = await verifyScorecardEip712(
          expectedAttestation,
          parsed.eip712Signature,
          recoveryTarget,
          effectiveChainId,
          effectiveContract,
        );

        eip712Valid = attFieldsMatch && signerMatch && sigOk;
        if (!attFieldsMatch) {
          claims.reasons.push("EIP-712 attestation fields diverge from scorecard contents");
        } else if (!signerMatch) {
          claims.reasons.push(
            `EIP-712 signer mismatch (found ${parsed.eip712Signer}, expected ${args.expectedSigner})`,
          );
        } else if (!sigOk) {
          claims.reasons.push("EIP-712 attestation signature invalid");
        }
      }
    }
  }

  const trustAnchorConfigured = Boolean(pinnedPubkey || args.expectedSigner);
  if (!trustAnchorConfigured) {
    claims.reasons.push(
      "No pinned --pubkey or --expected-signer provided (self-consistent only, not trusted)",
    );
  }

  const ed25519PinnedOk =
    !pinnedPubkey ||
    (Boolean(claims["audit.signature"]) &&
      (!embeddedPubkey || pinnedPubkey.trim() === embeddedPubkey.trim()));
  const eip712PinnedOk = !args.expectedSigner || eip712Valid === true;
  const trustPinned = trustAnchorConfigured && ed25519PinnedOk && eip712PinnedOk;

  const verified =
    trustPinned &&
    shaMatch &&
    claims["audit.signature"] &&
    claims["audit.binding"] &&
    claims["audit.fresh"] &&
    (args.allowDiff || claims["audit.consistent"]) &&
    (eip712Valid === null || eip712Valid);

  if (args.json) {
    console.log(
      serializeJson({
        ok: true,
        verified,
        trustPinned,
        trustAnchorConfigured,
        selfConsistentOnly: !trustAnchorConfigured,
        shaMatch,
        verdict: scorecard.verdict,
        providerEns: scorecard.providerEns,
        claimedModelId: scorecard.claimedModelId,
        claims,
        ...(eip712Valid !== null ? { eip712Valid } : {}),
      }),
    );
  } else {
    console.log("=== ASSAY SCORECARD VERIFICATION ===");
    console.log(`File:          ${args.filePath}`);
    console.log(`Provider ENS:  ${scorecard.providerEns}`);
    console.log(`Model ID:      ${scorecard.claimedModelId}`);
    console.log(`Verdict:       ${scorecard.verdict}`);
    console.log(`SHA-256 Match: ${shaMatch}`);
    console.log(`Ed25519 Sig:   ${claims["audit.signature"]}`);
    console.log(`Binding:       ${claims["audit.binding"]}`);
    console.log(`Fresh:         ${claims["audit.fresh"]}`);
    console.log(`Consistent:    ${claims["audit.consistent"]}`);
    if (!trustAnchorConfigured) {
      console.log(
        "Trust Anchor:  MISSING (--pubkey or --expected-signer required; self-consistent only)",
      );
    } else if (!trustPinned) {
      console.log(
        "Trust Anchor:  FAILED (pinned key/signer verification did not match)",
      );
    }
    if (eip712Valid !== null) {
      console.log(`EIP-712 Sig:   ${eip712Valid}`);
    }
    if (claims.reasons.length > 0) {
      console.log(`Reasons:       ${claims.reasons.join("; ")}`);
    }
    console.log(`Verified:      ${verified}`);
  }

  process.exit(verified ? 0 : 2);
}

async function runKeygenSubcommand(rawArgv: string[]): Promise<void> {
  const jsonRequested = rawArgv.includes("--json");
  const args: KeygenCliArgs = { json: false, help: false };
  const tokens = tokenizeArgv(rawArgv);
  try {
    for (let i = 0; i < tokens.length; i++) {
      const { flag, isPositional } = tokens[i];
      if (isPositional) {
        throw new CliArgError(`Unexpected positional argument '${flag}'`);
      }
      switch (flag) {
        case "--help":
        case "-h":
          args.help = true;
          break;
        case "--json":
          args.json = true;
          break;
        case "--out-prefix": {
          const res = consumeValue(tokens, i, "--out-prefix");
          args.outPrefix = res.value;
          i = res.nextIndex;
          break;
        }
        default:
          throw new CliArgError(`Unknown keygen flag: ${flag}`);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (jsonRequested) {
      console.log(serializeJson({ ok: false, code: "INVALID_ARGS", error: msg }));
    } else {
      console.error(`Error: ${msg}`);
      printKeygenUsage("stderr");
    }
    process.exit(1);
  }

  if (args.help) {
    printKeygenUsage("stdout");
    process.exit(0);
  }

  const keypair = generateEd25519Keypair();
  let privateKeyPath: string | undefined;
  let publicKeyPath: string | undefined;
  if (args.outPrefix) {
    privateKeyPath = `${args.outPrefix}.pem`;
    publicKeyPath = `${args.outPrefix}.pub.pem`;
    mkdirSync(dirname(privateKeyPath), { recursive: true });
    writeFileSync(privateKeyPath, keypair.privateKeyPem, { encoding: "utf8", mode: 0o600 });
    writeFileSync(publicKeyPath, keypair.publicKeyPem, { encoding: "utf8", mode: 0o644 });
  }

  if (args.json) {
    console.log(
      serializeJson({
        ok: true,
        ...(privateKeyPath
          ? { privateKeyPath, publicKeyPath }
          : { privateKeyPem: keypair.privateKeyPem }),
        publicKeyPem: keypair.publicKeyPem,
      }),
    );
  } else if (privateKeyPath && publicKeyPath) {
    console.log(`Generated Ed25519 keypair:`);
    console.log(`  Private key (--signing-key): ${privateKeyPath}`);
    console.log(`  Public key (--pubkey):       ${publicKeyPath}`);
  } else {
    console.log(keypair.privateKeyPem.trimEnd());
    console.log(keypair.publicKeyPem.trimEnd());
  }
  process.exit(0);
}

async function runProbeCommand(rawArgv: string[]): Promise<void> {
  const jsonRequested = rawArgv.includes("--json");
  let args: ProbeCliArgs;
  try {
    args = parseProbeArgs(rawArgv);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (jsonRequested) {
      console.log(serializeJson({ ok: false, code: "INVALID_ARGS", error: msg }));
    } else {
      console.error(`Error: ${msg}`);
      printProbeUsage("stderr");
    }
    process.exit(1);
  }

  if (args.version) {
    console.log(ASSAY_CLI_VERSION);
    process.exit(0);
  }
  if (args.help) {
    printProbeUsage("stdout");
    process.exit(0);
  }

  if ((!args.url && !args.targetsFile) || (!args.targetsFile && !args.model)) {
    const msg = "Both --url (or --targets) and --model are required.";
    if (args.json) {
      console.log(serializeJson({ ok: false, code: "INVALID_ARGS", error: msg }));
    } else {
      console.error(`Error: ${msg}`);
      printProbeUsage("stderr");
    }
    process.exit(1);
  }

  if (args.targetsFile && (args.apiKey || args.headers)) {
    const msg = args.apiKey
      ? "Global --api-key cannot be combined with --targets to prevent leaking secrets across hosts; specify per-target apiKey inside the targets JSON file"
      : "Global --header/--seller-header cannot be combined with --targets to prevent leaking routing/auth headers across hosts; specify per-target headers inside the targets JSON file";
    if (args.json) {
      console.log(serializeJson({ ok: false, code: "INVALID_ARGS", error: msg }));
    } else {
      console.error(`Error: ${msg}`);
    }
    process.exit(1);
  }

  let signingPrivateKeyPem: string | undefined;
  let resolvedEip712Key: `0x${string}` | undefined;
  let loadedCache: ReferenceDifferentialCache | undefined;
  let effectiveProfile: ProbeProfile = args.probeProfile;
  let customProbes: LiveProbePrompt[] | undefined;
  let targets: BatchTargetEntry[] | null = null;
  try {
    signingPrivateKeyPem = resolveSigningKeyPem(args.signingKey);
    resolvedEip712Key = resolveEip712Key(args.eip712KeyRaw);
    if (args.referenceCachePath) {
      loadedCache = loadReferenceCache(args.referenceCachePath);
    }
    effectiveProfile =
      args.probeProfile !== "fast"
        ? args.probeProfile
        : loadedCache?.probeProfile ?? "fast";
    if (!args.concurrencyExplicit && effectiveProfile !== "fast") {
      args.concurrency = 8;
    }
    customProbes = loadAndSelectProbes(
      effectiveProfile,
      args.probesFile,
      args.sampleProbes,
      args.probeSeed,
    );
    if (args.targetsFile) {
      targets = loadBatchTargets(args.targetsFile);
      if (!args.model && targets.some((t) => !t.model)) {
        throw new CliArgError(
          "Every entry in --targets must include 'model' when global --model is omitted.",
        );
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (args.json) {
      console.log(serializeJson({ ok: false, code: "INVALID_ARGS", error: msg }));
    } else {
      console.error(`Error: ${msg}`);
    }
    process.exit(1);
  }

  if (resolvedEip712Key && (!args.eip712ChainId || !args.eip712Contract)) {
    const msg =
      "Signing with --eip712-key requires explicit --eip712-chain-id and --eip712-contract (no implicit testnet/placeholder defaults)";
    if (args.json) {
      console.log(serializeJson({ ok: false, code: "INVALID_ARGS", error: msg }));
    } else {
      console.error(`Error: ${msg}`);
    }
    process.exit(1);
  }

  if (resolvedEip712Key && !args.probesFile && !args.allowPublicProbes) {
    const msg =
      "Signing an attested EIP-712 scorecard with --eip712-key requires a private --probes-file <path> (or explicit --allow-public-probes for dev tests)";
    if (args.json) {
      console.log(serializeJson({ ok: false, code: "INVALID_ARGS", error: msg }));
    } else {
      console.error(`Error: ${msg}`);
    }
    process.exit(1);
  }

  const verifier = createAssayAip3Verifier();

  try {
    if (targets) {
      type BatchEntryResult =
        | ({ name?: string; url: string; model: string; ok: true } & Aip3AuditResult)
        | { name?: string; url: string; model?: string; ok: false; error: string };
      const results: BatchEntryResult[] = [];
      let activeCache = loadedCache;

      for (const target of targets) {
        const targetModel = target.model ?? args.model!;
        try {
          const audit = await verifier.runAudit({
            modelId: targetModel,
            sellerEndpoint: target.url,
            providerEns: target.ens ?? args.ens,
            apiKey: target.apiKey,
            headers: target.headers,
            maxTokens: args.maxTokens,
            referenceEndpoint: activeCache ? undefined : args.referenceUrl,
            referenceModelId: args.referenceModel,
            referenceApiKey: args.referenceApiKey,
            referenceMode: args.referenceMode,
            referenceCache: activeCache,
            calibrateReference: args.calibrateReference,
            probeProfile: effectiveProfile,
            probes: customProbes,
            concurrency: args.concurrency,
            timeoutMs: args.timeoutMs,
            signingPrivateKeyPem,
            eip712PrivateKey: resolvedEip712Key,
            eip712ChainId: args.eip712ChainId,
            eip712VerifyingContract: args.eip712Contract,
            hcsTopicId: args.hcsTopicId,
            hcsSequence: args.hcsSequence,
          });
          if (!activeCache && audit.referenceCache) {
            activeCache = audit.referenceCache;
            if (args.saveReferencePath) {
              writeJsonFile(args.saveReferencePath, activeCache);
            }
          }
          results.push({
            name: target.name,
            url: target.url,
            model: targetModel,
            ok: true,
            ...audit,
          });
        } catch (targetErr) {
          results.push({
            name: target.name,
            url: target.url,
            model: targetModel,
            ok: false,
            error: targetErr instanceof Error ? targetErr.message : String(targetErr),
          });
        }
      }

      const succeededCount = results.filter((r) => r.ok).length;
      const failedCount = results.length - succeededCount;
      const payload = {
        ok: failedCount === 0,
        modelId: args.model ?? (targets.map((t) => t.model).find(Boolean) ?? null),
        referenceUsed: args.referenceCachePath ?? args.referenceUrl ?? null,
        succeeded: succeededCount,
        failed: failedCount,
        results,
      };
      if (args.outPath) {
        writeJsonFile(args.outPath, payload);
      }
      if (args.json) {
        console.log(serializeJson(payload));
      } else {
        console.log(
          `=== ASSAY BATCH AUDIT (${succeededCount}/${results.length} SUCCEEDED, ${failedCount} FAILED) ===`,
        );
        for (const r of results) {
          if (!r.ok) {
            console.log(`- ${r.name ?? r.url}: ERROR | ${r.error}`);
            continue;
          }
          const agr =
            typeof r.diagnostics.referenceAgreementRate === "number"
              ? `${(r.diagnostics.referenceAgreementRate * 100).toFixed(1)}%`
              : "n/a";
          const cs = r.diagnostics.contrastStats;
          const pSuffix = cs
            ? ` | p=${cs.binomialPValue < 0.0001 ? cs.binomialPValue.toExponential(2) : cs.binomialPValue.toFixed(4)}`
            : "";
          const bloatSuffix = r.diagnostics.promptBloat?.detected ? " | PROMPT_BLOAT" : "";
          const peerSuffix =
            r.diagnostics.observedPeerIds && r.diagnostics.observedPeerIds.length > 0
              ? ` | peers=${r.diagnostics.observedPeerIds.join(",")}`
              : "";
          console.log(
            `- ${r.name ?? r.url}: ${r.verdict} / ${r.scorecard.verdict} | modelId=${r.diagnostics.modelIdStatus} | agree=${agr}${pSuffix}${bloatSuffix} | reason=${r.diagnostics.reasoningParity ?? "n/a"}${peerSuffix}`,
          );
        }
      }

      if (args.failOnDiff) {
        const hasDiff = results.some((r) => r.ok && r.verdict === "DIFF");
        const hasUndet = results.some((r) => r.ok && r.verdict === "UNDETERMINED");
        process.exit(failedCount > 0 ? 1 : hasDiff ? 2 : hasUndet ? 3 : 0);
      }
      process.exit(succeededCount === 0 ? 1 : 0);
    }

    const result = await verifier.runAudit({
      modelId: args.model!,
      sellerEndpoint: args.url!,
      providerEns: args.ens,
      apiKey: args.apiKey,
      headers: args.headers,
      maxTokens: args.maxTokens,
      referenceEndpoint: loadedCache ? undefined : args.referenceUrl,
      referenceModelId: args.referenceModel,
      referenceApiKey: args.referenceApiKey,
      referenceMode: args.referenceMode,
      referenceCache: loadedCache,
      calibrateReference: args.calibrateReference,
      probeProfile: effectiveProfile,
      probes: customProbes,
      concurrency: args.concurrency,
      timeoutMs: args.timeoutMs,
      signingPrivateKeyPem,
      eip712PrivateKey: resolvedEip712Key,
      eip712ChainId: args.eip712ChainId,
      eip712VerifyingContract: args.eip712Contract,
      hcsTopicId: args.hcsTopicId,
      hcsSequence: args.hcsSequence,
    });

    const zdrPreflight = args.zdrPreflight
      ? await runZdrResellerPreflight({
          endpointUrl: args.url!,
          modelId: args.model!,
          claimedProvider: args.claimedProvider,
          claimedEngine: args.claimedEngine,
          apiKey: args.apiKey,
          headers: args.headers,
          allowPrivateNetwork: true,
          timeoutMs: args.timeoutMs,
        })
      : undefined;

    if (args.saveReferencePath && result.referenceCache) {
      writeJsonFile(args.saveReferencePath, result.referenceCache);
    }
    const jsonOutput = {
      ok: true,
      ...result,
      ...(zdrPreflight ? { zdrPreflight } : {}),
    };
    if (args.outPath) {
      writeJsonFile(args.outPath, jsonOutput);
    }
    if (args.json) {
      console.log(serializeJson(jsonOutput));
    } else {
      printHumanAudit(args.url!, args.model!, result, args.referenceUrl);
      if (zdrPreflight) {
        const a = zdrPreflight.assessment;
        console.log(
          `ZDR Preflight:      ${a.verdict} (risk=${a.zdrSubprocessorRisk}, leak=${a.errorLeakStatus}, engine=${a.inferredEngine})`,
        );
      }
    }
    const baseExit = exitCodeForVerdict(result.verdict, args.failOnDiff);
    if (
      args.failOnDiff &&
      baseExit === 0 &&
      zdrPreflight?.assessment.zdrSubprocessorRisk === "HIGH"
    ) {
      process.exit(2);
    }
    process.exit(baseExit);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const msg =
      args.zdrPreflight && !args.unsafeDebugLogs
        ? (() => {
            const red = redactErrorForZdr({ httpStatus: 0, rawBody: rawMsg });
            return `RedactedError(type=${red.errorType}, len=${red.length}, sha256=${red.sha256})`;
          })()
        : rawMsg;
    if (args.json) {
      console.log(serializeJson({ ok: false, code: "PROBE_ERROR", error: msg }));
    } else {
      console.error(`Probe failed: ${msg}`);
    }
    process.exit(1);
  }
}

async function main(): Promise<void> {
  const raw = process.argv.slice(2);
  if (raw[0] === "verify") {
    await runVerifySubcommand(raw.slice(1));
    return;
  }
  if (raw[0] === "keygen") {
    await runKeygenSubcommand(raw.slice(1));
    return;
  }
  const probeArgv = raw[0] === "probe" ? raw.slice(1) : raw;
  await runProbeCommand(probeArgv);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  if (process.argv.includes("--json")) {
    console.log(serializeJson({ ok: false, code: "PROBE_ERROR", error: message }));
  } else {
    console.error(`Probe failed: ${message}`);
  }
  process.exit(1);
});
