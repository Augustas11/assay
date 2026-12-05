import { createAssayAip3Verifier } from "./antseed-aip3.js";

interface CliArgs {
  url?: string;
  model?: string;
  ens: string;
  apiKey?: string;
  timeoutMs: number;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    url: process.env.ASSAY_TARGET_URL,
    model: process.env.ASSAY_TARGET_MODEL,
    ens: "live-seller.providers.assay.eth",
    apiKey: process.env.ASSAY_TARGET_API_KEY,
    timeoutMs: 15_000,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--help" || flag === "-h") {
      args.help = true;
    } else if (flag === "--json") {
      args.json = true;
    } else if (flag === "--url" && argv[i + 1]) {
      args.url = argv[++i];
    } else if (flag === "--model" && argv[i + 1]) {
      args.model = argv[++i];
    } else if (flag === "--ens" && argv[i + 1]) {
      args.ens = argv[++i];
    } else if (flag === "--api-key" && argv[i + 1]) {
      args.apiKey = argv[++i];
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
      "  --url <url>          AntSeed or OpenAI-compatible base or /v1/chat/completions URL (or ASSAY_TARGET_URL)",
      "  --model <id>         Claimed model artifact ID (or ASSAY_TARGET_MODEL)",
      "  --ens <name>         Provider ENS identifier (default: live-seller.providers.assay.eth)",
      "  --api-key <key>      Optional Bearer API key (or ASSAY_TARGET_API_KEY)",
      "  --timeout-ms <ms>    Per-probe timeout in milliseconds (default: 15000)",
      "  --json               Emit raw JSON output",
      "  -h, --help           Show this help message",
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
    timeoutMs: args.timeoutMs,
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log("=== ASSAY LIVE ANTSEED / AIP-3 PROBE ===");
  console.log(`Target:            ${args.url}`);
  console.log(`Model:             ${args.model}`);
  console.log(`Latency:           ${result.latencyMs}ms`);
  console.log(`Logprobs Exposed:  ${result.logprobsSupported}`);
  console.log(`AntSeed KBF Check: ${result.comparison.kbfVerdict}`);
  console.log(`Assay Purity Call: ${result.scorecard.verdict}`);
  console.log(`AIP-3 Verdict:     ${result.verdict}`);
  console.log(`Divergence Note:   ${result.comparison.explanation}`);
  console.log(
    `Metrics:           top1=${(result.scorecard.overallTop1Rate * 100).toFixed(1)}% | mean_logprob=${result.scorecard.overallMeanLogprob.toFixed(4)}`,
  );
  console.log(`Scorecard SHA-256: ${result.scorecardSha256}`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Probe failed: ${message}`);
  process.exit(1);
});
