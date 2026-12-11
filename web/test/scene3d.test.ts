import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  FlightStageController,
  analyzeScene3DPose,
  checkDocument,
  classifyExtrudeContours,
  evaluateCustomMesh,
  evaluateExtrudeMesh,
  evaluateExtrudeShapes,
  evaluateLatheMesh,
  evaluatePeelingSheetMesh,
  evaluateScene3DActionFrame,
  evaluateScene3DIdleFrame,
  evaluateScene3DState,
  evaluateScene3DTransition,
  evaluateTorusMesh,
  evaluateTubeMesh,
  loadDocument,
  matchScene3DTap,
  parseSvgPathContours,
  parseSvgPathToPolygon,
  prepareScene3D,
  prepareTimeline,
  sampleTimeline,
  type Clock,
} from "../src/index.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");

function approx(actual: number, expected: number, label: string, eps = 1e-4): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`,
  );
}

test("scene3d fixture hardcoverBook matches expected poses, transitions, actions, and peeling sheet mesh", () => {
  const bbaPath = path.join(ROOT, "fixtures/scene3d/hardcoverBook.bba.json");
  const expectedPath = path.join(ROOT, "fixtures/scene3d/hardcoverBook.expected.json");
  const doc = loadDocument(fs.readFileSync(bbaPath, "utf8"));
  const expected = JSON.parse(fs.readFileSync(expectedPath, "utf8"));

  assert.ok(doc.scene3d, "hardcoverBook should parse scene3d");
  const scene14 = prepareScene3D(doc.scene3d, expected.params, { defaultParams: doc.params });
  const scene28 = prepareScene3D(doc.scene3d, expected.thickParams, { defaultParams: doc.params });

  approx(scene28.nodeMap.pageBlock!.base.scaleZ, expected.thickPageBlockScaleZ, "thickPageBlockScaleZ");
  approx(scene28.nodeMap.spine!.base.scaleZ, expected.thickSpineScaleZ, "thickSpineScaleZ");

  for (const [stateName, expPose] of Object.entries<any>(expected.states)) {
    const pose = evaluateScene3DState(scene14, stateName);
    for (let k = 0; k < 3; k++) approx(pose.cameraPosition[k]!, expPose.cameraPosition[k], `${stateName}.camera[${k}]`);
    for (const [nName, expNode] of Object.entries<any>(expPose.nodes)) {
      const actual = pose.nodes[nName]!;
      for (const ch of ["translateX", "translateY", "translateZ", "rotateX", "rotateY", "rotateZ", "scaleX", "scaleY", "scaleZ"] as const) {
        approx(actual[ch], expNode[ch], `${stateName}.${nName}.${ch}`);
      }
      assert.equal(actual.visible, expNode.visible, `${stateName}.${nName}.visible`);
    }
  }

  // Orbit start + openBook transition
  const frontOrbit = evaluateScene3DState(scene14, "front", expected.orbitStart);
  const openTl = prepareTimeline(doc, "openBook");
  for (const sample of expected.openTransition) {
    const pose = evaluateScene3DTransition(scene14, frontOrbit, "opened", openTl, sample.frame);
    for (let k = 0; k < 3; k++) approx(pose.cameraPosition[k]!, sample.pose.cameraPosition[k], `open@${sample.frame}.camera[${k}]`);
    for (const [nName, expNode] of Object.entries<any>(sample.pose.nodes)) {
      const actual = pose.nodes[nName]!;
      approx(actual.rotateY, expNode.rotateY, `open@${sample.frame}.${nName}.rotateY`);
      approx(actual.translateY, expNode.translateY, `open@${sample.frame}.${nName}.translateY`);
      assert.equal(actual.visible, expNode.visible, `open@${sample.frame}.${nName}.visible`);
    }
  }

  // Page turn action
  const openPose = evaluateScene3DState(scene14, "opened");
  const turnTl = prepareTimeline(doc, "turnPage");
  const actionFrame = sampleTimeline(turnTl, expected.turnPageMid.frame);
  const turnMid = evaluateScene3DActionFrame(scene14, openPose, scene14.actions.turnPage!, actionFrame);
  approx(turnMid.peel!.progress, expected.turnPageMid.peelProgress, "turnPageMid.progress");
  approx(turnMid.nodes.bookRoot!.rotateX, expected.turnPageMid.bookRootRotateX, "turnPageMid.rotateX");
  approx(turnMid.nodes.bookRoot!.rotateY, expected.turnPageMid.bookRootRotateY, "turnPageMid.rotateY");
  assert.equal(turnMid.nodes.peelPage!.visible, expected.turnPageMid.peelVisible);

  // Peeling sheet vertex positions & normals
  const peelNode = scene14.nodeMap.peelPage!;
  for (const sample of expected.peelMesh) {
    const mesh = evaluatePeelingSheetMesh(
      {
        width: peelNode.width,
        height: peelNode.height,
        outerRadius: peelNode.outerRadius,
        cols: peelNode.cols,
        rows: peelNode.rows,
        maxAngle: peelNode.maxAngle,
        curlBoost: peelNode.curlBoost,
      },
      sample.progress,
      sample.forward,
    );
    const stride = peelNode.cols + 1;
    for (const v of sample.vertices) {
      const idx = v.j * stride + v.i;
      for (let k = 0; k < 3; k++) {
        approx(mesh.positions[idx * 3 + k]!, v.pos[k], `peel(${sample.progress},${sample.forward})[${v.i},${v.j}].pos[${k}]`);
        approx(mesh.normals[idx * 3 + k]!, v.norm[k], `peel(${sample.progress},${sample.forward})[${v.i},${v.j}].norm[${k}]`);
      }
    }
  }

  // Tap rules
  assert.equal(matchScene3DTap(scene14, "front", 0.5)?.transitionTo, "opened");
  assert.equal(matchScene3DTap(scene14, "opened", 0.2)?.emit, "page.previous");
  assert.equal(matchScene3DTap(scene14, "opened", 0.8)?.emit, "page.next");
});

test("scene3d validation rejects bad material refs, duplicate node names, and unknown timelines", () => {
  const { issues } = checkDocument({
    bba: 0,
    name: "badScene",
    fps: 60,
    scene3d: {
      nodes: [
        { name: "root", type: "box", materials: ["missingMat"] },
        { name: "root", type: "group" },
      ],
      transitions: [{ from: "*", to: "front", timeline: "missingTl" }],
    },
  });
  assert.ok(issues.some((i) => i.path.includes("materials")));
  assert.ok(issues.some((i) => i.message.includes("Duplicate node name")));
  assert.ok(issues.some((i) => i.path.includes("transitions[0].timeline")));
});

test("FlightStageController interpolates center and scale across slots using bookFlight timeline", () => {
  const bbaPath = path.join(ROOT, "fixtures/scene3d/hardcoverBook.bba.json");
  const doc = loadDocument(fs.readFileSync(bbaPath, "utf8"));

  let now = 0;
  let scheduled: (() => void) | undefined;
  const clock: Clock = {
    now: () => now,
    request: (fn) => {
      scheduled = fn;
      return 1;
    },
    cancel: () => {
      scheduled = undefined;
    },
  };

  const frames: Array<{ centerX: number; centerY: number; scale: number; isFlying: boolean }> = [];
  let completed = false;
  const flight = new FlightStageController(doc, {
    clock,
    onUpdate: (state) => frames.push({ ...state }),
  });

  flight.registerSlot("shelf", { x: 100, y: 100, width: 112, height: 112 });
  flight.registerSlot("hero", { x: 400, y: 200, width: 224, height: 224 });
  flight.fly("shelf", "hero", () => {
    completed = true;
  });

  // Step through 60fps for 0.7s (bookFlight is 36 frames = 0.6s)
  for (let step = 0; step <= 42; step++) {
    const fn = scheduled;
    if (!fn) break;
    now = step * (1000 / 60);
    scheduled = undefined;
    fn();
  }

  assert.equal(completed, true);
  assert.ok(frames.length > 5);
  const last = frames[frames.length - 1]!;
  approx(last.centerX, 512, "final centerX");
  approx(last.centerY, 312, "final centerY");
  approx(last.scale, 1.0, "final scale");
  assert.equal(last.isFlying, false);
});

test("scene3d codegen produces typed Swift, TypeScript, and Kotlin bindings", async () => {
  const { swiftScene3DSource } = await import("../../tools/bba/codegen-swift-scene3d.js");
  const { typescriptScene3DSource } = await import("../../tools/bba/codegen-ts-scene3d.js");
  const { kotlinScene3DSource } = await import("../../tools/bba/codegen-kotlin-scene3d.js");

  const bbaPath = path.join(ROOT, "fixtures/scene3d/hardcoverBook.bba.json");
  const doc = loadDocument(fs.readFileSync(bbaPath, "utf8"));

  const swift = swiftScene3DSource(doc, "hardcoverBook.bba.json", { standalone: true });
  assert.ok(swift.includes("public enum HardcoverBook"));
  assert.ok(swift.includes('case opened = "opened"'));
  assert.ok(swift.includes('case turnPage = "turnPage"'));
  assert.ok(swift.includes('case frontCover = "frontCover"'));
  assert.ok(swift.includes("makeFlightController"));

  const ts = typescriptScene3DSource(doc, "hardcoverBook.bba.json");
  assert.ok(ts.includes('export type HardcoverBookState = "front" | "spine" | "opened" | "back"'));
  assert.ok(ts.includes('export type HardcoverBookAction = "turnPage" | "turnPageBack"'));

  const kt = kotlinScene3DSource(doc, "hardcoverBook.bba.json");
  assert.ok(kt.includes("object HardcoverBook"));
  assert.ok(kt.includes("enum class StateName"));
  assert.ok(kt.includes("enum class ActionName"));
});

test("scene3d Studio commands create all presets, edit, undo, and describe richly", async () => {
  const { createRegistry, describeDocument, History, Workspace } = await import("../../studio/core/index.js");
  const { loadWorkspace } = await import("../../studio/core/files.js");
  const registry = createRegistry();
  const base = loadWorkspace(ROOT);
  const workspace = new Workspace(base.names().map((n) => structuredClone(base.get(n)!)), structuredClone(base.theme));
  const history = new History();

  for (const preset of ["box", "coin", "card", "book", "blank"] as const) {
    const name = `testPreset${preset[0]!.toUpperCase()}${preset.slice(1)}`;
    registry.run(workspace, history, "scene3d.create", { name, preset, doc: `Preset ${preset}` });
    const created = workspace.get(name)!;
    assert.deepEqual(workspace.check(created), [], `preset ${preset} should be valid`);
    const loaded = loadDocument(JSON.stringify(created.raw));
    const scene = prepareScene3D(loaded.scene3d!, {}, { defaultParams: loaded.params });
    const pose = evaluateScene3DState(scene, scene.initialState);
    assert.ok(Object.keys(pose.nodes).length > 0, `preset ${preset} has evaluated nodes`);
  }

  // Edit + undo + describe on testPresetBox
  registry.run(workspace, history, "scene3d.setMaterial", { doc: "testPresetBox", name: "brass", color: "#d4af37", texture: "procedural:brushedMetal", roughness: 0.25, metalness: 0.8 });
  registry.run(workspace, history, "scene3d.addNode", { doc: "testPresetBox", name: "orb", type: "sphere", radius: 0.35, materials: ["brass"], position: [0, 0.9, 0] });
  registry.run(workspace, history, "scene3d.setState", { doc: "testPresetBox", state: "hover", nodes: { orb: { translateY: 1.25 } } });
  registry.run(workspace, history, "scene3d.setShadow", { doc: "testPresetBox", enabled: true, opacity: 0.32, radius: 1.4 });
  const summary = describeDocument(workspace.get("testPresetBox")!);
  assert.ok(summary.includes("testPresetBox (scene3d"));
  assert.ok(summary.includes("orb (sphere)"));
  assert.ok(summary.includes("procedural:brushedMetal"));
  assert.ok(summary.includes("hover"));

  history.undo(workspace);
  history.undo(workspace);
  history.undo(workspace);
  const afterUndo = describeDocument(workspace.get("testPresetBox")!);
  assert.ok(!afterUndo.includes("orb (sphere)"));
});

test("agent-first MCP tools: get_spec, list_theme, inspect_scene3d, codegen_preview, workspace_health, and atomic run_batch", async () => {
  const { TOOLS } = await import("../../tools/bba/mcp-tools.js");
  const { Workspace, createRegistry, describeDocument } = await import("../../studio/core/index.js");
  const { loadWorkspace } = await import("../../studio/core/files.js");
  const base = loadWorkspace(ROOT);
  const memWorkspace = new Workspace(base.names().map((n) => structuredClone(base.get(n)!)), structuredClone(base.theme));
  const registry = createRegistry();
  registry.run(memWorkspace, null, "scene3d.create", { name: "agentBook", preset: "book", doc: "Agent book" });

  // Lightweight in-memory backend implementing AgentBackend's interface
  const fakeBackend = {
    async mode() { return "files" as const; },
    async workspace() { return memWorkspace; },
    async run(command: string, args: Record<string, unknown>) {
      try {
        const res = registry.run(memWorkspace, null, command, args as Record<string, never>);
        return { ok: true, text: `Changed ${res.changed.join(", ")}` };
      } catch (e) {
        return { ok: false, text: (e as Error).message };
      }
    },
    async runBatch(steps: Array<{ command: string; args?: Record<string, unknown> }>) {
      const sandbox = new Workspace(memWorkspace.names().map((n) => structuredClone(memWorkspace.get(n)!)), structuredClone(memWorkspace.theme));
      for (let i = 0; i < steps.length; i += 1) {
        try {
          registry.run(sandbox, null, steps[i]!.command, (steps[i]!.args ?? {}) as Record<string, never>);
        } catch (e) {
          return { ok: false, text: `Batch aborted at step ${i}: ${(e as Error).message}` };
        }
      }
      for (const n of sandbox.names()) memWorkspace.put(sandbox.get(n)!);
      return { ok: true, text: `Applied ${steps.length} steps` };
    },
    async staged() { return "Nothing staged"; },
    async sendToDevices() { return "Sent"; },
  };

  const callTool = async (name: string, args: Record<string, unknown> = {}) => {
    const tool = TOOLS.find((t) => t.name === name)!;
    assert.ok(tool, `Tool ${name} exists`);
    return tool.call(args as Record<string, never>, fakeBackend as never, ROOT);
  };

  const specRes = await callTool("get_spec", { topic: "capabilities" });
  assert.ok(!specRes.isError);
  assert.ok((specRes.content[0] as { text: string }).text.includes("procedural:brushedMetal"));

  const themeRes = await callTool("list_theme", { filter: "button" });
  assert.ok(!themeRes.isError);
  assert.ok((themeRes.content[0] as { text: string }).text.includes("token:shared.button."));

  const inspectRes = await callTool("inspect_scene3d", { doc: "agentBook", state: "opened" });
  assert.ok(!inspectRes.isError);
  const inspected = JSON.parse((inspectRes.content[0] as { text: string }).text) as { nodes: Record<string, { rotate: number[] }>; slots: { procedural: string[] } };
  assert.ok(inspected.nodes.frontHinge!.rotate[1]! < -2.0);
  assert.ok(inspected.slots.procedural.includes("linenCloth"));
  assert.ok(inspected.slots.procedural.includes("paperGrain"));

  const midTransRes = await callTool("inspect_scene3d", { doc: "agentBook", fromState: "front", toState: "opened", frame: 10 });
  assert.ok(!midTransRes.isError);
  const midTrans = JSON.parse((midTransRes.content[0] as { text: string }).text) as { transition: string; nodes: Record<string, { rotate: number[] }> };
  assert.equal(midTrans.transition, "front→opened");
  assert.ok(midTrans.nodes.frontHinge!.rotate[1]! < -0.1 && midTrans.nodes.frontHinge!.rotate[1]! > -2.45);

  const codegenRes = await callTool("codegen_preview", { doc: "agentBook", target: "swift" });
  assert.ok(!codegenRes.isError);
  assert.ok((codegenRes.content[0] as { text: string }).text.includes("import Agimator"));
  assert.ok((codegenRes.content[0] as { text: string }).text.includes("public enum AgentBook"));

  const healthRes = await callTool("workspace_health", {});
  assert.ok(!healthRes.isError);
  assert.ok((healthRes.content[0] as { text: string }).text.includes("(1 scene3d)"));

  // Atomic run_batch rollback on invalid second step
  const badBatch = await callTool("run_batch", {
    steps: [
      { command: "scene3d.setMaterial", args: { doc: "agentBook", name: "tempMat", color: "#123456" } },
      { command: "scene3d.removeState", args: { doc: "agentBook", state: "nonexistentState" } },
    ],
  });
  assert.equal(badBatch.isError, true);
  assert.ok(!describeDocument(memWorkspace.get("agentBook")!).includes("tempMat"));

  // Verify scene3d.setNode supports peelingSheet curl/arch/subdivision params and describe reports action sheetNode
  registry.run(memWorkspace, null, "scene3d.setNode", {
    doc: "agentBook",
    name: "rightPage",
    cols: 24,
    rows: 14,
    arch: 0.14,
    curl: "22deg",
    cornerCurl: "15deg",
  });
  const bookDesc = describeDocument(memWorkspace.get("agentBook")!);
  assert.ok(bookDesc.includes('sheetNode "peelPage"'));
  assert.ok(bookDesc.includes("rightPage"));
});

test("stateful curved peelingSheets interpolate arch/curl/peel across states and analyzeScene3DPose catches curve hacks & backlit faces", () => {
  // 1. Curved sheet math preserves spine pin, bows with arch, curls outer edge & bottom-right corner
  const flat = evaluatePeelingSheetMesh({ width: 1.5, height: 2.0, outerRadius: 0.05, cols: 20, rows: 10 }, 0, true);
  const curved = evaluatePeelingSheetMesh(
    { width: 1.5, height: 2.0, outerRadius: 0.05, cols: 20, rows: 10, arch: 0.15, curl: 0.45, cornerCurl: 0.5 },
    0,
    true,
  );
  // Spine vertex (i=0, j=5) remains anchored near x=0, z=0
  const stride = 21;
  const spineIdx = 5 * stride;
  approx(curved.positions[spineIdx * 3]!, flat.positions[spineIdx * 3]!, "spine x anchored", 0.01);
  // Middle vertex arches out along +Z
  const midIdx = 5 * stride + 10;
  assert.ok(curved.positions[midIdx * 3 + 2]! > flat.positions[midIdx * 3 + 2]! + 0.1, "arch bows page along +Z");
  // Bottom-right corner (j=0, i=20) lifts more along +Z than top-right corner (j=10, i=20) due to cornerCurl
  const botRightZ = curved.positions[(0 * stride + 20) * 3 + 2]!;
  const topRightZ = curved.positions[(10 * stride + 20) * 3 + 2]!;
  assert.ok(botRightZ > topRightZ + 0.05, "cornerCurl lifts bottom-right corner above top-right");

  // 2. Stateful multi-page interpolation + visibility override
  const doc = loadDocument(JSON.stringify({
    agim: 0,
    name: "curvedPagesTest",
    fps: 60,
    targets: { transition: {} },
    timelines: {
      open: { duration: 20, tracks: [{ target: "transition", prop: "x-pose", keys: [[0, 0, "linear"], [20, 1]] }] },
    },
    scene3d: {
      lights: [
        { type: "ambient", intensity: 420, color: "#ffffff" },
        { type: "directional", intensity: 880, color: "#ffffff", rotation: [-0.3, 0.3, 0] },
      ],
      materials: { paper: { color: "#f5ede0", roughness: 0.9 } },
      nodes: [
        { name: "rightPage", type: "peelingSheet", width: 1.4, height: 2.0, cols: 20, rows: 12, materials: ["paper", "paper"], visible: false },
        { name: "leftPage", type: "peelingSheet", width: 1.4, height: 2.0, cols: 20, rows: 12, materials: ["paper", "paper"], visible: false },
      ],
      initialState: "closed",
      states: {
        closed: { nodes: { rightPage: { visible: false, arch: 0, curl: 0 }, leftPage: { visible: false, peel: 0, arch: 0 } } },
        opened: { nodes: { rightPage: { visible: true, arch: 0.12, curl: "20deg" }, leftPage: { visible: true, peel: 1, arch: 0.12, curl: "-15deg" } } },
      },
      transitions: [{ from: "*", to: "*", timeline: "open" }],
    },
  }));
  const scene = prepareScene3D(doc.scene3d!, {});
  const closedPose = evaluateScene3DState(scene, "closed");
  const openPose = evaluateScene3DState(scene, "opened");
  assert.equal(closedPose.nodes.rightPage!.visible, false);
  assert.equal(openPose.nodes.rightPage!.visible, true);
  assert.equal(openPose.nodes.leftPage!.peel, 1);
  approx(openPose.nodes.rightPage!.arch, 0.12, "open rightPage.arch");

  const midPose = evaluateScene3DTransition(scene, closedPose, "opened", prepareTimeline(doc, "open"), 10);
  approx(midPose.nodes.rightPage!.arch, 0.06, "mid transition rightPage.arch");
  approx(midPose.nodes.leftPage!.peel, 0.5, "mid transition leftPage.peel");
  assert.equal(midPose.nodes.leftPage!.peelForward, true);

  const closeMid = evaluateScene3DTransition(scene, openPose, "closed", prepareTimeline(doc, "open"), 10);
  approx(closeMid.nodes.leftPage!.peel, 0.5, "closing mid leftPage.peel");
  assert.equal(closeMid.nodes.leftPage!.peelForward, false, "closing transition automatically reverses peel direction");

  const analysis = analyzeScene3DPose(scene, openPose);
  assert.ok(analysis.sceneBounds && analysis.sceneBounds.size[0] > 1.5);
  assert.ok(analysis.nodes.rightPage!.triangles > 400);
  assert.equal(analysis.diagnostics.filter((d) => d.code === "faceted_curve_hack").length, 0);

  // 3. Spatial analyzer flags chained hinged flat strips + low-subdivision sheets + backlit dark faces
  const hackDoc = loadDocument(JSON.stringify({
    agim: 0,
    name: "accordionHack",
    fps: 60,
    timelines: { idle: { duration: 10, tracks: [] } },
    scene3d: {
      lights: [
        { type: "ambient", intensity: 250, color: "#ffffff" },
        { type: "directional", intensity: 800, color: "#ffffff", rotation: [0, 0, 0] },
      ],
      materials: { paper: { color: "#f5ede0" } },
      nodes: [
        {
          name: "seg1", type: "plane", width: 0.4, height: 1.8, rotation: [0, 1.45, 0], materials: ["paper"],
          children: [
            {
              name: "seg2", type: "plane", width: 0.4, height: 1.8, position: [0.4, 0, 0], rotation: [0, 0.35, 0], materials: ["paper"],
              children: [
                { name: "seg3", type: "plane", width: 0.4, height: 1.8, position: [0.4, 0, 0], rotation: [0, 0.35, 0], materials: ["paper"] },
              ],
            },
          ],
        },
        { name: "coarseSheet", type: "peelingSheet", width: 1.0, height: 1.5, cols: 4, rows: 4, curl: 0.5, materials: ["paper", "paper"] },
      ],
      initialState: "rest",
      states: { rest: { nodes: {} } },
    },
  }));
  const hackScene = prepareScene3D(hackDoc.scene3d!, {});
  const hackAnalysis = analyzeScene3DPose(hackScene, evaluateScene3DState(hackScene, "rest"));
  assert.ok(hackAnalysis.diagnostics.some((d) => d.code === "faceted_curve_hack"), "should detect chained flat strip curve hack");
  assert.ok(hackAnalysis.diagnostics.some((d) => d.code === "low_sheet_subdivision"), "should flag low peelingSheet subdivision");
  assert.ok(hackAnalysis.diagnostics.some((d) => d.code === "backlit_surface"), "should flag dark backlit flat strip");
});

test("expressive 3D geometry types (torus, lathe, extrude, mesh) validate, evaluate clean meshes, and analyze cleanly", () => {
  // 1. Torus mesh
  const torus = evaluateTorusMesh(0.5, 0.1, 32, 16);
  assert.equal(torus.indices.length, 32 * 16 * 6);
  assert.equal(torus.positions.length, torus.normals.length);

  // 2. Lathe mesh: faceted 8-sided brilliant-cut gem (reversing profile still yields outward normals)
  const gemProfile: Array<[number, number]> = [[0, -0.15], [0.22, 0], [0.22, 0.03], [0.13, 0.11], [0, 0.11]];
  const gem = evaluateLatheMesh(gemProfile, 8, true);
  assert.ok(gem.indices.length > 0 && gem.indices.length % 3 === 0);
  // Top table normal should point +Y
  let hasUpNormal = false;
  for (let i = 1; i < gem.normals.length; i += 3) {
    if (gem.normals[i]! > 0.99) hasUpNormal = true;
  }
  assert.ok(hasUpNormal, "faceted gem table should have upward +Y normal");

  // 3. Extrude mesh: concave 5-point star with beveled edges
  const starPts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const r = i % 2 === 0 ? 0.5 : 0.22;
    starPts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  const starSubs = evaluateExtrudeMesh(starPts, 0.14, 0.025, false);
  assert.equal(starSubs.length, 3, "extrude produces front, back, and beveled side submeshes");
  assert.equal(starSubs[0]!.indices.length, (10 - 2) * 3, "ear-clipping triangulates 10-vertex concave star into 8 triangles");
  assert.ok(starSubs[2]!.indices.length > 10 * 6, "beveled side has multiple chamfer rings");

  // 4. Custom polyhedron mesh (octahedron)
  const octa = evaluateCustomMesh(
    [[0, 1, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [0, -1, 0]],
    [[0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 1, 4], [5, 1, 2], [5, 2, 3], [5, 3, 4], [5, 4, 1]],
    true,
  );
  assert.equal(octa.indices.length, 8 * 3);

  // 5. Full document with all 4 new node types passes validation & spatial analysis
  const raw = {
    agim: 0,
    name: "jewelShowcase",
    fps: 60,
    timelines: { idle: { duration: 10, tracks: [] } },
    scene3d: {
      camera: { fov: 36, position: [0, 0.2, 4.2], lookAt: [0, 0, 0] },
      lights: [
        { type: "ambient", intensity: 420, color: "#ffffff" },
        { type: "directional", intensity: 880, color: "#fff8f0", rotation: [-0.55, 0.45, 0] },
      ],
      materials: {
        gold: { color: "#f5b82e", texture: "procedural:brushedMetal", roughness: 0.2, metalness: 0.9 },
        ruby: { color: "#e11d48", roughness: 0.08, metalness: 0.1 },
      },
      nodes: [
        {
          name: "root",
          type: "group",
          children: [
            { name: "ring", type: "torus", radius: 0.6, tubeRadius: 0.06, segments: 48, tubeSegments: 20, materials: ["gold"] },
            { name: "gem", type: "lathe", profile: gemProfile, segments: 8, flatShading: true, materials: ["ruby"] },
            { name: "star", type: "extrude", points: starPts, depth: 0.12, chamferRadius: 0.02, position: [0.9, 0, 0], materials: ["gold"] },
            {
              name: "crystal",
              type: "mesh",
              vertices: [[0, 0.3, 0], [0.2, 0, 0], [0, 0, 0.2], [-0.2, 0, 0], [0, 0, -0.2], [0, -0.3, 0]],
              faces: [[0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 1, 4], [5, 1, 2], [5, 2, 3], [5, 3, 4], [5, 4, 1]],
              position: [-0.9, 0, 0],
              materials: ["ruby"],
            },
          ],
        },
      ],
      initialState: "rest",
      states: { rest: { nodes: {} } },
    },
  };
  const checked = checkDocument(raw);
  assert.deepEqual(checked.issues, []);
  const scene = prepareScene3D(checked.doc!.scene3d!, {});
  const analysis = analyzeScene3DPose(scene, evaluateScene3DState(scene, "rest"));
  assert.ok(analysis.nodes.ring!.triangles > 1000);
  assert.ok(analysis.nodes.gem!.triangles > 30);
  assert.ok(analysis.nodes.star!.triangles > 50);
  assert.equal(analysis.nodes.crystal!.triangles, 8);
  assert.ok(analysis.sceneBounds && analysis.sceneBounds.size[0] > 1.5);

  // 6. Validation catches missing required fields on lathe / extrude / mesh
  const bad = checkDocument({
    ...raw,
    scene3d: {
      ...raw.scene3d,
      nodes: [
        { name: "badLathe", type: "lathe", profile: [[0, 0]], materials: ["gold"] },
        { name: "badExtrude", type: "extrude", points: [[0, 0], [1, 0]], materials: ["gold"] },
        { name: "badMesh", type: "mesh", vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 9]], materials: ["gold"] },
      ],
    },
  });
  assert.ok(bad.issues.some((i) => i.path.includes("badLathe") || i.message.includes("lathe")));
  assert.ok(bad.issues.some((i) => i.message.includes("extrude")));
  assert.ok(bad.issues.some((i) => i.message.includes("integer indices")));
});

test("SVG extrude, 3D tube, sparkle, PBR fields, environment, node-driven actions, and idle motion evaluate cleanly", () => {
  // 1. SVG curved path parsing (cubic Beziers + close)
  const heartPts = parseSvgPathToPolygon(
    "M 0 -0.8 C -0.6 -0.3 -0.9 0.2 -0.8 0.5 C -0.7 0.8 -0.3 0.9 0 0.5 C 0.3 0.9 0.7 0.8 0.8 0.5 C 0.9 0.2 0.6 -0.3 0 -0.8 Z",
  );
  assert.ok(heartPts.length >= 24, `Expected smooth sampled SVG polygon, got ${heartPts.length}`);

  // 2. 3D Catmull-Rom tube mesh (open with end caps & closed loop)
  const openTube = evaluateTubeMesh([[-1, 0, 0], [0, 0.5, 0.3], [1, 0, 0]], 0.08, 24, 12, false);
  assert.ok(openTube.positions.length > 0 && openTube.indices.length > 0);
  const closedTube = evaluateTubeMesh([[-1, 0, 0], [0, 1, 0.2], [1, 0, 0], [0, -1, -0.2]], 0.08, 24, 12, true);
  assert.equal(closedTube.indices.length, 24 * 12 * 6);

  // 3. Full document with PBR materials, environment, SVG extrude, tube, sparkle, general action (no sheetNode!), and idle loop
  const raw = {
    agim: 0,
    name: "showcaseCharm",
    fps: 60,
    targets: { transition: {} },
    timelines: {
      celebrateSpin: {
        duration: 30,
        tracks: [
          { target: "root", prop: "rotateY", keys: [[0, 0, "easeOut"], [30, 6.28318]] },
          { target: "root", prop: "translateY", keys: [[0, 0, "easeOut"], [15, 0.25, "easeIn"], [30, 0]] },
        ],
      },
      gentleFloat: {
        duration: 60,
        tracks: [
          { target: "root", prop: "translateY", keys: [[0, 0, "easeInOut"], [30, 0.12, "easeInOut"], [60, 0]] },
          { target: "root", prop: "scaleX", keys: [[0, 1], [30, 1.05], [60, 1]] },
        ],
      },
    },
    scene3d: {
      environment: "warmJewelry",
      lights: [
        { type: "ambient", intensity: 420, color: "#fff8f0" },
        { type: "directional", intensity: 1200, color: "#ffffff", rotation: ["-30deg", "28deg", 0] },
      ],
      materials: {
        crystal: {
          color: "#e11d48",
          roughness: 0.08,
          metalness: 0.05,
          emissive: "#ff2a6d",
          emissiveIntensity: 0.4,
          opacity: 0.8,
          clearcoat: 1.0,
        },
        holo: {
          color: "#e2e8f0",
          texture: "procedural:holoFoil",
          roughness: 0.16,
          metalness: 0.85,
          iridescence: 0.85,
        },
        glint: { color: "#fffbeb", emissive: "#fffbeb", emissiveIntensity: 1.0 },
      },
      nodes: [
        {
          name: "root",
          type: "group",
          children: [
            {
              name: "heart",
              type: "extrude",
              d: "M 0 -0.8 C -0.6 -0.3 -0.9 0.2 -0.8 0.5 C -0.7 0.8 -0.3 0.9 0 0.5 C 0.3 0.9 0.7 0.8 0.8 0.5 C 0.9 0.2 0.6 -0.3 0 -0.8 Z",
              depth: 0.3,
              chamferRadius: 0.06,
              materials: ["crystal", "crystal", "crystal"],
            },
            {
              name: "halo",
              type: "tube",
              path: [[-1, 0, 0], [0, 0.8, 0.3], [1, 0, 0], [0, -0.8, -0.3]],
              tubeRadius: 0.06,
              closed: true,
              materials: ["holo"],
            },
            { name: "starGlint", type: "sparkle", position: [0.4, 0.5, 0.4], size: 0.28, phase: 0.5, speed: 1.8, materials: ["glint"] },
          ],
        },
      ],
      initialState: "hero",
      states: { hero: { nodes: { root: { rotateY: "15deg" } } } },
      actions: {
        celebrate: { timeline: "celebrateSpin", requireState: "hero" },
      },
      idle: { timeline: "gentleFloat", speed: 1.0, whenState: ["hero"] },
    },
  };

  const checked = checkDocument(raw);
  assert.deepEqual(checked.issues, []);
  const scene = prepareScene3D(checked.doc!.scene3d!, {});
  assert.equal(scene.environment, "warmJewelry");
  assert.equal(scene.materials.crystal!.opacity, 0.8);
  assert.equal(scene.materials.crystal!.clearcoat, 1.0);
  assert.equal(scene.materials.crystal!.emissiveIntensity, 0.4);
  assert.equal(scene.materials.holo!.iridescence, 0.85);
  assert.equal(scene.nodeMap.starGlint!.size, 0.28);
  assert.ok(scene.nodeMap.heart!.points.length >= 24);
  assert.equal(scene.idle?.timeline, "gentleFloat");

  // 4. General node-driven action works without sheetNode
  const basePose = evaluateScene3DState(scene, "hero");
  const actionTl = prepareTimeline(checked.doc!, "celebrateSpin");
  const actionMid = evaluateScene3DActionFrame(scene, basePose, scene.actions.celebrate!, sampleTimeline(actionTl, 15));
  assert.equal(actionMid.peel, undefined);
  assert.ok(actionMid.nodes.root!.translateY > 0.2, "action lifts root node");
  assert.ok(actionMid.nodes.root!.rotateY > basePose.nodes.root!.rotateY + 2.0, "action spins root node");

  // 5. Idle loop layers additive translateY + multiplicative scaleX on top of resting pose
  const idleTl = prepareTimeline(checked.doc!, "gentleFloat");
  const idleMid = evaluateScene3DIdleFrame(scene, basePose, sampleTimeline(idleTl, 30));
  approx(idleMid.nodes.root!.translateY, 0.12, "idle translateY peak");
  approx(idleMid.nodes.root!.scaleX, 1.05, "idle scaleX peak");

  // 6. Spatial analyzer handles SVG extrude, tube, and sparkle cleanly
  const analysis = analyzeScene3DPose(scene, basePose);
  assert.ok(analysis.nodes.heart!.triangles > 50);
  assert.ok(analysis.nodes.halo!.triangles > 100);
  assert.equal(analysis.nodes.starGlint!.triangles, 2);
});

test("optical dispersive glass materials, backdrop, and compound SVG extrude with holes + smooth bevels", () => {
  // 1. Compound 2-subpath SVG with outer contour + inner circular hole
  const markSvg =
    "M466.344 0C536.588 0 593.528 56.9427 593.528 127.185C593.528 197.427 536.588 254.369 466.344 254.369L592.498 380.525C608.523 396.549 597.174 423.949 574.514 423.949H211.974C94.9043 423.949 0 329.044 0 211.974C0 94.9043 94.9043 0 211.974 0H466.344ZM211.974 84.7898C141.732 84.7898 84.7897 141.732 84.7897 211.974C84.7897 282.216 141.732 339.159 211.974 339.159C282.216 339.159 339.159 282.216 339.159 211.974C339.159 141.732 282.216 84.7898 211.974 84.7898Z";
  const contours = parseSvgPathContours(markSvg, 20);
  assert.equal(contours.length, 2, "multi-subpath SVG extracts outer contour and hole contour");
  const shapes = classifyExtrudeContours(contours);
  assert.equal(shapes.length, 1, "evenodd nesting classifies 1 outer shape with 1 hole");
  assert.equal(shapes[0]!.holes.length, 1, "inner circle classified as hole");

  // 2. SVG elliptical arc support (`A` command)
  const arcContours = parseSvgPathContours("M 1 0 A 1 1 0 1 0 -1 0 A 1 1 0 1 0 1 0 Z", 16);
  assert.equal(arcContours.length, 1);
  assert.ok(arcContours[0]!.length >= 32, "arc path samples full smooth circle");

  // 3. Extrude with hole + smooth bevels + center + flipY leaves the hole interior open
  const subs = evaluateExtrudeShapes(shapes, 127, 25, false, 8, true, true);
  assert.equal(subs.length, 3);
  const front = subs[0]!;
  assert.ok(front.indices.length > 0, "front cap triangulated");
  // Check bounding box is centered near (0, 0)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < front.positions.length; i += 3) {
    minX = Math.min(minX, front.positions[i]!);
    maxX = Math.max(maxX, front.positions[i]!);
    minY = Math.min(minY, front.positions[i + 1]!);
    maxY = Math.max(maxY, front.positions[i + 1]!);
  }
  approx((minX + maxX) * 0.5, 0, "centered X midpoint", 15);
  approx((minY + maxY) * 0.5, 0, "centered Y midpoint", 15);

  // Hole center in SVG space is (211.974, 211.974), centered around ~(299.5, 212) => x ≈ -87.5, y ≈ 0
  const holeCx = 211.974 - (0 + 599) * 0.5;
  const holeCy = 0;
  const pointInTri2D = (px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
    const c1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const c2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
    const c3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
    return (c1 >= 0 && c2 >= 0 && c3 >= 0) || (c1 <= 0 && c2 <= 0 && c3 <= 0);
  };
  let holeCovered = false;
  for (let k = 0; k < front.indices.length; k += 3) {
    const ia = front.indices[k]! * 3;
    const ib = front.indices[k + 1]! * 3;
    const ic = front.indices[k + 2]! * 3;
    if (pointInTri2D(
      holeCx, holeCy,
      front.positions[ia]!, front.positions[ia + 1]!,
      front.positions[ib]!, front.positions[ib + 1]!,
      front.positions[ic]!, front.positions[ic + 1]!,
    )) {
      holeCovered = true;
      break;
    }
  }
  assert.equal(holeCovered, false, "front cap triangles must not cover the cutout hole");

  // 4. Full document with dispersive glass material + backdrop validates and prepares cleanly
  const raw = {
    agim: 0,
    name: "prismGlassMark",
    fps: 60,
    timelines: { idle: { duration: 60, tracks: [] } },
    scene3d: {
      environment: "dramaticDark",
      backdrop: "procedural:starfield",
      camera: { fov: 28, position: [0, 0, 5.4], lookAt: [0, 0, 0] },
      lights: [
        { type: "ambient", intensity: 280, color: "#dce8ff" },
        { type: "directional", intensity: 1400, color: "#ffffff", rotation: ["-30deg", "26deg", 0] },
      ],
      materials: {
        prismGlass: {
          color: "#ffffff",
          roughness: 0.02,
          metalness: 0,
          clearcoat: 1,
          iridescence: 0.2,
          transmission: 1,
          ior: 2.0,
          thickness: 1.4,
          dispersion: 24,
          attenuationColor: "#f2f6ff",
          attenuationDistance: 3.0,
          opacity: 0.88,
        },
      },
      nodes: [
        {
          name: "mark",
          type: "extrude",
          d: markSvg,
          depth: 127,
          chamferRadius: 25,
          bevelSegments: 10,
          curveSegments: 24,
          center: true,
          flipY: true,
          scale: [1 / 424, 1 / 424, 1 / 424],
          materials: ["prismGlass", "prismGlass", "prismGlass"],
        },
      ],
      initialState: "rest",
      states: { rest: { nodes: {} } },
    },
  };
  const checked = checkDocument(raw);
  assert.deepEqual(checked.issues, []);
  const scene = prepareScene3D(checked.doc!.scene3d!, {});
  assert.equal(scene.backdropProcedural, "starfield");
  const mat = scene.materials.prismGlass!;
  approx(mat.transmission, 1, "transmission");
  approx(mat.ior, 2.0, "ior");
  approx(mat.thickness, 1.4, "thickness");
  approx(mat.dispersion, 24, "dispersion");
  approx(mat.attenuationDistance, 3.0, "attenuationDistance");
  assert.equal(scene.nodeMap.mark!.holes.length, 1);
  assert.equal(scene.nodeMap.mark!.bevelSegments, 10);
  assert.equal(scene.nodeMap.mark!.center, true);
  assert.equal(scene.nodeMap.mark!.flipY, true);
  const analysis = analyzeScene3DPose(scene, evaluateScene3DState(scene, "rest"));
  assert.ok(analysis.nodes.mark!.triangles > 1000, "high-res beveled glass mark generates rich geometry");
});
