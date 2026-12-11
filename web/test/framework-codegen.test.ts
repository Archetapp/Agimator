import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadDocument } from "../src/index.js";
import { reactWrapperSource } from "../../tools/bba/codegen-react.js";
import { vueWrapperSource } from "../../tools/bba/codegen-vue.js";
import { swiftUIWrapperSource } from "../../tools/bba/codegen-swiftui.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("typed React, Vue, and SwiftUI wrappers emit idiomatic component bindings", () => {
  const path = join(ROOT, "components/depthButton.bba.json");
  const text = readFileSync(path, "utf8");
  const doc = loadDocument(text);

  const react = reactWrapperSource(doc, "components/depthButton.bba.json", text);
  assert.match(react, /export const DepthButton = forwardRef<DepthButtonHandle, DepthButtonProps>/);
  assert.match(react, /export interface DepthButtonProps/);
  assert.match(react, /onTap\?: \(\) => void;/);
  assert.match(react, /new DomComponent\(loadDepthButtonDocument\(\)/);
  assert.match(react, /instanceRef\.current\?\.setProps/);

  const vue = vueWrapperSource(doc, "components/depthButton.bba.json", text);
  assert.match(vue, /<script setup lang="ts">/);
  assert.match(vue, /defineProps<DepthButtonProps>/);
  assert.match(vue, /defineEmits<\{/);
  assert.match(vue, /\(e: "tap"\): void;/);
  assert.match(vue, /onMounted\(mountComponent\)/);
  assert.match(vue, /<template>/);

  const swiftui = swiftUIWrapperSource(doc, "components/depthButton.bba.json", text);
  assert.match(swiftui, /public struct DepthButtonView: View/);
  assert.match(swiftui, /UIViewRepresentable/);
  assert.match(swiftui, /@Environment\(\\\.accessibilityReduceMotion\)/);
  assert.match(swiftui, /public var onTap: \(\(\) -> Void\)\?/);
  assert.match(swiftui, /uiView\.setProps\(props\.values\)/);
});

test("typed React, Vue, and SwiftUI wrappers support 3D scene3d and 2D animation documents", () => {
  const bookPath = join(ROOT, "animations/book.agim");
  const bookText = readFileSync(bookPath, "utf8");
  const bookDoc = loadDocument(bookText);

  const react3d = reactWrapperSource(bookDoc, "animations/book.agim", bookText);
  assert.match(react3d, /WebScene3DController/);
  assert.match(react3d, /transition\(state: BookState\)/);
  assert.match(react3d, /<canvas ref=\{canvasRef\}/);

  const vue3d = vueWrapperSource(bookDoc, "animations/book.agim", bookText);
  assert.match(vue3d, /WebScene3DController/);
  assert.match(vue3d, /controller\.value\?\.transition\(next\)/);

  const swiftui3d = swiftUIWrapperSource(bookDoc, "animations/book.agim", bookText);
  assert.match(swiftui3d, /public struct BookSceneView: View/);
  assert.match(swiftui3d, /BBAScene3DController/);

  const confettiPath = join(ROOT, "animations/confettiBurst.bba.json");
  const confettiText = readFileSync(confettiPath, "utf8");
  const confettiDoc = loadDocument(confettiText);

  assert.match(reactWrapperSource(confettiDoc, "animations/confettiBurst.bba.json", confettiText), /WebAnimationsPlayer/);
  assert.match(vueWrapperSource(confettiDoc, "animations/confettiBurst.bba.json", confettiText), /WebAnimationsPlayer/);
  assert.match(swiftUIWrapperSource(confettiDoc, "animations/confettiBurst.bba.json", confettiText), /public struct ConfettiBurstAnimationView: View/);
});

test("CLI `agimator codegen-file` emits React, Vue, and SwiftUI wrappers directly", () => {
  const cli = join(ROOT, "build/tools/bba/cli.js");
  const target = join(ROOT, "components/depthButton.bba.json");

  const reactOut = execFileSync(process.execPath, [cli, "codegen-file", target, "--lang", "react"], { encoding: "utf8" });
  assert.match(reactOut, /export const DepthButton = forwardRef/);

  const vueOut = execFileSync(process.execPath, [cli, "codegen-file", target, "--lang", "vue"], { encoding: "utf8" });
  assert.match(vueOut, /<script setup lang="ts">/);

  const swiftuiOut = execFileSync(process.execPath, [cli, "codegen-file", target, "--lang", "swiftui"], { encoding: "utf8" });
  assert.match(swiftuiOut, /public struct DepthButtonView: View/);
});

test("CLI `agimator codegen-file` Swift, Kotlin and TypeScript output needs only the published runtime", () => {
  const cli = join(ROOT, "build/tools/bba/cli.js");
  const files = ["components/depthButton.bba.json", "animations/pathCoinDropIn.bba.json", "animations/orbi3d.agim"];
  const repoOnly = /BBALibrary|AgimatorLibrary|AnimatorLibrary|brainblastBundle|\.\/bundle\.js|\.\.\/src\/index|com\.brainblast\.animator\.library/;
  for (const file of files) {
    const target = join(ROOT, file);
    const name = loadDocument(readFileSync(target, "utf8")).name;
    for (const lang of ["swift", "kotlin", "ts"]) {
      const out = execFileSync(process.execPath, [cli, "codegen-file", target, "--lang", lang], { encoding: "utf8" });
      assert.doesNotMatch(out, repoOnly, `${file} --lang ${lang} refers to the sample library or a repo path`);
      if (lang === "kotlin") {
        assert.match(out, /^package agimator\.generated$/m, `${file}: default Kotlin package`);
        assert.match(out, /val SOURCE: String = listOf\(/, `${file}: Kotlin embeds its file`);
      }
      if (lang === "swift") assert.match(out, /public static let embeddedSource: String = #+"""/, `${file}: Swift embeds its file`);
      if (lang === "ts") assert.match(out, /from "agimator";/, `${file}: TypeScript imports the agimator package`);
    }
    if (name !== "orbi3d") {
      const ts = execFileSync(process.execPath, [cli, "codegen-file", target, "--lang", "ts"], { encoding: "utf8" });
      assert.match(ts, /const SOURCE = "/, `${file}: TypeScript embeds its file`);
    }
  }

  const target = join(ROOT, "components/depthButton.bba.json");
  const kotlin = execFileSync(process.execPath, [cli, "codegen-file", target, "--lang", "kotlin", "--package", "com.example.app.motion"], { encoding: "utf8" });
  assert.match(kotlin, /^package com\.example\.app\.motion$/m);
  const ts = execFileSync(process.execPath, [cli, "codegen-file", target, "--lang", "ts", "--runtime-import", "@acme/agimator"], { encoding: "utf8" });
  assert.match(ts, /from "@acme\/agimator";/);
});
