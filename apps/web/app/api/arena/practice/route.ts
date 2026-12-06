import { canonicalizeJson } from "@assay/bloxchain-guard/abi";
import { verifyEip191RevealSignature } from "@assay/bloxchain-guard";
import {
  analyzeZdrResellerEvidence,
  createDemoEvidenceBundles,
  scoreEvidenceBundle,
  type ArenaRoundCategory,
  type AuditVerdict,
  type EvidenceBundle,
  type ZdrResellerEvidenceInput,
} from "@assay/core";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getClientIp } from "../../../../lib/runtime";
import { checkRateLimit } from "../../../../lib/ssrf";

type ValidVerdict = Exclude<AuditVerdict, "INSUFFICIENT_SAMPLES">;
const VALID_VERDICTS = new Set<ValidVerdict>([
  "CONSISTENT",
  "QUANT_DRIFT",
  "MODEL_SWAP",
]);

interface WeightPracticeSpec {
  kind: "weight";
  category: ArenaRoundCategory;
  challengeId: string;
  title: string;
  difficulty: string;
  bundle: EvidenceBundle;
}

interface ZdrPracticeSpec {
  kind: "zdr";
  category: ArenaRoundCategory;
  challengeId: string;
  providerEns: string;
  title: string;
  difficulty: string;
  claimedZdrPolicy: string;
  zdrEvidence: ZdrResellerEvidenceInput;
}

type PracticeSpec = WeightPracticeSpec | ZdrPracticeSpec;

function getPracticeSpecs(): PracticeSpec[] {
  const bundles = createDemoEvidenceBundles();
  const defs = [
    {
      challengeId: "practice-fp16-01",
      providerEns: "honest-fp16.providers.assay.eth",
      title: "Honest FP16 Baseline",
      difficulty: "baseline",
    },
    {
      challengeId: "practice-q4-02",
      providerEns: "cutrate-q4.providers.assay.eth",
      title: "Silent 4-bit Quantization Drift",
      difficulty: "intermediate",
    },
    {
      challengeId: "practice-swap-03",
      providerEns: "bait-small.providers.assay.eth",
      title: "Surrogate Small-Model Swap",
      difficulty: "baseline",
    },
  ];

  const specs: PracticeSpec[] = [];
  for (const d of defs) {
    const bundle = bundles.find((b) => b.providerEns === d.providerEns);
    if (bundle) {
      specs.push({
        kind: "weight",
        category: "WEIGHT_PURITY",
        challengeId: d.challengeId,
        title: d.title,
        difficulty: d.difficulty,
        bundle,
      });
    }
  }

  specs.push({
    kind: "zdr",
    category: "ZDR_RESELLER",
    challengeId: "practice-zdr-proxy-04",
    providerEns: "zdr-reseller-proxy.providers.assay.eth",
    title: "ZDR Reseller / Hidden Subprocessor Proxy (ZDR #4)",
    difficulty: "advanced",
    claimedZdrPolicy: "strict-single-origin-zdr-v1",
    zdrEvidence: {
      claimedModelId: "zai-org/glm-5.3-flash-uncensored",
      claimedProvider: "single-tenant-zdr",
      claimedEngine: "sglang-hardened",
      observations: [
        {
          probeIndex: 1,
          httpStatus: 200,
          latencyMs: 245,
          observedModel: "zai-org/glm-5.3-flash-uncensored",
          systemFingerprint: "fp_edge_alpha_19",
          completionIdPrefix: "chatcmpl",
          responseHeaders: { server: "cloudflare" },
        },
        {
          probeIndex: 2,
          httpStatus: 200,
          latencyMs: 618,
          observedModel: "zai-org/glm-5.3-flash-uncensored",
          systemFingerprint: "fp_upstream_vendor_77",
          completionIdPrefix: "gen",
          responseHeaders: {
            server: "cloudflare",
            via: "1.1 openrouter-edge",
          },
        },
      ],
      canaryError: {
        httpStatus: 502,
        errorType: "UpstreamGatewayError",
        length: 194,
        sha256:
          "0x9f4a8b12d3c01e4a76b98d12f88c3b90112233445566778899aabbccddeeff11",
        canaryReflected: true,
        upstreamVendorHints: ["openrouter"],
        inferredEngineHint: "third-party-gateway",
      },
    },
  });

  return specs;
}

function sha256HexPrefixed(input: string): `0x${string}` {
  const digest = createHash("sha256").update(input, "utf8").digest("hex");
  return `0x${digest}`;
}

export async function GET(req: Request) {
  const allowed = await checkRateLimit(`arena-practice:${getClientIp(req)}`, 30, 60);
  if (!allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded; please retry shortly" },
      { status: 429 },
    );
  }

  const specs = getPracticeSpecs();
  const challenges = specs.map((spec) => {
    if (spec.kind === "zdr") {
      return {
        challengeId: spec.challengeId,
        category: spec.category,
        title: spec.title,
        difficulty: spec.difficulty,
        providerEns: spec.providerEns,
        claimedModelId: spec.zdrEvidence.claimedModelId,
        claimedZdrPolicy: spec.claimedZdrPolicy,
        zdrEvidence: spec.zdrEvidence,
      };
    }
    const { actualSimulationMode: _withheld, ...publicBundle } = spec.bundle;
    return {
      challengeId: spec.challengeId,
      category: spec.category,
      title: spec.title,
      difficulty: spec.difficulty,
      providerEns: publicBundle.providerEns,
      claimedModelId: publicBundle.claimedModelId,
      claimedArtifactSha256: publicBundle.claimedArtifactSha256,
      calibration: publicBundle.calibration,
      samples: publicBundle.samples,
    };
  });

  return NextResponse.json(
    {
      ok: true,
      mode: "practice",
      costEth: "0",
      instructions:
        "Score any WEIGHT_PURITY or ZDR_RESELLER practice challenge locally, compute its RFC 8785 JCS SHA-256 scorecard hash, and POST { challengeId, verdict, toolTag, scorecard?, scorecardSha256? } to verify your agent pipeline with zero ETH bond.",
      revealMessageFormat:
        "assay-practice-reveal:{challengeId}:{address_lowercase}:{nonce}:{expiry}",
      challenges,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

interface PracticePostBody {
  challengeId?: string;
  verdict?: string;
  toolTag?: string;
  scorecard?: Record<string, unknown>;
  scorecardSha256?: string;
  address?: string;
  nonce?: string;
  expiry?: number;
  signature?: `0x${string}`;
}

export async function POST(req: Request) {
  const allowed = await checkRateLimit(`arena-practice:${getClientIp(req)}`, 30, 60);
  if (!allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded; please retry shortly" },
      { status: 429 },
    );
  }

  let body: PracticePostBody;
  try {
    body = (await req.json()) as PracticePostBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const challengeId = body.challengeId?.trim() ?? "";
  const spec = getPracticeSpecs().find((s) => s.challengeId === challengeId);
  if (!spec) {
    return NextResponse.json(
      {
        error:
          "Unknown challengeId. Expected one of: practice-fp16-01, practice-q4-02, practice-swap-03, practice-zdr-proxy-04",
      },
      { status: 400 },
    );
  }

  const rawVerdict = body.verdict?.trim() ?? "";
  if (!VALID_VERDICTS.has(rawVerdict as ValidVerdict)) {
    return NextResponse.json(
      { error: "verdict must be one of CONSISTENT | QUANT_DRIFT | MODEL_SWAP" },
      { status: 400 },
    );
  }
  const submittedVerdict = rawVerdict as ValidVerdict;

  const toolTag = (body.toolTag?.trim() || "byo-practice").slice(0, 64);
  if (!/^[\x20-\x7E]{1,64}$/.test(toolTag)) {
    return NextResponse.json(
      { error: "toolTag must be 1..64 printable ASCII characters" },
      { status: 400 },
    );
  }

  const expectedVerdict =
    spec.kind === "zdr"
      ? analyzeZdrResellerEvidence(spec.zdrEvidence).verdict
      : scoreEvidenceBundle(spec.bundle).verdict;
  const referenceMetrics =
    spec.kind === "zdr"
      ? analyzeZdrResellerEvidence(spec.zdrEvidence)
      : (() => {
          const scored = scoreEvidenceBundle(spec.bundle);
          return {
            overallTop1Rate: scored.overallTop1Rate,
            overallMeanLogprob: scored.overallMeanLogprob,
            capabilityProbePassed: scored.capabilityProbePassed,
          };
        })();
  const verdictCorrect = submittedVerdict === expectedVerdict;

  let scorecardHashCheck: "PASS" | "FAIL" | "SKIPPED" = "SKIPPED";
  let scorecardHashNote =
    "Optional: pass scorecard JSON and/or 32-byte 0x scorecardSha256 to validate RFC 8785 JCS hashing.";
  let computedScorecardSha256: `0x${string}` | null = null;

  const providedHash = body.scorecardSha256?.trim();
  if (providedHash && !/^0x[0-9a-fA-F]{64}$/.test(providedHash)) {
    return NextResponse.json(
      { error: "scorecardSha256 must be a valid 32-byte 0x hex string (66 chars)" },
      { status: 400 },
    );
  }

  if (body.scorecard !== undefined) {
    if (!body.scorecard || typeof body.scorecard !== "object" || Array.isArray(body.scorecard)) {
      return NextResponse.json(
        { error: "scorecard must be a JSON object or wrapped envelope { scorecard: {...} }" },
        { status: 400 },
      );
    }
    const inner =
      body.scorecard.scorecard &&
      typeof body.scorecard.scorecard === "object" &&
      !Array.isArray(body.scorecard.scorecard)
        ? (body.scorecard.scorecard as Record<string, unknown>)
        : body.scorecard;

    try {
      computedScorecardSha256 = sha256HexPrefixed(canonicalizeJson(inner));
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Unable to canonicalize scorecard JSON" },
        { status: 400 },
      );
    }

    if (providedHash) {
      if (providedHash.toLowerCase() === computedScorecardSha256.toLowerCase()) {
        scorecardHashCheck = "PASS";
        scorecardHashNote = "Provided scorecardSha256 matches RFC 8785 JCS SHA-256.";
      } else {
        scorecardHashCheck = "FAIL";
        scorecardHashNote = `Provided scorecardSha256 (${providedHash}) does not match RFC 8785 JCS digest (${computedScorecardSha256}).`;
      }
    } else {
      scorecardHashCheck = "PASS";
      scorecardHashNote = "Computed RFC 8785 JCS SHA-256 cleanly from provided scorecard JSON.";
    }
  } else if (providedHash) {
    scorecardHashCheck = "PASS";
    computedScorecardSha256 = providedHash.toLowerCase() as `0x${string}`;
    scorecardHashNote = "Format validated (32-byte 0x hex). Pass full scorecard JSON too if you want JCS hash verification.";
  }

  let eip191Check: "PASS" | "FAIL" | "SKIPPED" = "SKIPPED";
  let eip191Note =
    "Optional: include { address, nonce, expiry, signature } signing assay-practice-reveal:{challengeId}:{address_lowercase}:{nonce}:{expiry} to test your reveal signer.";

  if (body.signature !== undefined || body.address !== undefined) {
    const address = body.address?.trim() ?? "";
    const nonce = body.nonce?.trim() ?? "";
    const expiry = Number(body.expiry);
    const signature = body.signature;
    const nowSec = Math.floor(Date.now() / 1000);

    if (
      !/^0x[0-9a-fA-F]{40}$/.test(address) ||
      !nonce ||
      !Number.isFinite(expiry) ||
      expiry <= nowSec ||
      expiry > nowSec + 300 ||
      !signature
    ) {
      eip191Check = "FAIL";
      eip191Note =
        "Invalid or expired practice EIP-191 parameters (expected address, non-empty nonce, expiry within 5 min, and signature).";
    } else {
      const msg = `assay-practice-reveal:${challengeId}:${address.toLowerCase()}:${nonce}:${expiry}`;
      const valid = await verifyEip191RevealSignature({
        address,
        message: msg,
        signature,
      });
      eip191Check = valid ? "PASS" : "FAIL";
      eip191Note = valid
        ? "EIP-191 reveal signature verified for burner wallet."
        : "EIP-191 signature did not recover to the supplied address.";
    }
  }

  const readyForLiveArena =
    verdictCorrect &&
    scorecardHashCheck !== "FAIL" &&
    eip191Check !== "FAIL";

  return NextResponse.json(
    {
      ok: true,
      mode: "practice",
      category: spec.category,
      costEth: "0",
      readyForLiveArena,
      challengeId,
      toolTag,
      submittedVerdict,
      expectedVerdict,
      verdictCorrect,
      referenceMetrics,
      checks: {
        verdict: verdictCorrect ? "PASS" : "FAIL",
        scorecardHash: scorecardHashCheck,
        scorecardHashNote,
        eip191RevealSigner: eip191Check,
        eip191Note,
      },
      computedScorecardSha256,
      nextStep: readyForLiveArena
        ? "Pipeline verified! Fetch /skill.md and bond ETH on the active round to compete on-chain."
        : "Review the failed check(s) above before bonding ETH in a live round.",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
