#!/usr/bin/env node
import { createInterface } from "node:readline";
import { handleMcpRequest, type McpJsonRpcRequest } from "./server.js";

export * from "./server.js";

const rl = createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: McpJsonRpcRequest;
  try {
    req = JSON.parse(trimmed) as McpJsonRpcRequest;
  } catch {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      })}\n`,
    );
    return;
  }
  void handleMcpRequest(req).then((resp) => {
    if (resp) {
      process.stdout.write(`${JSON.stringify(resp)}\n`);
    }
  });
});
