/**
 * Public Roadmap & live GitHub Issues integration for agimator.com.
 *
 * When `GITHUB_REPO` is public and has issues, the landing page automatically
 * pulls live issues from the GitHub REST API (cached in sessionStorage for 5m)
 * and maps them by label/state:
 *   - closed or label "shipped"                 -> "shipped"
 *   - label "in-progress" | "now" | "doing"     -> "in-progress"
 *   - open (or label "roadmap" | "next")        -> "planned"
 *
 * While the repo is unpublished or rate-limited, `FALLBACK_ROADMAP` renders cleanly.
 */

export const GITHUB_REPO = "Archetapp/Agimator";
export const GITHUB_URL = `https://github.com/${GITHUB_REPO}`;
export const GITHUB_ISSUES_URL = `${GITHUB_URL}/issues`;
export const GITHUB_NEW_ISSUE_URL = `${GITHUB_URL}/issues/new?labels=roadmap&template=feature_request.md`;

export type RoadmapStatus = "shipped" | "in-progress" | "planned";

export interface RoadmapItem {
  id: string;
  title: string;
  detail: string;
  status: RoadmapStatus;
  area: string;
  issueNumber?: number;
  url?: string;
  votes?: number;
}

export const FALLBACK_ROADMAP: RoadmapItem[] = [
  {
    id: "core-runtimes",
    title: "2D & 2.5D native runtimes + conformance suite",
    detail: "DomComponent (Web), UIControl + Core Animation (Apple), Jetpack Compose draw-phase runtime (Android).",
    status: "shipped",
    area: "Runtimes",
  },
  {
    id: "scene3d",
    title: "Declarative 3D PBR scenes (scene3d)",
    detail: "Sculpted lathe, torus, extrude, peelingSheet curls, procedural PBR textures on SceneKit, WebGL, and Compose.",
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
    title: "MCP server & component-audit skill",
    detail: "20+ semantic commands, headless render_frame PNG checks, ⌘J staging, and repo migration audits.",
    status: "shipped",
    area: "MCP",
  },
  {
    id: "oss-packages",
    title: "Public npm, SwiftPM & Maven Central v0.1 publish",
    detail: "One-command plugin installs across Web, iOS, and Android with starter templates via npx agimator init.",
    status: "in-progress",
    area: "Release",
  },
  {
    id: "curve-graph",
    title: "Interactive Bézier & spring curve graph editor",
    detail: "Direct handle editing and live spring response plotting inside Agimator Studio timelines.",
    status: "in-progress",
    area: "Studio",
  },
  {
    id: "framework-wrappers",
    title: "Typed React, Vue & SwiftUI wrapper codegen",
    detail: "Emit idiomatic framework components directly from agimator codegen-file.",
    status: "in-progress",
    area: "Codegen",
  },
  {
    id: "figma-import",
    title: "Figma & SVG-to-.agim importer",
    detail: "Convert frames and vector artwork straight into theme-token-backed .agim components.",
    status: "planned",
    area: "Import",
  },
  {
    id: "share-links",
    title: "Shareable Studio playground links",
    detail: "Send a URL with an embedded .agim component or 3D scene for instant browser review.",
    status: "planned",
    area: "Studio",
  },
  {
    id: "remote-mcp",
    title: "Streamable HTTP MCP transport",
    detail: "Connect remote/cloud coding agents directly alongside local stdio MCP clients.",
    status: "planned",
    area: "MCP",
  },
  {
    id: "more-runtimes",
    title: "React Native & Flutter runtimes",
    detail: "Bring the same conformance-tested evaluator and codegen to React Native and Flutter.",
    status: "planned",
    area: "Runtimes",
  },
];

interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  html_url: string;
  pull_request?: unknown;
  labels: Array<{ name?: string }>;
  reactions?: { "+1"?: number; total_count?: number };
}

const CACHE_KEY = `agimator.roadmap.gh.v1:${GITHUB_REPO}`;
const CACHE_TTL_MS = 5 * 60 * 1000;

function firstLine(body: string | null): string {
  if (!body) return "";
  const line = body
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^#+\s*/, "").replace(/^[-*]\s*/, ""))
    .find((l) => l.length > 0 && !l.startsWith("<!--"));
  if (!line) return "";
  return line.length > 140 ? `${line.slice(0, 137)}…` : line;
}

function classifyIssue(issue: GitHubIssue): { status: RoadmapStatus; area: string } {
  const names = issue.labels.map((l) => (l.name ?? "").toLowerCase());
  const status: RoadmapStatus =
    issue.state === "closed" || names.includes("shipped") || names.includes("done")
      ? "shipped"
      : names.includes("in-progress") || names.includes("in progress") || names.includes("now") || names.includes("doing")
        ? "in-progress"
        : "planned";

  const statusLabels = new Set(["roadmap", "shipped", "done", "in-progress", "in progress", "now", "doing", "planned", "next", "enhancement", "feature"]);
  const areaLabel = issue.labels.find((l) => l.name && !statusLabels.has(l.name.toLowerCase()))?.name;
  return { status, area: areaLabel ?? "GitHub" };
}

export async function fetchGitHubRoadmap(): Promise<{ items: RoadmapItem[]; source: "github" | "fallback" }> {
  try {
    if (typeof sessionStorage !== "undefined") {
      const cached = sessionStorage.getItem(CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as { at: number; items: RoadmapItem[] };
        if (Date.now() - parsed.at < CACHE_TTL_MS && Array.isArray(parsed.items) && parsed.items.length > 0) {
          return { items: parsed.items, source: "github" };
        }
      }
    }
  } catch {
    // ignore cache errors
  }

  try {
    const response = await fetch(
      `https://api.github.com/repos/${GITHUB_REPO}/issues?state=all&per_page=30&sort=updated`,
      { headers: { Accept: "application/vnd.github+json" } },
    );
    if (!response.ok) return { items: FALLBACK_ROADMAP, source: "fallback" };
    const raw = (await response.json()) as GitHubIssue[];
    const issues = raw.filter((item) => !item.pull_request);
    if (issues.length === 0) return { items: FALLBACK_ROADMAP, source: "fallback" };

    // Prefer issues explicitly tagged `roadmap` if any exist, otherwise show all repo issues
    const tagged = issues.filter((i) => i.labels.some((l) => (l.name ?? "").toLowerCase() === "roadmap"));
    const selected = tagged.length > 0 ? tagged : issues;

    const items: RoadmapItem[] = selected.map((issue) => {
      const { status, area } = classifyIssue(issue);
      return {
        id: `gh-${issue.number}`,
        title: issue.title,
        detail: firstLine(issue.body),
        status,
        area,
        issueNumber: issue.number,
        url: issue.html_url,
        votes: issue.reactions?.["+1"] ?? 0,
      };
    });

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
