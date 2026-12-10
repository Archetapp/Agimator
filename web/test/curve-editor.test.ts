import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEasing } from "../src/easing.js";
import {
  evaluateCurveMetrics,
  formatCubicEasing,
  formatSpringEasing,
  formatSpringResponseEasing,
  parseCurveSpec,
} from "../../studio/app/curve-editor.js";

test("curve editor parses named easings, custom cubics, springs, springResponse, and hold", () => {
  const easeOut = parseCurveSpec("easeOut");
  assert.equal(easeOut.mode, "cubic");
  assert.deepEqual(easeOut.cubic, [0, 0, 0.58, 1]);

  const custom = parseCurveSpec("cubic(0.2, 1.35, 0.4, 1)");
  assert.equal(custom.mode, "cubic");
  assert.deepEqual(custom.cubic, [0.2, 1.35, 0.4, 1]);
  assert.equal(custom.canonical, "cubic(0.2, 1.35, 0.4, 1)");

  const spr = parseCurveSpec("spring(0.55, 1.5)");
  assert.equal(spr.mode, "spring");
  assert.equal(spr.spring.damping, 0.55);
  assert.equal(spr.spring.velocity, 1.5);
  assert.equal(spr.canonical, "spring(0.55, 1.5)");

  const resp = parseCurveSpec("springResponse(0.32, 0.72)");
  assert.equal(resp.mode, "springResponse");
  assert.equal(resp.springResponse.response, 0.32);
  assert.equal(resp.springResponse.dampingFraction, 0.72);
  assert.equal(resp.canonical, "springResponse(0.32, 0.72)");

  assert.equal(parseCurveSpec("hold").mode, "hold");
});

test("curve editor clamps handles, collapses exact named cubics, and matches exact runtime easing math", () => {
  assert.equal(formatCubicEasing(0, 0, 0.58, 1), "easeOut");
  assert.equal(formatCubicEasing(0, 0, 1, 1), "");
  assert.equal(formatCubicEasing(-0.5, 2.5, 1.8, -1.2), "cubic(0, 1.65, 1, -0.65)");
  assert.equal(formatSpringEasing(0.6, 0), "spring(0.6)");
  assert.equal(formatSpringResponseEasing(0.28, 0.7), "springResponse(0.28, 0.7)");

  // Verify exact parity with web/src/easing.ts for bouncy springResponse
  const spec = "springResponse(0.3, 0.45)";
  const metrics = evaluateCurveMetrics(spec, 0.8, 80);
  const runtime = parseEasing(spec);
  assert.ok(metrics.overshootPercent >= 15, `expected bouncy spring overshoot >= 15%, got ${metrics.overshootPercent}%`);
  assert.ok(metrics.settleSeconds > 0 && metrics.settleSeconds <= 0.8);
  for (const pt of metrics.points) {
    assert.ok(Math.abs(pt.y - runtime.progress(pt.t, 0.8)) < 1e-9);
  }
});
