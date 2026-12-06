import {
  canonicalizeJson,
  sha256Hex,
  type PnLRecord,
  type SignedScorecardEnvelope,
} from "@assay/core";
import {
  Client,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from "@hashgraph/sdk";

export type HederaNetworkId = "hedera:mainnet" | "hedera:testnet";

export interface HederaLedgerStatus {
  network: HederaNetworkId;
  simulate: boolean;
  hederaConnected: boolean;
  scorecardTopicId: string;
  pnlTopicId: string;
  mirrorBaseUrl: string;
}

export interface HederaLedgerSnapshot {
  seqCounter: number;
  scorecardTopicId: string;
  pnlTopicId: string;
  messages: HcsLedgerMessage[];
  pnlRecords: PnLRecord[];
}

export interface HcsLedgerMessage {
  topicId: string;
  sequence: number;
  consensusTimestamp: string;
  kind: "SCORECARD" | "PNL" | "ARENA_BOND" | "ARENA_SETTLE";
  payloadSha256: `0x${string}`;
  summary: string;
  mirrorNodeUrl: string;
}

export interface PnLSummary {
  probeCount: number;
  scorecardSalesCount: number;
  probeSpendHbar: number;
  scorecardRevenueHbar: number;
  netProfitHbar: number;
  amortizationFactor: number;
}

function cleanEnvValue(value?: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes("YOUR_")) return undefined;
  return trimmed;
}

export function parseHederaPrivateKey(raw: string): PrivateKey {
  const trimmed = raw.trim();
  const noPrefix = trimmed.replace(/^0x/i, "");
  if (/^[0-9a-fA-F]{64}$/.test(noPrefix)) {
    if (process.env.HEDERA_KEY_TYPE?.trim().toLowerCase() === "ed25519") {
      return PrivateKey.fromStringED25519(noPrefix);
    }
    return PrivateKey.fromStringECDSA(noPrefix);
  }
  try {
    return PrivateKey.fromStringDer(trimmed);
  } catch {
    return PrivateKey.fromStringECDSA(trimmed);
  }
}

export const DEMO_SCORECARD_TOPIC_ID = "0.0.5004021";
export const DEMO_PNL_TOPIC_ID = "0.0.5004022";

export class HederaAuditLedger {
  private readonly network: HederaNetworkId;
  private readonly simulate: boolean;
  private readonly mirrorBaseUrl: string;
  private readonly client: Client | null = null;
  private scorecardTopicId: string;
  private pnlTopicId: string;
  private seqCounter = 0;

  public messages: HcsLedgerMessage[] = [];
  public pnlRecords: PnLRecord[] = [];

  constructor(options: {
    network?: HederaNetworkId;
    simulate?: boolean;
    accountId?: string;
    privateKey?: string;
    scorecardTopicId?: string;
    pnlTopicId?: string;
    mirrorBaseUrl?: string;
    allowBootstrapTopics?: boolean;
  } = {}) {
    this.network =
      options.network ??
      (process.env.HEDERA_NETWORK === "hedera:mainnet"
        ? "hedera:mainnet"
        : "hedera:testnet");

    const defaultMirror =
      this.network === "hedera:mainnet"
        ? "https://mainnet-public.mirrornode.hedera.com"
        : "https://testnet.mirrornode.hedera.com";

    this.mirrorBaseUrl =
      cleanEnvValue(options.mirrorBaseUrl ?? process.env.HEDERA_MIRROR_NODE) ??
      defaultMirror;
    this.scorecardTopicId =
      cleanEnvValue(
        options.scorecardTopicId ?? process.env.ASSAY_HCS_SCORECARD_TOPIC,
      ) ?? DEMO_SCORECARD_TOPIC_ID;
    this.pnlTopicId =
      cleanEnvValue(options.pnlTopicId ?? process.env.ASSAY_HCS_PNL_TOPIC) ??
      DEMO_PNL_TOPIC_ID;

    const accountId = cleanEnvValue(
      options.accountId ?? process.env.HEDERA_ACCOUNT_ID,
    );
    const privateKey = cleanEnvValue(
      options.privateKey ?? process.env.HEDERA_PRIVATE_KEY,
    );
    const hasCreds = Boolean(accountId && privateKey);
    this.simulate = options.simulate ?? !hasCreds;

    if (!this.simulate) {
      if (!accountId || !privateKey) {
        throw new Error(
          "Live Hedera mode requires HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY",
        );
      }
      if (
        !options.allowBootstrapTopics &&
        (this.scorecardTopicId === DEMO_SCORECARD_TOPIC_ID ||
          this.pnlTopicId === DEMO_PNL_TOPIC_ID)
      ) {
        throw new Error(
          "Live Hedera mode requires configured ASSAY_HCS_SCORECARD_TOPIC and ASSAY_HCS_PNL_TOPIC (demo topics forbidden)",
        );
      }
      this.client =
        this.network === "hedera:mainnet"
          ? Client.forMainnet()
          : Client.forTestnet();
      this.client.setOperator(accountId, parseHederaPrivateKey(privateKey));
    }
  }

  getStatus(): HederaLedgerStatus {
    return {
      network: this.network,
      simulate: this.simulate,
      hederaConnected: this.client !== null,
      scorecardTopicId: this.scorecardTopicId,
      pnlTopicId: this.pnlTopicId,
      mirrorBaseUrl: this.mirrorBaseUrl,
    };
  }

  exportLedger(): HederaLedgerSnapshot {
    return {
      seqCounter: this.seqCounter,
      scorecardTopicId: this.scorecardTopicId,
      pnlTopicId: this.pnlTopicId,
      messages: [...this.messages],
      pnlRecords: [...this.pnlRecords],
    };
  }

  hydrateLedger(snapshot: Partial<HederaLedgerSnapshot>): void {
    if (typeof snapshot.seqCounter === "number") {
      this.seqCounter = snapshot.seqCounter;
    }
    if (snapshot.scorecardTopicId && !process.env.ASSAY_HCS_SCORECARD_TOPIC) {
      this.scorecardTopicId = snapshot.scorecardTopicId;
    }
    if (snapshot.pnlTopicId && !process.env.ASSAY_HCS_PNL_TOPIC) {
      this.pnlTopicId = snapshot.pnlTopicId;
    }
    if (Array.isArray(snapshot.messages)) {
      this.messages = [...snapshot.messages];
    }
    if (Array.isArray(snapshot.pnlRecords)) {
      this.pnlRecords = [...snapshot.pnlRecords];
    }
  }

  async ensureTopics(): Promise<{ scorecardTopicId: string; pnlTopicId: string }> {
    if (this.simulate || !this.client) {
      return {
        scorecardTopicId: this.scorecardTopicId,
        pnlTopicId: this.pnlTopicId,
      };
    }

    if (this.scorecardTopicId === "0.0.5004021") {
      const tx = await new TopicCreateTransaction()
        .setTopicMemo("Assay AI Purity Scorecards")
        .execute(this.client);
      const receipt = await tx.getReceipt(this.client);
      if (receipt.topicId) this.scorecardTopicId = receipt.topicId.toString();
    }
    if (this.pnlTopicId === "0.0.5004022") {
      const tx = await new TopicCreateTransaction()
        .setTopicMemo("Assay Agent x402 PnL")
        .execute(this.client);
      const receipt = await tx.getReceipt(this.client);
      if (receipt.topicId) this.pnlTopicId = receipt.topicId.toString();
    }
    return {
      scorecardTopicId: this.scorecardTopicId,
      pnlTopicId: this.pnlTopicId,
    };
  }

  async publishScorecard(
    envelope: SignedScorecardEnvelope,
  ): Promise<HcsLedgerMessage> {
    const payload = canonicalizeJson({
      type: "assay.scorecard.v1",
      scorecard: envelope.scorecard,
      scorecardSha256: envelope.scorecardSha256,
      ed25519Signature: envelope.ed25519Signature,
      eip712Signer: envelope.eip712Signer,
    });
    const seq = await this.submitToTopic(this.scorecardTopicId, payload);
    envelope.scorecard.hcsTopicId = this.scorecardTopicId;
    envelope.scorecard.hcsSequence = seq;

    const msg: HcsLedgerMessage = {
      topicId: this.scorecardTopicId,
      sequence: seq,
      consensusTimestamp: new Date().toISOString(),
      kind: "SCORECARD",
      payloadSha256: sha256Hex(payload),
      summary: `${envelope.scorecard.providerEns} -> ${envelope.scorecard.verdict} (top1=${(envelope.scorecard.overallTop1Rate * 100).toFixed(1)}%)`,
      mirrorNodeUrl: `${this.mirrorBaseUrl}/api/v1/topics/${this.scorecardTopicId}/messages/${seq}`,
    };
    this.messages.unshift(msg);
    return msg;
  }

  async recordPnL(
    record: Omit<PnLRecord, "hcsSequence">,
  ): Promise<{ pnl: PnLRecord; hcsMessage: HcsLedgerMessage }> {
    const payload = canonicalizeJson({
      type: "assay.pnl.v1",
      ...record,
    });
    const seq = await this.submitToTopic(this.pnlTopicId, payload);
    const fullRecord: PnLRecord = { ...record, hcsSequence: seq };
    this.pnlRecords.unshift(fullRecord);

    const hcsMessage: HcsLedgerMessage = {
      topicId: this.pnlTopicId,
      sequence: seq,
      consensusTimestamp: new Date(record.timestamp).toISOString(),
      kind: "PNL",
      payloadSha256: sha256Hex(payload),
      summary: `${record.kind}: ${record.amountHbar >= 0 ? "+" : ""}${record.amountHbar.toFixed(4)} HBAR (${record.counterparty})`,
      mirrorNodeUrl: `${this.mirrorBaseUrl}/api/v1/topics/${this.pnlTopicId}/messages/${seq}`,
    };
    this.messages.unshift(hcsMessage);
    return { pnl: fullRecord, hcsMessage };
  }

  async recordArenaEvent(
    kind: "ARENA_BOND" | "ARENA_SETTLE",
    summary: string,
    payloadObj: Record<string, unknown>,
  ): Promise<HcsLedgerMessage> {
    const payload = canonicalizeJson({
      type: kind === "ARENA_BOND" ? "assay.arena.bond.v1" : "assay.arena.settle.v1",
      ...payloadObj,
    });
    const seq = await this.submitToTopic(this.scorecardTopicId, payload);
    const msg: HcsLedgerMessage = {
      topicId: this.scorecardTopicId,
      sequence: seq,
      consensusTimestamp: new Date().toISOString(),
      kind,
      payloadSha256: sha256Hex(payload),
      summary,
      mirrorNodeUrl: `${this.mirrorBaseUrl}/api/v1/topics/${this.scorecardTopicId}/messages/${seq}`,
    };
    this.messages.unshift(msg);
    return msg;
  }

  getPnLSummary(): PnLSummary {
    let probeCount = 0;
    let scorecardSalesCount = 0;
    let probeSpendHbar = 0;
    let scorecardRevenueHbar = 0;

    for (const r of this.pnlRecords) {
      if (r.kind === "PROBE_EXPENSE") {
        probeCount += 1;
        probeSpendHbar += Math.abs(r.amountHbar);
      } else {
        scorecardSalesCount += 1;
        scorecardRevenueHbar += Math.abs(r.amountHbar);
      }
    }

    return {
      probeCount,
      scorecardSalesCount,
      probeSpendHbar: Number(probeSpendHbar.toFixed(4)),
      scorecardRevenueHbar: Number(scorecardRevenueHbar.toFixed(4)),
      netProfitHbar: Number((scorecardRevenueHbar - probeSpendHbar).toFixed(4)),
      amortizationFactor:
        probeCount > 0 ? Number((scorecardSalesCount / probeCount).toFixed(2)) : 0,
    };
  }

  private async submitToTopic(topicId: string, message: string): Promise<number> {
    if (this.simulate || !this.client) {
      this.seqCounter += 1;
      return this.seqCounter;
    }
    const tx = await new TopicMessageSubmitTransaction()
      .setTopicId(topicId)
      .setMessage(message)
      .execute(this.client);
    const receipt = await tx.getReceipt(this.client);
    const seq = Number(receipt.topicSequenceNumber?.toString() ?? "1");
    return seq;
  }
}
