import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkDocument, checkTheme } from "../src/index.js";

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
