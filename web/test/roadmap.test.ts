import assert from "node:assert/strict";
import test from "node:test";
import {
  FALLBACK_ROADMAP,
  classifyGitHubIssue,
  parseRoadmapPriority,
  sortRoadmapItems,
  type GitHubIssueLike,
  type RoadmapItem,
} from "../../site/roadmap.js";

test("parseRoadmapPriority extracts p0-p3 and aliases, preferring highest priority", () => {
  assert.equal(parseRoadmapPriority(["roadmap", "p0", "3D"]), "p0");
  assert.equal(parseRoadmapPriority(["priority:high"]), "p1");
  assert.equal(parseRoadmapPriority(["Priority: Medium"]), "p2");
  assert.equal(parseRoadmapPriority(["priority/p3"]), "p3");
  assert.equal(parseRoadmapPriority(["p2", "p0"]), "p0");
  assert.equal(parseRoadmapPriority(["roadmap", "components"]), undefined);
});

test("classifyGitHubIssue resolves status, priority, and non-meta area cleanly", () => {
  const issue: GitHubIssueLike = {
    number: 42,
    title: "Test RFC",
    body: "## Summary\nReal summary line",
    state: "open",
    html_url: "https://github.com/Archetapp/Agimator/issues/42",
    labels: [{ name: "roadmap" }, { name: "p1" }, { name: "in-progress" }, { name: "3D" }],
  };
  assert.deepEqual(classifyGitHubIssue(issue), {
    status: "in-progress",
    area: "3D",
    priority: "p1",
  });

  const closed: GitHubIssueLike = {
    ...issue,
    state: "closed",
    labels: [{ name: "roadmap" }, { name: "p0" }, { name: "Runtimes" }],
  };
  assert.deepEqual(classifyGitHubIssue(closed), {
    status: "shipped",
    area: "Runtimes",
    priority: "p0",
  });
});

test("sortRoadmapItems orders by status, then priority P0..P3, then votes", () => {
  const items: RoadmapItem[] = [
    { id: "ship-p0", title: "Shipped", detail: "", status: "shipped", priority: "p0", area: "3D" },
    { id: "plan-none", title: "Unprioritized", detail: "", status: "planned", area: "3D" },
    { id: "plan-p2", title: "P2", detail: "", status: "planned", priority: "p2", area: "3D" },
    { id: "plan-p0-low", title: "P0 low votes", detail: "", status: "planned", priority: "p0", area: "3D", votes: 1 },
    { id: "plan-p0-high", title: "P0 high votes", detail: "", status: "planned", priority: "p0", area: "3D", votes: 8 },
    { id: "prog-p1", title: "In progress P1", detail: "", status: "in-progress", priority: "p1", area: "3D" },
    { id: "prog-p0", title: "In progress P0", detail: "", status: "in-progress", priority: "p0", area: "3D" },
  ];

  const sorted = sortRoadmapItems(items).map((i) => i.id);
  assert.deepEqual(sorted, [
    "prog-p0",
    "prog-p1",
    "plan-p0-high",
    "plan-p0-low",
    "plan-p2",
    "plan-none",
    "ship-p0",
  ]);
});

test("FALLBACK_ROADMAP is pre-sorted by status and priority", () => {
  const ids = FALLBACK_ROADMAP.map((i) => i.id);
  const resorted = sortRoadmapItems(FALLBACK_ROADMAP).map((i) => i.id);
  assert.deepEqual(ids, resorted);
  assert.ok(FALLBACK_ROADMAP.some((i) => i.priority === "p0"));
  assert.ok(FALLBACK_ROADMAP.some((i) => i.priority === "p1"));
  assert.ok(FALLBACK_ROADMAP.some((i) => i.priority === "p2"));
  assert.ok(FALLBACK_ROADMAP.some((i) => i.priority === "p3"));
});
