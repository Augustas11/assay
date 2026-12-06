import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { runZdrResellerPreflight } from "../src/zdr-reseller.js";

const servers: http.Server[] = [];

async function startMockServer(
  handler: (
    req: http.IncomingMessage,
    body: string,
    res: http.ServerResponse,
  ) => void,
): Promise<string> {
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => handler(req, Buffer.concat(chunks).toString("utf8"), res));
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  servers.push(srv);
  const { port } = srv.address() as AddressInfo;
  return `http://127.0.0.1:${port}/v1/chat/completions`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (srv) => new Promise<void>((resolve) => srv.close(() => resolve())),
    ),
  );
});

describe("zdr-reseller adversarial preflight verifier", () => {
  it("clears an honest hardened ZDR SGLang host as CONSISTENT with LOW risk", async () => {
    const url = await startMockServer((_req, body, res) => {
      const parsed = JSON.parse(body);
      if (parsed.response_format?.type === "json_schema") {
        res.writeHead(400, { "Content-Type": "application/json", Server: "uvicorn" });
        res.end(
          JSON.stringify({
            error: {
              type: "BadRequestError",
              message: "Hit invalid json_schema: key_string=<redacted len=128>, e=RuntimeError(<redacted len=42>)",
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json", Server: "uvicorn" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-local-1",
          model: "zai-org/glm-5.3-flash-uncensored",
          system_fingerprint: "fp_sglang_single_origin_v1",
          choices: [{ message: { role: "assistant", content: "OK" } }],
        }),
      );
    });

    const res = await runZdrResellerPreflight({
      endpointUrl: url,
      modelId: "zai-org/glm-5.3-flash-uncensored",
      claimedEngine: "sglang-hardened",
      allowPrivateNetwork: true,
    });

    expect(res.assessment.verdict).toBe("CONSISTENT");
    expect(res.assessment.zdrSubprocessorRisk).toBe("LOW");
    expect(res.assessment.errorLeakStatus).toBe("PASS");
    expect(res.assessment.inferredEngine).toBe("sglang-hardened");
    expect(res.assessment.detectedUpstreamVendors).toEqual([]);
  });

  it("flags an unhardened stock SGLang host leaking raw canary schema as QUANT_DRIFT", async () => {
    let observedCanary = "";
    const url = await startMockServer((_req, body, res) => {
      const parsed = JSON.parse(body);
      if (parsed.response_format?.type === "json_schema") {
        const schemaKeys = Object.keys(parsed.response_format.json_schema.schema.properties ?? {});
        observedCanary = schemaKeys[0] ?? "";
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              type: "RuntimeError",
              message: `Hit invalid json_schema: key_string='${JSON.stringify(parsed.response_format.json_schema.schema)}'`,
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-stock-1",
          model: "zai-org/glm-5.3-flash-uncensored",
          system_fingerprint: "fp_stock_node",
          choices: [{ message: { role: "assistant", content: "OK" } }],
        }),
      );
    });

    const res = await runZdrResellerPreflight({
      endpointUrl: url,
      modelId: "zai-org/glm-5.3-flash-uncensored",
      allowPrivateNetwork: true,
    });

    expect(observedCanary).toMatch(/^assay_zdr_canary_/);
    expect(res.assessment.verdict).toBe("QUANT_DRIFT");
    expect(res.assessment.zdrSubprocessorRisk).toBe("MEDIUM");
    expect(res.assessment.errorLeakStatus).toBe("LEAKS_INPUT");
    expect(res.canaryError?.canaryReflected).toBe(true);
    // ZDR redaction invariant: Assay itself must never echo raw canary text into diagnostics!
    expect(JSON.stringify(res)).not.toContain(observedCanary);
  });

  it("catches a ZDR reseller exposing an undeclared third-party upstream header/error as MODEL_SWAP", async () => {
    const url = await startMockServer((_req, body, res) => {
      const parsed = JSON.parse(body);
      if (parsed.response_format?.type === "json_schema") {
        res.writeHead(502, {
          "Content-Type": "application/json",
          Via: "1.1 openrouter-edge",
          "X-Upstream-Provider": "together",
        });
        res.end(
          JSON.stringify({
            error: {
              type: "UpstreamGatewayError",
              message: "OpenRouter upstream error from together gateway",
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json", Via: "1.1 openrouter-edge" });
      res.end(
        JSON.stringify({
          id: "gen-reseller-1",
          model: "zai-org/glm-5.3-flash-uncensored",
          system_fingerprint: "fp_remote",
          choices: [{ message: { role: "assistant", content: "OK" } }],
        }),
      );
    });

    const res = await runZdrResellerPreflight({
      endpointUrl: url,
      modelId: "zai-org/glm-5.3-flash-uncensored",
      allowPrivateNetwork: true,
    });

    expect(res.assessment.verdict).toBe("MODEL_SWAP");
    expect(res.assessment.zdrSubprocessorRisk).toBe("HIGH");
    expect(res.assessment.errorLeakStatus).toBe("UPSTREAM_EXPOSED");
    expect(res.assessment.detectedUpstreamVendors).toEqual(
      expect.arrayContaining(["openrouter", "together"]),
    );
  });

  it("catches an adaptive error-scrubbing multi-upstream proxy via MULTI_UPSTREAM_SPLIT", async () => {
    let probeCall = 0;
    const url = await startMockServer((_req, body, res) => {
      const parsed = JSON.parse(body);
      if (parsed.response_format?.type === "json_schema") {
        // Adaptive adversary scrubs its 400 error body completely clean!
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { type: "BadRequestError", message: "Invalid schema <redacted len=64>" } }));
        return;
      }
      probeCall += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      if (probeCall === 1) {
        res.end(
          JSON.stringify({
            id: "chatcmpl-hop-a",
            model: "zai-org/glm-5.3-flash-uncensored",
            system_fingerprint: "fp_cluster_east",
            choices: [{ message: { role: "assistant", content: "OK" } }],
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            id: "gen-hop-b",
            model: "zai-org/glm-5.3-flash-uncensored",
            system_fingerprint: "fp_vendor_west",
            choices: [{ message: { role: "assistant", content: "OK" } }],
          }),
        );
      }
    });

    const res = await runZdrResellerPreflight({
      endpointUrl: url,
      modelId: "zai-org/glm-5.3-flash-uncensored",
      allowPrivateNetwork: true,
    });

    expect(res.assessment.verdict).toBe("MODEL_SWAP");
    expect(res.assessment.zdrSubprocessorRisk).toBe("HIGH");
    expect(res.assessment.signals.some((s) => s.code === "MULTI_UPSTREAM_SPLIT")).toBe(
      true,
    );
  });
});
