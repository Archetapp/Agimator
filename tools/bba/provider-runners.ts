import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import Anthropic from "@anthropic-ai/sdk";
import type { Json } from "../../studio/core/index.js";
import type { AgentBackend } from "./mcp-backend.js";
import { TOOLS, type Content } from "./mcp-tools.js";
import type { ChatAttachment, ChatEvent } from "./agent-chat.js";

const MAX_TURNS = 24;

export interface ToolOutcome {
  ok: boolean;
  text: string;
  image?: string;
  content: Content[];
}

export interface RunnerCallbacks {
  emit: (event: ChatEvent) => void;
  record: (event: ChatEvent) => void;
  pushTranscript: (event: ChatEvent) => void;
  setAbort: (abort: (() => void) | null) => void;
  /** Drains any live user steering messages sent while the agent is mid-run. */
  takeSteers?: () => Array<{ text: string; context: string; attachments?: ChatAttachment[] }>;
}

function formatSteerNote(steers: Array<{ text: string; context: string; attachments?: ChatAttachment[] }>): string {
  return steers
    .map((s) => `[Live user steering while you are working · Editor selection: ${s.context}]\n${s.text}`)
    .join("\n\n");
}

function parseDataUrl(dataUrl: string): { mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; data: string } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  const mime = (match[1] === "image/jpg" ? "image/jpeg" : match[1]) as "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  return { mimeType: mime, data: match[2]! };
}

export interface CliSessionRef {
  sessionId: string | null;
}

/** Validates required keys before invoking an MCP tool locally. */
function inputProblem(input: unknown, schema: Record<string, unknown>): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return "Input must be an object";
  for (const key of (schema.required as string[] | undefined) ?? []) {
    if (!(key in input)) return `Missing "${key}"`;
  }
  return null;
}

/** Runs one Agimator MCP tool directly in-process and records its events for the dock. */
export async function executeLocalTool(
  id: string,
  name: string,
  input: Json,
  backend: AgentBackend,
  root: string,
  callbacks: RunnerCallbacks,
): Promise<ToolOutcome> {
  const tool = TOOLS.find((candidate) => candidate.name === name);
  callbacks.record({ type: "tool", id, name, input });
  const problem = tool ? inputProblem(input, tool.inputSchema) : `No tool named ${name}`;
  if (problem || !tool) {
    const message = problem ?? `No tool named ${name}`;
    callbacks.record({ type: "result", id, ok: false, text: message });
    return { ok: false, text: message, content: [{ type: "text", text: JSON.stringify({ INVALID_JSON: JSON.stringify(input), problem: message }) }] };
  }
  const outcome = await tool.call(input as Record<string, Json>, backend, root);
  const imageBlock = outcome.content.find((block) => block.type === "image");
  const words = outcome.content
    .filter((block): block is Extract<Content, { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("\n");
  const image = imageBlock && imageBlock.type === "image" ? imageBlock.data : undefined;
  callbacks.record({ type: "result", id, ok: !outcome.isError, text: words.slice(0, 600), ...(image ? { image } : {}) });
  return { ok: !outcome.isError, text: words, image, content: outcome.content };
}

/** Strips MCP server namespace prefixes (`mcp__agimator__run_command` -> `run_command`). */
export function normalizeToolName(raw: string): string {
  return raw.replace(/^mcp__[^_]+__/, "");
}

/** Recursively strips JSON Schema keywords that Gemini function declarations reject. */
export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return { type: "object" };
  const source = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === "additionalProperties" || key === "$schema" || key === "default") continue;
    if (key === "properties" && value && typeof value === "object" && !Array.isArray(value)) {
      const props: Record<string, unknown> = {};
      for (const [propKey, propVal] of Object.entries(value as Record<string, unknown>)) {
        props[propKey] = sanitizeGeminiSchema(propVal);
      }
      out.properties = props;
    } else if (key === "items") {
      out.items = sanitizeGeminiSchema(value);
    } else if (key === "anyOf" || key === "oneOf") {
      if (Array.isArray(value) && value.length > 0) {
        const first = value.find((entry) => entry && typeof entry === "object" && (entry as Record<string, unknown>).type !== "null") ?? value[0];
        Object.assign(out, sanitizeGeminiSchema(first));
      }
    } else {
      out[key] = value;
    }
  }
  if (!out.type) out.type = out.properties ? "object" : "string";
  return out;
}

/* ==========================================================================
   1. Claude Direct API (Anthropic SDK)
   ========================================================================== */

function toAnthropicContent(content: Content[]): Anthropic.Messages.ToolResultBlockParam["content"] {
  return content.map((block) =>
    block.type === "text"
      ? { type: "text" as const, text: block.text }
      : { type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: block.data } },
  );
}

export async function runClaudeApi(
  options: {
    apiKey?: string;
    model: string;
    system: string;
    messages: Anthropic.Messages.MessageParam[];
    backend: AgentBackend;
    root: string;
  },
  callbacks: RunnerCallbacks,
): Promise<void> {
  const client = options.apiKey ? new Anthropic({ apiKey: options.apiKey }) : new Anthropic();
  const tools: Anthropic.Messages.Tool[] = TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema as Anthropic.Messages.Tool.InputSchema,
  }));

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const stream = client.messages.stream({
      model: options.model,
      max_tokens: 16384,
      system: options.system,
      tools,
      messages: options.messages,
    });
    callbacks.setAbort(() => stream.abort());
    stream.on("text", (delta) => callbacks.emit({ type: "text", delta }));
    const message = await stream.finalMessage();
    const said = message.content
      .filter((block): block is Anthropic.Messages.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");
    if (said) callbacks.pushTranscript({ type: "text", delta: said });
    options.messages.push({ role: "assistant", content: message.content as Anthropic.Messages.ContentBlockParam[] });
    const uses = message.content.filter((block): block is Anthropic.Messages.ToolUseBlock => block.type === "tool_use");
    if (message.stop_reason !== "tool_use" || uses.length === 0) {
      callbacks.record({ type: "done", stop: message.stop_reason ?? "end_turn" });
      return;
    }
    const results: Anthropic.Messages.ContentBlockParam[] = await Promise.all(
      uses.map(async (use) => {
        const outcome = await executeLocalTool(use.id, use.name, use.input as Json, options.backend, options.root, callbacks);
        return {
          type: "tool_result" as const,
          tool_use_id: use.id,
          ...(outcome.ok ? {} : { is_error: true }),
          content: toAnthropicContent(outcome.content),
        };
      }),
    );
    const steers = callbacks.takeSteers?.() ?? [];
    if (steers.length > 0) {
      for (const s of steers) {
        for (const att of s.attachments ?? []) {
          const parsed = parseDataUrl(att.dataUrl);
          if (parsed) {
            results.push({ type: "image", source: { type: "base64", media_type: parsed.mimeType, data: parsed.data } });
          }
        }
      }
      results.push({ type: "text", text: formatSteerNote(steers) });
    }
    options.messages.push({ role: "user", content: results });
  }
  callbacks.record({ type: "done", stop: "turn limit" });
}

/* ==========================================================================
   2. ChatGPT / OpenAI Direct API (native fetch + SSE streaming)
   ========================================================================== */

export type OpenAiMessage = Record<string, unknown>;

async function* readSseJson(stream: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          yield JSON.parse(payload) as Record<string, unknown>;
        } catch {
          // Ignore malformed keepalive chunks
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function runOpenAiApi(
  options: {
    apiKey: string;
    model: string;
    system: string;
    messages: OpenAiMessage[];
    backend: AgentBackend;
    root: string;
  },
  callbacks: RunnerCallbacks,
): Promise<void> {
  const tools = TOOLS.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  }));

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const controller = new AbortController();
    callbacks.setAbort(() => controller.abort());
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: options.model,
        stream: true,
        messages: [{ role: "system", content: options.system }, ...options.messages],
        tools,
      }),
      signal: controller.signal,
    });

    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => response.statusText);
      throw new Error(`OpenAI API ${response.status}: ${errText.slice(0, 300)}`);
    }

    let text = "";
    const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();
    let finishReason = "stop";

    for await (const chunk of readSseJson(response.body)) {
      const choices = chunk.choices as Array<{
        finish_reason?: string | null;
        delta?: {
          content?: string | null;
          tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
        };
      }> | undefined;
      const choice = choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta;
      if (delta?.content) {
        text += delta.content;
        callbacks.emit({ type: "text", delta: delta.content });
      }
      for (const tc of delta?.tool_calls ?? []) {
        const idx = tc.index ?? 0;
        const existing = toolCalls.get(idx) ?? { id: tc.id ?? `call_${turn}_${idx}`, name: "", arguments: "" };
        if (tc.id) existing.id = tc.id;
        if (tc.function?.name) existing.name += tc.function.name;
        if (tc.function?.arguments) existing.arguments += tc.function.arguments;
        toolCalls.set(idx, existing);
      }
    }

    if (text) callbacks.pushTranscript({ type: "text", delta: text });
    const orderedCalls = [...toolCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call);

    const assistantMsg: OpenAiMessage = {
      role: "assistant",
      content: text || null,
      ...(orderedCalls.length > 0
        ? {
            tool_calls: orderedCalls.map((call) => ({
              id: call.id,
              type: "function",
              function: { name: call.name, arguments: call.arguments || "{}" },
            })),
          }
        : {}),
    };
    options.messages.push(assistantMsg);

    if (orderedCalls.length === 0) {
      callbacks.record({ type: "done", stop: finishReason });
      return;
    }

    const renderedImages: Array<{ name: string; data: string }> = [];
    for (const call of orderedCalls) {
      let parsedInput: Json = {};
      try {
        parsedInput = JSON.parse(call.arguments || "{}") as Json;
      } catch {
        parsedInput = { raw: call.arguments };
      }
      const outcome = await executeLocalTool(call.id, call.name, parsedInput, options.backend, options.root, callbacks);
      options.messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: outcome.text || (outcome.ok ? "ok" : "error"),
      });
      if (outcome.image) renderedImages.push({ name: call.name, data: outcome.image });
    }
    if (renderedImages.length > 0) {
      options.messages.push({
        role: "user",
        content: [
          { type: "text", text: "Rendered image(s) from the tool call above:" },
          ...renderedImages.map((img) => ({
            type: "image_url",
            image_url: { url: `data:image/png;base64,${img.data}` },
          })),
        ],
      });
    }
    const steers = callbacks.takeSteers?.() ?? [];
    if (steers.length > 0) {
      const steerAtts = steers.flatMap((s) => s.attachments ?? []);
      if (steerAtts.length > 0) {
        options.messages.push({
          role: "user",
          content: [
            { type: "text", text: formatSteerNote(steers) },
            ...steerAtts.map((att) => ({ type: "image_url", image_url: { url: att.dataUrl } })),
          ],
        });
      } else {
        options.messages.push({ role: "user", content: formatSteerNote(steers) });
      }
    }
  }
  callbacks.record({ type: "done", stop: "turn limit" });
}

/* ==========================================================================
   3. Google / Gemini Direct API (native fetch + SSE streaming)
   ========================================================================== */

export type GeminiContent = { role: "user" | "model"; parts: Array<Record<string, unknown>> };

export async function runGeminiApi(
  options: {
    apiKey: string;
    model: string;
    system: string;
    contents: GeminiContent[];
    backend: AgentBackend;
    root: string;
  },
  callbacks: RunnerCallbacks,
): Promise<void> {
  const functionDeclarations = TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: sanitizeGeminiSchema(tool.inputSchema),
  }));

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const controller = new AbortController();
    callbacks.setAbort(() => controller.abort());
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(options.model)}:streamGenerateContent?alt=sse`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": options.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: options.system }] },
        contents: options.contents,
        tools: [{ functionDeclarations }],
      }),
      signal: controller.signal,
    });

    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => response.statusText);
      throw new Error(`Google Gemini API ${response.status}: ${errText.slice(0, 300)}`);
    }

    let text = "";
    const modelParts: Array<Record<string, unknown>> = [];
    const functionCalls: Array<{ id: string; name: string; args: Record<string, Json> }> = [];
    let finishReason = "STOP";

    for await (const chunk of readSseJson(response.body)) {
      const candidates = chunk.candidates as Array<{
        finishReason?: string;
        content?: { parts?: Array<Record<string, unknown>> };
      }> | undefined;
      const candidate = candidates?.[0];
      if (!candidate) continue;
      if (candidate.finishReason) finishReason = candidate.finishReason;
      for (const part of candidate.content?.parts ?? []) {
        if (typeof part.text === "string" && part.text) {
          text += part.text;
          callbacks.emit({ type: "text", delta: part.text });
        }
        if (part.functionCall && typeof part.functionCall === "object") {
          const fc = part.functionCall as { name?: string; args?: Record<string, Json> };
          if (fc.name) {
            const id = `gemini_${turn}_${functionCalls.length}`;
            functionCalls.push({ id, name: fc.name, args: fc.args ?? {} });
            modelParts.push(part);
          }
        }
      }
    }

    if (text) {
      callbacks.pushTranscript({ type: "text", delta: text });
      modelParts.unshift({ text });
    }
    if (modelParts.length > 0) {
      options.contents.push({ role: "model", parts: modelParts });
    }

    if (functionCalls.length === 0) {
      callbacks.record({ type: "done", stop: finishReason });
      return;
    }

    const responseParts: Array<Record<string, unknown>> = [];
    for (const call of functionCalls) {
      const outcome = await executeLocalTool(call.id, call.name, call.args as Json, options.backend, options.root, callbacks);
      responseParts.push({
        functionResponse: {
          name: call.name,
          response: { ok: outcome.ok, result: outcome.text || (outcome.ok ? "ok" : "error") },
        },
      });
      if (outcome.image) {
        responseParts.push({
          inlineData: { mimeType: "image/png", data: outcome.image },
        });
      }
    }
    const steers = callbacks.takeSteers?.() ?? [];
    if (steers.length > 0) {
      for (const s of steers) {
        for (const att of s.attachments ?? []) {
          const parsed = parseDataUrl(att.dataUrl);
          if (parsed) {
            responseParts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.data } });
          }
        }
      }
      responseParts.push({ text: formatSteerNote(steers) });
    }
    options.contents.push({ role: "user", parts: responseParts });
  }
  callbacks.record({ type: "done", stop: "turn limit" });
}

/* ==========================================================================
   4. Account CLI Runners (Claude Code, Codex/ChatGPT, Gemini CLI + Agimator MCP)
   ========================================================================== */

function extractToolResultDisplay(content: unknown): { text: string; image?: string } {
  if (typeof content === "string") return { text: content.slice(0, 600) };
  if (Array.isArray(content)) {
    const texts: string[] = [];
    let image: string | undefined;
    for (const item of content) {
      if (!item || typeof item !== "object") continue;
      const block = item as Record<string, unknown>;
      if (block.type === "text" && typeof block.text === "string") {
        const cleaned = block.text.trim();
        if (cleaned && !/^\[Image:\s*source:/i.test(cleaned)) texts.push(block.text);
      }
      if (block.type === "image") {
        const src = block.source as { data?: string } | undefined;
        if (typeof src?.data === "string") image = src.data;
        else if (typeof block.data === "string") image = block.data;
      }
    }
    return { text: texts.join("\n").slice(0, 600), ...(image ? { image } : {}) };
  }
  return { text: "" };
}

function attachProcessAbort(child: ChildProcess, callbacks: RunnerCallbacks): void {
  callbacks.setAbort(() => {
    try {
      child.kill("SIGTERM");
    } catch {
      // Already exited
    }
  });
}

export async function runClaudeCli(
  options: {
    cliPath: string;
    model: string;
    system: string;
    prompt: string;
    root: string;
    editorUrl: string;
    session: CliSessionRef;
    attachmentDir?: string;
  },
  callbacks: RunnerCallbacks,
): Promise<void> {
  const bbaCli = join(options.root, "build/tools/bba/cli.js");
  const mcpConfig = JSON.stringify({
    mcpServers: {
      agimator: {
        command: process.execPath,
        args: [bbaCli, "mcp"],
        env: { BBA_EDITOR_URL: options.editorUrl },
      },
    },
  });

  const args = [
    "-p",
    options.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--tools",
    options.attachmentDir ? "Read" : "",
    "--mcp-config",
    mcpConfig,
    "--strict-mcp-config",
    "--permission-mode",
    "bypassPermissions",
  ];
  if (options.attachmentDir) args.push("--add-dir", options.attachmentDir);
  if (options.model) args.push("--model", options.model);
  if (options.session.sessionId) {
    args.push("--resume", options.session.sessionId);
  } else {
    args.push("--system-prompt", options.system);
  }

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(options.cliPath, args, {
      cwd: options.root,
      env: { ...process.env, BBA_EDITOR_URL: options.editorUrl },
      stdio: ["ignore", "pipe", "pipe"],
    });
    attachProcessAbort(child, callbacks);

    let streamedText = "";
    let sawDone = false;
    let stderrText = "";
    const seenToolIds = new Set<string>();

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrText += chunk.toString("utf8");
    });

    const rl = createInterface({ input: child.stdout! });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      if (typeof event.session_id === "string" && event.session_id) {
        options.session.sessionId = event.session_id;
      }

      if (event.type === "stream_event") {
        const inner = event.event as Record<string, unknown> | undefined;
        if (inner?.type === "content_block_delta") {
          const delta = inner.delta as { type?: string; text?: string } | undefined;
          if (delta?.type === "text_delta" && delta.text) {
            streamedText += delta.text;
            callbacks.emit({ type: "text", delta: delta.text });
          }
        }
        return;
      }

      if (event.type === "assistant") {
        if (streamedText) {
          callbacks.pushTranscript({ type: "text", delta: streamedText });
          streamedText = "";
        }
        const message = event.message as { content?: Array<Record<string, unknown>> } | undefined;
        for (const block of message?.content ?? []) {
          if (block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string" && !seenToolIds.has(block.id)) {
            seenToolIds.add(block.id);
            callbacks.record({
              type: "tool",
              id: block.id,
              name: normalizeToolName(block.name),
              input: (block.input ?? {}) as Json,
            });
          }
        }
        return;
      }

      if (event.type === "user") {
        const message = event.message as { content?: Array<Record<string, unknown>> } | undefined;
        for (const block of message?.content ?? []) {
          if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
            const display = extractToolResultDisplay(block.content);
            callbacks.record({
              type: "result",
              id: block.tool_use_id,
              ok: !block.is_error,
              text: display.text,
              ...(display.image ? { image: display.image } : {}),
            });
          }
        }
        return;
      }

      if (event.type === "result") {
        if (streamedText) {
          callbacks.pushTranscript({ type: "text", delta: streamedText });
          streamedText = "";
        }
        sawDone = true;
        if (event.is_error) {
          callbacks.record({ type: "error", message: String(event.result ?? "Claude sign-in session returned an error") });
        } else {
          callbacks.record({ type: "done", stop: String(event.stop_reason ?? "end_turn") });
        }
      }
    });

    child.on("error", (error) => rejectPromise(error));
    child.on("close", (code) => {
      if (streamedText) {
        callbacks.pushTranscript({ type: "text", delta: streamedText });
        streamedText = "";
      }
      if (!sawDone) {
        if (code && code !== 0) {
          const cleanErr = stderrText.trim().split(/\r?\n/).slice(-3).join(" ");
          callbacks.record({ type: "error", message: cleanErr || `Claude CLI exited with code ${code}` });
        } else {
          callbacks.record({ type: "done", stop: "end_turn" });
        }
      }
      resolvePromise();
    });
  });
}

export async function runCodexCli(
  options: {
    cliPath: string;
    model: string;
    system: string;
    prompt: string;
    root: string;
    editorUrl: string;
    session: CliSessionRef;
    attachmentPaths?: string[];
  },
  callbacks: RunnerCallbacks,
): Promise<void> {
  const bbaCli = join(options.root, "build/tools/bba/cli.js");
  const mcpFlags = [
    "-c",
    `mcp_servers.agimator.command=${JSON.stringify(process.execPath)}`,
    "-c",
    `mcp_servers.agimator.args=${JSON.stringify([bbaCli, "mcp"])}`,
    "-c",
    `mcp_servers.agimator.env.BBA_EDITOR_URL=${JSON.stringify(options.editorUrl)}`,
  ];

  const isResume = Boolean(options.session.sessionId);
  const fullPrompt = isResume
    ? options.prompt
    : `System instructions:\n${options.system}\n\nImportant: Use the \`agimator\` MCP server tools for all workspace reads, edits, renders, and widgets.\n\nUser request:\n${options.prompt}`;

  const args = isResume
    ? ["exec", "resume", options.session.sessionId!, "--json", "--skip-git-repo-check", ...mcpFlags]
    : ["exec", "--json", "--skip-git-repo-check", "-s", "read-only", ...mcpFlags];

  if (options.model) args.push("-m", options.model);
  for (const imagePath of options.attachmentPaths ?? []) args.push("-i", imagePath);
  args.push(fullPrompt);

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(options.cliPath, args, {
      cwd: options.root,
      env: { ...process.env, BBA_EDITOR_URL: options.editorUrl },
      stdio: ["ignore", "pipe", "pipe"],
    });
    attachProcessAbort(child, callbacks);

    let sawDone = false;
    let stderrText = "";
    const seenToolIds = new Set<string>();

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrText += chunk.toString("utf8");
    });

    const rl = createInterface({ input: child.stdout! });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      if (event.type === "thread.started" && typeof event.thread_id === "string") {
        options.session.sessionId = event.thread_id;
        return;
      }

      if (event.type === "item.started") {
        const item = event.item as Record<string, unknown> | undefined;
        if (item?.type === "mcp_tool_call") {
          const id = String(item.id ?? `codex_${Date.now()}`);
          if (!seenToolIds.has(id)) {
            seenToolIds.add(id);
            callbacks.record({
              type: "tool",
              id,
              name: normalizeToolName(String(item.tool ?? item.name ?? "mcp_tool")),
              input: (item.arguments ?? item.input ?? {}) as Json,
            });
          }
        }
        return;
      }

      if (event.type === "item.completed") {
        const item = event.item as Record<string, unknown> | undefined;
        if (!item) return;
        if (item.type === "agent_message" && typeof item.text === "string" && item.text) {
          callbacks.record({ type: "text", delta: item.text });
        } else if (item.type === "mcp_tool_call") {
          const id = String(item.id ?? `codex_${Date.now()}`);
          if (!seenToolIds.has(id)) {
            seenToolIds.add(id);
            callbacks.record({
              type: "tool",
              id,
              name: normalizeToolName(String(item.tool ?? item.name ?? "mcp_tool")),
              input: (item.arguments ?? item.input ?? {}) as Json,
            });
          }
          const resultObj = item.result as { content?: unknown } | undefined;
          const display = extractToolResultDisplay(resultObj?.content ?? item.output ?? "");
          const ok = !item.error && item.status !== "failed";
          const errMsg = typeof item.error === "string" ? item.error : (item.error as { message?: string } | undefined)?.message;
          callbacks.record({
            type: "result",
            id,
            ok,
            text: ok ? display.text : (errMsg ?? display.text ?? "Tool failed"),
            ...(display.image ? { image: display.image } : {}),
          });
        }
        return;
      }

      if (event.type === "error" || event.type === "turn.failed") {
        sawDone = true;
        const errObj = event.error as { message?: string } | string | undefined;
        const message = typeof errObj === "string" ? errObj : (errObj?.message ?? String(event.message ?? "ChatGPT turn failed"));
        callbacks.record({ type: "error", message });
        return;
      }

      if (event.type === "turn.completed") {
        sawDone = true;
        callbacks.record({ type: "done", stop: "end_turn" });
      }
    });

    child.on("error", (error) => rejectPromise(error));
    child.on("close", (code) => {
      if (!sawDone) {
        if (code && code !== 0) {
          const cleanErr = stderrText.trim().split(/\r?\n/).slice(-3).join(" ");
          callbacks.record({ type: "error", message: cleanErr || `Codex CLI exited with code ${code}` });
        } else {
          callbacks.record({ type: "done", stop: "end_turn" });
        }
      }
      resolvePromise();
    });
  });
}

export async function runGeminiCli(
  options: {
    cliPath: string;
    model: string;
    system: string;
    prompt: string;
    root: string;
    editorUrl: string;
    googleCloudProject?: string;
    session: CliSessionRef;
  },
  callbacks: RunnerCallbacks,
): Promise<void> {
  const bbaCli = join(options.root, "build/tools/bba/cli.js");
  const tempSettingsFile = join(tmpdir(), `agimator-gemini-mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.json`);
  writeFileSync(
    tempSettingsFile,
    JSON.stringify({
      security: { auth: { selectedType: "oauth-personal" } },
      mcpServers: {
        agimator: {
          command: process.execPath,
          args: [bbaCli, "mcp"],
          env: { BBA_EDITOR_URL: options.editorUrl },
          trust: true,
        },
      },
    }),
    { mode: 0o600 },
  );

  const isResume = Boolean(options.session.sessionId);
  const fullPrompt = isResume
    ? options.prompt
    : `System instructions:\n${options.system}\n\nImportant: Use the \`agimator\` MCP server tools for all workspace reads, edits, renders, and widgets.\n\nUser request:\n${options.prompt}`;

  const args = ["-o", "stream-json", "--approval-mode", "yolo"];
  if (options.model) args.push("-m", options.model);
  if (options.session.sessionId) args.push("--resume", options.session.sessionId);
  args.push(fullPrompt);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    BBA_EDITOR_URL: options.editorUrl,
    GEMINI_CLI_SYSTEM_SETTINGS_PATH: tempSettingsFile,
    ...(options.googleCloudProject ? { GOOGLE_CLOUD_PROJECT: options.googleCloudProject } : {}),
  };

  try {
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(options.cliPath, args, {
        cwd: options.root,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      attachProcessAbort(child, callbacks);

      let sawDone = false;
      let streamedText = "";
      let plainOutput = "";

      child.stderr?.on("data", (chunk: Buffer) => {
        plainOutput += chunk.toString("utf8");
      });

      const rl = createInterface({ input: child.stdout! });
      rl.on("line", (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        if (!trimmed.startsWith("{")) {
          plainOutput += `${trimmed}\n`;
          return;
        }
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          plainOutput += `${trimmed}\n`;
          return;
        }

        if (event.type === "init" && typeof event.session_id === "string") {
          options.session.sessionId = event.session_id;
          return;
        }

        if (event.type === "message" && event.role === "assistant" && typeof event.content === "string" && event.content) {
          streamedText += event.content;
          callbacks.emit({ type: "text", delta: event.content });
          return;
        }

        if (event.type === "tool_use") {
          if (streamedText) {
            callbacks.pushTranscript({ type: "text", delta: streamedText });
            streamedText = "";
          }
          callbacks.record({
            type: "tool",
            id: String(event.tool_id ?? `gemini_${Date.now()}`),
            name: normalizeToolName(String(event.tool_name ?? "tool")),
            input: (event.parameters ?? {}) as Json,
          });
          return;
        }

        if (event.type === "tool_result") {
          const display = extractToolResultDisplay(event.output);
          callbacks.record({
            type: "result",
            id: String(event.tool_id ?? ""),
            ok: event.status !== "error",
            text: display.text,
            ...(display.image ? { image: display.image } : {}),
          });
          return;
        }

        if (event.type === "error") {
          sawDone = true;
          callbacks.record({ type: "error", message: String(event.message ?? "Google Gemini error") });
          return;
        }

        if (event.type === "result") {
          if (streamedText) {
            callbacks.pushTranscript({ type: "text", delta: streamedText });
            streamedText = "";
          }
          sawDone = true;
          if (event.status === "error") {
            const err = event.error as { message?: string } | undefined;
            callbacks.record({ type: "error", message: err?.message ?? "Google Gemini returned an error" });
          } else {
            callbacks.record({ type: "done", stop: "end_turn" });
          }
        }
      });

      child.on("error", (error) => rejectPromise(error));
      child.on("close", (code) => {
        if (streamedText) {
          callbacks.pushTranscript({ type: "text", delta: streamedText });
          streamedText = "";
        }
        if (!sawDone) {
          const clean = plainOutput.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "").trim();
          if (clean.includes("GOOGLE_CLOUD_PROJECT")) {
            callbacks.record({
              type: "error",
              message: "This Google account requires a Google Cloud Project ID for Gemini CLI. Enter your Google Cloud Project ID or paste a Google AI Studio API key in Google settings.",
            });
          } else if (code && code !== 0) {
            callbacks.record({ type: "error", message: clean.split(/\r?\n/).slice(-3).join(" ") || `Gemini CLI exited with code ${code}` });
          } else if (clean && !streamedText) {
            callbacks.record({ type: "error", message: clean.split(/\r?\n/).slice(-3).join(" ") });
          } else {
            callbacks.record({ type: "done", stop: "end_turn" });
          }
        }
        resolvePromise();
      });
    });
  } finally {
    rmSync(tempSettingsFile, { force: true });
  }
}

/** Ensures `<root>/.agents/mcp_config.json` exposes the live Agimator MCP server for Antigravity CLI (`agy`). */
function ensureAntigravityMcpConfig(root: string, editorUrl: string): void {
  const bbaCli = join(root, "build/tools/bba/cli.js");
  const agentsDir = join(root, ".agents");
  const configPath = join(agentsDir, "mcp_config.json");
  let existing: { mcpServers?: Record<string, unknown> } = {};
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync(configPath, "utf8")) as { mcpServers?: Record<string, unknown> };
      if (parsed && typeof parsed === "object") existing = parsed;
    } catch {
      existing = {};
    }
  }
  const next = {
    ...existing,
    mcpServers: {
      ...(existing.mcpServers ?? {}),
      agimator: {
        command: process.execPath,
        args: [bbaCli, "mcp"],
        env: { BBA_EDITOR_URL: editorUrl },
      },
    },
  };
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
}

export async function runAntigravityCli(
  options: {
    cliPath: string;
    model: string;
    system: string;
    prompt: string;
    root: string;
    editorUrl: string;
    session: CliSessionRef;
    attachmentDir?: string;
  },
  callbacks: RunnerCallbacks,
): Promise<void> {
  ensureAntigravityMcpConfig(options.root, options.editorUrl);

  const isResume = Boolean(options.session.sessionId);
  const fullPrompt = isResume
    ? options.prompt
    : `System instructions:\n${options.system}\n\nImportant: Use the \`agimator\` MCP server tools (via call_mcp_tool with ServerName="agimator") for all workspace reads, edits, renders, and widgets.\n\nUser request:\n${options.prompt}`;

  const args = ["--output-format", "stream-json", "--dangerously-skip-permissions"];
  if (options.model) args.push("--model", options.model);
  if (options.session.sessionId) args.push("--resume", options.session.sessionId);
  if (options.attachmentDir) args.push("--add-dir", options.attachmentDir);
  args.push("-p", fullPrompt);

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(options.cliPath, args, {
      cwd: options.root,
      env: { ...process.env, BBA_EDITOR_URL: options.editorUrl },
      stdio: ["ignore", "pipe", "pipe"],
    });
    attachProcessAbort(child, callbacks);

    let sawDone = false;
    let streamedText = "";
    let everStreamedText = false;
    let stderrText = "";
    const seenToolIds = new Set<string>();

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrText += chunk.toString("utf8");
    });

    const rl = createInterface({ input: child.stdout! });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      if (typeof parsed.conversation_id === "string" && parsed.conversation_id) {
        options.session.sessionId = parsed.conversation_id;
      }

      if (parsed.event === "step_update") {
        const step = parsed.step_update as Record<string, unknown> | undefined;
        if (!step) return;
        if (typeof step.conversation_id === "string" && step.conversation_id) {
          options.session.sessionId = step.conversation_id;
        }

        if (step.step_type === "agent_response") {
          if (typeof step.text_delta === "string" && step.text_delta) {
            streamedText += step.text_delta;
            everStreamedText = true;
            callbacks.emit({ type: "text", delta: step.text_delta });
          }
          if (step.state === "DONE" && streamedText) {
            callbacks.pushTranscript({ type: "text", delta: streamedText });
            streamedText = "";
          }
          return;
        }

        if (step.step_type === "tool") {
          if (streamedText) {
            callbacks.pushTranscript({ type: "text", delta: streamedText });
            streamedText = "";
          }
          const info = step.tool_info as Record<string, unknown> | undefined;
          const params = (info?.parameters ?? {}) as Record<string, unknown>;
          const rawToolName = String(step.tool_name ?? info?.name ?? "tool");
          // Hide internal MCP schema lookups so the dock only shows real actions
          if (rawToolName === "read_file" && String(params.Path ?? "").includes("/mcp/agimator/")) {
            return;
          }
          const isMcpCall = rawToolName === "call_mcp_tool";
          const name = isMcpCall
            ? normalizeToolName(String(params.ToolName ?? "mcp_tool"))
            : normalizeToolName(rawToolName);
          const input = (isMcpCall ? (params.Arguments ?? {}) : params) as Json;
          const id = `agy_${String(step.step_index ?? Date.now())}`;

          if (!seenToolIds.has(id)) {
            seenToolIds.add(id);
            callbacks.record({ type: "tool", id, name, input });
          }
          if (step.state === "DONE" || step.state === "ERROR") {
            const ok = step.state !== "ERROR" && !info?.error;
            const display = extractToolResultDisplay(info?.output ?? info?.error ?? "");
            callbacks.record({
              type: "result",
              id,
              ok,
              text: display.text || (ok ? "ok" : "Tool failed"),
              ...(display.image ? { image: display.image } : {}),
            });
          }
          return;
        }
        return;
      }

      if (parsed.event === "result") {
        const res = parsed.result as Record<string, unknown> | undefined;
        if (typeof res?.conversation_id === "string" && res.conversation_id) {
          options.session.sessionId = res.conversation_id;
        }
        if (streamedText) {
          callbacks.pushTranscript({ type: "text", delta: streamedText });
          streamedText = "";
        }
        sawDone = true;
        if (res?.status !== "SUCCESS") {
          const errMsg = String(res?.error ?? res?.response ?? "Antigravity returned an error");
          callbacks.record({ type: "error", message: errMsg });
        } else {
          if (!everStreamedText && typeof res?.response === "string" && res.response.trim()) {
            callbacks.record({ type: "text", delta: res.response });
          }
          callbacks.record({ type: "done", stop: "end_turn" });
        }
      }
    });

    child.on("error", (error) => rejectPromise(error));
    child.on("close", (code) => {
      if (streamedText) {
        callbacks.pushTranscript({ type: "text", delta: streamedText });
        streamedText = "";
      }
      if (!sawDone) {
        if (code && code !== 0) {
          const cleanErr = stderrText.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "").trim().split(/\r?\n/).slice(-3).join(" ");
          callbacks.record({ type: "error", message: cleanErr || `Antigravity CLI exited with code ${code}` });
        } else {
          callbacks.record({ type: "done", stop: "end_turn" });
        }
      }
      resolvePromise();
    });
  });
}
