import { x402Client } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import {
  ExactHederaScheme,
  HEDERA_TESTNET_CAIP2,
  PrivateKey,
  createClientHederaSigner,
} from "@x402/hedera";
import { randomUUID } from "node:crypto";

export interface X402PaymentReceipt {
  x402TxId: string;
  network: string;
  asset: string;
  amountHbar: number;
  payTo: string;
  facilitatorUrl: string;
  simulated: boolean;
}

export interface X402Challenge {
  x402Version: 2;
  scheme: "exact";
  network: string;
  asset: string;
  amountTinybar: string;
  amountHbar: number;
  payTo: string;
  facilitatorUrl: string;
  memo: string;
}

export function buildHederaX402Challenge(params: {
  payTo: string;
  amountHbar: number;
  memo: string;
  facilitatorUrl?: string;
}): X402Challenge {
  const tinybars = Math.round(params.amountHbar * 100_000_000);
  return {
    x402Version: 2,
    scheme: "exact",
    network: HEDERA_TESTNET_CAIP2,
    asset: "HBAR",
    amountTinybar: String(tinybars),
    amountHbar: params.amountHbar,
    payTo: params.payTo,
    facilitatorUrl: params.facilitatorUrl ?? "https://api.testnet.blocky402.com",
    memo: params.memo,
  };
}

export function createHederaX402Fetcher(options: {
  accountId?: string;
  privateKey?: string;
  simulate?: boolean;
}) {
  const simulate =
    options.simulate ?? (!options.accountId || !options.privateKey);

  if (!simulate && options.accountId && options.privateKey) {
    const signer = createClientHederaSigner(
      options.accountId,
      PrivateKey.fromStringECDSA(options.privateKey),
      { network: HEDERA_TESTNET_CAIP2 },
    );
    const client = new x402Client();
    client.register(HEDERA_TESTNET_CAIP2, new ExactHederaScheme(signer));
    const paidFetch = wrapFetchWithPayment(fetch, client);
    return {
      simulate: false,
      fetchWithPayment: paidFetch,
    };
  }

  return {
    simulate: true,
    fetchWithPayment: fetch,
  };
}

export function simulateX402Settlement(
  challenge: X402Challenge,
): X402PaymentReceipt {
  return {
    x402TxId: `0.0.5004000@${Math.floor(Date.now() / 1000)}.${randomUUID().slice(0, 8)}`,
    network: challenge.network,
    asset: challenge.asset,
    amountHbar: challenge.amountHbar,
    payTo: challenge.payTo,
    facilitatorUrl: challenge.facilitatorUrl,
    simulated: true,
  };
}
