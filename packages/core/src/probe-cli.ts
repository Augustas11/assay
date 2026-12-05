import { createAssayAip3Verifier } from "./antseed-aip3.js";

interface CliArgs {
  url?: string;
  model?: string;
  ens: string;
  apiKey?: string;
  referenceUrl?: string;
  referenceModel?: string;
  referenceApiKey?: string;
  referenceMode: "auto" | "differential" | "prefill";
  calibrateReference: boolean;
  concurrency: number;
  timeoutMs: number;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const envRefMode = process.env.ASSAY_REFERENCE_MODE;
  const args: CliArgs = {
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
    calibrateReference: true,
    concurrency: 1,
    timeoutMs: 30_000,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--help" || flag === "-h") {
      args.help = true;
    } else if (flag === "--json") {
      args.json = true;
    } else if (flag === "--no-calibrate") {
      args.calibrateReference = false;
    } else if (flag === "--url" && argv[i + 1]) {
      args.url = argv[++i];
    } else if (flag === "--model" && argv[i + 1]) {
      args.model = argv[++i];
    } else if (flag === "--ens" && argv[i + 1]) {
      args.ens = argv[++i];
    } else if (flag === "--api-key" && argv[i + 1]) {
      args.apiKey = argv[++i];
    } else if (flag === "--reference-url" && argv[i + 1]) {
      args.referenceUrl = argv[++i];
    } else if (flag === "--reference-model" && argv[i + 1]) {
      args.referenceModel = argv[++i];
    } else if (flag === "--reference-api-key" && argv[i + 1]) {
      args.referenceApiKey = argv[++i];
    } else if (flag === "--reference-mode" && argv[i + 1]) {
      const val = argv[++i];
      if (val === "auto" || val === "differential" || val === "prefill") {
        args.referenceMode = val;
      }
    } else if (flag === "--concurrency" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed >= 1) {
        args.concurrency = Math.floor(parsed);
      }
    } else if (flag === "--timeout-ms" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) {
        args.timeoutMs = parsed;
      }
    }
  }
  return args;
}

function printUsage(): void {
  console.log(
    [
      "Usage: pnpm run probe -- --url <seller-url> --model <claimed-model> [options]",
      "",
      "Options:",
      "  --url <url>                   Target OpenAI-compatible base or /v1/chat/completions URL (or ASSAY_TARGET_URL)",
      "  --model <id>                  Claimed model artifact ID (or ASSAY_TARGET_MODEL)",
      "  --reference-url <url>         Trusted reference endpoint for prefill logprobs or differential agreement (or ASSAY_REFERENCE_URL)",
      "  --reference-model <id>        Model ID on reference endpoint if different (or ASSAY_REFERENCE_MODEL)",
      "  --reference-api-key <key>     Optional Bearer API key for reference endpoint (or ASSAY_REFERENCE_API_KEY)",
      "  --reference-mode <mode>       auto | differential | prefill (default: auto)",
      "  --no-calibrate                Skip second reference pass in differential mode (use static 80%/45% cutoffs)",
      "  --concurrency <n>             Max concurrent probe requests per endpoint (default: 1)",
      "  --ens <name>                  Provider ENS identifier (default: live-seller.providers.assay.eth)",
      "  --api-key <key>               Optional Bearer API key for target seller (or ASSAY_TARGET_API_KEY)",
      "  --timeout-ms <ms>             Per-probe timeout in milliseconds (default: 30000)",
      "  --json                        Emit raw JSON output",
      "  -h, --help                    Show this help message",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  if (!args.url || !args.model) {
    console.error("Error: both --url and --model are required.");
    printUsage();
    process.exit(1);
  }

  const verifier = createAssayAip3Verifier();
  const result = await verifier.runAudit({
    modelId: args.model,
    sellerEndpoint: args.url,
    providerEns: args.ens,
    apiKey: args.apiKey,
    referenceEndpoint: args.referenceUrl,
    referenceModelId: args.referenceModel,
    referenceApiKey: args.referenceApiKey,
    referenceMode: args.referenceMode,
    calibrateReference: args.calibrateReference,
    concurrency: args.concurrency,
    timeoutMs: args.timeoutMs,
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const d = result.diagnostics;
  console.log("=== ASSAY LIVE ENDPOINT VERIFIER ===");
  console.log(`Target:             ${args.url}`);
  if (args.referenceUrl) {
    console.log(`Reference:          ${args.referenceUrl}`);
  }
  console.log(`Claimed Model:      ${args.model}`);
  console.log(
    `Observed Model(s):  ${d.observedModels.length > 0 ? d.observedModels.join(", ") : "<omitted>"} (${d.modelIdStatus})`,
  );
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
  console.log(`Capability Check:   ${result.scorecard.capabilityProbePassed ? "PASS" : "FAIL"} (${result.comparison.kbfVerdict})`);
  console.log(`Assay Purity Call:  ${result.scorecard.verdict}`);
  console.log(`AIP-3 Verdict:      ${result.verdict}`);
  console.log(`Summary:            ${result.comparison.explanation}`);
  if (d.verificationMode === "REFERENCE_PREFILL") {
    console.log(
      `Prefill Metrics:    top1=${(result.scorecard.overallTop1Rate * 100).toFixed(1)}% | mean_logprob=${result.scorecard.overallMeanLogprob.toFixed(4)}`,
    );
  }
  if (d.findings.length > 0) {
    console.log("Findings:");
    for (const finding of d.findings) {
      console.log(`  - ${finding}`);
    }
  }
  console.log(`Scorecard SHA-256:  ${result.scorecardSha256}`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Probe failed: ${message}`);
  process.exit(1);
});
