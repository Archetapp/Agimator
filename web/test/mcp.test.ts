import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("bba mcp speaks MCP over stdio: initialize, list tools, describe, refuse a bad command", async () => {
  const child = spawn(process.execPath, ["build/tools/bba/cli.js", "mcp"], { cwd: ROOT, env: { ...process.env, BBA_EDITOR_URL: "http://127.0.0.1:9" }, stdio: ["pipe", "pipe", "ignore"] });
  const pending = new Map<number, (message: { result?: Record<string, unknown>; error?: unknown }) => void>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line) as { id: number; result?: Record<string, unknown>; error?: unknown };
    pending.get(message.id)?.(message);
  });
  let id = 0;
  const call = (method: string, params: unknown) => new Promise<{ result?: Record<string, unknown>; error?: unknown }>((resolveCall) => {
    pending.set(++id, resolveCall);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  try {
    const init = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    assert.equal(init.result!.protocolVersion, "2025-06-18");
    assert.match(String(init.result!.instructions), /run_command/);
    const tools = (await call("tools/list", {})).result!.tools as Array<{ name: string }>;
    for (const name of ["describe", "run_command", "render_frame", "apply_patch", "validate"]) assert.ok(tools.some((tool) => tool.name === name), name);
    const described = (await call("tools/call", { name: "describe", arguments: { doc: "depthButton" } })).result!;
    assert.match((described.content as Array<{ text: string }>)[0]!.text, /States/);
    const refused = (await call("tools/call", { name: "run_command", arguments: { command: "component.setLook", args: { doc: "depthButton", state: "pressed", part: "face", field: "text", value: 1 } } })).result!;
    assert.equal(refused.isError, true);
    assert.match((refused.content as Array<{ text: string }>)[0]!.text, /nothing changed/);
    assert.deepEqual((await call("nope", {})).error, { code: -32601, message: "Method not found: nope" });
  } finally {
    child.stdin.end();
    child.kill();
  }
});
