import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { maskSecret, parseAntigravityGeminiModels, parseLoginHints, ProviderAuthManager } from "../../tools/bba/provider-auth.js";
import { normalizeToolName, sanitizeGeminiSchema } from "../../tools/bba/provider-runners.js";

test("maskSecret hides middle characters while keeping prefix and suffix", () => {
  assert.equal(maskSecret("sk-ant-api03-1234567890abcd"), "sk-a••••abcd");
  assert.equal(maskSecret("short"), "••••");
});

test("parseLoginHints extracts OAuth URL and device code from CLI output", () => {
  const hints = parseLoginHints("Open https://auth.openai.com/activate?foo=bar and enter code ABCD-1234 to finish.");
  assert.equal(hints.url, "https://auth.openai.com/activate?foo=bar");
  assert.equal(hints.code, "ABCD-1234");
});

test("parseAntigravityGeminiModels extracts Gemini models and skips internal orchestrators", () => {
  const sample = [
    "\r⠋ Fetching available models...\rgemini-4-neon-high             Gemini 4 Neon (High)",
    "gemini-4-carbon-medium         Gemini 4 Carbon (Medium)",
    "gemini-pro-orchestrator-neon   Orchestrator (Neon)",
    "claude-opus-5-5-high           Claude Opus 5.5 (High)",
  ].join("\n");
  const models = parseAntigravityGeminiModels(sample);
  assert.deepEqual(models, [
    { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
    { id: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
  ]);
});

test("normalizeToolName strips MCP server prefixes", () => {
  assert.equal(normalizeToolName("mcp__agimator__run_command"), "run_command");
  assert.equal(normalizeToolName("render_frame"), "render_frame");
});

test("sanitizeGeminiSchema strips additionalProperties and defaults recursively", () => {
  const cleaned = sanitizeGeminiSchema({
    type: "object",
    additionalProperties: false,
    properties: {
      doc: { type: "string", default: "levelButton" },
      items: {
        type: "array",
        items: { type: "object", additionalProperties: false, properties: { x: { type: "number" } } },
      },
    },
    required: ["doc"],
  });
  assert.equal("additionalProperties" in cleaned, false);
  const props = cleaned.properties as Record<string, Record<string, unknown>>;
  assert.equal("default" in props.doc!, false);
  const items = props.items!.items as Record<string, unknown>;
  assert.equal("additionalProperties" in items, false);
});

test("ProviderAuthManager persists API keys, switches providers, updates models, and removes keys", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "agimator-auth-test-"));
  const configPath = join(tempDir, "auth.json");
  const savedEnv = {
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  };
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;

  try {
    const events: string[] = [];
    const manager = new ProviderAuthManager({
      configPath,
      skipCliProbes: true,
      onChange: (snap) => events.push(String(snap.activeProvider)),
    });

    // Save ChatGPT API key -> becomes active provider
    let snap = await manager.saveApiKey("chatgpt", "sk-proj-testkey12345678");
    assert.equal(snap.activeProvider, "chatgpt");
    const chatgpt = snap.providers.find((p) => p.id === "chatgpt")!;
    assert.equal(chatgpt.connected, true);
    assert.equal(chatgpt.activeMethod, "api_key");
    assert.equal(chatgpt.apiKey.masked, "sk-p••••5678");
    assert.equal(chatgpt.apiKey.source, "stored");

    // Save Google API key and pick custom model
    snap = await manager.saveApiKey("google", "AIzaSyTestGoogleKey9876", "gemini-2.5-flash");
    assert.equal(snap.activeProvider, "google");
    const google = snap.providers.find((p) => p.id === "google")!;
    assert.equal(google.model, "gemini-2.5-flash");

    // Switch back to ChatGPT and confirm resolveExecution returns its credentials
    snap = await manager.selectProvider("chatgpt", { model: "gpt-4.1" });
    assert.equal(snap.activeProvider, "chatgpt");
    const exec = await manager.resolveExecution();
    assert.ok(exec);
    assert.equal(exec.provider, "chatgpt");
    assert.equal(exec.method, "api_key");
    assert.equal(exec.model, "gpt-4.1");
    assert.equal(exec.apiKey, "sk-proj-testkey12345678");

    // Verify file persisted cleanly and reloads in a fresh instance
    const reloaded = new ProviderAuthManager({ configPath, skipCliProbes: true });
    assert.equal(reloaded.snapshot().activeProvider, "chatgpt");
    assert.ok(readFileSync(configPath, "utf8").includes("gpt-4.1"));

    // Remove ChatGPT key -> falls back automatically to connected Google provider
    snap = await manager.removeApiKey("chatgpt");
    assert.equal(snap.activeProvider, "google");
    assert.equal(snap.providers.find((p) => p.id === "chatgpt")!.connected, false);
    assert.ok(events.length >= 4);
  } finally {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(tempDir, { recursive: true, force: true });
  }
});
