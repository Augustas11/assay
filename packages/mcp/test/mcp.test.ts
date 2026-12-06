import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { handleMcpRequest } from "../src/server.js";

const servers: http.Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) => new Promise<void>((resolve) => s.close(() => resolve())),
    ),
  );
});

describe("@assay/mcp server", () => {
  it("handles initialize, notifications, and tools/list", async () => {
    const init = await handleMcpRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
    });
    expect((init?.result as { serverInfo: { name: string } }).serverInfo.name).toBe(
      "assay-mcp",
    );

    const notif = await handleMcpRequest({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notif).toBeNull();

    const list = await handleMcpRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.map((t) => t.name)).toEqual([
      "assay_get_active_round",
      "assay_list_practice_challenges",
      "assay_submit_practice",
      "assay_zdr_preflight",
    ]);
  });

  it("calls assay_zdr_preflight against an HTTP mock endpoint", async () => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json", Server: "uvicorn" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-mcp-1",
          model: "Qwen/Qwen2.5-1.5B-Instruct",
          system_fingerprint: "fp_mcp_single",
          choices: [{ message: { role: "assistant", content: "OK" } }],
        }),
      );
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    servers.push(srv);
    const { port } = srv.address() as AddressInfo;

    const call = await handleMcpRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "assay_zdr_preflight",
        arguments: {
          endpointUrl: `http://127.0.0.1:${port}/v1/chat/completions`,
          modelId: "Qwen/Qwen2.5-1.5B-Instruct",
          allowPrivateNetwork: true,
        },
      },
    });
    const content = (
      call?.result as { content: Array<{ type: string; text: string }> }
    ).content;
    const parsed = JSON.parse(content[0].text) as {
      assessment: { verdict: string; zdrSubprocessorRisk: string };
    };
    expect(parsed.assessment.verdict).toBe("CONSISTENT");
    expect(parsed.assessment.zdrSubprocessorRisk).toBe("LOW");
  });
});
