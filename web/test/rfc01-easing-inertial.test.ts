import assert from "node:assert/strict";
import test from "node:test";
import {
  captureInertialTransition,
  checkComponent,
  componentTransition,
  EasingError,
  inertialDecay,
  parseEasing,
  resolveBindingSpring,
  sampleInertialTransition,
  springBounce,
  springResponse,
  steps,
  type Look,
  type RawComponent,
} from "../src/index.js";

test("springBounce matches SwiftUI duration/bounce conversion across underdamped, critical, and overdamped regimes", () => {
  // Underdamped: bounce = 0.25 -> zeta = 0.75
  const underBounce = parseEasing("springBounce(0.5, 0.25)");
  const underResp = springResponse(0.5, 0.75);
  for (const p of [0, 0.1, 0.25, 0.5, 0.75, 1]) {
    assert.ok(Math.abs(underBounce.progress(p, 1.0) - underResp.progress(p, 1.0)) < 1e-9);
  }
  // Underdamped overshoots 1.0
  assert.ok(underBounce.progress(0.3, 1.0) > 1.0);

  // Critically damped: bounce = 0 -> zeta = 1.0 (no overshoot)
  const critBounce = parseEasing("springBounce(0.4, 0)");
  const critResp = springResponse(0.4, 1.0);
  for (const p of [0, 0.15, 0.4, 0.8, 1]) {
    const val = critBounce.progress(p, 1.0);
    assert.ok(Math.abs(val - critResp.progress(p, 1.0)) < 1e-9);
    assert.ok(val >= 0 && val <= 1.0 + 1e-12);
  }

  // Overdamped: bounce = -0.4 -> zeta = 1.4, including large t (no cosh/sinh overflow)
  const overBounce = parseEasing("springBounce(0.3, -0.4)");
  const overResp = springResponse(0.3, 1.4);
  for (const p of [0, 0.2, 0.5, 0.9, 1]) {
    assert.ok(Math.abs(overBounce.progress(p, 1.0) - overResp.progress(p, 1.0)) < 1e-9);
  }
  const hugeT = overBounce.progress(0.5, 200);
  assert.ok(Number.isFinite(hugeT) && Math.abs(hugeT - 1) < 1e-9);
});

test("springBounce respects initial velocity in underdamped, critical, and overdamped modes", () => {
  const zeroVel = springBounce(0.5, 0.2, 0);
  const posVel = parseEasing("springBounce(0.5, 0.2, 4)");
  const negVel = parseEasing("springBounce(0.5, 0.2, -4)");

  // Positive initial velocity accelerates ahead early; negative pulls back initially
  assert.ok(posVel.progress(0.05, 1.0) > zeroVel.progress(0.05, 1.0));
  assert.ok(negVel.progress(0.05, 1.0) < zeroVel.progress(0.05, 1.0));

  // Critically damped with positive velocity > omega (2π/0.4 ≈ 15.7) overshoots cleanly
  const critFast = parseEasing("springBounce(0.4, 0, 24)");
  assert.ok(critFast.progress(0.15, 1.0) > 1.0);

  // Overdamped with positive velocity remains finite and faster early
  const overZero = springBounce(0.4, -0.5, 0);
  const overFast = springBounce(0.4, -0.5, 6);
  assert.ok(overFast.progress(0.08, 1.0) > overZero.progress(0.08, 1.0));
});

test("steps(count[, position]) quantizes progress deterministically for end and start modes", () => {
  const stepEnd = parseEasing("steps(4)");
  assert.equal(stepEnd.progress(0, 1), 0);
  assert.equal(stepEnd.progress(0.24, 1), 0);
  assert.equal(stepEnd.progress(0.25, 1), 0.25);
  assert.equal(stepEnd.progress(0.51, 1), 0.5);
  assert.equal(stepEnd.progress(0.99, 1), 0.75);
  assert.equal(stepEnd.progress(1, 1), 1);

  const stepStart = parseEasing('steps(4, "start")');
  const stepStartBare = parseEasing("steps(4, start)");
  assert.equal(stepStart.progress(0, 1), 0);
  assert.equal(stepStart.progress(0.01, 1), 0.25);
  assert.equal(stepStart.progress(0.25, 1), 0.5);
  assert.equal(stepStart.progress(0.75, 1), 1);
  assert.equal(stepStart.progress(1, 1), 1);
  assert.equal(stepStartBare.progress(0.01, 1), steps(4, "start").progress(0.01, 1));
});

test("parseEasing rejects malformed springBounce and steps arguments", () => {
  assert.throws(() => parseEasing("springBounce(0, 0.2)"), EasingError);
  assert.throws(() => parseEasing("springBounce(0.4, 1)"), EasingError);
  assert.throws(() => parseEasing("springBounce(0.4, -1.1)"), EasingError);
  assert.throws(() => parseEasing("steps(0)"), EasingError);
  assert.throws(() => parseEasing("steps(2.5)"), EasingError);
  assert.throws(() => parseEasing("steps(4, middle)"), EasingError);
});

test("resolveBindingSpring resolves springBounce string and { duration, bounce } object", () => {
  const fromStr = resolveBindingSpring("springBounce(0.4, 0.2)");
  const fromObj = resolveBindingSpring({ duration: 0.4, bounce: 0.2 });
  assert.ok(fromStr && fromObj);
  assert.ok(Math.abs(fromStr.omega - (2 * Math.PI) / 0.4) < 1e-9);
  assert.ok(Math.abs(fromStr.zeta - 0.8) < 1e-9);
  assert.ok(Math.abs(fromObj.omega - fromStr.omega) < 1e-9);
  assert.ok(Math.abs(fromObj.zeta - fromStr.zeta) < 1e-9);
});

test("inertialDecay & O(1) inertial transition preserve C1 velocity continuity across rapid interruptions", () => {
  // Exact boundary conditions
  const at0 = inertialDecay(100, -50, 0, 0.2);
  assert.equal(at0.offset, 100);
  assert.equal(at0.velocity, -50);
  assert.equal(at0.settled, false);

  const mid = inertialDecay(100, 0, 0.08, 0.2);
  assert.ok(mid.offset > 0 && mid.offset < 100);
  assert.ok(mid.velocity < 0);
  assert.equal(mid.settled, false);

  const end = inertialDecay(100, -50, 0.2, 0.2);
  assert.equal(end.offset, 0);
  assert.equal(end.velocity, 0);
  assert.equal(end.settled, true);

  // Mid-flight interruption preserves exact position & velocity (C1 continuity)
  const startLooks: Record<string, Look> = { card: { translateY: 0, fill: [1, 0, 0, 1] } };
  const targetA: Record<string, Look> = { card: { translateY: 100, fill: [0, 0, 1, 1] } };
  const targetB: Record<string, Look> = { card: { translateY: 0, fill: [1, 0, 0, 1] } };

  const trA = captureInertialTransition(startLooks, targetA, null, 0.2);
  const midSample = sampleInertialTransition(trA, targetA, 0.05);
  const midY = midSample.looks.card!.translateY as number;
  const midVelY = midSample.velocities.scalars.card!.translateY!;
  assert.ok(midY > 0 && midY < 100);
  assert.ok(midVelY > 0, "moving positively toward targetA before reversal");

  // Reverse immediately toward targetB: at t=0 must match midY and midVelY exactly
  const trB = captureInertialTransition(midSample.looks, targetB, midSample.velocities, 0.2);
  const revAt0 = sampleInertialTransition(trB, targetB, 0);
  assert.ok(Math.abs((revAt0.looks.card!.translateY as number) - midY) < 1e-9);
  assert.ok(Math.abs((revAt0.velocities.scalars.card!.translateY ?? 0) - midVelY) < 1e-9);

  // Settles cleanly onto targetB at t = 0.2
  const revEnd = sampleInertialTransition(trB, targetB, 0.2);
  assert.equal(revEnd.settled, true);
  assert.equal(revEnd.looks.card!.translateY, 0);
});

test("checkComponent and componentTransition support blendMode: inertial and inertialDuration", () => {
  const comp: RawComponent = {
    width: 120,
    height: 48,
    parts: { box: { type: "rect", fill: "token:shared.button.primaryBackground" } },
    states: {
      idle: { "box.translateY": 0 },
      pressed: { "box.translateY": 8 },
    },
    machine: [
      { when: { pressed: true }, state: "pressed" },
      { state: "idle" },
    ],
    transitions: [
      { from: "*", to: "*", blendMode: "inertial", inertialDuration: 180 },
    ],
    bindings: [
      { part: "box", field: "translateX", expr: "(pointerX - 0.5) * 16", spring: { duration: 0.3, bounce: 0.2 } },
    ],
  };

  const okIssues: Array<{ path: string; message: string }> = [];
  checkComponent(comp, okIssues);
  assert.deepEqual(okIssues, []);
  const resolved = componentTransition(comp, "idle", "pressed", 60);
  assert.ok(resolved);
  assert.equal(resolved.blendMode, "inertial");
  assert.ok(Math.abs((resolved.inertialDurationSec ?? 0) - 0.18) < 1e-9);

  // Invalid blendMode & inertialDuration caught cleanly
  const badComp: RawComponent = {
    ...comp,
    transitions: [{ from: "*", to: "*", blendMode: "magic" as "inertial", inertialDuration: -10 }],
  };
  const issues: Array<{ path: string; message: string }> = [];
  checkComponent(badComp, issues);
  assert.ok(issues.some((i) => i.path.includes("blendMode")));
  assert.ok(issues.some((i) => i.path.includes("inertialDuration")));
});
