import { HederaAuditLedger } from "../packages/hedera-agent/dist/index.js";

function clean(val) {
  const s = (val ?? "").trim();
  if (!s || s.includes("YOUR_")) return undefined;
  return s;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const createTopics = args.has("--create-topics") && !args.has("--dry-run");
  const hederaNetwork =
    process.env.HEDERA_NETWORK === "hedera:mainnet"
      ? "hedera:mainnet"
      : "hedera:testnet";
  const chainId = Number(process.env.NEXT_PUBLIC_ASSAY_CHAIN_ID ?? 8453);

  const accountId = clean(process.env.HEDERA_ACCOUNT_ID);
  const privateKey = clean(process.env.HEDERA_PRIVATE_KEY);
  const arenaAddress = clean(process.env.NEXT_PUBLIC_ASSAY_ARENA_ADDRESS);
  const kvUrl = clean(process.env.KV_REST_API_URL);

  console.log("=== ASSAY MAINNET / LIVE BOOTSTRAP ===");
  console.log(`Target EVM Chain ID:   ${chainId} (8453 = Base Mainnet)`);
  console.log(`Hedera Network:        ${hederaNetwork}`);
  console.log(`Hedera Operator Set:   ${Boolean(accountId && privateKey)}`);
  console.log(`Arena Contract Set:    ${arenaAddress ?? "NOT SET"}`);
  console.log(`KV Persistence Set:    ${Boolean(kvUrl)}`);

  if (createTopics) {
    if (!accountId || !privateKey) {
      console.error("Error: set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY before --create-topics");
      process.exit(1);
    }
    const ledger = new HederaAuditLedger({
      network: hederaNetwork,
      simulate: false,
      accountId,
      privateKey,
      allowBootstrapTopics: true,
    });
    const topics = await ledger.ensureTopics();
    console.log(`Created/Resolved Scorecard Topic: ${topics.scorecardTopicId}`);
    console.log(`Created/Resolved PnL Topic:       ${topics.pnlTopicId}`);
  } else {
    console.log("Mode: dry-run (pass --create-topics with Hedera creds to provision live HCS topics)");
  }

  console.log("");
  console.log("Vercel Production Env Checklist (non-secret values & required keys):");
  console.log(`  NEXT_PUBLIC_ASSAY_CHAIN_ID=${chainId}`);
  console.log(`  NEXT_PUBLIC_ASSAY_ARENA_ADDRESS=${arenaAddress ?? "<deployed AssayArena address>"}`);
  console.log(`  ASSAY_SIMULATE_X402=0`);
  console.log(`  HEDERA_NETWORK=${hederaNetwork}`);
  console.log(`  HEDERA_ACCOUNT_ID=${accountId ?? "<your Hedera account ID>"}`);
  console.log("  HEDERA_PRIVATE_KEY=<set in Vercel secret env>");
  console.log(`  ASSAY_HCS_SCORECARD_TOPIC=${clean(process.env.ASSAY_HCS_SCORECARD_TOPIC) ?? "<created scorecard topic ID>"}`);
  console.log(`  ASSAY_HCS_PNL_TOPIC=${clean(process.env.ASSAY_HCS_PNL_TOPIC) ?? "<created PnL topic ID>"}`);
  console.log(`  KV_REST_API_URL=${kvUrl ?? "<optional Upstash/Vercel KV REST URL>"}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
