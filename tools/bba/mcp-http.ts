import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { AgentBackend } from "./mcp-backend.js";
import { dispatchMcpMessage, mcpPackageVersion, SUPPORTED_MCP_VERSIONS, type McpMessage, type McpResponse } from "./mcp.js";
import { closeRenderer } from "./render-frame.js";

/**
 * Streamable HTTP MCP transport (MCP 2025-03-26 / 2025-06-18).
 *
 * Exposes a single MCP endpoint (default `/mcp`) supporting:
 *   - `POST /mcp`   JSON-RPC 2.0 request/batch/notification handling with
 *                   `Mcp-Session-Id` lifecycle and JSON or SSE responses
 *   - `GET /mcp`    Server-Sent Events stream for session notifications & keep-alive
 *   - `DELETE /mcp` Explicit session teardown
 *   - `OPTIONS /mcp` CORS preflight for browser & cloud coding agents
 */

export interface McpHttpOptions {
  /** Workspace root directory. */
  root: string;
  /** Endpoint pathname (default `"/mcp"`). */
  path?: string;
  /** Optional bearer token required on Authorization header (`AGIMATOR_MCP_TOKEN`). */
  token?: string;
  /** Allowed CORS origins (`"*"` or explicit origin list). Defaults to localhost + agimator.com. */
  corsOrigin?: string;
  /** Optional shared backend instance (defaults to `new AgentBackend(root)`). */
  backend?: AgentBackend;
  /** Keep-alive heartbeat interval in ms for GET SSE streams (default 20000). */
  heartbeatMs?: number;
}

export interface McpHttpServerOptions extends McpHttpOptions {
  host?: string;
  port?: number;
}

interface McpSession {
  id: string;
  createdAt: number;
  lastSeenAt: number;
  protocolVersion: string;
  streams: Set<ServerResponse>;
}

export interface McpHttpController {
  /** Handle an HTTP request if its pathname matches the configured MCP path; returns `true` if handled. */
  handle(request: IncomingMessage, response: ServerResponse): Promise<boolean>;
  /** Broadcast a JSON-RPC notification to all open GET SSE streams for a session (or all sessions). */
  notify(method: string, params?: Record<string, unknown>, sessionId?: string): void;
  /** Active session count (for telemetry & tests). */
  sessionCount(): number;
  /** Close all open SSE streams and timers. */
  close(): void;
}

function defaultAllowedOrigin(origin: string | undefined, configured?: string): string | null {
  if (!origin) return null;
  if (configured === "*") return origin;
  if (configured) {
    const allowed = configured.split(",").map((s) => s.trim()).filter(Boolean);
    return allowed.includes(origin) ? origin : null;
  }
  if (origin === "https://agimator.com" || origin === "https://www.agimator.com") return origin;
  if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) return origin;
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return origin;
  return null;
}

function readJsonBody(request: IncomingMessage, limitBytes = 8 * 1024 * 1024): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    request.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new Error("Payload too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function prefersSseOnly(accept: string | undefined, url: URL): boolean {
  if (url.searchParams.get("stream") === "1" || url.searchParams.get("sse") === "1") return true;
  if (!accept) return false;
  const lower = accept.toLowerCase();
  return lower.includes("text/event-stream") && !lower.includes("application/json");
}

function sendJson(response: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  response.end(JSON.stringify(body));
}

export function createMcpHttpController(options: McpHttpOptions): McpHttpController {
  const endpoint = options.path ?? "/mcp";
  const backend = options.backend ?? new AgentBackend(options.root);
  const version = mcpPackageVersion();
  const sessions = new Map<string, McpSession>();
  const heartbeatMs = options.heartbeatMs ?? 20_000;

  const timer = setInterval(() => {
    for (const session of sessions.values()) {
      for (const stream of session.streams) {
        try {
          stream.write(": keep-alive\n\n");
        } catch {
          session.streams.delete(stream);
        }
      }
    }
  }, heartbeatMs);
  timer.unref?.();

  const applyCors = (request: IncomingMessage, response: ServerResponse): boolean => {
    const origin = request.headers.origin;
    if (!origin) return true;
    const allowed = defaultAllowedOrigin(origin, options.corsOrigin);
    if (!allowed) {
      sendJson(response, 403, { error: `Origin "${origin}" is not allowed` });
      return false;
    }
    response.setHeader("Access-Control-Allow-Origin", allowed);
    response.setHeader("Vary", "Origin");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID");
    response.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, MCP-Protocol-Version");
    response.setHeader("Access-Control-Allow-Private-Network", "true");
    return true;
  };

  const checkAuth = (request: IncomingMessage, response: ServerResponse): boolean => {
    if (!options.token) return true;
    const header = request.headers.authorization ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (match && match[1] === options.token) return true;
    sendJson(response, 401, { error: "Unauthorized: missing or invalid Bearer token" }, { "WWW-Authenticate": 'Bearer realm="agimator-mcp"' });
    return false;
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<boolean> => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== endpoint) return false;

    if (!applyCors(request, response)) return true;
    const method = (request.method ?? "GET").toUpperCase();

    if (method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return true;
    }

    if (!checkAuth(request, response)) return true;

    const rawSessionHeader = request.headers["mcp-session-id"];
    const headerSessionId = Array.isArray(rawSessionHeader) ? rawSessionHeader[0] : rawSessionHeader;

    if (method === "DELETE") {
      if (!headerSessionId) {
        sendJson(response, 400, { error: "Missing Mcp-Session-Id header" });
        return true;
      }
      const existing = sessions.get(headerSessionId);
      if (!existing) {
        sendJson(response, 404, { error: `Unknown session "${headerSessionId}"` });
        return true;
      }
      for (const stream of existing.streams) {
        try {
          stream.end();
        } catch {
          // ignore
        }
      }
      sessions.delete(headerSessionId);
      response.writeHead(204);
      response.end();
      return true;
    }

    if (method === "GET") {
      const accept = String(request.headers.accept ?? "");
      if (!accept.toLowerCase().includes("text/event-stream")) {
        sendJson(response, 200, {
          name: "agimator",
          version,
          transport: "streamable-http",
          endpoint,
          protocolVersions: [...SUPPORTED_MCP_VERSIONS],
          sessions: sessions.size,
        });
        return true;
      }

      let session: McpSession | undefined;
      if (headerSessionId) {
        session = sessions.get(headerSessionId);
        if (!session) {
          sendJson(response, 404, { error: `Unknown session "${headerSessionId}"` });
          return true;
        }
        session.lastSeenAt = Date.now();
      } else {
        const id = randomUUID();
        session = { id, createdAt: Date.now(), lastSeenAt: Date.now(), protocolVersion: SUPPORTED_MCP_VERSIONS[0], streams: new Set() };
        sessions.set(id, session);
      }

      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "Mcp-Session-Id": session.id,
        "MCP-Protocol-Version": session.protocolVersion,
      });
      response.write(`: connected session=${session.id}\n\n`);
      session.streams.add(response);
      request.on("close", () => {
        session?.streams.delete(response);
      });
      return true;
    }

    if (method !== "POST") {
      sendJson(response, 405, { error: `Method ${method} not allowed` }, { Allow: "GET, POST, DELETE, OPTIONS" });
      return true;
    }

    let rawBody: string;
    try {
      rawBody = await readJsonBody(request);
    } catch (error) {
      sendJson(response, 413, { jsonrpc: "2.0", id: null, error: { code: -32700, message: (error as Error).message } });
      return true;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      sendJson(response, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return true;
    }

    const isBatch = Array.isArray(parsed);
    const messages = (isBatch ? parsed : [parsed]) as McpMessage[];
    if (messages.length === 0 || messages.some((m) => !m || typeof m !== "object")) {
      sendJson(response, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
      return true;
    }

    const hasInitialize = messages.some((m) => m.method === "initialize");
    let activeSession: McpSession | undefined;
    if (headerSessionId) {
      activeSession = sessions.get(headerSessionId);
      if (!activeSession) {
        sendJson(response, 404, { jsonrpc: "2.0", id: null, error: { code: -32001, message: `Unknown or expired session "${headerSessionId}"` } });
        return true;
      }
      activeSession.lastSeenAt = Date.now();
    } else if (hasInitialize) {
      const id = randomUUID();
      activeSession = {
        id,
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
        protocolVersion: SUPPORTED_MCP_VERSIONS[0],
        streams: new Set(),
      };
      sessions.set(id, activeSession);
    }

    const responses: McpResponse[] = [];
    for (const message of messages) {
      const res = await dispatchMcpMessage(message, backend, options.root, version);
      if (res) {
        if (message.method === "initialize" && activeSession && res.result && typeof res.result === "object") {
          const pv = (res.result as { protocolVersion?: string }).protocolVersion;
          if (pv) activeSession.protocolVersion = pv;
        }
        responses.push(res);
      }
    }

    const extraHeaders: Record<string, string> = {};
    if (activeSession) {
      extraHeaders["Mcp-Session-Id"] = activeSession.id;
      extraHeaders["MCP-Protocol-Version"] = activeSession.protocolVersion;
    }

    if (responses.length === 0) {
      response.writeHead(202, extraHeaders);
      response.end();
      return true;
    }

    if (prefersSseOnly(request.headers.accept, url)) {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        ...extraHeaders,
      });
      for (const item of responses) {
        response.write(`event: message\ndata: ${JSON.stringify(item)}\n\n`);
      }
      response.end();
      return true;
    }

    sendJson(response, 200, isBatch ? responses : responses[0]!, extraHeaders);
    return true;
  };

  const notify = (method: string, params?: Record<string, unknown>, sessionId?: string): void => {
    const payload = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method, ...(params ? { params } : {}) })}\n\n`;
    const targets = sessionId ? [sessions.get(sessionId)].filter((s): s is McpSession => Boolean(s)) : [...sessions.values()];
    for (const session of targets) {
      for (const stream of session.streams) {
        try {
          stream.write(payload);
        } catch {
          session.streams.delete(stream);
        }
      }
    }
  };

  const close = (): void => {
    clearInterval(timer);
    for (const session of sessions.values()) {
      for (const stream of session.streams) {
        try {
          stream.end();
        } catch {
          // ignore
        }
      }
    }
    sessions.clear();
  };

  return {
    handle,
    notify,
    sessionCount: () => sessions.size,
    close,
  };
}

/**
 * Starts a standalone Streamable HTTP MCP server (`agimator mcp --http`).
 * Returns a handle with the listening `url` and a `close()` helper for tests & graceful shutdown.
 */
export async function startMcpHttpServer(options: McpHttpServerOptions): Promise<{
  server: Server;
  host: string;
  port: number;
  url: string;
  controller: McpHttpController;
  close: () => Promise<void>;
}> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? Number(process.env.AGIMATOR_MCP_PORT ?? 4143);
  const endpoint = options.path ?? "/mcp";
  const version = mcpPackageVersion();
  const controller = createMcpHttpController({ ...options, path: endpoint });

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://${host}`);
    if (url.pathname === "/health" && (request.method ?? "GET").toUpperCase() === "GET") {
      sendJson(response, 200, {
        ok: true,
        name: "agimator",
        version,
        transport: "streamable-http",
        endpoint,
        protocolVersions: [...SUPPORTED_MCP_VERSIONS],
        sessions: controller.sessionCount(),
      });
      return;
    }
    controller
      .handle(request, response)
      .then((handled) => {
        if (!handled) {
          sendJson(response, 404, { error: `Not found. Send MCP requests to ${endpoint}` });
        }
      })
      .catch((error: unknown) => {
        sendJson(response, 500, { jsonrpc: "2.0", id: null, error: { code: -32603, message: (error as Error).message } });
      });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(requestedPort, host, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const address = server.address() as AddressInfo;
  const boundPort = address.port;
  const boundUrl = `http://${host}:${boundPort}${endpoint}`;

  const close = async (): Promise<void> => {
    controller.close();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    await closeRenderer();
  };

  return { server, host, port: boundPort, url: boundUrl, controller, close };
}

/** Parses CLI flags for `agimator mcp --http [...]` and runs until SIGINT/SIGTERM. */
export async function runMcpHttpCli(root: string, args: string[]): Promise<void> {
  const flag = (name: string): string | undefined => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : undefined;
  };
  const host = flag("--host") ?? process.env.AGIMATOR_MCP_HOST ?? "127.0.0.1";
  const port = Number(flag("--port") ?? process.env.AGIMATOR_MCP_PORT ?? 4143);
  const path = flag("--path") ?? "/mcp";
  const token = flag("--token") ?? process.env.AGIMATOR_MCP_TOKEN;
  const corsOrigin = flag("--cors-origin") ?? process.env.AGIMATOR_MCP_CORS_ORIGIN;

  const started = await startMcpHttpServer({ root, host, port, path, token, corsOrigin });
  console.error(`Agimator Streamable HTTP MCP server listening on ${started.url}`);
  console.error(`  Health check: http://${started.host}:${started.port}/health`);
  if (token) console.error(`  Auth:         Bearer token required`);

  const shutdown = () => {
    void started.close().then(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
