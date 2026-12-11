import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AgentSession, CommandError, History, createRegistry, describeDocument, findPart, isObject, type Json, type JsonObject } from "../../studio/core/index.js";
import { loadWorkspace } from "../../studio/core/files.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const registry = createRegistry();

function setup() {
  return { workspace: loadWorkspace(ROOT), history: new History() };
}

function run(env: ReturnType<typeof setup>, name: string, args: Record<string, Json>) {
  return registry.run(env.workspace, env.history, name, args);
}

function component(env: ReturnType<typeof setup>, name: string): JsonObject {
  return env.workspace.get(name)!.raw.component as JsonObject;
}

test("every command has a unique name, an area, a doc and documented arguments", () => {
  const names = registry.list().map((command) => command.name);
  assert.equal(new Set(names).size, names.length);
  for (const command of registry.list()) {
    assert.ok(command.doc.length > 10 && command.title.length > 0, command.name);
    for (const [arg, spec] of Object.entries(command.args)) assert.ok(spec.doc.length > 0, `${command.name}.${arg}`);
  }
});

test("every app document in the repo passes the workspace check", () => {
  const { workspace } = setup();
  for (const name of workspace.names()) assert.deepEqual(workspace.check(workspace.get(name)!), [], name);
});

test("a component is built from commands, and undo walks it back step by step", () => {
  const env = setup();
  run(env, "document.create", { name: "probe", kind: "component" });
  run(env, "component.addProp", { doc: "probe", prop: "label", type: "text", default: "Go" });
  run(env, "component.addPart", { doc: "probe", part: "label", type: "text", parent: "box", properties: { text: "=label" } });
  run(env, "component.addState", { doc: "probe", state: "pressed" });
  run(env, "component.setLook", { doc: "probe", state: "pressed", part: "box", field: "scale", value: 0.95 });
  run(env, "component.setMachine", { doc: "probe", rules: [{ when: { pressed: true }, state: "pressed" }, { state: "idle" }] });
  run(env, "component.addTransition", { doc: "probe", to: "pressed", duration: "0.1 * fps", easing: "easeOut" });
  const built = component(env, "probe");
  assert.deepEqual((built.states as JsonObject).pressed, { "box.scale": 0.95 });
  assert.equal((built.transitions as Json[]).length, 1);
  assert.ok(findPart(built, "label"));
  assert.equal(env.history.undoLabel, "Add transition");
  for (let step = 0; step < 6; step += 1) env.history.undo(env.workspace);
  assert.deepEqual(Object.keys(component(env, "probe").states as JsonObject), ["idle"]);
  env.history.undo(env.workspace);
  assert.equal(env.workspace.get("probe"), undefined);
  env.history.redo(env.workspace);
  assert.ok(env.workspace.get("probe"));
});

test("a change that would make a document invalid is refused and changes nothing", () => {
  const env = setup();
  const before = JSON.stringify(env.workspace.get("depthButton"));
  assert.throws(() => run(env, "component.setLook", { doc: "depthButton", state: "pressed", part: "face", field: "text", value: "x" }), CommandError);
  assert.throws(() => run(env, "component.setPart", { doc: "depthButton", part: "face", field: "fill", value: "token:shared.not.aColor" }), /theme has no color/);
  assert.throws(() => run(env, "component.addState", { doc: "depthButton", state: "Bad Name" }), /camelCase/);
  assert.throws(() => run(env, "component.setLook", { doc: "depthButton", state: "pressed", part: "face" }), /value: Required/);
  assert.equal(JSON.stringify(env.workspace.get("depthButton")), before);
  assert.equal(env.history.canUndo, false);
});

test("renaming a part or a state follows every reference to it", () => {
  const env = setup();
  run(env, "component.renamePart", { doc: "depthButton", part: "face", to: "plate" });
  run(env, "component.renameState", { doc: "depthButton", state: "pressed", to: "down" });
  const depth = component(env, "depthButton");
  const states = depth.states as JsonObject;
  assert.ok("plate.extrude" in (states.down as JsonObject));
  assert.ok(!("pressed" in states));
  assert.ok((depth.machine as JsonObject[]).some((rule) => rule.state === "down"));
  assert.ok((depth.transitions as JsonObject[]).some((entry) => entry.to === "down"));
  assert.equal(((depth.accessibility as JsonObject).focusRing as JsonObject).part, "plate");
});

test("removing a part removes its overrides; removing a state removes its rules and transitions", () => {
  const env = setup();
  run(env, "component.removePart", { doc: "depthButton", part: "label" });
  run(env, "component.removeState", { doc: "depthButton", state: "hovered" });
  const depth = component(env, "depthButton");
  for (const overrides of Object.values(depth.states as JsonObject)) for (const key of Object.keys(overrides as JsonObject)) assert.ok(!key.startsWith("label."), key);
  assert.ok(!(depth.machine as JsonObject[]).some((rule) => rule.state === "hovered"));
  assert.ok(!(depth.transitions as JsonObject[]).some((entry) => entry.to === "hovered" || entry.from === "hovered"));
});

test("variant looks can be set per prop value and per state", () => {
  const env = setup();
  run(env, "component.setVariantLook", { doc: "depthButton", prop: "role", option: "secondary", state: "pressed", part: "face", field: "fill", value: "token:shared.surfaces.elevated" });
  const variants = component(env, "depthButton").variants as JsonObject;
  const secondary = (variants.role as JsonObject).secondary as JsonObject;
  assert.equal(((secondary.states as JsonObject).pressed as JsonObject)["face.fill"], "token:shared.surfaces.elevated");
});

test("timeline commands keep keys in time order and return positions", () => {
  const env = setup();
  run(env, "document.create", { name: "probeMotion", kind: "animation" });
  const track = run(env, "track.add", { doc: "probeMotion", timeline: "main", target: "badge", prop: "opacity", at: 30, value: 1 }).result;
  assert.equal(track, 1);
  assert.equal(run(env, "key.add", { doc: "probeMotion", timeline: "main", track: 1, at: 0, value: 0, easing: "easeOut" }).result, 0);
  assert.equal(run(env, "key.move", { doc: "probeMotion", timeline: "main", track: 1, key: 0, at: 40 }).result, 1);
  run(env, "key.setEase", { doc: "probeMotion", timeline: "main", track: 1, key: 1, easing: "" });
  run(env, "cue.add", { doc: "probeMotion", timeline: "main", at: 30, emit: "landed" });
  const timeline = (env.workspace.get("probeMotion")!.raw.timelines as JsonObject).main as JsonObject;
  assert.deepEqual((timeline.tracks as JsonObject[])[1]!.keys, [[30, 1], [40, 0]]);
  assert.equal((timeline.cues as JsonObject[]).length, 2);
  assert.throws(() => run(env, "key.delete", { doc: "probeMotion", timeline: "main", track: 1, key: 9 }), /No key 9/);
});

test("patches apply in one step, are checked, and can't rename a document", () => {
  const env = setup();
  run(env, "patch.apply", { doc: "depthButton", patch: [{ op: "replace", path: "/component/states/hovered/face.extrude", value: 9 }, { op: "test", path: "/fps", value: 60 }] });
  assert.equal(((component(env, "depthButton").states as JsonObject).hovered as JsonObject)["face.extrude"], 9);
  assert.throws(() => run(env, "patch.apply", { doc: "depthButton", patch: [{ op: "test", path: "/fps", value: 30 }] }), /Test failed/);
  assert.throws(() => run(env, "patch.apply", { doc: "depthButton", patch: [{ op: "replace", path: "/name", value: "other" }] }), /can't rename/);
  assert.throws(() => run(env, "patch.apply", { doc: "depthButton", patch: [{ op: "remove", path: "/component/machine" }] }), /invalid/);
  assert.equal(isObject(component(env, "depthButton").states), true);
});

test("an agent's changes stay out of undo until applied, apply is one step, and discard puts everything back", () => {
  const env = setup();
  const session = new AgentSession();
  const before = JSON.stringify(env.workspace.get("depthButton"));
  session.run(registry, env.workspace, "component.addState", { doc: "depthButton", state: "probing", copyFrom: "disabled" });
  session.run(registry, env.workspace, "component.setLook", { doc: "depthButton", state: "probing", part: "face", field: "opacity", value: 0.6 });
  assert.throws(() => session.run(registry, env.workspace, "component.setLook", { doc: "depthButton", state: "probing", part: "face", field: "text", value: 1 }), CommandError);
  assert.equal(session.summary().count, 2);
  assert.equal(env.history.canUndo, false);
  session.discard(registry, env.workspace, env.history);
  assert.equal(JSON.stringify(env.workspace.get("depthButton")), before);
  session.run(registry, env.workspace, "component.addState", { doc: "depthButton", state: "probing" });
  session.apply(registry, env.workspace, env.history);
  assert.equal(env.history.undoLabel, "Agent: 1 change");
  assert.equal(session.pending, false);
  env.history.undo(env.workspace);
  assert.equal(JSON.stringify(env.workspace.get("depthButton")), before);
});

test("a document summary names its parts, states and timelines", () => {
  const { workspace } = setup();
  const button = describeDocument(workspace.get("depthButton")!);
  assert.match(button, /- face \(rect\)/);
  assert.match(button, /- pressed: face\.extrude 0/);
  assert.match(button, /pressed true → pressed/);
  assert.match(describeDocument(workspace.get("pathCoinDropIn")!), /Timeline "fall"/);
});

test("settling keeps ticked agent changes and the person's own edits, in order", () => {
  const env = setup();
  const session = new AgentSession();
  session.run(registry, env.workspace, "component.addState", { doc: "depthButton", state: "probing" });
  session.run(registry, env.workspace, "component.setLook", { doc: "depthButton", state: "probing", part: "face", field: "opacity", value: 0.6 });
  session.run(registry, env.workspace, "component.setLook", { doc: "depthButton", state: "hovered", part: "face", field: "extrude", value: 10 });
  registry.run(env.workspace, env.history, "component.setLook", { doc: "depthButton", state: "pressed", part: "face", field: "translateY", value: 5 });
  session.notePerson("component.setLook", { doc: "depthButton", state: "pressed", part: "face", field: "translateY", value: 5 }, ["depthButton"], env.history.last!.before);
  const [addState, setLoading, setHovered] = session.summary().changes.map((change) => change.id);
  assert.deepEqual(session.summary().personEdited, ["depthButton"]);
  assert.throws(() => session.settle(registry, env.workspace, env.history, [setLoading!]), /needs a change you left out/);
  session.settle(registry, env.workspace, env.history, [addState!, setLoading!]);
  const states = component(env, "depthButton").states as JsonObject;
  assert.deepEqual(states.probing, { "face.opacity": 0.6 });
  assert.equal((states.hovered as JsonObject)["face.extrude"], 8);
  assert.equal((states.pressed as JsonObject)["face.translateY"], 5);
  assert.equal(env.history.undoLabel, "Agent: 2 of 3 changes");
  assert.equal(setHovered !== undefined, true);
});

test("discarding keeps the person's edits made while changes were staged", () => {
  const env = setup();
  const session = new AgentSession();
  session.run(registry, env.workspace, "component.addState", { doc: "depthButton", state: "probing" });
  registry.run(env.workspace, env.history, "component.setLook", { doc: "depthButton", state: "pressed", part: "face", field: "translateY", value: 5 });
  session.notePerson("component.setLook", { doc: "depthButton", state: "pressed", part: "face", field: "translateY", value: 5 }, ["depthButton"], env.history.last!.before);
  session.discard(registry, env.workspace, env.history);
  const states = component(env, "depthButton").states as JsonObject;
  assert.ok(!("probing" in states));
  assert.equal((states.pressed as JsonObject)["face.translateY"], 5);
});

test("trigger commands add, edit, rename with timelines/states, describe, and remove triggers", () => {
  const env = setup();
  registry.run(env.workspace, env.history, "component.addTimeline", { doc: "depthButton", timeline: "twist", duration: 24 });
  registry.run(env.workspace, env.history, "component.setTimeline", { doc: "depthButton", timeline: "twist", param: "dir", default: 1 });
  const added = registry.run(env.workspace, env.history, "component.addTrigger", {
    doc: "depthButton",
    on: "tap",
    play: "twist",
    when: { state: "idle" },
    params: { dir: "tapX * 2 - 1" },
  });
  assert.equal(added.result, 0);
  const summary = describeDocument(env.workspace.get("depthButton")!);
  assert.ok(summary.includes("Triggers"), "describe includes Triggers section");
  assert.ok(summary.includes("on tap when state=idle → play twist"), `summary lists trigger:\n${summary}`);

  registry.run(env.workspace, env.history, "component.setTrigger", { doc: "depthButton", index: 0, space: "part" });
  assert.equal(((component(env, "depthButton").triggers as JsonObject[])[0] as JsonObject).space, "part");

  registry.run(env.workspace, env.history, "component.renameTimeline", { doc: "depthButton", timeline: "twist", to: "wiggle" });
  assert.equal(((component(env, "depthButton").triggers as JsonObject[])[0] as JsonObject).play, "wiggle");

  registry.run(env.workspace, env.history, "component.renameState", { doc: "depthButton", state: "idle", to: "rest" });
  assert.equal((((component(env, "depthButton").triggers as JsonObject[])[0] as JsonObject).when as JsonObject).state, "rest");

  registry.run(env.workspace, env.history, "component.removeTrigger", { doc: "depthButton", index: 0 });
  assert.equal(component(env, "depthButton").triggers, undefined);
});

test("state-timeline, blend, and binding commands update references across renames and describe cleanly", () => {
  const env = setup();
  registry.run(env.workspace, env.history, "component.addTimeline", { doc: "depthButton", timeline: "breathe", duration: 60 });
  registry.run(env.workspace, env.history, "component.setTimeline", { doc: "depthButton", timeline: "breathe", blendIn: 120, blendOut: 200 });
  registry.run(env.workspace, env.history, "component.setStateTimeline", { doc: "depthButton", state: "idle", timeline: "breathe", blendIn: "token:motion.release" });
  assert.equal(((component(env, "depthButton").states as JsonObject).idle as JsonObject).timeline, "breathe");

  registry.run(env.workspace, env.history, "component.renameTimeline", { doc: "depthButton", timeline: "breathe", to: "floatIdle" });
  assert.equal(((component(env, "depthButton").states as JsonObject).idle as JsonObject).timeline, "floatIdle");

  const idx = registry.run(env.workspace, env.history, "component.addBinding", {
    doc: "depthButton",
    part: "face",
    field: "translateX",
    expr: "(pointerX - 0.5) * 20",
    when: { hovered: true },
    spring: "token:motion.fieldFocus",
  });
  assert.equal(idx.result, 0);
  const summary = describeDocument(env.workspace.get("depthButton")!);
  assert.ok(summary.includes("Bindings"), "describe includes Bindings section");
  assert.ok(summary.includes("face.translateX = (pointerX - 0.5) * 20"), `describe includes binding:\n${summary}`);

  registry.run(env.workspace, env.history, "component.renamePart", { doc: "depthButton", part: "face", to: "shell" });
  assert.equal(((component(env, "depthButton").bindings as JsonObject[])[0] as JsonObject).part, "shell");

  registry.run(env.workspace, env.history, "component.removeBinding", { doc: "depthButton", index: 0 });
  assert.equal(component(env, "depthButton").bindings, undefined);

  registry.run(env.workspace, env.history, "component.removeTimeline", { doc: "depthButton", timeline: "floatIdle" });
  assert.equal(((component(env, "depthButton").states as JsonObject).idle as JsonObject).timeline, undefined);
});
