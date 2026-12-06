import { runZdrResellerPreflight } from "@assay/core";

export interface McpJsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpJsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export const MCP_TOOLS = [
  {
    name: "assay_get_active_round",
    description:
      "Fetch live Assay Arena round state, category (WEIGHT_PURITY or ZDR_RESELLER), entry bond ETH, contract address, and leaderboard.",
    inputSchema: {
      type: "object",
      properties: {
        baseUrl: {
          type: "string",
          description: "Assay web base URL (defaults to https://assay-eth.vercel.app)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "assay_list_practice_challenges",
    description:
      "List free 0 ETH dry-run challenges (WEIGHT_PURITY and ZDR_RESELLER) without bonding any ETH.",
    inputSchema: {
      type: "object",
      properties: {
        baseUrl: {
          type: "string",
          description: "Assay web base URL (defaults to https://assay-eth.vercel.app)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "assay_submit_practice",
    description:
      "Submit a practice verdict and optional RFC 8785 JCS scorecard/hash to /api/arena/practice (0 ETH).",
    inputSchema: {
      type: "object",
      required: ["challengeId", "verdict"],
      properties: {
        baseUrl: { type: "string" },
        challengeId: { type: "string" },
        verdict: {
          type: "string",
          enum: ["CONSISTENT", "QUANT_DRIFT", "MODEL_SWAP"],
        },
        toolTag: { type: "string" },
        scorecardSha256: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "assay_zdr_preflight",
    description:
      "Run black-box ZDR #4 hidden-subprocessor and malformed json_schema canary error-leak preflight against an inference endpoint.",
    inputSchema: {
      type: "object",
      required: ["endpointUrl", "modelId"],
      properties: {
        endpointUrl: { type: "string" },
        modelId: { type: "string" },
        claimedProvider: { type: "string" },
        claimedEngine: { type: "string" },
        apiKey: { type: "string" },
        allowPrivateNetwork: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
] as const;

export interface McpServerOptions {
  defaultBaseUrl?: string;
}

export async function handleMcpRequest(
  req: McpJsonRpcRequest,
  options: McpServerOptions = {},
): Promise<McpJsonRpcResponse | null> {
  if (req.method === "notifications/initialized" || req.id === undefined) {
    return null;
  }
  const id = req.id;
  const defaultBase = (
    options.defaultBaseUrl ||
    process.env.ASSAY_ARENA_URL ||
    "https://assay-eth.vercel.app"
  ).replace(/\/+$/, "");

  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "assay-mcp", version: "0.1.0" },
      },
    };
  }

  if (req.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (req.method === "tools/call") {
    const params = (req.params ?? {}) as {
      name?: string;
      arguments?: Record<string, unknown>;
    };
    const toolName = params.name ?? "";
    const args = params.arguments ?? {};
    const baseUrl =
      typeof args.baseUrl === "string" && args.baseUrl.trim()
        ? args.baseUrl.trim().replace(/\/+$/, "")
        : defaultBase;

    try {
      let data: unknown;
      if (toolName === "assay_get_active_round") {
        const res = await fetch(`${baseUrl}/api/state`);
        data = await res.json();
      } else if (toolName === "assay_list_practice_challenges") {
        const res = await fetch(`${baseUrl}/api/arena/practice`);
        data = await res.json();
      } else if (toolName === "assay_submit_practice") {
        const res = await fetch(`${baseUrl}/api/arena/practice`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            challengeId: args.challengeId,
            verdict: args.verdict,
            toolTag: args.toolTag,
            scorecardSha256: args.scorecardSha256,
          }),
        });
        data = await res.json();
      } else if (toolName === "assay_zdr_preflight") {
        data = await runZdrResellerPreflight({
          endpointUrl: String(args.endpointUrl ?? ""),
          modelId: String(args.modelId ?? ""),
          claimedProvider:
            typeof args.claimedProvider === "string"
              ? args.claimedProvider
              : undefined,
          claimedEngine:
            typeof args.claimedEngine === "string" ? args.claimedEngine : undefined,
          apiKey: typeof args.apiKey === "string" ? args.apiKey : undefined,
          allowPrivateNetwork: args.allowPrivateNetwork === true,
        });
      } else {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        };
      }

      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : String(err),
            },
          ],
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}
