import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startMcpHttpServer } from "../../tools/bba/mcp-http.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("Streamable HTTP MCP: initialize, session lifecycle, tools/list, tools/call, batch, SSE, notification, and DELETE", async () => {
  const prevEditorUrl = process.env.BBA_EDITOR_URL;
  process.env.BBA_EDITOR_URL = "http://127.0.0.1:9";
  const server = await startMcpHttpServer({ root: ROOT, host: "127.0.0.1", port: 0 });
  try {
    // Health endpoint
    const healthRes = await fetch(`http://${server.host}:${server.port}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; transport: string; endpoint: string };
    assert.equal(health.ok, true);
    assert.equal(health.transport, "streamable-http");
    assert.equal(health.endpoint, "/mcp");

    // GET /mcp metadata (non-SSE Accept)
    const infoRes = await fetch(server.url, { headers: { Accept: "application/json" } });
    assert.equal(infoRes.status, 200);
    const info = (await infoRes.json()) as { name: string; transport: string };
    assert.equal(info.name, "agimator");
    assert.equal(info.transport, "streamable-http");

    // 1. Initialize creates a session and returns Mcp-Session-Id
    const initRes = await fetch(server.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "remote-agent", version: "1.0" } },
      }),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get("mcp-session-id");
    assert.ok(sessionId && sessionId.length > 10, "expected Mcp-Session-Id header");
    const initBody = (await initRes.json()) as { result: { protocolVersion: string; serverInfo: { name: string } } };
    assert.equal(initBody.result.protocolVersion, "2025-06-18");
    assert.equal(initBody.result.serverInfo.name, "agimator");
    assert.equal(server.controller.sessionCount(), 1);

    // 2. Notification returns 202 Accepted with no body
    const notifRes = await fetch(server.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Mcp-Session-Id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    assert.equal(notifRes.status, 202);

    // 3. tools/list over JSON
    const listRes = await fetch(server.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "Mcp-Session-Id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    assert.ok(listBody.result.tools.some((t) => t.name === "describe"));
    assert.ok(listBody.result.tools.some((t) => t.name === "run_command"));

    // 4. tools/call over SSE stream (Accept: text/event-stream)
    const sseRes = await fetch(server.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream", "Mcp-Session-Id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "describe", arguments: { doc: "depthButton" } } }),
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get("content-type") ?? "", /text\/event-stream/);
    const sseText = await sseRes.text();
    assert.match(sseText, /^event: message\ndata: /m);
    assert.match(sseText, /States/);

    // 5. Batch JSON-RPC request
    const batchRes = await fetch(server.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "Mcp-Session-Id": sessionId },
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 4, method: "ping" },
        { jsonrpc: "2.0", id: 5, method: "prompts/list" },
      ]),
    });
    assert.equal(batchRes.status, 200);
    const batchBody = (await batchRes.json()) as Array<{ id: number; result?: unknown }>;
    assert.equal(batchBody.length, 2);
    assert.equal(batchBody[0]!.id, 4);
    assert.equal(batchBody[1]!.id, 5);

    // 6. Unknown session ID returns 404
    const missingSessionRes = await fetch(server.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Mcp-Session-Id": "does-not-exist" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 6, method: "ping" }),
    });
    assert.equal(missingSessionRes.status, 404);

    // 7. DELETE tears down session
    const deleteRes = await fetch(server.url, {
      method: "DELETE",
      headers: { "Mcp-Session-Id": sessionId },
    });
    assert.equal(deleteRes.status, 204);
    assert.equal(server.controller.sessionCount(), 0);
  } finally {
    await server.close();
    if (prevEditorUrl === undefined) delete process.env.BBA_EDITOR_URL;
    else process.env.BBA_EDITOR_URL = prevEditorUrl;
  }
});

test("Streamable HTTP MCP enforces Bearer token auth and CORS origin checks", async () => {
  const server = await startMcpHttpServer({
    root: ROOT,
    host: "127.0.0.1",
    port: 0,
    token: "super-secret-token",
    corsOrigin: "https://agent.example.com",
  });
  try {
    // Missing token -> 401
    const unauth = await fetch(server.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    assert.equal(unauth.status, 401);

    // Disallowed origin -> 403
    const badOrigin = await fetch(server.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer super-secret-token",
        Origin: "https://evil.example.net",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
    });
    assert.equal(badOrigin.status, 403);

    // Valid token + allowed origin -> 200 with CORS headers
    const ok = await fetch(server.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer super-secret-token",
        Origin: "https://agent.example.com",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" }),
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("access-control-allow-origin"), "https://agent.example.com");
  } finally {
    await server.close();
  }
});
