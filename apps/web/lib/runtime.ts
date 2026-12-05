import { AssayClearinghouse } from "@assay/hedera-agent";

const globalKey = "__assay_clearinghouse__" as const;

export function getClearinghouse(): AssayClearinghouse {
  const g = globalThis as unknown as Record<string, AssayClearinghouse | undefined>;
  if (!g[globalKey]) {
    g[globalKey] = new AssayClearinghouse({
      simulate: process.env.ASSAY_SIMULATE_X402 !== "0",
    });
  }
  return g[globalKey]!;
}

export function serializeJsonSafe<T>(value: T): unknown {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}
