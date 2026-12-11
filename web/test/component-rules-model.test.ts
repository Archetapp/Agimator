import assert from "node:assert/strict";
import test from "node:test";
import type { JsonObject } from "../../studio/core/index.js";
import {
  bindingPresetsForField,
  buildMachineRule,
  coerceConditionValue,
  collectBindingVariables,
  collectConditionKeys,
  collectPartFields,
  collectTriggerEvents,
  conditionsFromWhen,
  defaultBindingCombineMode,
  evalTriggerParamsForTest,
  findActiveMachineRuleIndex,
  formatBlendBadge,
  formatSpringBadge,
  insertMachineRule,
  moveListItem,
  parseBlendDraft,
  parseSpringDraft,
  serializeBindingExpr,
  serializeBlendDraft,
  serializeSpringDraft,
  validateBindingExpr,
  validateTriggerParamExpr,
  whenFromConditions,
} from "../../studio/app/component-rules-model.js";

const SAMPLE_COMPONENT: JsonObject = {
  width: 240,
  height: 240,
  props: {
    mood: { type: "enum", values: ["idle", "curious", "happy"], default: "idle" },
    active: { type: "bool", default: false },
    intensity: { type: "number", default: 1.5 },
  },
  events: {
    patHead: { doc: "Top zone patted" },
    pokeLeft: { doc: "Left side poked" },
  },
  parts: {
    bodyRig: {
      type: "group",
      children: {
        bodyBlob: {
          type: "path",
          wave: { baseRadius: 64, lobes: 5, amplitude: 8, phase: 0 },
        },
        eyeGaze: { type: "group" },
        badge: { type: "rect" },
        label: { type: "text", text: "Hi", style: "token:type.body", color: "token:shared.text.primary" },
      },
    },
  },
  states: {
    idle: {},
    curious: {},
    happy: {},
    headPat: {},
    pressed: {},
  },
  machine: [
    { when: { patHeadPressed: true }, state: "headPat" },
    { when: { pressed: true }, state: "pressed" },
    { when: { mood: "curious" }, state: "curious" },
    { when: { mood: "happy" }, state: "happy" },
    { state: "idle" },
  ],
};

test("collectConditionKeys returns scope-appropriate inputs, part presses, state, and props", () => {
  const machineKeys = collectConditionKeys(SAMPLE_COMPONENT, "machine");
  assert.ok(machineKeys.some((k) => k.key === "pressed" && k.kind === "bool" && k.category === "input"));
  assert.ok(machineKeys.some((k) => k.key === "patHeadPressed" && k.kind === "bool" && k.category === "partPress"));
  assert.ok(machineKeys.some((k) => k.key === "mood" && k.kind === "enum" && k.values?.includes("curious")));
  assert.ok(!machineKeys.some((k) => k.key === "state"));

  const triggerKeys = collectConditionKeys(SAMPLE_COMPONENT, "trigger");
  assert.ok(triggerKeys.some((k) => k.key === "state" && k.kind === "state" && k.values?.includes("headPat")));
  assert.ok(triggerKeys.some((k) => k.key === "mood"));
  assert.ok(!triggerKeys.some((k) => k.key === "pressed"));

  const bindingKeys = collectConditionKeys(SAMPLE_COMPONENT, "binding");
  assert.ok(bindingKeys.some((k) => k.key === "hovered"));
  assert.ok(bindingKeys.some((k) => k.key === "patHeadPressed"));
  assert.ok(bindingKeys.some((k) => k.key === "state"));
  assert.ok(bindingKeys.some((k) => k.key === "active"));
});

test("collectPartFields exposes animatable scalar fields per part type including wave fields", () => {
  const parts = collectPartFields(SAMPLE_COMPONENT);
  const byName = new Map(parts.map((p) => [p.part, p]));

  assert.ok(byName.get("bodyBlob")?.hasWave);
  assert.ok(byName.get("bodyBlob")?.fields.includes("wave.phase"));
  assert.ok(byName.get("bodyBlob")?.fields.includes("wave.amplitude"));

  assert.ok(byName.get("badge")?.fields.includes("tiltX"));
  assert.ok(byName.get("badge")?.fields.includes("extrude"));
  assert.ok(!byName.get("badge")?.fields.includes("wave.phase"));

  assert.ok(byName.get("eyeGaze")?.fields.includes("translateX"));
  assert.ok(!byName.get("eyeGaze")?.fields.includes("tiltX"));
});

test("collectTriggerEvents and collectBindingVariables include component events and numeric/bool props", () => {
  const events = collectTriggerEvents(SAMPLE_COMPONENT);
  assert.deepEqual(events.map((e) => e.name), ["tap", "patHead", "pokeLeft"]);

  const vars = collectBindingVariables(SAMPLE_COMPONENT);
  assert.ok(vars.includes("pointerX"));
  assert.ok(vars.includes("pointerY"));
  assert.ok(vars.includes("active"));
  assert.ok(vars.includes("intensity"));
  assert.ok(!vars.includes("mood"));
});

test("validateBindingExpr evaluates pointer range previews and reports invalid expressions", () => {
  const ok = validateBindingExpr("(pointerX - 0.5) * 34", SAMPLE_COMPONENT);
  assert.equal(ok.ok, true);
  assert.equal(ok.preview, "-17 → 0 → 17");

  const constOk = validateBindingExpr("12.5", SAMPLE_COMPONENT);
  assert.equal(constOk.ok, true);
  assert.equal(constOk.preview, "= 12.5");

  const bad = validateBindingExpr("(pointerX + )", SAMPLE_COMPONENT);
  assert.equal(bad.ok, false);
  assert.ok(bad.error);

  const empty = validateBindingExpr("   ", SAMPLE_COMPONENT);
  assert.equal(empty.ok, false);
});

test("validateTriggerParamExpr and evalTriggerParamsForTest evaluate static and tap expressions", () => {
  const check = validateTriggerParamExpr("tapX * 2 - 1", SAMPLE_COMPONENT);
  assert.equal(check.ok, true);
  assert.equal(check.preview, "= 0");

  const blank = validateTriggerParamExpr("", SAMPLE_COMPONENT);
  assert.equal(blank.ok, true);
  assert.equal(blank.preview, "uses default");

  const evaluated = evalTriggerParamsForTest(
    { on: "pokeLeft", play: "celebrate", params: { dir: -1, offset: "width * 0.1" } },
    SAMPLE_COMPONENT,
  );
  assert.deepEqual(evaluated, { dir: -1, offset: 24 });
});

test("state machine rule helpers build, insert before fallback, reorder, and locate active rule", () => {
  const rules = SAMPLE_COMPONENT.machine as JsonObject[];

  const newRule = buildMachineRule([{ key: "active", value: true }], "happy");
  const inserted = insertMachineRule(rules, newRule);
  assert.equal(inserted.length, rules.length + 1);
  assert.deepEqual(inserted[inserted.length - 2], { when: { active: true }, state: "happy" });
  assert.deepEqual(inserted[inserted.length - 1], { state: "idle" });

  const moved = moveListItem(rules, 2, 0);
  assert.equal(moved[0]?.state, "curious");
  assert.equal(moved[1]?.state, "headPat");

  assert.equal(findActiveMachineRuleIndex(SAMPLE_COMPONENT, {}), 4);
  assert.equal(findActiveMachineRuleIndex(SAMPLE_COMPONENT, { mood: "curious" }), 2);
  assert.equal(findActiveMachineRuleIndex(SAMPLE_COMPONENT, { mood: "happy" }), 3);

  const roundTrip = whenFromConditions(conditionsFromWhen({ mood: "happy", active: true }));
  assert.deepEqual(roundTrip, { mood: "happy", active: true });
  assert.equal(whenFromConditions([]), null);

  assert.equal(coerceConditionValue("true", { key: "active", label: "active", category: "prop", kind: "bool", defaultValue: true }), true);
  assert.equal(coerceConditionValue("42", { key: "intensity", label: "intensity", category: "prop", kind: "number", defaultValue: 0 }), 42);
});

test("spring and blend draft parsers, serializers, badges, and combine modes work cleanly", () => {
  const tokens = ["motion.fieldFocus", "motion.release"];

  const tokSpring = parseSpringDraft("token:motion.fieldFocus", tokens);
  assert.equal(tokSpring.mode, "token");
  assert.equal(serializeSpringDraft(tokSpring), "token:motion.fieldFocus");
  assert.equal(formatSpringBadge("token:motion.fieldFocus"), "fieldFocus");

  const srSpring = parseSpringDraft("springResponse(0.22, 0.78)", tokens);
  assert.equal(srSpring.mode, "spring");
  assert.equal(srSpring.response, "0.22");
  assert.equal(srSpring.damping, "0.78");
  assert.equal(serializeSpringDraft(srSpring), "springResponse(0.22, 0.78)");

  const objSpring = parseSpringDraft({ response: 0.3, damping: 0.9 }, tokens);
  assert.equal(objSpring.mode, "spring");
  assert.equal(serializeSpringDraft(objSpring), "springResponse(0.3, 0.9)");
  assert.equal(formatSpringBadge({ response: 0.3, damping: 0.9 }), "spring(0.3, 0.9)");

  const msBlend = parseBlendDraft(180, tokens);
  assert.equal(msBlend.mode, "ms");
  assert.equal(serializeBlendDraft(msBlend), 180);
  assert.equal(formatBlendBadge(180), "180ms");

  const tokBlend = parseBlendDraft("token:motion.release", tokens);
  assert.equal(tokBlend.mode, "token");
  assert.equal(serializeBlendDraft(tokBlend), "token:motion.release");
  assert.equal(formatBlendBadge("token:motion.release"), "release");

  assert.equal(defaultBindingCombineMode("translateX"), "add");
  assert.equal(defaultBindingCombineMode("scale"), "multiply");
  assert.equal(defaultBindingCombineMode("opacity"), "replace");

  assert.equal(serializeBindingExpr("12.5"), 12.5);
  assert.equal(serializeBindingExpr("(pointerX - 0.5) * 20"), "(pointerX - 0.5) * 20");
  assert.ok(bindingPresetsForField("translateX").length >= 2);
});
