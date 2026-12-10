import { createInterface } from "node:readline";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Json } from "../../studio/core/index.js";
import { AgentBackend } from "./mcp-backend.js";
import { INSTRUCTIONS, PROMPTS, TOOLS } from "./mcp-tools.js";
import { closeRenderer } from "./render-frame.js";

export interface McpMessage {
  jsonrpc: "2.0";
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export const SUPPORTED_MCP_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;

export function mcpPackageVersion(): string {
  const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  return (JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8")) as { version: string }).version;
}

/**
 * Transport-agnostic JSON-RPC dispatcher shared by both stdio (`agimator mcp`)
 * and Streamable HTTP (`agimator mcp --http` / Studio `/mcp`).
 * Returns `null` for JSON-RPC notifications (messages without an `id`).
 */
export async function dispatchMcpMessage(
  message: McpMessage,
  backend: AgentBackend,
  root: string,
  version: string,
): Promise<McpResponse | null> {
  if (message.id === undefined) return null;
  const { id, method, params = {} } = message;
  const ok = (result: unknown): McpResponse => ({ jsonrpc: "2.0", id, result });
  const err = (code: number, text: string): McpResponse => ({ jsonrpc: "2.0", id, error: { code, message: text } });

  switch (method) {
    case "initialize": {
      const requested = String(params.protocolVersion ?? "");
      return ok({
        protocolVersion: (SUPPORTED_MCP_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : SUPPORTED_MCP_VERSIONS[0],
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: "agimator", version },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = TOOLS.find((candidate) => candidate.name === params.name);
      if (!tool) return err(-32602, `Unknown tool ${String(params.name)}`);
      try {
        return ok(await tool.call((params.arguments ?? {}) as Record<string, Json>, backend, root));
      } catch (error) {
        return ok({ content: [{ type: "text", text: `Failed: ${(error as Error).message}` }], isError: true });
      }
    }
    case "prompts/list":
      return ok({
        prompts: PROMPTS.map(({ name, description, arguments: args }) => ({
          name,
          description,
          ...(args ? { arguments: args } : {}),
        })),
      });
    case "prompts/get": {
      const prompt = PROMPTS.find((candidate) => candidate.name === params.name);
      if (!prompt) return err(-32602, `Unknown prompt ${String(params.name)}`);
      const rawArgs = (params.arguments ?? {}) as Record<string, unknown>;
      const stringArgs: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawArgs)) stringArgs[k] = String(v ?? "");
      return ok({ description: prompt.description, messages: prompt.messages(stringArgs) });
    }
    default:
      return err(-32601, `Method not found: ${String(method)}`);
  }
}

/**
 * `bba mcp`: a Model Context Protocol server on stdin and stdout (one JSON
 * message per line). Agents get the same commands as the editor, plus
 * describe, render_frame, validation and fixtures. Logs go to stderr.
 */
export function startMcp(root: string): void {
  const backend = new AgentBackend(root);
  const version = mcpPackageVersion();
  const lines = createInterface({ input: process.stdin });
  let queue = Promise.resolve();
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let message: McpMessage;
    try {
      message = JSON.parse(line) as McpMessage;
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
      return;
    }
    queue = queue
      .then(async () => {
        const response = await dispatchMcpMessage(message, backend, root, version);
        if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
      })
      .catch((error: unknown) => console.error(error));
  });
  lines.on("close", () => {
    void queue.then(() => closeRenderer()).then(() => process.exit(0));
  });
  console.error("Agimator MCP server ready on stdio");
}

/**
 * Calls one MCP tool from the command line, for sessions without the MCP
 * server connected: `bba mcp --call render_frame '{"doc":"levelButton"}'`.
 * Text goes to stdout; each image is saved as a PNG (to `--out`, numbered
 * when there are several, else a temporary file) and its path printed.
 * `bba mcp --list` prints every tool with its description.
 */
export async function callMcpTool(root: string, args: string[]): Promise<number> {
  if (args[0] === "--list") {
    for (const tool of TOOLS) console.log(`${tool.name}\n  ${tool.description}\n  args: ${JSON.stringify(tool.inputSchema)}\n`);
    return 0;
  }
  const [name, json = "{}", ...rest] = args;
  const tool = TOOLS.find((candidate) => candidate.name === name);
  if (!tool) {
    console.error(`No tool named "${String(name)}". Tools: ${TOOLS.map((candidate) => candidate.name).join(", ")}`);
    return 1;
  }
  let input: Record<string, Json>;
  try {
    input = JSON.parse(json) as Record<string, Json>;
  } catch (error) {
    console.error(`Arguments must be JSON: ${(error as Error).message}`);
    return 1;
  }
  const outIndex = rest.indexOf("--out");
  const out = outIndex >= 0 ? rest[outIndex + 1] : undefined;
  const result = (await tool.call(input, new AgentBackend(root), root)) as { content: Array<{ type: string; text?: string; data?: string }>; isError?: boolean };
  let images = 0;
  for (const item of result.content) {
    if (item.type === "text") console.log(item.text);
    if (item.type === "image" && item.data) {
      images += 1;
      const path = out ? (images > 1 ? out.replace(/(\.png)?$/, `-${images}.png`) : out) : join(tmpdir(), `bba-${name}-${Date.now()}-${images}.png`);
      writeFileSync(path, Buffer.from(item.data, "base64"));
      console.log(`image: ${path}`);
    }
  }
  await closeRenderer();
  return result.isError ? 1 : 0;
}
