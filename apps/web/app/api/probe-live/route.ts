import { createAssayAip3Verifier } from "@assay/core";
import { NextResponse } from "next/server";
import { serializeJsonSafe } from "../../../lib/runtime";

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

function isBlockedPrivateIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = octets;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/** Reject local, link-local, Tailscale, CGNAT, and non-HTTPS targets before fetching. */
function validatePublicHttpsEndpoint(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid endpoint URL");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Only public https:// endpoints are allowed from the web console");
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".ts.net") ||
    host === "::1" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    isBlockedPrivateIpv4(host)
  ) {
    throw new Error("Private, loopback, link-local, or local network hosts are blocked; use the local CLI for LAN hosts");
  }

  return parsed;
}

export async function POST(req: Request) {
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
    validated = validatePublicHttpsEndpoint(endpointUrl);
    if (body.referenceUrl?.trim()) {
      validatedReference = validatePublicHttpsEndpoint(body.referenceUrl.trim());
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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Remote endpoint probe failed" },
      { status: 502 },
    );
  }
}
