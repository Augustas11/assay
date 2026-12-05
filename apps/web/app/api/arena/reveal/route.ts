import {
  isAuditorBondedOnChain,
  verifyEip191RevealSignature,
} from "@assay/bloxchain-guard";
import { NextResponse } from "next/server";
import {
  consumeRevealNonce,
  getClientIp,
  loadClearinghouse,
  loadSealedRound,
  resolveRuntimeMode,
} from "../../../../lib/runtime";
import { checkRateLimit } from "../../../../lib/ssrf";

interface RevealBody {
  roundId?: number;
  address?: string;
  nonce?: string;
  expiry?: number;
  signature?: `0x${string}`;
}

export async function POST(req: Request) {
  const allowed = await checkRateLimit(`arena-reveal:${getClientIp(req)}`, 20, 60);
  if (!allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded; please retry shortly" },
      { status: 429 },
    );
  }

  let body: RevealBody;
  try {
    body = (await req.json()) as RevealBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const mode = resolveRuntimeMode();
    const roundId = Number(body.roundId);
    const address = body.address?.trim() ?? "";
    const nonce = body.nonce?.trim() ?? "";
    const expiry = Number(body.expiry);
    const signature = body.signature;

    if (
      !Number.isInteger(roundId) ||
      roundId < 1 ||
      !/^0x[0-9a-fA-F]{40}$/.test(address) ||
      !nonce ||
      !Number.isFinite(expiry) ||
      !signature
    ) {
      return NextResponse.json(
        { error: "roundId, address, nonce, expiry, and EIP-191 signature are required" },
        { status: 400 },
      );
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (expiry <= nowSec || expiry > nowSec + 300) {
      return NextResponse.json(
        { error: "Reveal signature expired or expiry window exceeds 5 minutes" },
        { status: 400 },
      );
    }

    const nonceOk = await consumeRevealNonce(nonce);
    if (!nonceOk) {
      return NextResponse.json(
        { error: "Invalid or already consumed reveal nonce" },
        { status: 409 },
      );
    }

    const ch = await loadClearinghouse();
    const state = ch.getState();
    const chainId = mode.chainId;
    const arenaAddress = mode.arenaAddress;
    const message = `assay-reveal:${chainId}:${arenaAddress ?? "sim"}:${roundId}:${address.toLowerCase()}:${nonce}:${expiry}`;

    const validSig = await verifyEip191RevealSignature({
      address,
      message,
      signature,
    });
    if (!validSig) {
      return NextResponse.json(
        { error: "Invalid EIP-191 wallet signature" },
        { status: 401 },
      );
    }

    if (mode.mode === "live" && arenaAddress) {
      const bonded = await isAuditorBondedOnChain({
        rpcUrl: mode.rpcUrl,
        arenaAddress,
        roundId: BigInt(roundId),
        auditor: address as `0x${string}`,
        expectedChainId: mode.chainId,
      });
      if (!bonded) {
        return NextResponse.json(
          { error: `Wallet ${address} is not bonded for Round #${roundId} on-chain` },
          { status: 403 },
        );
      }
    } else {
      const entry = state.arenaRound.entries.find(
        (e) => e.auditorEns.toLowerCase() === address.toLowerCase(),
      );
      if (!entry) {
        return NextResponse.json(
          { error: "Wallet must bond before revealing sealed endpoint" },
          { status: 403 },
        );
      }
    }

    const preimage =
      (await loadSealedRound(roundId)) ?? ch.getSealedRoundPreimage(roundId);
    if (!preimage) {
      return NextResponse.json(
        { error: `Sealed target not found for Round #${roundId}` },
        { status: 404 },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        roundId,
        targetEns: preimage.targetEns,
        endpointUrl: preimage.endpointUrl,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[/api/arena/reveal]", err);
    return NextResponse.json(
      { error: "Reveal request failed" },
      { status: 500 },
    );
  }
}
