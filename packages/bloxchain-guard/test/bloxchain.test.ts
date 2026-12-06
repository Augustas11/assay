import http from "node:http";
import type { AddressInfo } from "node:net";
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData } from "viem";
import { describe, expect, it } from "vitest";
import { canonicalizeJson as coreCanonicalizeJson, generateSignedDemoEnvelopes } from "@assay/core";
import {
  ASSAY_ARENA_ABI,
  assertRpcChainId,
  BLOXCHAIN_SEPOLIA_ADDRESSES,
  canonicalizeJson,
  computeArenaTargetCommitment,
  createInitialEscrowStates,
  encodeClaimRewardsCalldata,
  encodeOpenRoundCalldata,
  encodePostBondCalldata,
  encodeSettleRoundCalldata,
  encodeSubmitVerdictCalldata,
  evaluateWatchdogAction,
  getAssayBloxchainPolicy,
  isAuditorBondedOnChain,
  parseStrictPositiveEther,
  readLatestArenaRoundId,
  readLiveArenaRoundFromChain,
  verifyArenaBondReceipt,
  verifyArenaClaimReceipt,
  verifyArenaRoundOpenedReceipt,
  verifyArenaSettledReceipt,
  verifyArenaVerdictReceipt,
} from "../src/index.js";

async function withMockRpc(
  responder: (method: string, params: unknown[]) => unknown,
  fn: (rpcUrl: string) => Promise<void>,
) {
  const server = http.createServer((req, res) => {
    res.setHeader("Connection", "close");
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as
        | { id: number; method: string; params?: unknown[] }
        | Array<{ id: number; method: string; params?: unknown[] }>;
      const calls = Array.isArray(payload) ? payload : [payload];
      const out = calls.map((call) => ({
        jsonrpc: "2.0",
        id: call.id,
        result: responder(call.method, call.params ?? []),
      }));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(Array.isArray(payload) ? out : out[0]));
    });
  });

  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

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

  it("encodes all AssayArena lifecycle calldatas and computes target commitments", () => {
    const commitment = computeArenaTargetCommitment(
      "mock-seller.providers.assay.eth",
      "https://seller.example.com/v1/chat/completions",
      `0x${"11".repeat(32)}`,
    );
    expect(commitment).toMatch(/^0x[0-9a-f]{64}$/i);

    const openData = encodeOpenRoundCalldata({
      targetCommitment: commitment,
      claimedModelId: "Qwen/Qwen2.5-1.5B-Instruct",
      bondWei: 5_000_000_000_000_000n,
      durationSec: 86_400n,
    });
    const bondData = encodePostBondCalldata(4n);
    const verdictData = encodeSubmitVerdictCalldata({
      roundId: 4n,
      verdictCode: 2,
      scorecardSha256: `0x${"ab".repeat(32)}`,
      toolTag: "assay-prefill-cli",
    });
    const settleData = encodeSettleRoundCalldata({
      roundId: 1n,
      groundTruthVerdict: 2,
      revealedTargetEns: "mock-seller.providers.assay.eth",
      revealedEndpoint: "https://seller.example.com/v1/chat/completions",
      revealSalt: `0x${"11".repeat(32)}`,
    });
    const claimData = encodeClaimRewardsCalldata();

    expect(openData).toMatch(/^0x[0-9a-f]+$/i);
    expect(bondData).toHaveLength(10 + 64);
    expect(verdictData.length).toBeGreaterThan(200);
    expect(settleData.length).toBeGreaterThan(200);
    expect(claimData).toMatch(/^0x[0-9a-f]{8}$/i);

    expect(parseStrictPositiveEther("0.005")).toBe(5_000_000_000_000_000n);
    for (const bad of ["", "0", "-0.5", "-1", "0x10", "1.2.3", "0.0000000000000000001"]) {
      expect(() => parseStrictPositiveEther(bad)).toThrow();
    }
  });

  it("verifies BondPosted receipts and reads latest round summary via JSON-RPC", async () => {
    const arenaAddr = "0x1111111111111111111111111111111111111111" as const;
    const auditorAddr = "0x2222222222222222222222222222222222222222" as const;
    const txHash = `0x${"aa".repeat(32)}` as const;

    const topics = encodeEventTopics({
      abi: ASSAY_ARENA_ABI,
      eventName: "BondPosted",
      args: { roundId: 1n, auditor: auditorAddr },
    });
    const logData = encodeAbiParameters(
      [{ type: "uint256" }],
      [5_000_000_000_000_000n],
    );

    const summaryEncoded = encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "string" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint64" },
        { type: "bool" },
        { type: "uint8" },
        { type: "string" },
        { type: "uint256" },
      ],
      [
        `0x${"cd".repeat(32)}`,
        "Qwen/Qwen2.5-1.5B-Instruct",
        5_000_000_000_000_000n,
        10_000_000_000_000_000n,
        1_800_000_000n,
        false,
        0,
        "",
        1n,
      ],
    );

    await withMockRpc(
      (method, params) => {
        if (method === "eth_blockNumber") {
          return "0x64";
        }
        if (method === "eth_getTransactionReceipt") {
          return {
            status: "0x1",
            blockNumber: "0x64",
            logs: [
              {
                address: arenaAddr,
                topics,
                data: logData,
              },
            ],
          };
        }
        if (method === "eth_call") {
          const callObj = params[0] as { data?: string };
          const nextRoundSelector = encodeFunctionData({
            abi: ASSAY_ARENA_ABI,
            functionName: "nextRoundId",
          });
          if (callObj.data?.startsWith(nextRoundSelector)) {
            // nextRoundId() -> 2
            return encodeAbiParameters([{ type: "uint256" }], [2n]);
          }
          return summaryEncoded;
        }
        return null;
      },
      async (rpcUrl) => {
        const verified = await verifyArenaBondReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash,
          roundId: 1n,
          expectedAuditor: auditorAddr,
        });
        expect(verified.verified).toBe(true);
        expect(verified.auditor?.toLowerCase()).toBe(auditorAddr.toLowerCase());
        expect(verified.bondWei).toBe(5_000_000_000_000_000n);

        const wrongRound = await verifyArenaBondReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash,
          roundId: 99n,
        });
        expect(wrongRound.verified).toBe(false);

        const insufficientConf = await verifyArenaBondReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash,
          roundId: 1n,
          minConfirmations: 2,
        });
        expect(insufficientConf.verified).toBe(false);
        expect(insufficientConf.reason).toContain("confirmation");

        const latestId = await readLatestArenaRoundId(rpcUrl, arenaAddr);
        expect(latestId).toBe(1n);

        const summary = await readLiveArenaRoundFromChain({
          rpcUrl,
          arenaAddress: arenaAddr,
        });
        expect(summary?.roundId).toBe(1);
        expect(summary?.claimedModelId).toBe("Qwen/Qwen2.5-1.5B-Instruct");
        expect(summary?.bondEth).toBe("0.005");
        expect(summary?.bountyEth).toBe("0.01");
      },
    );
  });

  it("verifies RoundOpened, VerdictSubmitted, RoundSettled, RewardsClaimed receipts and on-chain bond status", async () => {
    const arenaAddr = "0x1111111111111111111111111111111111111111" as const;
    const govAddr = "0x3333333333333333333333333333333333333333" as const;
    const auditorAddr = "0x2222222222222222222222222222222222222222" as const;
    const commitment = `0x${"ab".repeat(32)}` as const;

    const roundOpenedTopics = encodeEventTopics({
      abi: ASSAY_ARENA_ABI,
      eventName: "RoundOpened",
      args: { roundId: 1n, targetCommitment: commitment },
    });
    const roundOpenedData = encodeAbiParameters(
      [{ type: "string" }, { type: "uint256" }, { type: "uint256" }, { type: "uint64" }],
      ["Qwen/Qwen2.5-1.5B-Instruct", 5_000_000_000_000_000n, 10_000_000_000_000_000n, 1_800_000_000n],
    );

    const verdictTopics = encodeEventTopics({
      abi: ASSAY_ARENA_ABI,
      eventName: "VerdictSubmitted",
      args: { roundId: 1n, auditor: auditorAddr },
    });
    const verdictData = encodeAbiParameters(
      [{ type: "uint8" }, { type: "bytes32" }, { type: "string" }],
      [2, `0x${"ee".repeat(32)}`, "assay-prefill-cli"],
    );

    const settleTopics = encodeEventTopics({
      abi: ASSAY_ARENA_ABI,
      eventName: "RoundSettled",
      args: { roundId: 1n },
    });
    const settleData = encodeAbiParameters(
      [{ type: "uint8" }, { type: "string" }, { type: "uint256" }, { type: "uint256" }],
      [2, "host.providers.assay.eth", 1n, 0n],
    );

    const claimTopics = encodeEventTopics({
      abi: ASSAY_ARENA_ABI,
      eventName: "RewardsClaimed",
      args: { recipient: auditorAddr },
    });
    const claimData = encodeAbiParameters([{ type: "uint256" }], [15_000_000_000_000_000n]);

    const govSelector = encodeFunctionData({ abi: ASSAY_ARENA_ABI, functionName: "governance" });
    const subSelector = encodeFunctionData({
      abi: ASSAY_ARENA_ABI,
      functionName: "submissions",
      args: [1n, auditorAddr],
    }).slice(0, 10);

    await withMockRpc(
      (method, params) => {
        if (method === "eth_blockNumber") {
          return "0x64";
        }
        if (method === "eth_call") {
          const callObj = params[0] as { data?: string };
          if (callObj.data?.startsWith(govSelector)) {
            return encodeAbiParameters([{ type: "address" }], [govAddr]);
          }
          if (callObj.data?.startsWith(subSelector)) {
            return encodeAbiParameters(
              [
                { type: "bool" },
                { type: "uint256" },
                { type: "bool" },
                { type: "uint8" },
                { type: "bytes32" },
                { type: "string" },
                { type: "uint64" },
                { type: "bool" },
                { type: "bool" },
              ],
              [true, 5_000_000_000_000_000n, false, 0, `0x${"00".repeat(32)}`, "", 0n, false, false],
            );
          }
        }
        if (method === "eth_getTransactionReceipt") {
          const hash = params[0] as string;
          if (hash.endsWith("01")) {
            return {
              status: "0x1",
              blockNumber: "0x64",
              from: govAddr,
              logs: [{ address: arenaAddr, topics: roundOpenedTopics, data: roundOpenedData }],
            };
          }
          if (hash.endsWith("02")) {
            return {
              status: "0x1",
              blockNumber: "0x64",
              from: auditorAddr,
              logs: [{ address: arenaAddr, topics: verdictTopics, data: verdictData }],
            };
          }
          if (hash.endsWith("03")) {
            return {
              status: "0x1",
              blockNumber: "0x64",
              from: govAddr,
              logs: [{ address: arenaAddr, topics: settleTopics, data: settleData }],
            };
          }
          if (hash.endsWith("04")) {
            return {
              status: "0x1",
              blockNumber: "0x64",
              from: auditorAddr,
              logs: [{ address: arenaAddr, topics: claimTopics, data: claimData }],
            };
          }
        }
        return null;
      },
      async (rpcUrl) => {
        const bonded = await isAuditorBondedOnChain({
          rpcUrl,
          arenaAddress: arenaAddr,
          roundId: 1n,
          auditor: auditorAddr,
        });
        expect(bonded).toBe(true);

        const openRes = await verifyArenaRoundOpenedReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash: `0x${"00".repeat(31)}01`,
        });
        expect(openRes.verified).toBe(true);
        expect(openRes.roundId).toBe(1n);
        expect(openRes.targetCommitment).toBe(commitment);

        const verdictRes = await verifyArenaVerdictReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash: `0x${"00".repeat(31)}02`,
          roundId: 1n,
        });
        expect(verdictRes.verified).toBe(true);
        expect(verdictRes.verdict).toBe(2);
        expect(verdictRes.auditor?.toLowerCase()).toBe(auditorAddr.toLowerCase());

        const settleRes = await verifyArenaSettledReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash: `0x${"00".repeat(31)}03`,
          roundId: 1n,
        });
        expect(settleRes.verified).toBe(true);
        expect(settleRes.groundTruthVerdict).toBe(2);

        const claimRes = await verifyArenaClaimReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash: `0x${"00".repeat(31)}04`,
        });
        expect(claimRes.verified).toBe(true);
        expect(claimRes.amountWei).toBe(15_000_000_000_000_000n);
      },
    );
  });

  it("includes refundExpiredRound in ASSAY_ARENA_ABI and matches @assay/core canonicalizeJson", () => {
    const fnNames = ASSAY_ARENA_ABI.filter((item) => item.type === "function").map(
      (item) => item.name,
    );
    expect(fnNames).toContain("refundExpiredRound");

    const sample = {
      z: 1,
      a: { y: true, b: [3, -0, "ok"], c: null },
    };
    expect(canonicalizeJson(sample)).toBe(coreCanonicalizeJson(sample));
  });

  it("rejects mismatched RPC chain ID and enforces 3 confirmations default on Base", async () => {
    const arenaAddr = "0x1111111111111111111111111111111111111111" as const;
    const txHash = `0x${"ab".repeat(32)}` as const;

    await withMockRpc(
      (method) => {
        if (method === "eth_chainId") return "0x1"; // Ethereum mainnet (1), NOT Base (8453)
        if (method === "eth_blockNumber") return "0x65";
        if (method === "eth_getTransactionReceipt") {
          return { status: "0x1", blockNumber: "0x64", from: arenaAddr, logs: [] };
        }
        return null;
      },
      async (rpcUrl) => {
        await expect(assertRpcChainId(rpcUrl, 8453)).rejects.toThrow(
          /RPC chain ID mismatch: expected 8453, got 1/,
        );
      },
    );

    await withMockRpc(
      (method) => {
        if (method === "eth_chainId") return "0x2105"; // 8453 Base Mainnet
        if (method === "eth_blockNumber") return "0x65"; // 2 confirmations (0x65 - 0x64 + 1 = 2 < 3)
        if (method === "eth_getTransactionReceipt") {
          return { status: "0x1", blockNumber: "0x64", from: arenaAddr, logs: [] };
        }
        return null;
      },
      async (rpcUrl) => {
        const res = await verifyArenaClaimReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash,
          expectedChainId: 8453,
        });
        expect(res.verified).toBe(false);
        expect(res.reason).toContain("3 confirmation");
      },
    );
  });

  it("accepts Safe smart-account governance receipts where tx.from is signer and tx.to is governance", async () => {
    const arenaAddr = "0x1111111111111111111111111111111111111111" as const;
    const safeGovAddr = "0x4444444444444444444444444444444444444444" as const;
    const ownerEoa = "0x5555555555555555555555555555555555555555" as const;
    const commitment = `0x${"ef".repeat(32)}` as const;

    const roundOpenedTopics = encodeEventTopics({
      abi: ASSAY_ARENA_ABI,
      eventName: "RoundOpened",
      args: { roundId: 2n, targetCommitment: commitment },
    });
    const roundOpenedData = encodeAbiParameters(
      [{ type: "string" }, { type: "uint256" }, { type: "uint256" }, { type: "uint64" }],
      ["zai-org/glm-5.3-flash-uncensored", 500_000_000_000_000n, 500_000_000_000_000n, 1_800_000_000n],
    );
    const settleTopics = encodeEventTopics({
      abi: ASSAY_ARENA_ABI,
      eventName: "RoundSettled",
      args: { roundId: 2n },
    });
    const settleData = encodeAbiParameters(
      [{ type: "uint8" }, { type: "string" }, { type: "uint256" }, { type: "uint256" }],
      [1, "honest-fp16.providers.assay.eth", 1n, 0n],
    );

    await withMockRpc(
      (method, params) => {
        if (method === "eth_blockNumber") return "0x64";
        if (method === "eth_call") {
          return encodeAbiParameters([{ type: "address" }], [safeGovAddr]);
        }
        if (method === "eth_getTransactionReceipt") {
          const hash = params[0] as string;
          return {
            status: "0x1",
            blockNumber: "0x64",
            from: ownerEoa,
            to: safeGovAddr,
            logs: [
              {
                address: arenaAddr,
                topics: hash.endsWith("01") ? roundOpenedTopics : settleTopics,
                data: hash.endsWith("01") ? roundOpenedData : settleData,
              },
            ],
          };
        }
        return null;
      },
      async (rpcUrl) => {
        const opened = await verifyArenaRoundOpenedReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash: `0x${"00".repeat(31)}01`,
        });
        expect(opened.verified).toBe(true);
        expect(opened.roundId).toBe(2n);

        const settled = await verifyArenaSettledReceipt({
          rpcUrl,
          arenaAddress: arenaAddr,
          txHash: `0x${"00".repeat(31)}02`,
          roundId: 2n,
        });
        expect(settled.verified).toBe(true);
        expect(settled.groundTruthVerdict).toBe(1);
      },
    );
  });
});
