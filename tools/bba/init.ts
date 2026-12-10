import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { loadDocument } from "../../web/src/index.js";
import { flutterWrapperSource } from "./codegen-flutter.js";
import { reactNativeWrapperSource } from "./codegen-react-native.js";
import { reactWrapperSource } from "./codegen-react.js";
import { swiftUIWrapperSource } from "./codegen-swiftui.js";
import { vueWrapperSource } from "./codegen-vue.js";
import { formatDocumentText } from "./format.js";

const STARTER_THEME = {
  name: "agimator",
  doc: "Starter Agimator design system theme (Light & Dark). Customize colors, typography, radii, spacing, shadows, and spring motion presets for your app.",
  bbaTheme: 0,
  appearances: ["light", "dark"],
  fonts: {
    rounded: {
      ios: "rounded",
      android: "sans-serif",
      web: '-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Rounded", system-ui, sans-serif',
    },
    text: {
      ios: "default",
      android: "sans-serif",
      web: '-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", system-ui, sans-serif',
    },
  },
  textStyles: {
    "type.button": {
      font: "rounded",
      size: 16,
      weight: 700,
      lineHeight: 20,
      doc: "Primary interactive button title",
    },
    "type.body": {
      font: "text",
      size: 14,
      weight: 500,
      lineHeight: 20,
      doc: "Default body copy",
    },
  },
  radii: {
    "radius.button": { value: 14, doc: "Default button corner radius" },
    "radius.card": { value: 18, doc: "Default card corner radius" },
  },
  spacing: {
    "space.md": { value: 16, doc: "Standard padding & gap" },
    "space.lg": { value: 24, doc: "Generous section spacing" },
  },
  motion: {
    "motion.press": { duration: 0.09, easing: "easeOut" },
    "motion.release": { duration: 0.24, easing: "springResponse(0.28, 0.72)" },
    "motion.hover": { duration: 0.14, easing: "easeOut" },
  },
  colors: {
    "surface.page": { light: "#f6f8fc", dark: "#0b0e14" },
    "surface.card": { light: "#ffffff", dark: "#151a26" },
    "border.default": { light: "#cbd5e1", dark: "#334155" },
    "text.primary": { light: "#0f172a", dark: "#f4f6fb" },
    "text.secondary": { light: "#475569", dark: "#9aa5be" },
    "text.onAccent": { light: "#ffffff", dark: "#ffffff" },
    "accent.primary": { light: "#2563eb", dark: "#3b82f6" },
    "accent.primaryEdge": { light: "#1d4ed8", dark: "#1e40af" },
    "accent.success": { light: "#16a34a", dark: "#22c55e" },
    "accent.successEdge": { light: "#15803d", dark: "#15803d" },
    "disabled.fill": { light: "#e2e8f0", dark: "#232938" },
    "disabled.text": { light: "#94a3b8", dark: "#64748b" },
    "focus.ring": { light: "#3b82f6", dark: "#60a5fa" },
    "shadow.drop": { light: "#0f172a", dark: "#000000" },
    "confetti.blue": { light: "#3b82f6", dark: "#60a5fa" },
    "confetti.violet": { light: "#8b5cf6", dark: "#a78bfa" },
    "confetti.green": { light: "#22c55e", dark: "#4ade80" },
    "confetti.amber": { light: "#f59e0b", dark: "#fbbf24" },
  },
};

const STARTER_BUTTON = {
  agim: 0,
  name: "primaryButton",
  doc: "Starter 2.5D tactile button with semantic Light/Dark tokens, spring press physics, and keyboard focus ring.",
  fps: 60,
  component: {
    props: {
      title: { type: "text", default: "GET STARTED", doc: "Button label" },
      role: { type: "enum", values: ["primary", "success", "secondary"], default: "primary" },
      enabled: { type: "bool", default: true },
    },
    width: "hug",
    height: "hug",
    variants: {
      role: {
        success: {
          "face.fill": "token:accent.success",
          "face.extrudeFill": "token:accent.successEdge",
        },
        secondary: {
          "face.fill": "token:surface.card",
          "face.stroke": "token:border.default",
          "face.strokeWidth": 1.5,
          "face.extrudeFill": "token:border.default",
          "label.color": "token:text.primary",
        },
      },
    },
    states: {
      idle: {},
      hovered: { "face.extrude": 8 },
      pressed: { "face.extrude": 0, "face.shadowOpacity": 0, "face.shadowRadius": 0, "face.shadowOffsetY": 0 },
      disabled: {
        "face.extrude": 0,
        "face.shadowOpacity": 0,
        "face.fill": "token:disabled.fill",
        "label.color": "token:disabled.text",
      },
    },
    machine: [
      { when: { enabled: false }, state: "disabled" },
      { when: { pressed: true }, state: "pressed" },
      { when: { hovered: true }, state: "hovered" },
      { state: "idle" },
    ],
    transitions: [
      { to: "pressed", motion: "token:motion.press" },
      { from: "pressed", motion: "token:motion.release" },
      { to: "hovered", motion: "token:motion.hover" },
      { from: "hovered", motion: "token:motion.hover" },
    ],
    events: { tap: { doc: "Fired when released inside while enabled" } },
    accessibility: {
      role: "button",
      label: "=title",
      disabledWhen: { enabled: false },
      focusRing: { part: "face", color: "token:focus.ring", width: 3, offset: 3 },
    },
    parts: {
      body: {
        type: "group",
        width: "hug",
        height: "hug",
        children: {
          face: {
            type: "rect",
            width: "hug",
            height: "hug",
            minWidth: 200,
            minHeight: 50,
            cornerRadius: "token:radius.button",
            cornerStyle: "continuous",
            extrude: 6,
            extrudeFill: "token:accent.primaryEdge",
            fill: "token:accent.primary",
            shadowColor: "token:shadow.drop",
            shadowOpacity: 0.25,
            shadowRadius: 10,
            shadowOffsetY: 6,
            children: {
              content: {
                type: "group",
                stack: "row",
                width: "hug",
                height: "hug",
                padding: [12, 24, 12, 24],
                alignX: "center",
                alignY: "center",
                children: {
                  label: {
                    type: "text",
                    text: "=title",
                    style: "token:type.button",
                    color: "token:text.onAccent",
                    textAlign: "center",
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

const STARTER_ANIMATION = {
  agim: 0,
  name: "celebrationBurst",
  doc: "Starter 120Hz seeded particle celebration with sensory cues and built-in Reduce Motion fallback.",
  fps: 60,
  params: {
    burstSeed: { default: 1, min: 1, max: 999, doc: "Deterministic SplitMix64 seed" },
  },
  nodes: {
    confetti: {
      type: "emitter",
      count: 48,
      seed: "burstSeed",
      start: "rand(0) * 0.1",
      life: 1.4,
      let: {
        size: "0.85 + rand(1) * 0.5",
        angle: "-pi / 2 + mix(-pi / 3, pi / 3, rand(2))",
        speed: "190 + mix(-40, 90, rand(3))",
        vx: "speed * cos(angle)",
        vy: "speed * sin(angle) - 90",
        spin: "mix(-8, 8, rand(4))",
      },
      shape: {
        type: "rect",
        width: "6 * size",
        height: "11 * size",
        cornerRadius: 2,
        fill: ["token:confetti.blue", "token:confetti.violet", "token:confetti.green", "token:confetti.amber"],
      },
      props: {
        translateX: "vx * t",
        translateY: "vy * t + 320 * t * t",
        rotate: "spin * t",
        opacity: "1 - max(0, (t - 0.85) / 0.55)",
      },
    },
  },
  timelines: {
    burst: {
      duration: 92,
      cues: [
        { at: 0, emit: "haptic.success", value: 1 },
        { at: 88, emit: "burst.complete", value: 1 },
      ],
    },
  },
  reduceMotion: "skip",
};

export type InitTemplate = "web" | "react" | "vue" | "ios" | "swiftui" | "android" | "react-native" | "flutter" | "all";

const VALID_TEMPLATES = new Set<InitTemplate>(["web", "react", "vue", "ios", "swiftui", "android", "react-native", "flutter", "all"]);

function detectTemplates(targetDir: string): InitTemplate[] {
  const found: InitTemplate[] = [];
  const pkgPath = join(targetDir, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps["react-native"]) found.push("react-native");
      else if (deps.react) found.push("react");
      else if (deps.vue) found.push("vue");
      else found.push("web");
    } catch {
      found.push("web");
    }
  }
  if (existsSync(join(targetDir, "Package.swift"))) found.push("swiftui");
  if (existsSync(join(targetDir, "build.gradle.kts")) || existsSync(join(targetDir, "settings.gradle.kts")) || existsSync(join(targetDir, "android"))) {
    found.push("android");
  }
  if (existsSync(join(targetDir, "pubspec.yaml"))) found.push("flutter");
  return found.length > 0 ? found : ["web"];
}

/**
 * `agimator init [dir] [--template web|react|vue|ios|swiftui|android|react-native|flutter|all] [--force] [--no-mcp]`
 * Scaffolds a standalone Agimator workspace (`agimator.config.json`, starter theme,
 * starter 2.5D component, starter particle animation, platform starter template(s), and `.mcp.json`).
 */
export function initWorkspace(args: string[]): number {
  const force = args.includes("--force");
  const skipMcp = args.includes("--no-mcp");
  const templateIdx = args.indexOf("--template");
  const templateFlag = templateIdx >= 0 ? args[templateIdx + 1]?.toLowerCase() : undefined;
  const positionalArgs: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (a === "--template") {
      i += 1;
      continue;
    }
    if (!a.startsWith("--")) positionalArgs.push(a);
  }
  const targetArg = positionalArgs[0];
  const targetDir = resolve(targetArg ?? process.cwd());
  const projectName = basename(targetDir) || "agimator-project";

  if (templateFlag && !VALID_TEMPLATES.has(templateFlag as InitTemplate)) {
    console.error(`Unknown --template "${templateFlag}". Use: web, react, vue, ios, swiftui, android, react-native, flutter, or all.`);
    return 1;
  }

  const templates: InitTemplate[] = templateFlag
    ? templateFlag === "all"
      ? ["web", "react", "vue", "swiftui", "android", "react-native", "flutter"]
      : [templateFlag === "ios" ? "swiftui" : (templateFlag as InitTemplate)]
    : detectTemplates(targetDir);

  mkdirSync(join(targetDir, "theme"), { recursive: true });
  mkdirSync(join(targetDir, "components"), { recursive: true });
  mkdirSync(join(targetDir, "animations"), { recursive: true });

  const created: string[] = [];
  const skipped: string[] = [];

  const write = (relPath: string, content: string) => {
    const abs = join(targetDir, relPath);
    if (existsSync(abs) && !force) {
      skipped.push(relPath);
      return;
    }
    mkdirSync(resolve(abs, ".."), { recursive: true });
    writeFileSync(abs, content);
    created.push(relPath);
  };

  const buttonText = formatDocumentText(JSON.stringify(STARTER_BUTTON));
  const animationText = formatDocumentText(JSON.stringify(STARTER_ANIMATION));
  const buttonDoc = loadDocument(buttonText);

  write(
    "agimator.config.json",
    `${JSON.stringify(
      {
        name: projectName,
        theme: "theme/agimator.theme.json",
        bundle: "dist/agimator.bundle.json",
        templates,
      },
      null,
      2,
    )}\n`,
  );
  write("theme/agimator.theme.json", `${JSON.stringify(STARTER_THEME, null, 2)}\n`);
  write("components/primaryButton.agim", buttonText);
  write("animations/celebrationBurst.agim", animationText);

  for (const tpl of templates) {
    if (tpl === "web") {
      write(
        "starters/web/mountPrimaryButton.ts",
        `import { DomComponent, checkTheme, loadDocument, themeColorResolver } from "agimator";
import themeJson from "../../theme/agimator.theme.json" with { type: "json" };
import buttonJson from "../../components/primaryButton.agim" with { type: "json" };

export function mountPrimaryButton(container: HTMLElement, onTap: () => void) {
  const theme = checkTheme(themeJson).theme!;
  const doc = loadDocument(JSON.stringify(buttonJson));
  const button = new DomComponent(doc, {
    props: { title: "GET STARTED", role: "primary" },
    theme,
    resolveColor: themeColorResolver(theme, "light"),
  });
  button.on("tap", onTap);
  button.mount(container);
  return button;
}
`,
      );
    } else if (tpl === "react") {
      write("starters/react/PrimaryButton.tsx", reactWrapperSource(buttonDoc, "components/primaryButton.agim", buttonText));
    } else if (tpl === "vue") {
      write("starters/vue/PrimaryButton.vue", vueWrapperSource(buttonDoc, "components/primaryButton.agim", buttonText));
    } else if (tpl === "swiftui" || tpl === "ios") {
      write("starters/ios/PrimaryButtonView.swift", swiftUIWrapperSource(buttonDoc, "components/primaryButton.agim", buttonText));
      write(
        "starters/ios/Package.snippet.swift",
        `// Add Agimator v0.1 to your Package.swift dependencies:
//   .package(url: "https://github.com/Archetapp/Agimator.git", from: "0.1.0")
// And add .product(name: "Agimator", package: "Agimator") to your target dependencies.
`,
      );
    } else if (tpl === "android") {
      write(
        "starters/android/PrimaryButtonUsage.kt",
        `// Add to build.gradle.kts:
//   implementation("com.agimator:agimator-compose:0.1.0")
//
// Generate Kotlin bindings from your .agim file:
//   npx agimator codegen-file components/primaryButton.agim --lang kotlin --out app/src/main/java/PrimaryButton.kt
`,
      );
    } else if (tpl === "react-native") {
      write("starters/react-native/PrimaryButton.tsx", reactNativeWrapperSource(buttonDoc, "components/primaryButton.agim", buttonText));
    } else if (tpl === "flutter") {
      write("starters/flutter/primary_button.dart", flutterWrapperSource(buttonDoc, "components/primaryButton.agim", buttonText));
    }
  }

  if (!skipMcp) {
    const mcpPath = join(targetDir, ".mcp.json");
    const agimatorEntry = {
      command: "npx",
      args: ["-y", "agimator", "mcp"],
      env: { BBA_EDITOR_URL: "http://127.0.0.1:4142" },
    };
    if (!existsSync(mcpPath)) {
      writeFileSync(mcpPath, `${JSON.stringify({ mcpServers: { agimator: agimatorEntry } }, null, 2)}\n`);
      created.push(".mcp.json");
    } else {
      try {
        const existing = JSON.parse(readFileSync(mcpPath, "utf8")) as { mcpServers?: Record<string, unknown> };
        if (!existing.mcpServers?.agimator || force) {
          existing.mcpServers = { ...(existing.mcpServers ?? {}), agimator: agimatorEntry };
          writeFileSync(mcpPath, `${JSON.stringify(existing, null, 2)}\n`);
          created.push(".mcp.json (added agimator server)");
        } else {
          skipped.push(".mcp.json");
        }
      } catch {
        skipped.push(".mcp.json");
      }
    }
  }

  console.log(`Initialized Agimator workspace in ${targetDir} (templates: ${templates.join(", ")})\n`);
  if (created.length > 0) console.log(`Created:\n${created.map((f) => `  + ${f}`).join("\n")}`);
  if (skipped.length > 0) console.log(`Kept existing (pass --force to overwrite):\n${skipped.map((f) => `  · ${f}`).join("\n")}`);
  console.log(`\nNext steps:
  1. npx agimator validate              # Validate your .agim files & theme tokens
  2. npx agimator studio                # Open Agimator Studio at http://127.0.0.1:4142
  3. npx agimator mcp                   # Connect local stdio MCP coding agents
  4. npx agimator mcp --http            # Or start Streamable HTTP MCP at http://127.0.0.1:4143/mcp`);
  return 0;
}
