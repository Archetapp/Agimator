import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  FlightStageController,
  WebScene3DController,
  analyzeScene3DPose,
  blendScene3DPoses,
  checkDocument,
  classifyExtrudeContours,
  evaluateConformedMesh,
  evaluateCustomMesh,
  evaluateExtrudeMesh,
  evaluateExtrudeShapes,
  evaluateLatheMesh,
  evaluateMorphedCustomMesh,
  evaluateMorphedLatheMesh,
  evaluatePeelingSheetMesh,
  evaluateScene3DActionFrame,
  evaluateScene3DBindings,
  evaluateScene3DIdleFrame,
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  evaluateScene3DTransition,
  evaluateScene3DTransitionToPose,
  evaluateSubdividedPlaneMesh,
  evaluateTorusMesh,
  evaluateTubeMesh,
  evaluateWaveSphereMesh,
  loadDocument,
  matchScene3DPress,
  matchScene3DTap,
  parseSvgPathContours,
  parseSvgPathToPolygon,
  prepareScene3D,
  prepareTimeline,
  raycastScene3D,
  resolveScene3DActionParams,
  resolveScene3DColor,
  sampleTimeline,
  sampleWaveSphereSurface,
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
  assert.ok((specRes.content[0] as { text: string }).text.includes("docs/CAPABILITIES.md (agimator.com/docs/capabilities)"), "get_spec capabilities points at the capabilities page");
  const platformRes = await callTool("get_spec", { topic: "capabilities", section: "platform support" });
  assert.match((platformRes.content[0] as { text: string }).text, /^## 2\. Platform support/, "get_spec serves sections of docs/CAPABILITIES.md");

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
  const healthScene3d = /\((\d+) scene3d\)/.exec((healthRes.content[0] as { text: string }).text);
  assert.ok(healthScene3d && Number(healthScene3d[1]) >= 1, "workspace health counts scene3d documents");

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

test("scene3d Issue #18: waveSphere, morphs, conformTo, raycast, press/hover bindings, action params, props/variants, color modifiers & componentSync", async () => {
  const smilePath = "M-0.25 0 Q0 -0.15 0.25 0 L0.22 -0.04 Q0 -0.18 -0.22 -0.04 Z";
  const grinPath = "M-0.30 0.04 Q0 -0.26 0.30 0.04 L0.26 -0.02 Q0 -0.30 -0.26 -0.02 Z";

  const rawDoc = {
    agim: 0,
    name: "orbi3dParity",
    fps: 60,
    targets: { transition: {} },
    timelines: {
      stateTransition: {
        duration: 20,
        tracks: [{ target: "transition", prop: "x-pose", keys: [[0, 0, "linear"], [20, 1]] }],
      },
      idleLoop: {
        duration: 60,
        tracks: [
          { target: "blobBody", prop: "wave.phase", keys: [[0, 0, "linear"], [60, 6.283185307179586]] },
          { target: "blobBody", prop: "wave.amplitude", keys: [[0, 0, "linear"], [30, 0.04], [60, 0]] },
        ],
      },
      pokeReact: {
        duration: 20,
        params: { dir: { default: 1 } },
        tracks: [
          { target: "characterRoot", prop: "rotateY", keys: [[0, 0, "linear"], [10, "dir * 0.45"], [20, 0]] },
          { target: "mouth", prop: "d", keys: [[0, smilePath, "linear"], [10, grinPath], [20, smilePath]] },
          { target: "earMesh", prop: "morph.perk", keys: [[0, 0, "linear"], [10, 1], [20, 0]] },
        ],
      },
    },
    scene3d: {
      camera: { fov: 35, near: 0.1, far: 50, position: [0, 0, 5], lookAt: [0, 0, 0] },
      props: {
        body: { type: "enum", values: ["blob", "round"], default: "blob" },
        palette: { type: "enum", values: ["sky", "coral"], default: "sky" },
      },
      variants: {
        body: {
          blob: { nodes: { blobBody: { "wave.amplitude": 0.08, "wave.lobes": 6 } } },
          round: { nodes: { blobBody: { "wave.amplitude": 0.0, "wave.lobes": 6 } } },
        },
        palette: {
          sky: { materials: { bodyMat: { color: "#4da3ff" } } },
          coral: { materials: { bodyMat: { color: "#ff6b6b saturation(0.1) brightness(-0.05)" } } },
        },
      },
      materials: {
        bodyMat: { color: "#4da3ff brightness(0.05)", roughness: 0.35 },
        eyeMat: { color: "#1c2433", roughness: 0.2 },
        blushMat: { color: "#ff7a90 alpha(0.75)", roughness: 0.5 },
        faceDecal: {
          color: "#ffffff",
          texture: "component:orbiFace",
          componentSync: { syncState: true, syncPointer: true, syncTimeline: true, resolution: 256 },
        },
      },
      nodes: [
        {
          name: "characterRoot",
          type: "group",
          children: [
            {
              name: "blobBody",
              type: "waveSphere",
              radiusXY: 0.9,
              radiusZ: 0.72,
              segments: 36,
              wave: { lobes: 6, amplitude: 0.08, phase: 0, secondaryLobes: 12, secondaryAmplitude: 0.015, secondaryPhase: 0.5 },
              materials: ["bodyMat"],
              pressedState: "squish",
              tap: "poke",
            },
            {
              name: "leftEye",
              type: "sphere",
              radius: 0.14,
              position: [-0.28, 0.18, 0.85],
              materials: ["eyeMat"],
            },
            {
              name: "mouth",
              type: "extrude",
              position: [0, -0.22, 0],
              d: smilePath,
              depth: 0.04,
              center: false,
              conformTo: "blobBody",
              conformOffset: 0.02,
              materials: ["eyeMat"],
            },
            {
              name: "facePatch",
              type: "plane",
              position: [0.32, -0.25, 0],
              width: 0.2,
              height: 0.16,
              cols: 6,
              rows: 4,
              conformTo: "blobBody",
              conformOffset: 0.01,
              materials: ["faceDecal"],
            },
            {
              name: "earMesh",
              type: "mesh",
              position: [0.6, 0.7, 0],
              vertices: [[0, 0, 0], [0.2, 0, 0], [0.1, 0.3, 0]],
              faces: [[0, 1, 2]],
              morphTargets: { perk: [[0, 0, 0], [0.2, 0, 0], [0.1, 0.6, 0.1]] },
              morphWeights: { perk: 0 },
              materials: ["bodyMat"],
            },
            {
              name: "hatLathe",
              type: "lathe",
              position: [0, 1.0, 0],
              profile: [[0.0, 0.0], [0.3, 0.0], [0.05, 0.25]],
              morphTargets: { tall: [[0.0, 0.0], [0.3, 0.0], [0.05, 0.55]] },
              morphWeights: { tall: 0 },
              segments: 16,
              materials: ["bodyMat"],
            },
          ],
        },
      ],
      initialState: "idle",
      states: {
        idle: {
          timeline: "idleLoop",
          speed: 1.0,
          blendIn: 160,
          blendOut: 120,
          nodes: {
            blobBody: { "wave.amplitude": 0.08 },
            mouth: { d: smilePath },
          },
        },
        squish: {
          nodes: {
            characterRoot: { scaleY: 0.85, scaleX: 1.12 },
            mouth: { d: grinPath },
            earMesh: { "morph.perk": 0.5 },
          },
          materials: { bodyMat: { color: "#6ec1ff" } },
        },
      },
      transitions: [{ from: "*", to: "*", timeline: "stateTransition" }],
      actions: {
        poke: {
          timeline: "pokeReact",
          params: { dir: 1 },
          blendIn: 80,
          blendOut: 100,
          then: "resumeStateTimeline",
        },
      },
      bindings: [
        {
          target: "characterRoot",
          prop: "rotateY",
          expr: "(pointerX - 0.5) * 0.6",
          additive: true,
          spring: { response: 0.22, damping: 0.85 },
          when: { hovered: true },
        },
        {
          target: "blobBody",
          prop: "wave.phase",
          expr: "pointerX * 0.5",
          additive: true,
          when: { hovered: true },
        },
      ],
      interaction: {
        hover: { state: "idle" },
        press: [{ node: "leftEye", state: "squish" }],
        tap: [
          { node: "leftEye", action: "poke", params: { dir: -1 }, emit: "eye.left" },
          { whenState: ["idle"], minX: 0.0, maxX: 0.5, minY: 0.0, maxY: 0.5, emit: "quadrant.topLeft" },
        ],
      },
    },
  };

  // 1. Validate & load document
  const checked = checkDocument(rawDoc);
  assert.deepEqual(checked.issues, [], `expected no issues, got: ${JSON.stringify(checked.issues)}`);
  const doc = loadDocument(JSON.stringify(rawDoc));

  // 2. Orthogonal props & variants + color modifiers + componentSync
  const sceneSkyBlob = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  const sceneCoralRound = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params, props: { body: "round", palette: "coral" } });
  approx(sceneSkyBlob.nodeMap.blobBody!.base.waveAmplitude, 0.08, "blob variant waveAmplitude");
  approx(sceneCoralRound.nodeMap.blobBody!.base.waveAmplitude, 0.0, "round variant waveAmplitude");
  assert.ok(sceneCoralRound.materials.bodyMat!.color[0]! > 0.85, "coral variant overrides bodyMat color");
  assert.equal(sceneSkyBlob.materials.faceDecal!.componentSync?.syncState, true);
  assert.equal(sceneSkyBlob.materials.faceDecal!.componentSync?.syncPointer, true);
  assert.equal(sceneSkyBlob.materials.faceDecal!.componentSync?.resolution, 256);

  // HSB/alpha color modifiers on #hex and slot:
  const modHex = resolveScene3DColor("#ff8040 alpha(0.5) brightness(-0.1)");
  approx(modHex.rgba[3]!, 0.5, "hex alpha modifier");
  assert.ok(modHex.rgba[0]! < 1.0, "hex brightness modifier darkens");
  const modSlot = resolveScene3DColor("slot:accent saturation(-0.2) alpha(0.8)", undefined, { accent: [0.8, 0.2, 0.2, 1] });
  assert.equal(modSlot.slot, "accent");
  approx(modSlot.rgba[3]!, 0.8, "slot alpha modifier");

  // 3. WaveSphere mesh & pole smoothness
  const frontPole = sampleWaveSphereSurface(0.9, 0.72, { lobes: 6, amplitude: 0.1, phase: 0, secondaryLobes: 0, secondaryAmplitude: 0, secondaryPhase: 0 }, 0, 0);
  approx(frontPole.z, 0.72, "frontPole z");
  approx(frontPole.normal[2], 1.0, "frontPole normal z");
  const waveMesh = evaluateWaveSphereMesh(0.9, 0.72, { lobes: 6, amplitude: 0.1, phase: 0, secondaryLobes: 0, secondaryAmplitude: 0, secondaryPhase: 0 }, 24, 16);
  assert.equal(waveMesh.positions.length, (16 + 1) * (24 + 1) * 3);
  assert.equal(waveMesh.indices.length, 16 * 24 * 6);
  // Equator vertex at j=8 (theta=pi/2), i=0 (phi=0): rXY = 0.9 + 0.1 * cos(0) = 1.0
  const eqIdx = 8 * (24 + 1) + 0;
  approx(waveMesh.positions[eqIdx * 3]!, 1.0, "equator cos(0)=1 adds amplitude");

  // 4. ConformTo curved projection (extrude + subdivided plane decal onto waveSphere)
  const idlePose = evaluateScene3DState(sceneSkyBlob, "idle");
  const conformedDecal = evaluateConformedMesh(
    evaluateSubdividedPlaneMesh(0.6, 0.4, 6, 4),
    [0, 0],
    sceneSkyBlob.nodeMap.blobBody!,
    idlePose.nodes.blobBody!,
    0.01,
  );
  // Center vertex (u=0.5, v=0.5 -> lx=0, ly=0) sits on front pole z = radiusZ + offset = 0.73
  const centerIdx = 2 * 7 + 3;
  approx(conformedDecal.positions[centerIdx * 3 + 2]!, 0.73, "conformed decal center z");
  // Corner vertex curves backward on the spheroid (z < center z)
  assert.ok(conformedDecal.positions[2]! < 0.73 - 0.02, "conformed decal corner wraps onto curved body");

  // 5. MorphTargets (mesh & lathe) + extrude.d morphing
  const morphedEar = evaluateMorphedCustomMesh(
    sceneSkyBlob.nodeMap.earMesh!.vertices,
    sceneSkyBlob.nodeMap.earMesh!.faces,
    sceneSkyBlob.nodeMap.earMesh!.morphTargets,
    { perk: 0.5 },
  );
  // Tip vertex (index 2) interpolates from y=0.3, z=0 to y=0.6, z=0.1 -> y=0.45, z=0.05
  approx(morphedEar.positions[2 * 3 + 1]!, 0.45, "morphed ear tip y");
  approx(morphedEar.positions[2 * 3 + 2]!, 0.05, "morphed ear tip z");
  const morphedHat = evaluateMorphedLatheMesh(
    sceneSkyBlob.nodeMap.hatLathe!.profile,
    sceneSkyBlob.nodeMap.hatLathe!.morphTargets,
    { tall: 1.0 },
    16,
  );
  // Highest Y across morphed lathe mesh reaches y = 0.55
  let maxHatY = -Infinity;
  for (let i = 1; i < morphedHat.positions.length; i += 3) maxHatY = Math.max(maxHatY, morphedHat.positions[i]!);
  approx(maxHatY, 0.55, "morphed lathe top y");

  // State transition morphs mouth.d and earMesh.morph.perk
  const transTl = prepareTimeline(doc, "stateTransition");
  const midTrans = evaluateScene3DTransition(sceneSkyBlob, idlePose, "squish", transTl, 10);
  assert.ok(midTrans.nodes.mouth!.d && midTrans.nodes.mouth!.d !== smilePath && midTrans.nodes.mouth!.d !== grinPath, "mouth.d smoothly morphs mid-transition");
  approx(midTrans.nodes.earMesh!.morphWeights?.perk ?? 0, 0.25, "ear morph weight mid-transition");

  // 6. 3D Node Raycast (closest-hit exclusive) + Tap/Press matching
  // Ray straight at center hits blobBody (front pole at z=0.72)
  const centerHit = raycastScene3D(sceneSkyBlob, idlePose, 0.5, 0.5, 1.0);
  assert.equal(centerHit?.node, "blobBody");
  assert.deepEqual(centerHit?.ancestors, ["blobBody", "characterRoot"]);
  // Ray aimed at leftEye (-0.28, 0.18, 0.85) from camera (0, 0, 5), fov 35deg:
  const tanHalf = Math.tan((35 * Math.PI) / 360);
  const eyeNormX = 0.5 + (-0.28 / (5 - 0.99)) / (2 * tanHalf);
  const eyeNormY = 0.5 - (0.18 / (5 - 0.99)) / (2 * tanHalf);
  const eyeHit = raycastScene3D(sceneSkyBlob, idlePose, eyeNormX, eyeNormY, 1.0);
  assert.equal(eyeHit?.node, "leftEye", "closest-hit exclusive picks leftEye in front of blobBody");
  const eyeTap = matchScene3DTap(sceneSkyBlob, "idle", eyeNormX, eyeNormY, eyeHit!.ancestors);
  assert.equal(eyeTap?.emit, "eye.left");
  assert.equal(eyeTap?.params?.dir, -1);
  const eyePress = matchScene3DPress(sceneSkyBlob, "idle", eyeNormX, eyeNormY, eyeHit!.ancestors);
  assert.equal(eyePress, "squish");
  // Center tap on blobBody falls back to node-level shorthand `tap` (and press to `pressedState`)
  const bodyTap = matchScene3DTap(sceneSkyBlob, "idle", 0.5, 0.5, centerHit!.ancestors);
  assert.equal(bodyTap?.action, "poke");
  const bodyPress = matchScene3DPress(sceneSkyBlob, "idle", 0.5, 0.5, centerHit!.ancestors);
  assert.equal(bodyPress, "squish");
  // Background top-left miss falls back to 2D region rule (minY/maxY)
  const quadTap = matchScene3DTap(sceneSkyBlob, "idle", 0.1, 0.1, []);
  assert.equal(quadTap?.emit, "quadrant.topLeft");

  // 7. Continuous hover/pointer reactive bindings with spring smoothing
  const springStates = new Map<number, { value: number; velocity: number; engaging: boolean; initialized: boolean }>();
  const hoveredStep = evaluateScene3DBindings(sceneSkyBlob, idlePose, {
    state: "idle",
    pointerX: 1.0,
    pointerY: 0.5,
    hovered: true,
    pressed: false,
    dt: 1 / 60,
    springStates,
  });
  assert.ok(hoveredStep.pose.nodes.characterRoot!.rotateY > 0.005, "spring rotates characterRoot toward pointer");
  approx(hoveredStep.pose.nodes.blobBody!.wavePhase, 0.5, "additive wave.phase binding tracks pointerX");
  assert.equal(hoveredStep.settled, false);
  let lastEval = hoveredStep;
  for (let i = 0; i < 60; i++) {
    lastEval = evaluateScene3DBindings(sceneSkyBlob, idlePose, {
      state: "idle",
      pointerX: 1.0,
      pointerY: 0.5,
      hovered: true,
      pressed: false,
      dt: 1 / 60,
      springStates,
    });
  }
  approx(lastEval.pose.nodes.characterRoot!.rotateY, 0.3, "spring converges to (1.0 - 0.5) * 0.6", 1e-2);

  // 8. Parameterized actions & pose blending
  const pokeAction = sceneSkyBlob.actions.poke!;
  assert.equal(pokeAction.then, "resumeStateTimeline");
  const leftParams = resolveScene3DActionParams(sceneSkyBlob, pokeAction, { dir: -1 });
  const rightParams = resolveScene3DActionParams(sceneSkyBlob, pokeAction, { dir: 1 });
  const pokeLeftTl = prepareTimeline(doc, pokeAction.timeline, { params: leftParams });
  const pokeRightTl = prepareTimeline(doc, pokeAction.timeline, { params: rightParams });
  const leftPose = evaluateScene3DActionFrame(sceneSkyBlob, idlePose, pokeAction, sampleTimeline(pokeLeftTl, 10));
  const rightPose = evaluateScene3DActionFrame(sceneSkyBlob, idlePose, pokeAction, sampleTimeline(pokeRightTl, 10));
  approx(leftPose.nodes.characterRoot!.rotateY, -0.45, "parameterized poke left");
  approx(rightPose.nodes.characterRoot!.rotateY, 0.45, "parameterized poke right");
  approx(leftPose.nodes.earMesh!.morphWeights?.perk ?? 0, 1.0, "action animates morph.perk");
  assert.equal(leftPose.nodes.mouth!.d, grinPath, "action animates mouth.d");
  const blended = blendScene3DPoses(sceneSkyBlob, idlePose, rightPose, 0.5);
  approx(blended.nodes.characterRoot!.rotateY, 0.225, "blendScene3DPoses 50% crossfade");
  assert.equal(evaluateScene3DNodeMeshes(sceneSkyBlob, sceneSkyBlob.nodeMap.blobBody!, idlePose).length, 1);

  // 9. Studio commands: waveSphere, setProp, setVariant, setBindings
  const { createRegistry, describeDocument, History, Workspace } = await import("../../studio/core/index.js");
  const { loadWorkspace } = await import("../../studio/core/files.js");
  const base = loadWorkspace(ROOT);
  const workspace = new Workspace(base.names().map((n) => structuredClone(base.get(n)!)), structuredClone(base.theme));
  const registry = createRegistry();
  const history = new History();
  registry.run(workspace, history, "scene3d.create", { name: "studioOrbi", preset: "blank" });
  registry.run(workspace, history, "scene3d.setMaterial", { doc: "studioOrbi", name: "skin", color: "#55aaff" });
  registry.run(workspace, history, "scene3d.addNode", {
    doc: "studioOrbi",
    name: "body",
    type: "waveSphere",
    radiusXY: 0.9,
    radiusZ: 0.7,
    wave: { lobes: 6, amplitude: 0.08, phase: 0 },
    materials: ["skin"],
  });
  registry.run(workspace, history, "scene3d.setProp", {
    doc: "studioOrbi",
    name: "mood",
    spec: { type: "enum", values: ["calm", "peppy"], default: "calm" },
  });
  registry.run(workspace, history, "scene3d.setVariant", {
    doc: "studioOrbi",
    prop: "mood",
    value: "peppy",
    override: { nodes: { body: { "wave.amplitude": 0.14 } } },
  });
  registry.run(workspace, history, "scene3d.setBindings", {
    doc: "studioOrbi",
    bindings: [{ target: "body", prop: "rotateY", expr: "(pointerX - 0.5) * 0.4", additive: true }],
  });
  assert.deepEqual(workspace.check(workspace.get("studioOrbi")!), [], "Studio-authored waveSphere + props + variants + bindings is valid");
  const desc = describeDocument(workspace.get("studioOrbi")!);
  assert.ok(desc.includes("waveSphere"));
  assert.ok(desc.includes("mood"));
  assert.ok(desc.includes("Bindings"));

  // 10. Atomic registry.runBatch supports replacing a timeline-referenced node, in-place type conversion, componentSync & timeline.setParams
  registry.runBatch(workspace, history, [
    { command: "timeline.add", args: { doc: "studioOrbi", timeline: "bounce", duration: 20, params: { dir: { default: 1 } } } },
    { command: "track.add", args: { doc: "studioOrbi", timeline: "bounce", target: "body", prop: "rotateY", value: 0, at: 0 } },
    { command: "key.add", args: { doc: "studioOrbi", timeline: "bounce", track: 0, at: 20, value: "dir * 0.5" } },
    { command: "scene3d.removeNode", args: { doc: "studioOrbi", name: "body" } },
    {
      command: "scene3d.addNode",
      args: {
        doc: "studioOrbi",
        name: "body",
        type: "waveSphere",
        radiusXY: 0.92,
        radiusZ: 0.72,
        latSegments: 24,
        wave: { lobes: 7, amplitude: 0.09, phase: 0, secondaryLobes: 5, secondaryAmplitude: 0.03, secondaryPhase: 0.4 },
        materials: ["skin"],
      },
    },
    { command: "scene3d.setMaterial", args: { doc: "studioOrbi", name: "skin", componentSync: { syncState: true, syncPointer: true } } },
    { command: "timeline.setParams", args: { doc: "studioOrbi", timeline: "bounce", params: { dir: { default: -1 } } } },
    {
      command: "scene3d.setVariant",
      args: {
        doc: "studioOrbi",
        prop: "mood",
        value: "peppy",
        override: { nodes: { body: { "wave.amplitude": 0.12, "wave.lobes": 7, "wave.phase": 0.2, "wave.secondaryAmplitude": 0.04 } } },
      },
    },
  ]);
  assert.deepEqual(workspace.check(workspace.get("studioOrbi")!), [], "Atomic batch replace of timeline-referenced node + wave variants succeeds");

  // In-place mesh -> waveSphere conversion via scene3d.setNode
  registry.runBatch(workspace, history, [
    { command: "scene3d.addNode", args: { doc: "studioOrbi", name: "convertible", type: "mesh", vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]], materials: ["skin"] } },
    { command: "scene3d.setNode", args: { doc: "studioOrbi", name: "convertible", type: "waveSphere", radiusXY: 0.5, radiusZ: 0.4, wave: { lobes: 6, amplitude: 0.05, phase: 0 } } },
  ]);
  assert.deepEqual(workspace.check(workspace.get("studioOrbi")!), [], "In-place mesh -> waveSphere conversion is valid");
});

test("beveled concave extrude shapes (crescent arch & hurt chevron) taper safely with zero cap triangles outside silhouette", () => {
  const shapesToTest: Array<[string, string]> = [
    [
      "happyArch",
      "M 0 0.0899 C 0.1054 0.0899 0.186 0.0248 0.186 -0.0589 C 0.186 -0.0992 0.0992 0.0186 0 0.0186 C -0.0992 0.0186 -0.186 -0.0992 -0.186 -0.0589 C -0.186 0.0248 -0.1054 0.0899 0 0.0899 Z",
    ],
    [
      "hurtChevron",
      "M -0.124 0.1008 C -0.031 0.0852 0.1395 0.0387 0.1395 0 C 0.1395 -0.0387 -0.031 -0.0852 -0.124 -0.1008 C -0.1628 -0.1085 -0.0155 -0.0341 -0.0155 0 C -0.0155 0.0341 -0.1628 0.1085 -0.124 0.1008 Z",
    ],
  ];
  const pointInPoly = (pt: [number, number], poly: ReadonlyArray<[number, number]>) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i]![0], yi = poly[i]![1];
      const xj = poly[j]![0], yj = poly[j]![1];
      if (((yi > pt[1]) !== (yj > pt[1])) && pt[0] < ((xj - xi) * (pt[1] - yi)) / ((yj - yi) || 1e-12) + xi) {
        inside = !inside;
      }
    }
    return inside;
  };
  for (const [label, d] of shapesToTest) {
    const shapes = classifyExtrudeContours(parseSvgPathContours(d, 28));
    assert.equal(shapes.length, 1, `${label} should classify as 1 shape`);
    const outer = shapes[0]!.outer;
    const meshes = evaluateExtrudeShapes(shapes, 0.056, 0.02, false, 8, false, false);
    const front = meshes[0]!;
    assert.ok(front.indices.length >= 30, `${label} should produce valid front cap triangles`);
    let outside = 0;
    for (let i = 0; i + 2 < front.indices.length; i += 3) {
      const a = front.indices[i]! * 3, b = front.indices[i + 1]! * 3, c = front.indices[i + 2]! * 3;
      const cx = (front.positions[a]! + front.positions[b]! + front.positions[c]!) / 3;
      const cy = (front.positions[a + 1]! + front.positions[b + 1]! + front.positions[c + 1]!) / 3;
      if (!pointInPoly([cx, cy], outer)) outside++;
    }
    assert.equal(outside, 0, `${label} front cap must have 0 triangles leaking outside its concave silhouette`);
  }
});

test("WebScene3DController scrubbing stops idle/binding loops, resists hover overwrites, and resumes on snap/release", () => {
  const { doc, issues } = checkDocument({
    agim: 0,
    name: "scrubTest3d",
    fps: 60,
    targets: { transition: {} },
    scene3d: {
      camera: { fov: 35, position: [0, 0, 5], lookAt: [0, 0, 0] },
      materials: { body: { color: "#223355" } },
      nodes: [
        {
          name: "rig",
          type: "group",
          children: [
            { name: "orb", type: "waveSphere", radiusXY: 1, radiusZ: 0.7, wave: { lobes: 6, amplitude: 0.1, phase: 0 }, materials: ["body"] },
          ],
        },
      ],
      initialState: "idle",
      states: {
        idle: { nodes: { rig: { translateX: 0 } }, timeline: "breathe" },
        happy: { nodes: { rig: { translateX: 0.5 } } },
      },
      transitions: [{ from: "*", to: "*", timeline: "stateTransition", target: "transition" }],
      actions: {
        hurt: { timeline: "hurtReact", params: { side: 1 } },
      },
      bindings: [
        { node: "rig", field: "rotateY", expr: "(pointerX - 0.5) * 0.6", when: { hovered: true } },
      ],
    },
    timelines: {
      stateTransition: {
        duration: 30,
        tracks: [{ target: "transition", prop: "x-pose", keys: [[0, 0], [30, 1]] }],
      },
      breathe: {
        duration: 60,
        tracks: [{ target: "rig", prop: "translateY", keys: [[0, 0], [30, 0.25], [60, 0]] }],
      },
      hurtReact: {
        duration: 60,
        params: { side: { default: 1 } },
        tracks: [{ target: "rig", prop: "translateX", keys: [[0, 0], [15, "side * -0.4"], [60, 0]] }],
      },
    },
  });
  assert.deepEqual(issues, []);
  assert.ok(doc);

  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  let nextId = 1;
  const scheduled = new Map<number, FrameRequestCallback>();
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = nextId++;
    scheduled.set(id, cb);
    return id;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) => {
    scheduled.delete(id);
  }) as typeof cancelAnimationFrame;

  const fakeCanvas = {
    width: 300,
    height: 300,
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;

  try {
    const controller = new WebScene3DController(doc, fakeCanvas, { interactive: true });
    assert.equal(scheduled.size, 1, "live controller schedules idle RAF loop for state timeline + bindings");
    assert.equal(controller.isScrubFrozen, false);

    // Scrub action to frame 15 (t = 0.25) -> translateX should become -0.4 and idle loop must stop.
    controller.showActionAt("hurt", 15 / 60);
    assert.equal(controller.isScrubFrozen, true);
    assert.equal(scheduled.size, 0, "showActionAt must cancel the idle RAF loop so it cannot overwrite scrubbed frames");
    approx(controller.currentPose.nodes.rig!.translateX, -0.4, "action frame pose applied");

    // Hovering pointer while scrubbed must NOT restart idle RAF or wipe out the scrubbed pose.
    controller.setPointer(0.95, 0.5, true);
    assert.equal(scheduled.size, 0, "setPointer while scrubFrozen must not restart idle loop");
    approx(controller.currentPose.nodes.rig!.translateX, -0.4, "scrubbed pose preserved after hover");

    // Scrub transition to midpoint (t = 0.5) -> translateX should become 0.25 and stay frozen.
    controller.showTransitionAt("idle", "happy", "stateTransition", 0.5);
    assert.equal(controller.isScrubFrozen, true);
    assert.equal(scheduled.size, 0);
    approx(controller.currentPose.nodes.rig!.translateX, 0.25, "transition midpoint pose applied");

    // Scrub idle/state timeline pose via showScrubbedPose (as Studio's Scene3DCanvas does).
    const idleTl = prepareTimeline(doc, "breathe");
    const basePose = evaluateScene3DState(controller.scene, "idle");
    const idleMid = evaluateScene3DIdleFrame(controller.scene, basePose, sampleTimeline(idleTl, 30));
    controller.showScrubbedPose(idleMid, 0.5);
    assert.equal(controller.isScrubFrozen, true);
    assert.equal(scheduled.size, 0);
    approx(controller.currentPose.nodes.rig!.translateY, 0.25, "idle timeline scrubbed pose applied");

    // Returning to live Pose via snap() clears scrubFrozen and resumes the idle RAF loop.
    controller.snap("idle");
    assert.equal(controller.isScrubFrozen, false);
    assert.equal(scheduled.size, 1, "snap() resumes live idle RAF loop");

    controller.destroy();
    assert.equal(scheduled.size, 0);
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancel;
  }
});

test("blendScene3DPoses wraps periodic wavePhase shortest-arc mod 2pi and orbi3d validates cleanly", () => {
  const orbiRaw = JSON.parse(fs.readFileSync(path.join(ROOT, "animations", "orbi3d.agim"), "utf8"));
  const checked = checkDocument(orbiRaw);
  assert.deepEqual(checked.issues, [], "animations/orbi3d.agim must validate with 0 issues");
  const doc = checked.doc!;
  const scene = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  const poseA = evaluateScene3DState(scene, "idle");
  const poseB = evaluateScene3DState(scene, "idle");
  poseA.nodes.blobBody!.wavePhase = -Math.PI * 2;
  poseB.nodes.blobBody!.wavePhase = 0;
  const mid = blendScene3DPoses(scene, poseA, poseB, 0.5);
  // Distance between -2pi and 0 modulo 2pi is 0, so midpoint stays congruent to 0 (no backward unwind!)
  const modDiff = Math.abs(Math.sin(mid.nodes.blobBody!.wavePhase));
  assert.ok(modDiff < 1e-6, `Expected shortest-arc phase wrap with zero unwind, got ${mid.nodes.blobBody!.wavePhase}`);
});

test("WebScene3DController keeps shared loop and cursor bindings continuous across pose transitions with zero settle snap", () => {
  const orbiRaw = JSON.parse(fs.readFileSync(path.join(ROOT, "animations", "orbi3d.agim"), "utf8"));
  const checked = checkDocument(orbiRaw);
  assert.deepEqual(checked.issues, []);
  const doc = checked.doc!;

  // Clamped spring overshoot on SVG path morph: t > 1 must clamp cleanly to endPose.d
  const scene = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  const idleRest = evaluateScene3DState(scene, "idle");
  const happyRest = evaluateScene3DState(scene, "happy");
  const overshot = evaluateScene3DTransitionToPose(scene, idleRest, happyRest, { transition: { "x-pose": 1.08 } }, "transition");
  assert.equal(overshot.nodes.leftEye!.d, happyRest.nodes.leftEye!.d, "path morph must clamp t>1 to target path without extrapolating");

  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const origPerfNow = performance.now.bind(performance);
  let virtualNow = 1000;
  let nextId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = nextId++;
    rafQueue.set(id, cb);
    return id;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) => {
    rafQueue.delete(id);
  }) as typeof cancelAnimationFrame;
  performance.now = () => virtualNow;

  const manualClock: Clock = {
    now: () => virtualNow,
    request: (fn) => globalThis.requestAnimationFrame(() => fn()),
    cancel: (id) => globalThis.cancelAnimationFrame(id as number),
  };

  const stepFrame = (dtMs = 1000 / 60) => {
    virtualNow += dtMs;
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb(virtualNow);
  };

  const fakeCanvas = {
    width: 400,
    height: 400,
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;

  try {
    const controller = new WebScene3DController(doc, fakeCanvas, { interactive: false, clock: manualClock });

    // Run idle (breathe3d) + hovered pointer for 2.5s so wavePhase is ~-2.5 rad and cursor gaze spring is settled
    controller.setPointer(0.9, 0.25, true);
    for (let i = 0; i < 150; i++) stepFrame();

    const prePhase = controller.currentPose.nodes.blobBody!.wavePhase;
    const preEyeGazeY = controller.currentPose.nodes.eyeGaze!.rotateY;
    assert.ok(prePhase < -1.0, `Expected breathe3d wavePhase to have advanced away from 0, got ${prePhase}`);

    // Start shared-loop pose transition: idle (breathe3d) -> happy (breathe3d)
    controller.transition("happy");
    let prevPhase = prePhase;
    let maxStepPhaseJump = 0;
    let maxStepGazeJump = 0;
    let prevGazeY = preEyeGazeY;

    // Step across the full 33-frame transition plus 10 settled idle frames after onEnd
    for (let i = 0; i < 45; i++) {
      stepFrame();
      const curPhase = controller.currentPose.nodes.blobBody!.wavePhase;
      const curGazeY = controller.currentPose.nodes.eyeGaze!.rotateY;
      // Circular phase difference mod 2pi
      const rawDiff = curPhase - prevPhase;
      const wrappedDiff = ((((rawDiff % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      maxStepPhaseJump = Math.max(maxStepPhaseJump, Math.abs(wrappedDiff));
      maxStepGazeJump = Math.max(maxStepGazeJump, Math.abs(curGazeY - prevGazeY));
      // Wave must keep advancing in breathe3d's negative direction, never rewinding toward 0
      assert.ok(wrappedDiff <= 0.005, `Frame ${i}: blobBody.wavePhase rewound by ${wrappedDiff} rad during shared-loop transition`);
      prevPhase = curPhase;
      prevGazeY = curGazeY;
    }

    assert.ok(maxStepPhaseJump < 0.08, `Expected smooth wavePhase through transition and settle, max jump was ${maxStepPhaseJump}`);
    assert.ok(maxStepGazeJump < 0.04, `Expected no double-applied cursor gaze jump on transition start/settle, max jump was ${maxStepGazeJump}`);

    // Now test mismatched-loop transition: happy (breathe3d) -> thinking (thinking3d)
    prevPhase = controller.currentPose.nodes.blobBody!.wavePhase;
    prevGazeY = controller.currentPose.nodes.eyeGaze!.rotateY;
    let maxCrossLoopSettleJump = 0;
    controller.transition("thinking");
    for (let i = 0; i < 45; i++) {
      stepFrame();
      const curPhase = controller.currentPose.nodes.blobBody!.wavePhase;
      const rawDiff = curPhase - prevPhase;
      const wrappedDiff = ((((rawDiff % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (i >= 30) {
        maxCrossLoopSettleJump = Math.max(maxCrossLoopSettleJump, Math.abs(wrappedDiff));
      }
      prevPhase = curPhase;
    }
    assert.ok(
      maxCrossLoopSettleJump < 0.08,
      `Expected seamless settle into thinking3d without snap, max settle jump was ${maxCrossLoopSettleJump}`,
    );

    controller.destroy();
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancel;
    performance.now = origPerfNow;
  }
});
