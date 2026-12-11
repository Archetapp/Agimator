import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkDocument, checkTheme } from "../src/index.js";
import { detectInstallMode, isNewerVersion, respawnSpecFor, upgradeCommandFor } from "../../tools/bba/update-check.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("`agimator init --template all` scaffolds valid .agim workspace + starters across Web, React, Vue, SwiftUI, Android, RN, and Flutter", () => {
  const dir = mkdtempSync(join(tmpdir(), "agim-init-"));
  try {
    const cli = join(ROOT, "build/tools/bba/cli.js");
    execFileSync(process.execPath, [cli, "init", dir, "--template", "all"], { cwd: ROOT, encoding: "utf8" });

    for (const rel of [
      "agimator.config.json",
      "theme/agimator.theme.json",
      "components/primaryButton.agim",
      "animations/celebrationBurst.agim",
      ".mcp.json",
      "starters/web/mountPrimaryButton.ts",
      "starters/react/PrimaryButton.tsx",
      "starters/vue/PrimaryButton.vue",
      "starters/ios/PrimaryButtonView.swift",
      "starters/ios/Package.snippet.swift",
      "starters/android/PrimaryButtonUsage.kt",
      "starters/react-native/PrimaryButton.tsx",
      "starters/flutter/primary_button.dart",
    ]) {
      assert.ok(existsSync(join(dir, rel)), `missing scaffolded file: ${rel}`);
    }

    const themeJson = JSON.parse(readFileSync(join(dir, "theme/agimator.theme.json"), "utf8"));
    assert.deepEqual(checkTheme(themeJson).issues, []);

    const btnJson = JSON.parse(readFileSync(join(dir, "components/primaryButton.agim"), "utf8"));
    assert.deepEqual(checkDocument(btnJson).issues, []);

    const animJson = JSON.parse(readFileSync(join(dir, "animations/celebrationBurst.agim"), "utf8"));
    assert.deepEqual(checkDocument(animJson).issues, []);

    // Verify `agimator validate --root <dir>` succeeds cleanly on the newly initialized workspace
    const validateOut = execFileSync(process.execPath, [cli, "--root", dir, "validate"], { cwd: ROOT, encoding: "utf8" });
    assert.match(validateOut, /✓.*primaryButton\.agim/);
    assert.match(validateOut, /✓.*celebrationBurst\.agim/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("update-check detects install modes, upgrade commands, and respawn specs cleanly", () => {
  assert.equal(detectInstallMode(ROOT), "repo");
  assert.equal(upgradeCommandFor("repo"), "npm run build && npm run studio:build");
  assert.equal(upgradeCommandFor("npx"), "npx -y agimator@latest studio");
  assert.equal(upgradeCommandFor("global"), "npm install -g agimator@latest");
  assert.equal(upgradeCommandFor("local"), "npm install agimator@latest");

  const fakeNpx = "/Users/dev/.npm/_npx/abc123/node_modules/agimator";
  assert.equal(detectInstallMode(fakeNpx), "npx");
  const npxSpec = respawnSpecFor("npx", fakeNpx, "/tmp/work", 4199);
  assert.ok(npxSpec.args.includes("agimator@latest") && npxSpec.args.includes("4199") && npxSpec.args.includes("/tmp/work"));

  const tmpProject = mkdtempSync(join(tmpdir(), "agim-local-pkg-"));
  try {
    writeFileSync(join(tmpProject, "package.json"), "{}");
    const localPkg = join(tmpProject, "node_modules/agimator");
    mkdirSync(localPkg, { recursive: true });
    assert.equal(detectInstallMode(localPkg), "local");
  } finally {
    rmSync(tmpProject, { recursive: true, force: true });
  }

  assert.equal(isNewerVersion("0.2.0", "0.1.1"), true);
  assert.equal(isNewerVersion("0.1.1", "0.1.1"), false);
  assert.equal(isNewerVersion("0.1.0", "0.1.1"), false);
});

test("studio-server exposes version/bootId/devReload metadata and guards /api/update/apply on dirty edits", async () => {
  const port = 4200 + Math.floor(Math.random() * 600);
  const server = spawn(process.execPath, [join(ROOT, "build/tools/bba/studio-server.js")], {
    cwd: ROOT,
    env: {
      ...process.env,
      BBA_EDITOR_PORT: String(port),
      AGIMATOR_DEV_RELOAD: "1",
      AGIMATOR_NO_UPDATE_CHECK: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const base = `http://127.0.0.1:${port}`;
  try {
    // Wait for server to bind
    let ready = false;
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`${base}/api/workspace`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, "studio-server failed to start");

    const snap = (await (await fetch(`${base}/api/workspace`)).json()) as {
      version?: string;
      bootId?: string;
      installMode?: string;
      devReload?: boolean;
    };
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };
    assert.equal(snap.version, pkg.version);
    assert.equal(typeof snap.bootId, "string");
    assert.ok(snap.bootId!.length > 4);
    assert.equal(snap.installMode, "repo");
    assert.equal(snap.devReload, true);

    // Check SSE hello event includes bootId + version + devReload
    const sseController = new AbortController();
    const sseRes = await fetch(`${base}/api/events`, { signal: sseController.signal });
    const reader = sseRes.body!.getReader();
    const chunk = await reader.read();
    sseController.abort();
    const text = new TextDecoder().decode(chunk.value);
    assert.match(text, /event: hello/);
    assert.ok(text.includes(snap.bootId!), "hello event must carry server bootId");
    assert.ok(text.includes(`"devReload":true`), "hello event must report devReload");

    // Create an unsaved edit and verify /api/update/apply refuses with 409
    const runRes = await fetch(`${base}/api/run`, {
      method: "POST",
      body: JSON.stringify({
        command: "document.create",
        args: { name: "tempUpdateGuardTest", kind: "component" },
      }),
    });
    assert.equal(runRes.status, 200);

    const applyRes = await fetch(`${base}/api/update/apply`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    assert.equal(applyRes.status, 409);
    const applyJson = (await applyRes.json()) as { ok: boolean; dirty?: string[] };
    assert.equal(applyJson.ok, false);
    assert.ok(applyJson.dirty?.includes("tempUpdateGuardTest"));
  } finally {
    server.kill("SIGTERM");
  }
});
