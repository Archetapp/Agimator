import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";

export type AuditPlatform = "web" | "ios" | "android" | "asset";
export type RecommendedKind = "component" | "animation" | "scene3d";
export type AuditTier = "tier1" | "tier2" | "keepNative";

export interface AuditCandidate {
  name: string;
  normalizedName: string;
  files: Array<{ path: string; platform: AuditPlatform; bytes: number }>;
  platforms: AuditPlatform[];
  kind: RecommendedKind;
  tier: AuditTier;
  score: number;
  signals: string[];
  primitives: string[];
  benefits: string[];
  estimatedAgimKB: string;
  notes: string;
}

export interface AuditReport {
  root: string;
  scannedFiles: number;
  platforms: AuditPlatform[];
  themeSources: string[];
  existingAgimDocs: string[];
  thirdPartyMotion: Array<{ path: string; kind: "rive" | "lottie" | "framer-motion" | "three" | "scenekit"; bytes: number }>;
  tier1: AuditCandidate[];
  tier2: AuditCandidate[];
  keepNative: AuditCandidate[];
}

export interface AuditOptions {
  maxFiles?: number;
  limit?: number;
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".build",
  ".swiftpm",
  ".gradle",
  "build",
  "dist",
  "out",
  "coverage",
  "Pods",
  "DerivedData",
  "Carthage",
  "vendor",
  "fixtures",
  "generated",
  "Generated",
  "__tests__",
  "__mocks__",
]);

const CODE_EXTS = new Set([".tsx", ".jsx", ".ts", ".js", ".vue", ".svelte", ".swift", ".kt", ".css", ".scss"]);

function detectPlatform(ext: string): AuditPlatform {
  if (ext === ".swift") return "ios";
  if (ext === ".kt") return "android";
  if (ext === ".riv" || ext === ".json") return "asset";
  return "web";
}

function normalizeComponentName(filePath: string): string {
  const base = basename(filePath).replace(/\.(tsx|jsx|ts|js|vue|svelte|swift|kt|css|scss|riv|json)$/i, "");
  const stripped = base
    .replace(/(View|Component|Widget|Control|Screen|Page|Modal|Sheet|Style|Styles|Animation|Anim)$/i, "")
    .replace(/[^a-zA-Z0-9]+/g, "");
  return (stripped || base).toLowerCase();
}

function displayNameFromPath(filePath: string): string {
  const base = basename(filePath).replace(/\.(tsx|jsx|ts|js|vue|svelte|swift|kt|css|scss|riv|json)$/i, "");
  return base.replace(/[-_]+([a-zA-Z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

function isLottieJson(text: string): boolean {
  return /"v"\s*:\s*"\d+\.\d+/.test(text) && /"fr"\s*:\s*\d+/.test(text) && /"layers"\s*:\s*\[/.test(text);
}

function isThemeFile(relPath: string, text: string): boolean {
  const lower = relPath.toLowerCase();
  if (lower.endsWith(".theme.json")) return true;
  if (/tailwind\.config\.(ts|js|mjs|cjs)$/.test(lower)) return true;
  if (/(^|\/)(theme|tokens|colors|palette|design[-_]?system)\.(ts|js|css|scss|swift|kt|json)$/.test(lower)) return true;
  if (lower.endsWith(".css") && /:root\s*\{[\s\S]*--[a-z0-9-]+\s*:/i.test(text)) return true;
  return false;
}

function walkFiles(dir: string, root: string, maxFiles: number, out: string[]): void {
  if (out.length >= maxFiles || !existsSync(dir)) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= maxFiles) return;
    if (entry.name.startsWith(".") && entry.name !== ".mcp.json") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkFiles(full, root, maxFiles, out);
      continue;
    }
    const ext = extname(entry.name).toLowerCase();
    if (CODE_EXTS.has(ext) || ext === ".riv" || ext === ".json" || entry.name.endsWith(".agim") || entry.name.endsWith(".bba.json")) {
      out.push(full);
    }
  }
}

interface RawSignalAnalysis {
  kind: RecommendedKind;
  score: number;
  keepNativeScore: number;
  signals: string[];
  primitives: string[];
  thirdParty?: "rive" | "lottie" | "framer-motion" | "three" | "scenekit";
  estimatedAgimKB: string;
}

function analyzeFile(relPath: string, ext: string, text: string, bytes: number): RawSignalAnalysis | null {
  const lowerPath = relPath.toLowerCase();

  // Skip obvious test/config/entry files
  if (/\.(test|spec|d)\.(ts|tsx|js|jsx)$/.test(lowerPath)) return null;
  if (/^(package|package-lock|tsconfig|vercel|eslint|prettier|vite\.config|next\.config)/.test(basename(lowerPath))) return null;

  // Binary Rive file
  if (ext === ".riv") {
    return {
      kind: "animation",
      score: 88,
      keepNativeScore: 0,
      signals: [`Opaque binary .riv (${(bytes / 1024).toFixed(1)} KB)`],
      primitives: ["timelines", "nodes / component states", "token:*"],
      thirdParty: "rive",
      estimatedAgimKB: "2–6 KB",
    };
  }

  // Lottie JSON file
  if (ext === ".json") {
    if (isLottieJson(text)) {
      return {
        kind: "animation",
        score: 86,
        keepNativeScore: 0,
        signals: [`Lottie JSON (${(bytes / 1024).toFixed(1)} KB)`],
        primitives: ["timelines", "emitter / path nodes", "reduceMotion"],
        thirdParty: "lottie",
        estimatedAgimKB: "1.5–5 KB",
      };
    }
    return null;
  }

  // Skip huge minified/generated files
  if (bytes > 180_000) return null;

  const signals: string[] = [];
  const primitives = new Set<string>();
  let score = 0;
  let keepNativeScore = 0;
  let kindScore = { component: 0, animation: 0, scene3d: 0 };
  let thirdParty: RawSignalAnalysis["thirdParty"];

  // 1. Keep-native signals (pages, tables, feeds, networking, heavy forms)
  if (/(^|\/)(pages|routes|app|screens|api|services|hooks|store|utils|lib)\//.test(lowerPath) && !/component|button|badge|card|anim|3d|coin|book/i.test(basename(lowerPath))) {
    keepNativeScore += 25;
  }
  if (/\b(FlatList|LazyColumn|UITableView|UICollectionView|RecyclerView|useQuery|useMutation|createBrowserRouter|getServerSideProps)\b/.test(text)) {
    keepNativeScore += 45;
    signals.push("Data-driven list / screen / routing");
  }
  if (/<form\b|<table\b|UITextView|TextEditor|WebView|WKWebView/.test(text)) {
    keepNativeScore += 30;
    signals.push("Complex native form/table/webview");
  }

  // 2. 3D & spatial signals
  if (/\b(SCNView|SCNNode|SCNScene|SceneKit|RealityKit|THREE\.|@react-three\/fiber|WebGLRenderingContext|preserve-3d|perspective\s*\(|rotateY\s*\(|rotation3DEffect)\b/.test(text)) {
    score += 48;
    kindScore.scene3d += 60;
    signals.push("3D scene / perspective transform");
    primitives.add("scene3d");
    primitives.add("PBR materials");
    if (/\bTHREE\.|@react-three\/fiber/.test(text)) thirdParty = "three";
    else if (/\bSCNView|SceneKit/.test(text)) thirdParty = "scenekit";
    if (/book|page|flip|curl|sheet/i.test(lowerPath + text)) primitives.add("peelingSheet");
    if (/coin|medal|trophy|gem|ring|badge/i.test(lowerPath + text)) primitives.add("lathe / torus / sparkle");
  }

  // 3. Third-party motion / Lottie / Rive wrapper signals
  if (/\b(@rive-app|RiveView|RiveAnimation|useRive)\b/.test(text)) {
    score += 45;
    kindScore.animation += 45;
    signals.push("Rive runtime wrapper");
    thirdParty = "rive";
  }
  if (/\b(lottie-react|lottie-web|LottieAnimationView|LottieAnimation|dotlottie)\b/i.test(text)) {
    score += 44;
    kindScore.animation += 45;
    signals.push("Lottie runtime wrapper");
    thirdParty = "lottie";
  }
  if (/\b(framer-motion|motion\.div|useSpring|CAKeyframeAnimation|CABasicAnimation|CADisplayLink|animateFloatAsState|Animatable|withAnimation|@keyframes)\b/.test(text)) {
    score += 28;
    kindScore.animation += 24;
    kindScore.component += 18;
    signals.push("Custom keyframe/spring animation code");
    primitives.add("springResponse");
    if (/framer-motion/.test(text)) thirdParty ??= "framer-motion";
  }

  // 4. Particle / celebration / micro-interaction signals
  if (/\b(confetti|particle|sparkle|burst|firework|flame|lightning|shake|shimmer|pulse|bounce)\b/i.test(basename(lowerPath))) {
    score += 36;
    kindScore.animation += 40;
    signals.push("Celebration / particle / micro-interaction");
    primitives.add("emitter (SplitMix64)");
    primitives.add("sensory cues");
    primitives.add("reduceMotion");
  }

  // 5. Interactive UI component signals
  const uiNameMatch = /(button|btn|badge|chip|pill|card|toast|banner|popover|progress|timer|heart|ring|coin|tab|toggle|switch|option|counter|streak|level|lock|stamp|callout|bubble)/i.test(
    basename(lowerPath),
  );
  if (uiNameMatch) {
    score += 26;
    kindScore.component += 35;
    signals.push("Reusable UI component primitive");
    primitives.add("component parts + layout");
    primitives.add("token:* Light/Dark");
  }

  if (/\b(onPress|onClick|isPressed|isHighlighted|hovered|disabled|pressed|:hover|:active|focus-visible|UIControl|clickable|interactionSource)\b/.test(text)) {
    score += 18;
    kindScore.component += 22;
    signals.push("Interactive states (hover/press/disabled)");
    primitives.add("state machine + transitions");
  }

  if (/\b(box-shadow|boxShadow|shadowRadius|shadowOffset|elevation|extrude|ledge|depth|3d|gradient|linearGradient|cornerRadius|borderRadius)\b/i.test(text)) {
    score += 14;
    kindScore.component += 16;
    signals.push("Tactile depth / shadows / rounded surface");
    primitives.add("extrude + continuous corners");
  }

  // Require meaningful UI/animation signal to appear in report
  if (score < 24 && keepNativeScore < 30) return null;

  const kind: RecommendedKind =
    kindScore.scene3d >= kindScore.component && kindScore.scene3d >= kindScore.animation && kindScore.scene3d > 0
      ? "scene3d"
      : kindScore.animation > kindScore.component
        ? "animation"
        : "component";

  const estimatedAgimKB = kind === "scene3d" ? "4–7 KB" : kind === "animation" ? "1.5–4 KB" : "2–5 KB";

  return {
    kind,
    score,
    keepNativeScore,
    signals,
    primitives: [...primitives],
    thirdParty,
    estimatedAgimKB,
  };
}

/** Scans a project directory and builds a structured Agimator migration audit. */
export function auditProjectComponents(targetDir: string, existingAgimDocs: string[] = [], options: AuditOptions = {}): AuditReport {
  const absRoot = resolve(targetDir);
  const maxFiles = Math.max(10, Math.min(options.maxFiles ?? 400, 1500));
  const limit = Math.max(3, Math.min(options.limit ?? 12, 30));

  const files: string[] = [];
  walkFiles(absRoot, absRoot, maxFiles, files);

  const platformsFound = new Set<AuditPlatform>();
  const themeSources: string[] = [];
  const foundAgim = new Set<string>(existingAgimDocs);
  const thirdPartyMotion: AuditReport["thirdPartyMotion"] = [];

  // Group by normalized component name so duplicate iOS/Web/Android implementations merge into 1 high-ROI item
  const grouped = new Map<
    string,
    {
      name: string;
      files: Array<{ path: string; platform: AuditPlatform; bytes: number }>;
      platforms: Set<AuditPlatform>;
      kindVotes: Record<RecommendedKind, number>;
      score: number;
      keepNativeScore: number;
      signals: Set<string>;
      primitives: Set<string>;
      estimatedAgimKB: string;
    }
  >();

  for (const absPath of files) {
    const relPath = relative(absRoot, absPath);
    if (relPath.endsWith(".agim") || relPath.endsWith(".bba.json")) {
      foundAgim.add(basename(relPath).replace(/\.(agim|bba\.json)$/, ""));
      continue;
    }
    let size = 0;
    try {
      size = statSync(absPath).size;
    } catch {
      continue;
    }
    const ext = extname(absPath).toLowerCase();
    const platform = detectPlatform(ext);
    if (platform !== "asset") platformsFound.add(platform);

    let text = "";
    if (ext !== ".riv" && size <= 250_000) {
      try {
        text = readFileSync(absPath, "utf8");
      } catch {
        continue;
      }
    }

    if (isThemeFile(relPath, text)) {
      themeSources.push(relPath);
      continue;
    }

    const analysis = analyzeFile(relPath, ext, text, size);
    if (!analysis) continue;

    if (analysis.thirdParty) {
      thirdPartyMotion.push({ path: relPath, kind: analysis.thirdParty, bytes: size });
    }

    const norm = normalizeComponentName(relPath);
    const existing = grouped.get(norm);
    if (!existing) {
      grouped.set(norm, {
        name: displayNameFromPath(relPath),
        files: [{ path: relPath, platform, bytes: size }],
        platforms: new Set([platform]),
        kindVotes: {
          component: analysis.kind === "component" ? 1 : 0,
          animation: analysis.kind === "animation" ? 1 : 0,
          scene3d: analysis.kind === "scene3d" ? 1 : 0,
        },
        score: analysis.score,
        keepNativeScore: analysis.keepNativeScore,
        signals: new Set(analysis.signals),
        primitives: new Set(analysis.primitives),
        estimatedAgimKB: analysis.estimatedAgimKB,
      });
    } else {
      existing.files.push({ path: relPath, platform, bytes: size });
      existing.platforms.add(platform);
      existing.kindVotes[analysis.kind] += 1;
      existing.score = Math.max(existing.score, analysis.score) + 12;
      existing.keepNativeScore = Math.max(existing.keepNativeScore, analysis.keepNativeScore);
      for (const s of analysis.signals) existing.signals.add(s);
      for (const p of analysis.primitives) existing.primitives.add(p);
    }
  }

  const allCandidates: AuditCandidate[] = [];
  for (const [norm, item] of grouped.entries()) {
    const codePlatforms = [...item.platforms].filter((p) => p !== "asset");
    const multiPlatform = codePlatforms.length >= 2;
    let score = item.score + (multiPlatform ? 30 : 0);

    const kind: RecommendedKind =
      item.kindVotes.scene3d >= item.kindVotes.component && item.kindVotes.scene3d >= item.kindVotes.animation && item.kindVotes.scene3d > 0
        ? "scene3d"
        : item.kindVotes.animation > item.kindVotes.component
          ? "animation"
          : "component";

    const benefits: string[] = [];
    if (multiPlatform) {
      benefits.push(`Eliminates ${codePlatforms.length}-platform drift (${codePlatforms.join(" + ")}) — 1 file instead of ${item.files.length}`);
    }
    if (item.signals.has("Rive runtime wrapper") || [...item.signals].some((s) => s.includes(".riv") || s.includes("Lottie"))) {
      benefits.push(`Replaces opaque binary/Lottie asset with git-diffable ${item.estimatedAgimKB} .agim JSON and removes third-party player weight`);
    }
    if (kind === "component") {
      benefits.push("Real native views & OS text layout (Dynamic Type, VoiceOver, focus rings) with shared Light/Dark tokens");
    } else if (kind === "scene3d") {
      benefits.push("Single declarative 3D scene runs on SceneKit (Apple), WebGL (Web), and Compose Canvas (Android) with zero shader duplication");
    } else {
      benefits.push("120Hz hardware-accelerated keyframes with deterministic seeded particles, sensory cues, and built-in Reduce Motion");
    }
    benefits.push("Agents can visually iterate via Studio & MCP `render_frame` with schema validation");

    let tier: AuditTier;
    let notes: string;
    if (item.keepNativeScore >= 40 && score < 70) {
      tier = "keepNative";
      notes = "Heavy screen/data/form logic — keep layout & data fetching in native host code and embed Agimator only for interactive leaf widgets.";
    } else if (score >= 52) {
      tier = "tier1";
      notes = multiPlatform
        ? "High-ROI quick win: duplicated across platforms with clear visual states."
        : "High-ROI quick win: self-contained visual/motion primitive that maps cleanly to .agim.";
    } else {
      tier = "tier2";
      notes = "Solid migration candidate once core theme tokens and 1–2 pilot components are in place.";
    }

    allCandidates.push({
      name: item.name,
      normalizedName: norm,
      files: item.files,
      platforms: [...item.platforms],
      kind,
      tier,
      score,
      signals: [...item.signals],
      primitives: [...item.primitives],
      benefits,
      estimatedAgimKB: item.estimatedAgimKB,
      notes,
    });
  }

  allCandidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  return {
    root: absRoot,
    scannedFiles: files.length,
    platforms: [...platformsFound],
    themeSources: themeSources.slice(0, 10),
    existingAgimDocs: [...foundAgim].sort(),
    thirdPartyMotion,
    tier1: allCandidates.filter((c) => c.tier === "tier1").slice(0, limit),
    tier2: allCandidates.filter((c) => c.tier === "tier2").slice(0, limit),
    keepNative: allCandidates.filter((c) => c.tier === "keepNative").slice(0, 8),
  };
}

/** Formats an AuditReport as an actionable Markdown migration plan with tailored benefits. */
export function formatAuditReport(report: AuditReport): string {
  const lines: string[] = [];
  const totalCandidates = report.tier1.length + report.tier2.length;

  lines.push(`# Agimator Component Audit`);
  lines.push(``);
  lines.push(`- **Scanned:** ${report.scannedFiles} source/asset files in \`${report.root}\``);
  lines.push(`- **Detected platforms:** ${report.platforms.length > 0 ? report.platforms.join(", ") : "none detected"}`);
  lines.push(`- **Existing .agim docs:** ${report.existingAgimDocs.length}`);
  lines.push(`- **Conversion candidates:** ${report.tier1.length} Tier 1 (Quick Wins), ${report.tier2.length} Tier 2, ${report.keepNative.length} Keep Native`);
  if (report.themeSources.length > 0) {
    lines.push(`- **Detected theme/token sources:** ${report.themeSources.map((p) => `\`${p}\``).join(", ")}`);
  }

  lines.push(``);
  lines.push(`## Why Convert to Agimator (Benefits for This Codebase)`);
  if (report.platforms.length >= 2) {
    lines.push(`- **Eliminate cross-platform drift (${report.platforms.join(" + ")}):** Replace duplicated UI/spring implementations with one deterministic \`.agim\` JSON file compiled into typed Swift, TypeScript, and Kotlin bindings.`);
  }
  if (report.thirdPartyMotion.length > 0) {
    lines.push(`- **Cut payload & remove opaque binaries:** Found ${report.thirdPartyMotion.length} third-party motion/3D integration(s) (${[...new Set(report.thirdPartyMotion.map((m) => m.kind))].join(", ")}). Converting to \`.agim\` yields plain git-diffable 1–7 KB JSON files on a ~22–63 KB gzip native runtime with zero WASM/C++ engine.`);
  }
  lines.push(`- **Real native UI & accessibility:** Components mount real \`UIControl\`/DOM/Compose views with OS text layout, Dynamic Type, VoiceOver, keyboard focus rings, Light/Dark tokens, and Reduce Motion built in.`);
  lines.push(`- **Agent-verifiable iteration:** Once converted, AI coding agents can update components via MCP (\`run_batch\`, \`render_frame\`, \`validate\`) and stage changes in Agimator Studio (\`⌘J\`) for 1-click approval.`);

  const renderGroup = (title: string, items: AuditCandidate[]) => {
    lines.push(``);
    lines.push(`## ${title}`);
    if (items.length === 0) {
      lines.push(`_None detected in this scan._`);
      return;
    }
    for (const c of items) {
      const paths = c.files.map((f) => `\`${f.path}\``).join(", ");
      lines.push(`### ${c.name} → \`${c.kind}\` (~${c.estimatedAgimKB})`);
      lines.push(`- **Source:** ${paths}`);
      lines.push(`- **Signals:** ${c.signals.join("; ")}`);
      if (c.primitives.length > 0) lines.push(`- **Agimator primitives:** ${c.primitives.join(", ")}`);
      lines.push(`- **Benefits:** ${c.benefits.join(" · ")}`);
    }
  };

  renderGroup("Tier 1 — Quick Wins & Highest ROI", report.tier1);
  renderGroup("Tier 2 — Strong Candidates", report.tier2);

  if (report.keepNative.length > 0) {
    lines.push(``);
    lines.push(`## Keep Native (Do Not Convert)`);
    lines.push(`Agimator works best for self-contained interactive components, micro-interactions, particle effects, and 3D scenes—keep data-heavy screens, lists, forms, and routing in native host code:`);
    for (const c of report.keepNative) {
      lines.push(`- **${c.name}** (${c.files.map((f) => `\`${f.path}\``).join(", ")}): ${c.notes}`);
    }
  }

  lines.push(``);
  lines.push(`## Recommended Implementation Plan`);
  const pilot = report.tier1[0] ?? report.tier2[0];
  lines.push(`1. **Phase 0 — Ground Design Tokens:** ${report.themeSources.length > 0 ? `Extract colors, typography, radii, and motion curves from ${report.themeSources.slice(0, 2).map((p) => `\`${p}\``).join(" & ")} into \`theme/agimator.theme.json\` using \`set_theme_token\` and verify with \`list_theme\`.` : "Run `npx agimator init` (if not initialized) and configure your Light/Dark palette in `theme/agimator.theme.json`."}`);
  lines.push(`2. **Phase 1 — Convert 1 Pilot Component:** ${pilot ? `Start with **${pilot.name}** (\`${pilot.kind}\`, ${pilot.files[0]?.path}). Author it via \`run_batch\`, visually inspect Light & Dark output with \`render_frame\`, and verify zero issues with \`validate\`.` : "Create your first component via `doc.create` + `run_batch`, verify Light & Dark output with `render_frame`, and run `validate`."}`);
  lines.push(`3. **Phase 2 — Wire Host Integration:** Generate typed bindings (\`npx agimator codegen-file <doc>.agim --lang ts|swift|kotlin\`), swap the host call site to \`DomComponent\` / \`WebScene3DController\` / SwiftPM / Compose, and delete the replaced boilerplate.`);
  lines.push(`4. **Phase 3 — Roll Out Remaining ${Math.max(0, totalCandidates - 1)} Candidate(s) & CI Gate:** Convert remaining Tier 1/Tier 2 items incrementally, and add \`npx agimator validate\` to CI so every PR stays schema- and token-safe.`);

  return lines.join("\n");
}
