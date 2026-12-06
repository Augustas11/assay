import { describe, expect, it } from "vitest";
import { generateSignedDemoEnvelopes } from "@assay/core";
import {
  ENSV2_ROLE_SET_TEXT,
  ENSV2_SEPOLIA_ADDRESSES,
  applyScorecardToEnsNode,
  buildEnsip25Key,
  createInitialEnsFleet,
} from "../src/index.js";

describe("@assay/ens-fleet", () => {
  it("constructs ENSv2 Sepolia subnames with ENSIP-25 keys and ROLE_SET_TEXT updates", async () => {
    expect(ENSV2_SEPOLIA_ADDRESSES.UniversalResolverV2).toMatch(/^0x/);
    expect(ENSV2_ROLE_SET_TEXT).toBe(16n);

    const fleet = createInitialEnsFleet();
    const auditor = fleet["shopper-1.auditors.assay.eth"];
    expect(auditor.textRecords[buildEnsip25Key("0x000000000000000000000000000000000000a111", 1)]).toBe(
      "eip155:11155111:1",
    );

    const { envelopes } = await generateSignedDemoEnvelopes();
    const q4Node = fleet["cutrate-q4.providers.assay.eth"];
    const { updated, setTextCalldatas } = applyScorecardToEnsNode(q4Node, envelopes[1]);

    expect(updated.textRecords["assay.latest.verdict"]).toBe("QUANT_DRIFT");
    expect(setTextCalldatas).toHaveLength(3);
    expect(setTextCalldatas[0]).toMatch(/^0x/);
  });

  it("publishes MODEL_SWAP ENSv2 text records and calldatas for bait-small", async () => {
    const fleet = createInitialEnsFleet();
    const { envelopes } = await generateSignedDemoEnvelopes();
    const swapNode = fleet["bait-small.providers.assay.eth"];
    const { updated, setTextCalldatas } = applyScorecardToEnsNode(swapNode, envelopes[2]);

    expect(updated.textRecords["assay.latest.verdict"]).toBe("MODEL_SWAP");
    expect(updated.textRecords["assay.latest.scorecard_sha256"]).toBe(envelopes[2].scorecardSha256);
    expect(updated.textRecords["assay.purity.tier"]).toBe("MODEL_SWAP");
    expect(setTextCalldatas).toHaveLength(3);
  });

  it("writes optional ZDR gateway text records and setText calldatas", async () => {
    const fleet = createInitialEnsFleet();
    const { envelopes } = await generateSignedDemoEnvelopes();
    const fp16Node = fleet["honest-fp16.providers.assay.eth"];
    const { updated, setTextCalldatas } = applyScorecardToEnsNode(fp16Node, envelopes[0], {
      zdrErrorLeakStatus: "PASS",
      zdrAuditRef: "doyensec-zdr-2026-11",
      engineFingerprint: "sglang-hardened",
    });

    expect(updated.textRecords["assay.purity.tier"]).toBe("VERIFIED_FP16");
    expect(updated.textRecords["assay.zdr.error_leak_check"]).toBe("PASS");
    expect(updated.textRecords["assay.zdr.audit_ref"]).toBe("doyensec-zdr-2026-11");
    expect(updated.textRecords["assay.engine.fingerprint"]).toBe("sglang-hardened");
    expect(setTextCalldatas).toHaveLength(7);
  });
});
