/**
 * Public Roadmap & live GitHub Issues integration for agimator.com and Agimator Studio.
 *
 * When `GITHUB_REPO` is public and has issues, the landing page and Studio modal
 * automatically pull live issues from the GitHub REST API (cached in sessionStorage for 5m)
 * and classify them by label/state:
 *   - closed or label "shipped"                 -> status "shipped"
 *   - label "in-progress" | "now" | "doing"     -> status "in-progress"
 *   - open (or label "roadmap" | "next")        -> status "planned"
 *   - label "p0" | "p1" | "p2" | "p3"           -> priority "p0".."p3"
 *     (also supports "priority:p0".."priority:p3" and "priority:critical|high|medium|low")
 *
 * Items are automatically sorted by Status (In progress -> Up next -> Shipped),
 * then Priority (P0 -> P1 -> P2 -> P3 -> Unprioritized), then 👍 votes.
 *
 * While the repo is unpublished or rate-limited, `FALLBACK_ROADMAP` renders cleanly.
 */

export const GITHUB_REPO = "Archetapp/Agimator";
export const GITHUB_URL = `https://github.com/${GITHUB_REPO}`;
export const GITHUB_ISSUES_URL = `${GITHUB_URL}/issues`;
export const GITHUB_NEW_ISSUE_URL = `${GITHUB_URL}/issues/new?labels=roadmap&template=feature_request.md`;

export type RoadmapStatus = "shipped" | "in-progress" | "planned";
export type RoadmapPriority = "p0" | "p1" | "p2" | "p3";

export const ROADMAP_PRIORITY_ORDER: readonly RoadmapPriority[] = ["p0", "p1", "p2", "p3"] as const;

export const ROADMAP_PRIORITY_LABELS: Record<RoadmapPriority, string> = {
  p0: "P0",
  p1: "P1",
  p2: "P2",
  p3: "P3",
};

export const ROADMAP_PRIORITY_TITLES: Record<RoadmapPriority, string> = {
  p0: "P0 · Critical",
  p1: "P1 · High",
  p2: "P2 · Medium",
  p3: "P3 · Exploring",
};

export interface RoadmapItem {
  id: string;
  title: string;
  detail: string;
  status: RoadmapStatus;
  priority?: RoadmapPriority;
  area: string;
  issueNumber?: number;
  url?: string;
  votes?: number;
}

const STATUS_RANK: Record<RoadmapStatus, number> = {
  "in-progress": 0,
  planned: 1,
  shipped: 2,
};

const PRIORITY_RANK: Record<RoadmapPriority, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

export function sortRoadmapItems(items: readonly RoadmapItem[]): RoadmapItem[] {
  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const statusDiff = STATUS_RANK[a.item.status] - STATUS_RANK[b.item.status];
      if (statusDiff !== 0) return statusDiff;
      const pA = a.item.priority ? PRIORITY_RANK[a.item.priority] : 99;
      const pB = b.item.priority ? PRIORITY_RANK[b.item.priority] : 99;
      if (pA !== pB) return pA - pB;
      const votesDiff = (b.item.votes ?? 0) - (a.item.votes ?? 0);
      if (votesDiff !== 0) return votesDiff;
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

export const FALLBACK_ROADMAP: RoadmapItem[] = sortRoadmapItems([
  // --- P0: Critical / Build Next ---
  {
    id: "rfc-03-trim-paths-goo",
    title: "Vector trim paths (trimStart/trimEnd) & 2D SDF liquid goo (blendRadius)",
    detail: "Arc-length path drawing reveals across CAShapeLayer/SVG/Compose plus smooth-min liquid UI morphs.",
    status: "shipped",
    priority: "p0",
    area: "components",
  },
  {
    id: "rfc-11-color-science-hdr",
    title: "OKLab/OKLCH perceptual color interpolation, Khronos PBR Neutral tonemapping & EDR",
    detail: "Zero muddy color fades, 1:1 2D↔3D brand color fidelity, blue-noise dark-mode de-banding, and Apple EDR specular glints.",
    status: "shipped",
    priority: "p0",
    area: "3D",
  },
  {
    id: "apple-metal-realitykit",
    title: "Apple Metal / RealityKit scene3d backend (SceneKit deprecation migration)",
    detail: "AOT-compiled Metal shaders and RealityKit integration for locked 120 Hz iOS/macOS/visionOS parity.",
    status: "planned",
    priority: "p0",
    area: "apple",
  },

  // --- P1: High Priority / Up Next ---
  {
    id: "rfc-02-drag-scroll-bindings",
    title: "Continuous drag gestures, velocity projection, rubberBand() & scroll-driven bindings",
    detail: "Extend reactive bindings with dragX/Y, release velocity handoff, Apple-style momentum projection, and scrollProgress.",
    status: "planned",
    priority: "p1",
    area: "components",
  },
  {
    id: "rfc-04-npr-water-slerp",
    title: "scene3d NPR shaders (cel/MatCap/outline/halftone), quaternion SLERP, Gerstner water & springFollow",
    detail: "Stylized anime/editorial 3D shading, gimbal-free SLERP transitions, deterministic optical waterSurface, and lookAt/springFollow constraints.",
    status: "planned",
    priority: "p1",
    area: "3D",
  },
  {
    id: "rfc-05-sensory-haptics-audio",
    title: "Structured multi-sensory haptics (Core Haptics AHAP / Android Composition) & procedural UI audio",
    detail: "Cross-platform transient/continuous haptic envelopes, zero-asset procedural Web Audio foley, and trauma-based camera shake.",
    status: "planned",
    priority: "p1",
    area: "Runtimes",
  },
  {
    id: "rfc-07-kinetic-typography",
    title: "Kinetic typography: variable font axes (GRAD/wght/opsz), safe split-text & rolling numeric counters",
    detail: "Zero-reflow GRAD hover bolding, tabular rolling digit tickers (tnum), and Unicode grapheme-safe accessible staggers.",
    status: "planned",
    priority: "p1",
    area: "components",
  },
  {
    id: "rfc-10-visual-regression-ci",
    title: "Perceptual visual regression (agimator verify --visual w/ NVIDIA FLIP) & 120 Hz hitch CI",
    detail: "Light/Dark/ReduceMotion contact-sheet golden diffs plus automated LoAF, MetricKit, and JankStats 120 Hz frame-budget checks.",
    status: "planned",
    priority: "p1",
    area: "cli",
  },

  // --- P2: Medium Priority / Planned ---
  {
    id: "rfc-08-dataviz-charts",
    title: "Data-driven chart marks (keyed repeat, staged transitions & polar arc primitive)",
    detail: "Heer & Robertson exit→update→enter chart transitions with object constancy, critically damped data springs, and polar arcs.",
    status: "planned",
    priority: "p2",
    area: "components",
  },
  {
    id: "rfc-12-game-feel-phases",
    title: "Game-feel action phase grammar (startup/active/recovery), input buffering, coyote time & hitstop",
    detail: "Fighting/platformer frame-exact cancel windows, tap-ahead input queues, and punchy hitstopFrames cues.",
    status: "planned",
    priority: "p2",
    area: "components",
  },
  {
    id: "rfc-09-virtual-cinema-audio",
    title: "Virtual camera grammar (focal length, DoF/rack focus, multi-camera blends), Nishita sky & FFT audio",
    detail: "Physical lens presets, named virtual camera priority blends, Rayleigh/Mie sky backdrops, and real-time FFT audio-reactive bindings.",
    status: "planned",
    priority: "p2",
    area: "3D",
  },
  {
    id: "rfc-06a-2d-skeletal-rig",
    title: "2D skeletal rigging (component.rig): bones, analytic 2-bone IK, mesh2d FFD & spring physics",
    detail: "Declarative 2D rigged mascots and Spine JSON import with deterministic 1e-4 IK and native sibling UI.",
    status: "planned",
    priority: "p2",
    area: "components",
  },

  // --- P3: Long-Horizon / Exploring ---
  {
    id: "rfc-06b-3d-skeletal-gltf",
    title: "3D skeletal skinning (LBS/DQS), sparse FACS morph targets & glTF 2.0 importer",
    detail: "Full rigged 3D characters, ARKit 52 facial blendshapes, auto-derived inverse bind matrices, and KHR_interactivity import.",
    status: "planned",
    priority: "p3",
    area: "3D",
  },
  {
    id: "webgpu-compute-tier",
    title: "Optional WebGPU compute tier (@agimator/gpu): Stable Fluids, MLS-MPM/SSFR, XPBD cloth & GPU particles",
    detail: "Opt-in WebGPU/Metal compute backend for real-time interactive fluids, cloth, fur shells, and massive particle fields without bloating core runtimes.",
    status: "planned",
    priority: "p3",
    area: "Runtimes",
  },

  // --- Shipped ---
  {
    id: "rfc-01-springs-inertial",
    title: "Perceptual springs (springBounce), stepped cadence (steps) & O(1) inertial blending",
    detail: "SwiftUI-aligned duration/bounce springs, Spider-Verse stepped timing (on 2s/4s), and glitch-free velocity-preserving inertial transitions across Web, Swift, Kotlin & Flutter.",
    status: "shipped",
    priority: "p0",
    area: "Runtimes",
    issueNumber: 19,
  },
  {
    id: "scene3d-character-parity",
    title: "Scene3D 1:1 interactive character parity (waveSphere, morphs, raycast, hover bindings & variants)",
    detail: "Procedural waveSphere bodies, morphTargets & extrude.d morphing, conformTo decals, closest-hit 3D node raycast, spring pointer bindings, parameterized actions, orthogonal props/variants & live componentSync.",
    status: "shipped",
    priority: "p0",
    area: "3D",
    issueNumber: 18,
  },
  {
    id: "core-runtimes",
    title: "2D & 2.5D native runtimes + conformance suite",
    detail: "DomComponent (Web), UIControl + Core Animation (Apple), Jetpack Compose draw-phase runtime (Android).",
    status: "shipped",
    area: "Runtimes",
  },
  {
    id: "scene3d",
    title: "Declarative 3D PBR scenes (scene3d) with optical dispersive glass",
    detail: "Sculpted lathe, torus, extrude, peelingSheet curls, transmission/dispersion glass, and procedural PBR textures.",
    status: "shipped",
    area: "3D",
  },
  {
    id: "hosted-studio",
    title: "Hosted Browser Studio + local loopback bridge",
    detail: "Zero-install sandbox at agimator.com/studio with 1-click connection to local repos via npx agimator studio.",
    status: "shipped",
    area: "Studio",
  },
  {
    id: "mcp-audit",
    title: "MCP server, Streamable HTTP transport & component-audit skill",
    detail: "20+ semantic commands, headless render_frame PNG checks, ⌘J staging, and repo migration audits.",
    status: "shipped",
    area: "MCP",
  },
  {
    id: "oss-packages",
    title: "Public npm, SwiftPM, Maven Central, React Native & Flutter runtimes",
    detail: "Cross-platform conformance-tested runtimes, typed framework wrappers, Figma/SVG import, and shareable Studio links.",
    status: "shipped",
    area: "Release",
  },
]);

export interface GitHubIssueLike {
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  html_url: string;
  pull_request?: unknown;
  labels: Array<{ name?: string }>;
  reactions?: { "+1"?: number; total_count?: number };
}

const CACHE_KEY = `agimator.roadmap.gh.v2:${GITHUB_REPO}`;
const CACHE_TTL_MS = 5 * 60 * 1000;

const PRIORITY_ALIAS_MAP: Record<string, RoadmapPriority> = {
  p0: "p0",
  "priority:p0": "p0",
  "priority: p0": "p0",
  "priority/p0": "p0",
  "priority:critical": "p0",
  "priority: critical": "p0",
  critical: "p0",
  p1: "p1",
  "priority:p1": "p1",
  "priority: p1": "p1",
  "priority/p1": "p1",
  "priority:high": "p1",
  "priority: high": "p1",
  p2: "p2",
  "priority:p2": "p2",
  "priority: p2": "p2",
  "priority/p2": "p2",
  "priority:medium": "p2",
  "priority: medium": "p2",
  p3: "p3",
  "priority:p3": "p3",
  "priority: p3": "p3",
  "priority/p3": "p3",
  "priority:low": "p3",
  "priority: low": "p3",
};

export function parseRoadmapPriority(labelNames: readonly string[]): RoadmapPriority | undefined {
  let best: RoadmapPriority | undefined;
  for (const raw of labelNames) {
    const mapped = PRIORITY_ALIAS_MAP[raw.trim().toLowerCase()];
    if (!mapped) continue;
    if (!best || PRIORITY_RANK[mapped] < PRIORITY_RANK[best]) {
      best = mapped;
    }
  }
  return best;
}

function firstLine(body: string | null): string {
  if (!body) return "";
  const line = body
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^#+\s*/, "").replace(/^[-*]\s*/, ""))
    .find((l) => l.length > 0 && !l.startsWith("<!--") && l.toLowerCase() !== "summary");
  if (!line) return "";
  return line.length > 150 ? `${line.slice(0, 147)}…` : line;
}

const META_LABELS = new Set([
  "roadmap",
  "shipped",
  "done",
  "in-progress",
  "in progress",
  "now",
  "doing",
  "planned",
  "next",
  "enhancement",
  "feature",
  ...Object.keys(PRIORITY_ALIAS_MAP),
]);

export function classifyGitHubIssue(issue: GitHubIssueLike): {
  status: RoadmapStatus;
  area: string;
  priority?: RoadmapPriority;
} {
  const names = issue.labels.map((l) => (l.name ?? "").trim().toLowerCase());
  const status: RoadmapStatus =
    issue.state === "closed" || names.includes("shipped") || names.includes("done")
      ? "shipped"
      : names.includes("in-progress") || names.includes("in progress") || names.includes("now") || names.includes("doing")
        ? "in-progress"
        : "planned";

  const priority = parseRoadmapPriority(names);
  const areaLabel = issue.labels.find((l) => l.name && !META_LABELS.has(l.name.trim().toLowerCase()))?.name;
  return { status, area: areaLabel ?? "GitHub", ...(priority ? { priority } : {}) };
}

export async function fetchGitHubRoadmap(): Promise<{ items: RoadmapItem[]; source: "github" | "fallback" }> {
  try {
    if (typeof sessionStorage !== "undefined") {
      const cached = sessionStorage.getItem(CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as { at: number; items: RoadmapItem[] };
        if (Date.now() - parsed.at < CACHE_TTL_MS && Array.isArray(parsed.items) && parsed.items.length > 0) {
          return { items: sortRoadmapItems(parsed.items), source: "github" };
        }
      }
    }
  } catch {
    // ignore cache errors
  }

  try {
    const response = await fetch(
      `https://api.github.com/repos/${GITHUB_REPO}/issues?state=all&per_page=100&sort=updated`,
      { headers: { Accept: "application/vnd.github+json" } },
    );
    if (!response.ok) return { items: FALLBACK_ROADMAP, source: "fallback" };
    const raw = (await response.json()) as GitHubIssueLike[];
    const issues = raw.filter((item) => !item.pull_request);
    if (issues.length === 0) return { items: FALLBACK_ROADMAP, source: "fallback" };

    // Prefer issues explicitly tagged `roadmap` if any exist, otherwise show all repo issues
    const tagged = issues.filter((i) => i.labels.some((l) => (l.name ?? "").toLowerCase() === "roadmap"));
    const selected = tagged.length > 0 ? tagged : issues;

    const items: RoadmapItem[] = sortRoadmapItems(
      selected.map((issue) => {
        const { status, area, priority } = classifyGitHubIssue(issue);
        return {
          id: `gh-${issue.number}`,
          title: issue.title,
          detail: firstLine(issue.body),
          status,
          ...(priority ? { priority } : {}),
          area,
          issueNumber: issue.number,
          url: issue.html_url,
          votes: issue.reactions?.["+1"] ?? 0,
        };
      }),
    );

    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), items }));
      }
    } catch {
      // ignore storage errors
    }
    return { items, source: "github" };
  } catch {
    return { items: FALLBACK_ROADMAP, source: "fallback" };
  }
}
