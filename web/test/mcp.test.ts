import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
    for (const name of ["describe", "run_command", "render_frame", "apply_patch", "validate", "list_live_apps", "inspect_live_app", "audit_components", "submit_feature_request"]) assert.ok(tools.some((tool) => tool.name === name), name);
    const featureDry = (
      await call("tools/call", {
        name: "submit_feature_request",
        arguments: {
          title: "Add backdrop blur filter",
          summary: "Support frosted glass blur on 2.5D component cards.",
          area: "components",
          example: '{"blur": 12}',
          dryRun: true,
        },
      })
    ).result!;
    assert.equal(featureDry.isError, undefined);
    const featureText = (featureDry.content as Array<{ text: string }>)[0]!.text;
    assert.match(featureText, /https:\/\/github\.com\/Archetapp\/Agimator\/issues\/new\?/);
    assert.match(featureText, /labels: roadmap, components/);
    assert.match(featureText, /Add backdrop blur filter/);
    const prompts = (await call("prompts/list", {})).result!.prompts as Array<{ name: string }>;
    assert.ok(prompts.some((p) => p.name === "component-audit"), "component-audit prompt registered");
    const auditPrompt = (await call("prompts/get", { name: "component-audit", arguments: { path: "src" } })).result!;
    assert.match(JSON.stringify(auditPrompt.messages), /audit_components/);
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

test("audit_components ranks cross-platform components, Rive/Lottie & 3D scenes, flags keep-native screens, and plans migration", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agim-audit-"));
  try {
    mkdirSync(join(dir, "web/components"), { recursive: true });
    mkdirSync(join(dir, "ios/Views"), { recursive: true });
    mkdirSync(join(dir, "assets"), { recursive: true });
    mkdirSync(join(dir, "web/pages"), { recursive: true });

    writeFileSync(join(dir, "web/theme.css"), ":root { --accent: #2563eb; --surface: #fff; }\n");
    writeFileSync(
      join(dir, "web/components/DepthButton.tsx"),
      `import { motion } from "framer-motion";\nexport function DepthButton({ onClick, disabled }) { return <motion.button style={{ boxShadow: "0 6px 0 #1d4ed8", borderRadius: 14 }} onClick={onClick} disabled={disabled}>Go</motion.button>; }\n`,
    );
    writeFileSync(
      join(dir, "ios/Views/DepthButtonView.swift"),
      `import UIKit\nclass DepthButtonView: UIControl { var isPressed = false; func press() { UIView.animate(withDuration: 0.1) { self.layer.cornerRadius = 14; self.layer.shadowRadius = 7 } } }\n`,
    );
    writeFileSync(join(dir, "assets/confetti.riv"), Buffer.from("RIVE_BINARY_STUB_DATA"));
    writeFileSync(
      join(dir, "web/components/TrophyCard3D.tsx"),
      `import * as THREE from "three";\nexport function TrophyCard3D() { const style = { transform: "perspective(800px) rotateY(15deg)" }; return <div style={style} />; }\n`,
    );
    writeFileSync(
      join(dir, "web/pages/UsersTablePage.tsx"),
      `export function UsersTablePage() { const q = useQuery(); return <form><table><tbody><tr><td>{q.data}</td></tr></tbody></table></form>; }\n`,
    );

    const child = spawn(process.execPath, ["build/tools/bba/cli.js", "mcp"], {
      cwd: ROOT,
      env: { ...process.env, BBA_EDITOR_URL: "http://127.0.0.1:9", BBA_MCP_MODE: "files" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const pending = new Map<number, (message: { result?: Record<string, unknown>; error?: unknown }) => void>();
    createInterface({ input: child.stdout }).on("line", (line) => {
      const message = JSON.parse(line) as { id: number; result?: Record<string, unknown>; error?: unknown };
      pending.get(message.id)?.(message);
    });
    let id = 0;
    const call = (method: string, params: unknown) =>
      new Promise<{ result?: Record<string, unknown>; error?: unknown }>((resolveCall) => {
        pending.set(++id, resolveCall);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });

    try {
      await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });

      const jsonRes = (await call("tools/call", { name: "audit_components", arguments: { path: dir, format: "json" } })).result!;
      const report = JSON.parse((jsonRes.content as Array<{ text: string }>)[0]!.text) as {
        platforms: string[];
        themeSources: string[];
        tier1: Array<{ normalizedName: string; kind: string; platforms: string[] }>;
        keepNative: Array<{ normalizedName: string }>;
      };

      assert.ok(report.platforms.includes("web") && report.platforms.includes("ios"), "detected web + ios");
      assert.ok(report.themeSources.includes("web/theme.css"), "detected CSS theme source");
      const depth = report.tier1.find((c) => c.normalizedName === "depthbutton");
      assert.ok(depth, "DepthButton ranked in Tier 1");
      assert.equal(depth.kind, "component");
      assert.ok(depth.platforms.includes("web") && depth.platforms.includes("ios"), "merged cross-platform duplicates");
      assert.ok(report.tier1.some((c) => c.normalizedName === "confetti"), "flagged .riv asset in Tier 1");
      assert.ok(report.tier1.some((c) => c.normalizedName === "trophycard3d" && c.kind === "scene3d"), "flagged 3D scene in Tier 1");
      assert.ok(report.keepNative.some((c) => c.normalizedName === "userstable"), "flagged data table screen as Keep Native");

      const mdRes = (await call("tools/call", { name: "audit_components", arguments: { path: dir } })).result!;
      const md = (mdRes.content as Array<{ text: string }>)[0]!.text;
      assert.match(md, /Why Convert to Agimator/);
      assert.match(md, /Recommended Implementation Plan/);
      assert.match(md, /Eliminate cross-platform drift/);
    } finally {
      child.stdin.end();
      child.kill();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
