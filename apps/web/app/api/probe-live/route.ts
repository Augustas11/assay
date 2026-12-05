import { createAssayAip3Verifier } from "@assay/core";
import { NextResponse } from "next/server";
import { serializeJsonSafe } from "../../../lib/runtime";
import { assertPublicHttpsUrl, checkRateLimit } from "../../../lib/ssrf";

export const maxDuration = 60;

interface ProbeLiveBody {
  endpointUrl?: string;
  modelId?: string;
  providerEns?: string;
  apiKey?: string;
  referenceUrl?: string;
  referenceModelId?: string;
  referenceApiKey?: string;
  referenceMode?: "auto" | "differential" | "prefill";
  calibrateReference?: boolean;
}

function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function POST(req: Request) {
  const allowed = await checkRateLimit(`probe-live:${getClientIp(req)}`, 10, 60);
  if (!allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded; please retry shortly" },
      { status: 429 },
    );
  }

  let body: ProbeLiveBody;
  try {
    body = (await req.json()) as ProbeLiveBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const endpointUrl = body.endpointUrl?.trim() ?? "";
  const modelId = body.modelId?.trim() ?? "";
  if (!endpointUrl || !modelId) {
    return NextResponse.json(
      { error: "Both endpointUrl and modelId are required" },
      { status: 400 },
    );
  }

  let validated: URL;
  let validatedReference: URL | undefined;
  try {
    validated = await assertPublicHttpsUrl(endpointUrl);
    if (body.referenceUrl?.trim()) {
      validatedReference = await assertPublicHttpsUrl(body.referenceUrl.trim());
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid endpoint URL" },
      { status: 400 },
    );
  }

  const refMode =
    body.referenceMode === "differential" || body.referenceMode === "prefill"
      ? body.referenceMode
      : "auto";

  try {
    const verifier = createAssayAip3Verifier();
    const result = await verifier.runAudit({
      modelId,
      sellerEndpoint: validated.toString(),
      providerEns: body.providerEns?.trim() || undefined,
      apiKey: body.apiKey?.trim() || undefined,
      referenceEndpoint: validatedReference?.toString(),
      referenceModelId: body.referenceModelId?.trim() || undefined,
      referenceApiKey: body.referenceApiKey?.trim() || undefined,
      referenceMode: refMode,
      calibrateReference: body.calibrateReference ?? true,
      concurrency: 1,
      timeoutMs: 25_000,
    });
    return NextResponse.json(serializeJsonSafe({ ok: true, result }));
  } catch (err) {
    console.error("[/api/probe-live]", err);
    return NextResponse.json(
      { error: "Remote endpoint probe failed" },
      { status: 502 },
    );
  }
}
