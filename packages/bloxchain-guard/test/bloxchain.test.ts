import { describe, expect, it } from "vitest";
import { generateSignedDemoEnvelopes } from "@assay/core";
import {
  BLOXCHAIN_SEPOLIA_ADDRESSES,
  createInitialEscrowStates,
  encodeClaimRewardsCalldata,
  encodePostBondCalldata,
  encodeSubmitVerdictCalldata,
  evaluateWatchdogAction,
  getAssayBloxchainPolicy,
} from "../src/index.js";

describe("@assay/bloxchain-guard", () => {
  it("configures AccountBlox 1s timelock policy and releases vs freezes accurately", async () => {
    const policy = getAssayBloxchainPolicy();
    expect(policy.accountTemplateAddress).toBe(BLOXCHAIN_SEPOLIA_ADDRESSES.AccountBlox);
    expect(policy.timelockFloorSec).toBe(1);

    const { envelopes } = await generateSignedDemoEnvelopes();
    const escrows = createInitialEscrowStates();

    const honestAfter = evaluateWatchdogAction(
      escrows["honest-fp16.providers.assay.eth"],
      envelopes[0],
    );
    expect(honestAfter.status).toBe("SETTLED");
    expect(honestAfter.lastCalldataPreview).toMatch(/^0x/);

    const cheatAfter = evaluateWatchdogAction(
      escrows["cutrate-q4.providers.assay.eth"],
      envelopes[1],
    );
    expect(cheatAfter.status).toBe("FROZEN_DISPUTE");
    expect(cheatAfter.queuedSettlementEth).toBe("0.00");
    expect(cheatAfter.lastActionNote).toContain("QUANT_DRIFT");
  });

  it("freezes bait-small settlement on MODEL_SWAP and populates AccountBlox role policy", async () => {
    const policy = getAssayBloxchainPolicy();
    expect(policy.roles.AUDITOR_WATCHDOG).toContain("freezeAndOpenDispute");
    expect(policy.guardControllerAllowlist).toHaveLength(1);

    const { envelopes } = await generateSignedDemoEnvelopes();
    const escrows = createInitialEscrowStates();
    const swapAfter = evaluateWatchdogAction(
      escrows["bait-small.providers.assay.eth"],
      envelopes[2],
    );

    expect(swapAfter.status).toBe("FROZEN_DISPUTE");
    expect(swapAfter.queuedSettlementEth).toBe("0.00");
    expect(swapAfter.lastActionNote).toContain("MODEL_SWAP");
    expect(swapAfter.lastCalldataPreview).toMatch(/^0x/);
  });

  it("encodes AssayArena postBondToEnter, submitVerdict, and claimRewards calldata", () => {
    const bondData = encodePostBondCalldata(4n);
    const verdictData = encodeSubmitVerdictCalldata({
      roundId: 4n,
      verdictCode: 2,
      scorecardSha256: `0x${"ab".repeat(32)}`,
      toolTag: "assay-prefill-cli",
    });
    const claimData = encodeClaimRewardsCalldata();

    expect(bondData).toMatch(/^0x[0-9a-f]+$/i);
    expect(bondData.length).toBe(10 + 64);
    expect(verdictData).toMatch(/^0x[0-9a-f]+$/i);
    expect(verdictData.length).toBeGreaterThan(200);
    expect(claimData).toMatch(/^0x[0-9a-f]{8}$/i);
  });
});
