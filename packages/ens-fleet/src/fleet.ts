import { ensNameToNode, type SignedScorecardEnvelope } from "@assay/core";
import { encodeFunctionData, parseAbi } from "viem";
import { ENSV2_SEPOLIA_ADDRESSES } from "./addresses.js";

export const ENSV2_RESOLVER_ABI = parseAbi([
  "function setText(bytes32 node, string key, string value) external",
  "function text(bytes32 node, string key) external view returns (string)",
  "function grantRoles(uint256 resource, uint256 roleBitmap, address account) external",
]);

// ENSv2 EAC permission bitmask scoped strictly to text-record updates (no parent transfer rights)
export const ENSV2_ROLE_SET_TEXT = 1n << 4n;

export interface EnsFleetNode {
  ensName: string;
  nodeHash: `0x${string}`;
  role: "auditor" | "provider";
  ensip25Key: string;
  ensip25Value: string;
  textRecords: Record<string, string>;
  lastUpdatedAt: number;
}

export function buildEnsip25Key(
  registryAddress: `0x${string}`,
  agentId: number | string,
): string {
  return `agent-registration[${registryAddress.toLowerCase()}][${agentId}]`;
}

export function buildSetTextCalldata(
  ensName: string,
  key: string,
  value: string,
): `0x${string}` {
  return encodeFunctionData({
    abi: ENSV2_RESOLVER_ABI,
    functionName: "setText",
    args: [ensNameToNode(ensName), key, value],
  });
}

export function createInitialEnsFleet(options: {
  agentRegistryAddress?: `0x${string}`;
  escrowGuardAddress?: `0x${string}`;
  auditorEvmAddress?: `0x${string}`;
  ed25519PubkeyFingerprint?: string;
  hcsScorecardTopic?: string;
} = {}): Record<string, EnsFleetNode> {
  const registry =
    options.agentRegistryAddress ?? "0x000000000000000000000000000000000000a111";
  const escrow =
    options.escrowGuardAddress ?? "0x000000000000000000000000000000000000a55a";
  const auditorAddr =
    options.auditorEvmAddress ?? "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
  const hcsTopic = options.hcsScorecardTopic ?? "0.0.5004021";
  const pubFp = options.ed25519PubkeyFingerprint ?? "ed25519:assay-shopper-1";

  const nodes: EnsFleetNode[] = [
    {
      ensName: "shopper-1.auditors.assay.eth",
      nodeHash: ensNameToNode("shopper-1.auditors.assay.eth"),
      role: "auditor",
      ensip25Key: buildEnsip25Key(registry, 1),
      ensip25Value: "eip155:11155111:1",
      lastUpdatedAt: 1_796_450_000,
      textRecords: {
        [buildEnsip25Key(registry, 1)]: "eip155:11155111:1",
        "agent-endpoint[x402]": "http://localhost:4100/v1/scorecards",
        "agent-endpoint[mcp]": "http://localhost:4100/mcp",
        "assay.ed25519.pubkey": pubFp,
        "assay.evm.signer": auditorAddr,
        "assay.hedera.topic": hcsTopic,
        "assay.ensv2.resolver": ENSV2_SEPOLIA_ADDRESSES.PermissionedResolverImpl,
        "assay.eac.role": "ROLE_SET_TEXT_ONLY",
      },
    },
    {
      ensName: "honest-fp16.providers.assay.eth",
      nodeHash: ensNameToNode("honest-fp16.providers.assay.eth"),
      role: "provider",
      ensip25Key: buildEnsip25Key(registry, 2),
      ensip25Value: "eip155:11155111:2",
      lastUpdatedAt: 1_796_450_000,
      textRecords: {
        [buildEnsip25Key(registry, 2)]: "eip155:11155111:2",
        "agent-endpoint[openai-x402]": "http://localhost:4101/v1/chat/completions",
        "assay.hedera.account": "0.0.5004101",
        "assay.claimed.model": "Qwen/Qwen2.5-1.5B-Instruct",
        "assay.claimed.artifact_sha256":
          "0x4b9e6c1a2d3f4a5b6c7d8e9f00112233445566778899aabbccddeeff00112233",
        "assay.bloxchain.escrow": escrow,
        "assay.latest.verdict": "UNVERIFIED",
        "assay.latest.hcs_seq": "0",
        "assay.latest.scorecard_sha256": "0x0",
      },
    },
    {
      ensName: "cutrate-q4.providers.assay.eth",
      nodeHash: ensNameToNode("cutrate-q4.providers.assay.eth"),
      role: "provider",
      ensip25Key: buildEnsip25Key(registry, 3),
      ensip25Value: "eip155:11155111:3",
      lastUpdatedAt: 1_796_450_000,
      textRecords: {
        [buildEnsip25Key(registry, 3)]: "eip155:11155111:3",
        "agent-endpoint[openai-x402]": "http://localhost:4102/v1/chat/completions",
        "assay.hedera.account": "0.0.5004102",
        "assay.claimed.model": "Qwen/Qwen2.5-1.5B-Instruct",
        "assay.claimed.artifact_sha256":
          "0x4b9e6c1a2d3f4a5b6c7d8e9f00112233445566778899aabbccddeeff00112233",
        "assay.bloxchain.escrow": escrow,
        "assay.latest.verdict": "UNVERIFIED",
        "assay.latest.hcs_seq": "0",
        "assay.latest.scorecard_sha256": "0x0",
      },
    },
    {
      ensName: "bait-small.providers.assay.eth",
      nodeHash: ensNameToNode("bait-small.providers.assay.eth"),
      role: "provider",
      ensip25Key: buildEnsip25Key(registry, 4),
      ensip25Value: "eip155:11155111:4",
      lastUpdatedAt: 1_796_450_000,
      textRecords: {
        [buildEnsip25Key(registry, 4)]: "eip155:11155111:4",
        "agent-endpoint[openai-x402]": "http://localhost:4103/v1/chat/completions",
        "assay.hedera.account": "0.0.5004103",
        "assay.claimed.model": "Qwen/Qwen2.5-1.5B-Instruct",
        "assay.claimed.artifact_sha256":
          "0x4b9e6c1a2d3f4a5b6c7d8e9f00112233445566778899aabbccddeeff00112233",
        "assay.bloxchain.escrow": escrow,
        "assay.latest.verdict": "UNVERIFIED",
        "assay.latest.hcs_seq": "0",
        "assay.latest.scorecard_sha256": "0x0",
      },
    },
  ];

  const out: Record<string, EnsFleetNode> = {};
  for (const n of nodes) out[n.ensName] = n;
  return out;
}

export interface ApplyEnsScorecardOptions {
  zdrErrorLeakStatus?: "PASS" | "LEAKS_INPUT" | "UPSTREAM_EXPOSED" | "UNKNOWN";
  zdrAuditRef?: string;
  engineFingerprint?: string;
}

export function applyScorecardToEnsNode(
  node: EnsFleetNode,
  envelope: SignedScorecardEnvelope,
  options?: ApplyEnsScorecardOptions,
): { updated: EnsFleetNode; setTextCalldatas: `0x${string}`[] } {
  const sc = envelope.scorecard;
  const purityTier =
    sc.verdict === "CONSISTENT" ? "VERIFIED_FP16" : sc.verdict;
  const setTextCalldatas = [
    buildSetTextCalldata(node.ensName, "assay.latest.verdict", sc.verdict),
    buildSetTextCalldata(
      node.ensName,
      "assay.latest.hcs_seq",
      String(sc.hcsSequence),
    ),
    buildSetTextCalldata(
      node.ensName,
      "assay.latest.scorecard_sha256",
      envelope.scorecardSha256,
    ),
  ];

  const extraRecords: Record<string, string> = {
    "assay.purity.tier": purityTier,
  };
  if (options) {
    setTextCalldatas.push(
      buildSetTextCalldata(node.ensName, "assay.purity.tier", purityTier),
    );
    if (options.zdrErrorLeakStatus) {
      extraRecords["assay.zdr.error_leak_check"] = options.zdrErrorLeakStatus;
      setTextCalldatas.push(
        buildSetTextCalldata(
          node.ensName,
          "assay.zdr.error_leak_check",
          options.zdrErrorLeakStatus,
        ),
      );
    }
    if (options.zdrAuditRef) {
      extraRecords["assay.zdr.audit_ref"] = options.zdrAuditRef;
      setTextCalldatas.push(
        buildSetTextCalldata(
          node.ensName,
          "assay.zdr.audit_ref",
          options.zdrAuditRef,
        ),
      );
    }
    if (options.engineFingerprint) {
      extraRecords["assay.engine.fingerprint"] = options.engineFingerprint;
      setTextCalldatas.push(
        buildSetTextCalldata(
          node.ensName,
          "assay.engine.fingerprint",
          options.engineFingerprint,
        ),
      );
    }
  }

  const updated: EnsFleetNode = {
    ...node,
    lastUpdatedAt: sc.windowEnd,
    textRecords: {
      ...node.textRecords,
      "assay.latest.verdict": sc.verdict,
      "assay.latest.hcs_seq": String(sc.hcsSequence),
      "assay.latest.scorecard_sha256": envelope.scorecardSha256,
      "assay.latest.top1_rate": sc.overallTop1Rate.toFixed(4),
      "assay.latest.mean_logprob": sc.overallMeanLogprob.toFixed(4),
      ...extraRecords,
    },
  };

  return { updated, setTextCalldatas };
}
