import canonicalizeLib from "canonicalize";
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import {
  encodePacked,
  keccak256,
  recoverTypedDataAddress,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { AssayEip712Attestation, AssayScorecard, AuditVerdict } from "./types.js";

const canonicalizeFn = canonicalizeLib as unknown as (input: unknown) => string | undefined;

export function canonicalizeJson(input: unknown): string {
  const result = canonicalizeFn(input);
  if (typeof result !== "string") {
    throw new Error("Failed to JCS-canonicalize payload");
  }
  return result;
}

export function sha256Hex(input: string | Uint8Array): `0x${string}` {
  const digest = createHash("sha256").update(input).digest("hex");
  return `0x${digest}`;
}

export function generateEd25519Keypair(): {
  publicKeyPem: string;
  privateKeyPem: string;
} {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

/** Derive SPKI public key PEM from a PKCS#8 Ed25519 private key PEM. */
export function deriveEd25519PublicKeyPem(privateKeyPem: string): string {
  return createPublicKey(privateKeyPem)
    .export({ type: "spki", format: "pem" })
    .toString();
}

export function signScorecardEd25519(
  scorecard: AssayScorecard,
  privateKeyPem: string,
): { scorecardSha256: `0x${string}`; signatureHex: string } {
  const jcs = canonicalizeJson(scorecard);
  const scorecardSha256 = sha256Hex(jcs);
  const sig = sign(null, Buffer.from(jcs, "utf8"), privateKeyPem);
  return { scorecardSha256, signatureHex: sig.toString("hex") };
}

export function verifyScorecardEd25519(
  scorecard: AssayScorecard,
  signatureHex: string,
  publicKeyPem: string,
): boolean {
  if (!/^[0-9a-fA-F]{128}$/.test(signatureHex)) {
    return false;
  }
  try {
    const jcs = canonicalizeJson(scorecard);
    return verify(
      null,
      Buffer.from(jcs, "utf8"),
      publicKeyPem,
      Buffer.from(signatureHex, "hex"),
    );
  } catch {
    return false;
  }
}

export function verdictToCode(verdict: AuditVerdict): number {
  switch (verdict) {
    case "CONSISTENT":
      return 1;
    case "QUANT_DRIFT":
      return 2;
    case "MODEL_SWAP":
      return 3;
    default:
      return 0;
  }
}

export function ensNameToNode(name: string): `0x${string}` {
  const labels = name.toLowerCase().split(".").filter(Boolean);
  let node: Hex =
    "0x0000000000000000000000000000000000000000000000000000000000000000";
  for (let i = labels.length - 1; i >= 0; i--) {
    const labelHash = keccak256(encodePacked(["string"], [labels[i]]));
    node = keccak256(encodePacked(["bytes32", "bytes32"], [node, labelHash]));
  }
  return node;
}

export function getAssayEip712Domain(
  chainId = 11155111,
  verifyingContract: `0x${string}` = "0x000000000000000000000000000000000000a55a",
) {
  return {
    name: "AssayEscrowGuard",
    version: "1",
    chainId,
    verifyingContract,
  } as const;
}

export const ASSAY_ATTESTATION_TYPES = {
  AssayAttestation: [
    { name: "providerEnsNode", type: "bytes32" },
    { name: "modelIdHash", type: "bytes32" },
    { name: "artifactSha256", type: "bytes32" },
    { name: "top1RateBps", type: "uint16" },
    { name: "meanLogprobScaled", type: "int32" },
    { name: "verdict", type: "uint8" },
    { name: "hcsTopicId", type: "string" },
    { name: "hcsSeq", type: "uint64" },
    { name: "scorecardSha256", type: "bytes32" },
    { name: "windowEnd", type: "uint64" },
  ],
} as const;

export function buildEip712Attestation(
  scorecard: AssayScorecard,
  scorecardSha256: `0x${string}`,
): AssayEip712Attestation {
  return {
    providerEnsNode: ensNameToNode(scorecard.providerEns),
    modelIdHash: keccak256(encodePacked(["string"], [scorecard.claimedModelId])),
    artifactSha256: scorecard.artifactSha256.startsWith("0x")
      ? (scorecard.artifactSha256 as `0x${string}`)
      : (`0x${scorecard.artifactSha256}` as `0x${string}`),
    top1RateBps: Math.round(scorecard.overallTop1Rate * 10_000),
    meanLogprobScaled: Math.round(scorecard.overallMeanLogprob * 10_000),
    verdict: verdictToCode(scorecard.verdict),
    hcsTopicId: scorecard.hcsTopicId,
    hcsSeq: BigInt(scorecard.hcsSequence),
    scorecardSha256,
    windowEnd: BigInt(scorecard.windowEnd),
  };
}

export async function signScorecardEip712(
  attestation: AssayEip712Attestation,
  privateKey: `0x${string}`,
  chainId = 11155111,
  verifyingContract: `0x${string}` = "0x000000000000000000000000000000000000a55a",
): Promise<{ signature: `0x${string}`; signer: `0x${string}` }> {
  const account = privateKeyToAccount(privateKey);
  const signature = await account.signTypedData({
    domain: getAssayEip712Domain(chainId, verifyingContract),
    types: ASSAY_ATTESTATION_TYPES,
    primaryType: "AssayAttestation",
    message: attestation,
  });
  return { signature, signer: account.address };
}

export async function verifyScorecardEip712(
  attestation: AssayEip712Attestation,
  signature: `0x${string}`,
  expectedSigner: `0x${string}`,
  chainId = 11155111,
  verifyingContract: `0x${string}` = "0x000000000000000000000000000000000000a55a",
): Promise<boolean> {
  try {
    const recovered = await recoverTypedDataAddress({
      domain: getAssayEip712Domain(chainId, verifyingContract),
      types: ASSAY_ATTESTATION_TYPES,
      primaryType: "AssayAttestation",
      message: attestation,
      signature,
    });
    return recovered.toLowerCase() === expectedSigner.toLowerCase();
  } catch {
    return false;
  }
}
