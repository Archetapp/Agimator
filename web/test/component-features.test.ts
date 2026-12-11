import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  applyComponentTimeline,
  blendLooks,
  checkDocument,
  componentLooks,
  componentParts,
  componentStateTimeline,
  componentTimelineCues,
  componentTransition,
  evaluateComponentBindings,
  hasRootTapTrigger,
  interpolatePathData,
  layoutComponent,
  loadDocument,
  parseSvgSubpaths,
  prepareScene,
  prepareComponentTimeline,
  resolveBlendConfig,
  resolveColorRef,
  resolveComponentTrigger,
  resolvedPathData,
  resolveProps,
  sampleComponentTimeline,
  sampleComponentTransition,
  solidGeometry,
  stepComponentBindings,
  type BindingSpringState,
  type Issue,
  type RGBA,
} from "../src/index.js";

const coin = {
  bba: 0,
  name: "testCoin",
  fps: 60,
  component: {
    width: "hug",
    height: "hug",
    parts: {
      face: {
        type: "ellipse",
        width: 84,
        height: 64,
        viewAngle: "acos(64 / 84)",
        extrude: 10,
        clip: true,
        fill: "token:shared.progress.fill",
        extrudeFill: "token:shared.progress.fill brightness(-0.18)",
        children: { lock: { type: "path", d: "M0 0 L10 0 L10 12 Z", viewBox: [0, 0, 10, 12], fill: "token:shared.text.overlay" } },
      },
    },
    states: { idle: {}, pressed: { "face.extrude": 3 } },
    machine: [{ when: { pressed: true }, state: "pressed" }, { state: "idle" }],
    timelines: {
      fall: {
        duration: 54,
        params: { flips: { default: 2 } },
        tracks: [
          { part: "face", field: "translateY", keys: [[0, -170, "cubic(.55,0,.9,.6)"], [44, 0]] },
          { part: "face", field: "translateY", keys: [[0, 0], [22, -10], [44, 0]] },
          { part: "face", field: "tiltX", keys: [[0, "-2*pi*flips", "cubic(.25,.5,.45,1)"], [44, 0]] },
          { part: "face", field: "extrude", keys: [[0, 10], [44, 10, "hold"], [44, 3, "hold"], [54, 10]] },
        ],
        cues: [{ at: 44, emit: "landed" }, { at: 0, emit: "haptic.start", value: 0.55 }],
      },
    },
  },
};

test("ellipses, paths, clip, view angle, color references and timelines work together", () => {
  const { doc, issues } = checkDocument(coin);
  assert.deepEqual(issues, []);
  const component = doc!.component!;
  const props = resolveProps(component);
  const blue = (token: string): RGBA => (token === "shared.progress.fill" ? [28 / 255, 176 / 255, 246 / 255, 1] : [1, 1, 1, 1]);
  const ledge = resolveColorRef("token:shared.progress.fill brightness(-0.18)", blue, "ledge");
  assert.deepEqual(ledge.map((value) => Math.round(value * 255)), [23, 143, 200, 255], "the tonal ledge, as iOS LevelPalette.tonal");
  assert.deepEqual(resolveColorRef("token:shared.progress.fill alpha(0.75)", blue, "a")[3], 0.75);
  const { size, frames } = layoutComponent(component, props, [320, 200], () => [0, 0]);
  assert.deepEqual(size, [84, 74], "an 84 x 64 face on a 10pt ledge");
  assert.deepEqual(frames.lock, [37, 26, 10, 12], "a path hugs its view box, centered on the face");
  const looks = componentLooks(component, props, "idle", blue);
  assert.equal(looks.face!.clip, 1);
  assert.ok(Math.abs((looks.face!.viewAngle as number) - Math.acos(64 / 84)) < 1e-12);
  const headOn = solidGeometry(84, 64, [0, 0, 0, 0], 0.5, 0.5, 10, 10, -Math.acos(64 / 84), 0, Math.acos(64 / 84), true);
  const xs = headOn.outline.map((point) => point[0]);
  const ys = headOn.outline.map((point) => point[1]);
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 84) < 0.5, "head on, the oval face is a true 84pt circle");
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 84) < 0.5);
  const fall = prepareComponentTimeline(component, props, "fall", 60, { flips: 1 });
  const start = sampleComponentTimeline(fall, 0);
  assert.equal(start.face!.translateY, -170, "translations on one field add");
  assert.ok(Math.abs(Number(start.face!.tiltX!) + 2 * Math.PI) < 1e-12, "params override their defaults");
  assert.equal(sampleComponentTimeline(fall, 44).face!.extrude, 3, "two keys on one frame jump; the later wins");
  const shown = applyComponentTimeline(looks, sampleComponentTimeline(fall, 22));
  assert.ok((shown.face!.translateY as number) < 0 && shown.face!.fill === looks.face!.fill, "a frame overrides only the animated fields");
  assert.deepEqual(componentTimelineCues(fall, -1, 54).map((cue) => cue.emit), ["haptic.start", "landed"], "cues fire in frame order");
});

test("bad parts and timelines are reported where they are", () => {
  const broken = structuredClone(coin) as Record<string, any>;
  broken.component.parts.face.children.lock.d = "hello";
  broken.component.parts.face.viewAngle = 2;
  broken.component.parts.face.fill = "token:shared.progress.fill darker(1)";
  broken.component.timelines.fall.tracks.push({ part: "ghost", field: "tiltX", keys: [[0, 1]] }, { part: "face", field: "fill", keys: [[0, 1]] });
  const paths = checkDocument(broken).issues.map((issue) => issue.path).sort();
  assert.deepEqual(paths, [
    "component.parts.face.children.lock.d",
    "component.parts.face.fill",
    "component.parts.face.viewAngle",
    "component.timelines.fall.tracks[4].part",
    "component.timelines.fall.tracks[5].field",
  ]);
});

test("solids are lit from above, and at rest they look exactly as designed", () => {
  const view = Math.acos(64 / 84);
  const coin = (tiltX: number, tiltY = 0, extrude = 10) => solidGeometry(84, 64, [0, 0, 0, 0], 0.5, 0.5, extrude, 10, tiltX, tiltY, view, true);
  const rest = coin(0);
  assert.ok(Math.abs(rest.faceShade - 1) < 1e-12, "the face at rest is its fill");
  assert.ok(rest.walls.length > 0 && rest.walls.every((wall) => Math.abs(wall.shade - 1) < 1e-12), "every visible wall at rest is its side color");
  assert.equal(rest.back, null);
  const towardLight = coin(Math.atan2(0.8, 0.6) - view);
  assert.ok(towardLight.faceShade > 1, "a face turned straight at the light is brighter than at rest");
  const edgeDown = coin(-Math.PI / 2 - view + 0.3);
  assert.ok(edgeDown.faceShade < 0.7, "a face turned toward the ground darkens");
  const turnedOver = coin(Math.PI);
  assert.ok(turnedOver.back && turnedOver.back.points.length > 0, "turned over, the back shows");
  const tippedForward = coin(-view - 0.6);
  assert.ok(tippedForward.walls.some((wall) => wall.shade > 1.5), "tipped toward the viewer, the top of the rim faces the light and lights up");
  assert.equal(coin(0, 0, 0).walls.length, 0, "a flattened solid has no walls");
});

test("gradients resolve to one flat value, and scene fills take color adjustments", () => {
  const resolve = (token: string): RGBA => (token === "shared.top" ? [1, 1, 1, 1] : [0, 0, 0, 0.5]);
  const looks = componentLooks(
    {
      width: 40,
      height: 20,
      parts: { face: { type: "rect", gradient: { colors: ["token:shared.top", "token:shared.bottom alpha(3)"], radial: true, end: [1, 1] } } },
      states: { idle: {} },
      machine: [{ state: "idle" }],
    } as never,
    {},
    "idle",
    resolve,
  );
  assert.deepEqual(looks.face!.gradient, [1, 0.5, 0, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 0, 1]);

  const checked = checkDocument({
    bba: 0,
    name: "testBurst",
    fps: 60,
    nodes: {
      bits: {
        type: "emitter",
        count: 2,
        seed: 1,
        life: 1,
        shape: { type: "rect", width: 4, height: 4, fill: ["token:shared.top brightness(-0.2)", "token:shared.bottom alpha(4)"] },
        props: { translateX: "t" },
      },
    },
    timelines: { burst: { duration: 60 } },
  });
  assert.deepEqual(checked.issues, []);
  const issues: Issue[] = [];
  const scene = prepareScene(checked.doc!, {}, resolve, issues);
  assert.deepEqual(issues, []);
  assert.deepEqual(scene.particles.map((particle) => particle.shape.fill.map((part) => Math.round(part * 100) / 100)), [
    [0.8, 0.8, 0.8, 1],
    [0, 0, 0, 1],
  ]);
});

test("image parts resolve their src and fit, take a src from a prop, and are checked", () => {
  const doc = {
    bba: 0,
    name: "testImage",
    fps: 60,
    component: {
      props: { pose: { type: "text", default: "derdWave" }, open: { type: "bool", default: false } },
      parts: {
        art: { type: "image", src: "flameGrey", width: 100, height: 80, fit: "cover" },
        pose: { type: "image", src: "=pose", width: 40, height: 40, opacity: 0.5 },
      },
      variants: { open: { true: { "art.src": "flame" } } },
      states: { idle: {} },
      machine: [{ state: "idle" }],
    },
  };
  const checked = checkDocument(doc);
  assert.deepEqual(checked.issues, []);
  const component = (doc as { component: Parameters<typeof componentLooks>[0] }).component;
  const resolve = () => [0, 0, 0, 1] as RGBA;
  const closed = componentLooks(component, resolveProps(component, {}), "idle", resolve);
  assert.equal(closed.art!.src, "flameGrey");
  assert.equal(closed.art!.fit, "cover");
  assert.equal(closed.pose!.src, "derdWave");
  assert.equal(closed.pose!.fit, "contain");
  assert.equal(closed.pose!.opacity, 0.5);
  assert.equal(componentLooks(component, resolveProps(component, { open: true }), "idle", resolve).art!.src, "flame");

  const bad = checkDocument({
    ...doc,
    component: { ...doc.component, parts: { art: { type: "image", src: "Chest Bronze", fit: "stretch", children: {} } } },
  });
  assert.deepEqual(
    bad.issues.map((issue) => issue.path),
    ["component.parts.art.src", "component.parts.art.fit", "component.parts.art.children"],
  );
});

test("a holding timeline keeps its hold flag, and a looping one can't hold", () => {
  const held = structuredClone(coin);
  const fall = held.component.timelines.fall as Record<string, unknown>;
  fall.hold = true;
  const { doc, issues } = checkDocument(held);
  assert.deepEqual(issues, []);
  const component = doc!.component!;
  const props = resolveProps(component, {});
  assert.equal(prepareComponentTimeline(component, props, "fall", 60).hold, true);
  fall.loop = true;
  assert.deepEqual(
    checkDocument(held).issues.map((issue: Issue) => issue.path),
    ["component.timelines.fall.hold"],
  );
});

test("an outset draws a childless solid past its frame without taking more room", () => {
  const doc = {
    bba: 0,
    name: "halo",
    fps: 60,
    component: {
      width: 100,
      height: 40,
      parts: {
        button: { type: "rect", padding: 10, children: { glow: { type: "rect", outset: 2.25, cornerRadius: 17.25, stroke: "token:shared.accents.blue.base", strokeWidth: 7 } } },
      },
      states: { idle: {} },
      machine: [{ state: "idle" }],
    },
  };
  const { doc: checked, issues } = checkDocument(doc);
  assert.deepEqual(issues, []);
  const component = checked!.component!;
  const { size, frames } = layoutComponent(component, resolveProps(component, {}), [100, 40], () => [0, 0]);
  assert.deepEqual(size, [100, 40]);
  assert.deepEqual(frames.button, [0, 0, 100, 40]);
  assert.deepEqual(frames.glow, [7.75, 7.75, 84.5, 24.5]);
  const parent = structuredClone(doc) as unknown as { component: { parts: { button: Record<string, unknown> } } };
  parent.component.parts.button.outset = 2;
  assert.deepEqual(
    checkDocument(parent).issues.map((issue: Issue) => issue.path),
    ["component.parts.button.outset"],
  );
});

test("a centered stroke and a perspective tilt are checked and resolve on the part", () => {
  const doc = {
    bba: 0,
    name: "flap",
    fps: 60,
    component: {
      width: 40,
      height: 32,
      parts: {
        card: { type: "rect", stroke: "token:shared.border.default", strokeWidth: 2, strokeAlign: "center", children: { label: { type: "text", text: "1", style: "token:type.button", color: "token:shared.text.primary" } } },
        flap: { type: "rect", width: 40, height: 16, alignY: "start", anchorY: 1, viewAngle: 0.02, perspective: 140 },
      },
      states: { idle: {} },
      machine: [{ state: "idle" }],
    },
  };
  const { doc: checked, issues } = checkDocument(doc);
  assert.deepEqual(issues, []);
  const looks = componentLooks(checked!.component!, resolveProps(checked!.component!, {}), "idle", () => [0, 0, 0, 1]);
  assert.equal(looks.card!.strokeAlign, "center");
  assert.equal(looks.flap!.perspective, 140);
  const bad = structuredClone(doc) as unknown as { component: { parts: Record<string, Record<string, unknown>> } };
  bad.component.parts.card!.strokeAlign = "outside";
  bad.component.parts.flap!.extrude = 4;
  assert.deepEqual(
    checkDocument(bad).issues.map((issue: Issue) => issue.path).sort(),
    ["component.parts.card.strokeAlign", "component.parts.flap.perspective"],
  );
});

test("perspective grows the edge a tilt brings toward the viewer and shrinks the one it takes away", () => {
  const width = (tiltX: number) => {
    const solid = solidGeometry(40, 16, [0, 0, 0, 0], 0.5, 1, 0, 0, tiltX, 0, 0.02, false, 140);
    const top = solid.outline.filter(([, y]) => Math.abs(y - Math.min(...solid.outline.map(([, v]) => v))) < 1e-6);
    return Math.max(...top.map(([x]) => x)) - Math.min(...top.map(([x]) => x));
  };
  assert.ok(Math.abs(width(0) - 40) < 0.1);
  assert.ok(width(-1.2) > 43);
  assert.ok(width(1.2) < 37);
  const flat = solidGeometry(40, 16, [0, 0, 0, 0], 0.5, 1, 0, 0, -1.2, 0, 0.02, false);
  assert.deepEqual(flat.perspective, [0, 0]);
});

test("repeated parts, present, list props and parameterized timelines drive levelProgressBar and healthHearts", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const bar = loadDocument(readFileSync(join(root, "components/levelProgressBar.bba.json"), "utf8")).component!;
  assert.deepEqual(Object.keys(bar.timelines ?? {}), ["advance", "fill", "repair"]);
  assert.equal(componentParts(bar).has("fill20"), true);

  const barProps = resolveProps(bar, { total: 5, outcomes: ["right", "wrong"] });
  const barLayout = layoutComponent(bar, barProps, [320, 44], () => [0, 0]);
  // 5 segments across 320pt with 5pt gaps => (320 - 20) / 5 = 60pt each
  assert.deepEqual(barLayout.frames.seg1, [0, 0, 60, 10]);
  assert.deepEqual(barLayout.frames.seg2, [65, 0, 60, 10]);
  assert.deepEqual(barLayout.frames.seg5, [260, 0, 60, 10]);
  assert.deepEqual(barLayout.frames.seg6, [0, 0, 0, 0]);

  const colors = (token: string): RGBA =>
    token === "shared.status.feedback.error" ? [1, 0, 0, 1] : token === "shared.status.feedback.success" ? [0, 1, 0, 1] : [0.5, 0.5, 0.5, 1];
  const barLooks = componentLooks(bar, barProps, "idle", colors);
  assert.equal(barLooks.fill1!.opacity, 1);
  assert.deepEqual(barLooks.fill1!.fill, [0, 1, 0, 1]);
  assert.equal(barLooks.fill2!.opacity, 1);
  assert.deepEqual(barLooks.fill2!.fill, [1, 0, 0, 1]);
  assert.equal(barLooks.fill3!.opacity, 0);
  assert.equal(barLooks.seg6!.opacity, 0);

  const fill3 = prepareComponentTimeline(bar, barProps, "fill", 60, { index: 3 }, [320, 44]);
  assert.deepEqual(fill3.tracks.map((t) => `${t.target}.${t.prop}`), ["fill3.scaleX", "fill3.opacity"]);
  const fillOutOfRange = prepareComponentTimeline(bar, barProps, "fill", 60, { index: 99 }, [320, 44]);
  assert.equal(fillOutOfRange.tracks.length, 0);

  const repair5 = prepareComponentTimeline(bar, barProps, "repair", 60, {}, [320, 44]);
  const r0 = sampleComponentTimeline(repair5, 0);
  assert.ok(Math.abs(Number(r0.capsule1!.scaleX!) - (305 / 4) / (300 / 5)) < 1e-6);
  assert.ok(Math.abs(Number(r0.capsule2!.translateX!) - (305 / 4 - 300 / 5)) < 1e-6);
  assert.ok(Math.abs(Number(r0.capsule4!.translateX!) - 3 * (305 / 4 - 300 / 5)) < 1e-6);
  assert.equal(r0.capsule5!.scale, 0.1);
  assert.equal(r0.capsule5!.opacity, 0);

  const hearts = loadDocument(readFileSync(join(root, "components/healthHearts.bba.json"), "utf8")).component!;
  assert.deepEqual(Object.keys(hearts.timelines ?? {}), ["lose"]);
  const h3 = layoutComponent(hearts, resolveProps(hearts, { count: 3, full: 2 }), [320, 44], () => [0, 0]);
  assert.deepEqual(h3.size, [78, 22]);
  assert.deepEqual(h3.frames.heart3, [56, 0, 22, 22]);
  assert.deepEqual(h3.frames.heart4, [0, 0, 0, 0]);
  const lose2 = prepareComponentTimeline(hearts, resolveProps(hearts, { count: 5, full: 2 }), "lose", 60, { index: 2 });
  assert.deepEqual(lose2.tracks.map((t) => `${t.target}.${t.prop}`), ["fullHeart2.opacity", "heart2.scale"]);
});

test("declarative tap-to-timeline triggers validate and resolve static, conditional, and tap-location params", () => {
  const mascot = {
    bba: 0,
    name: "orbi",
    fps: 60,
    component: {
      width: 200,
      height: 200,
      props: {
        locked: { type: "bool", default: false },
        strength: { type: "number", default: 2 },
      },
      events: {
        patHead: { doc: "Top of Orbi tapped" },
        pokeLeft: { doc: "Left cheek tapped" },
        pokeCheek: { doc: "Cheek tapped" },
      },
      parts: {
        body: { type: "ellipse", width: 200, height: 200, fill: "token:shared.progress.fill" },
        zoneHead: { type: "rect", width: 120, height: 60, alignY: "start", tap: "patHead" },
        zoneLeft: { type: "rect", width: 60, height: 100, alignX: "start", tap: "pokeLeft" },
        zoneCheek: { type: "rect", width: 80, height: 80, alignX: "end", alignY: "end", tap: "pokeCheek" },
      },
      states: { idle: {}, happy: { "body.scale": 1.05 } },
      machine: [{ state: "idle" }],
      timelines: {
        celebrate: {
          duration: 20,
          tracks: [{ part: "body", field: "scale", keys: [[0, 1], [10, 1.2], [20, 1]] }],
          cues: [{ at: 0, emit: "haptic.celebrate" }],
        },
        twist: {
          duration: 24,
          params: { dir: { default: 1 } },
          tracks: [{ part: "body", field: "rotate", keys: [[0, 0], [12, "dir * 0.5"], [24, 0]] }],
        },
        poke: {
          duration: 18,
          params: {
            tapX: { default: 0.5 },
            tapY: { default: 0.5 },
            partTapX: { default: 0.5 },
            dir: { default: 0 },
          },
          tracks: [
            { part: "body", field: "translateX", keys: [[0, 0], [9, "dir * 20"], [18, 0]] },
            { part: "body", field: "translateY", keys: [[0, 0], [9, "(tapY - 0.5) * 40"], [18, 0]] },
          ],
        },
        shake: {
          duration: 12,
          tracks: [{ part: "body", field: "translateX", keys: [[0, 0], [6, 8], [12, 0]] }],
        },
      },
      triggers: [
        { on: "patHead", play: "celebrate" },
        { on: "pokeLeft", play: "twist", params: { dir: -1 } },
        { on: "pokeCheek", play: "poke", space: "part", params: { dir: "(tapX - 0.5) * strength" } },
        { on: "tap", when: { locked: true }, play: "shake" },
        { on: "tap", when: { state: "happy" }, play: "celebrate" },
        { on: "tap", play: "poke", params: { dir: "tapX * 2 - 1" } },
      ],
    },
  };

  const checked = checkDocument(mascot);
  assert.deepEqual(checked.issues, []);
  const comp = checked.doc!.component!;
  assert.equal(hasRootTapTrigger(comp), true);

  const idleProps = resolveProps(comp);
  // 1. Simple static event trigger
  assert.deepEqual(resolveComponentTrigger(comp, "patHead", idleProps, "idle", 60, [200, 200]), {
    timeline: "celebrate",
    params: {},
  });

  // 2. Static numeric param override
  const leftTwist = resolveComponentTrigger(comp, "pokeLeft", idleProps, "idle", 60, [200, 200]);
  assert.deepEqual(leftTwist, { timeline: "twist", params: { dir: -1 } });
  const twistTl = prepareComponentTimeline(comp, idleProps, leftTwist!.timeline, 60, leftTwist!.params, [200, 200]);
  assert.ok(Math.abs(Number(sampleComponentTimeline(twistTl, 12).body!.rotate!) - -0.5) < 1e-12);

  // 3. Root tap with auto-bound tapX/tapY/partTapX + expression param dir
  const rightTap = resolveComponentTrigger(comp, "tap", idleProps, "idle", 60, [200, 200], { x: 0.75, y: 0.25 });
  assert.deepEqual(rightTap, {
    timeline: "poke",
    params: { tapX: 0.75, tapY: 0.25, partTapX: 0.75, dir: 0.5 },
  });
  const pokeTl = prepareComponentTimeline(comp, idleProps, rightTap!.timeline, 60, rightTap!.params, [200, 200]);
  assert.ok(Math.abs(Number(sampleComponentTimeline(pokeTl, 9).body!.translateX!) - 10) < 1e-12);
  assert.ok(Math.abs(Number(sampleComponentTimeline(pokeTl, 9).body!.translateY!) - -10) < 1e-12);

  // 4. Part-space trigger normalizes tapX/tapY to part bounds and reads numeric props
  const cheekTap = resolveComponentTrigger(comp, "pokeCheek", idleProps, "idle", 60, [200, 200], {
    x: 0.9,
    y: 0.8,
    partX: 0.25,
    partY: 0.75,
  });
  assert.deepEqual(cheekTap, {
    timeline: "poke",
    params: { tapX: 0.25, tapY: 0.75, partTapX: 0.25, dir: -0.5 },
  });

  // 5. Conditional when filters (prop + state) and first-match-wins
  const lockedProps = resolveProps(comp, { locked: true });
  assert.deepEqual(resolveComponentTrigger(comp, "tap", lockedProps, "idle", 60, [200, 200]), {
    timeline: "shake",
    params: {},
  });
  assert.deepEqual(resolveComponentTrigger(comp, "tap", idleProps, "happy", 60, [200, 200]), {
    timeline: "celebrate",
    params: {},
  });

  // 6. Keyboard/accessibility default (center 0.5, 0.5) and out-of-range clamping
  assert.deepEqual(resolveComponentTrigger(comp, "tap", idleProps, "idle", 60, [200, 200]), {
    timeline: "poke",
    params: { tapX: 0.5, tapY: 0.5, partTapX: 0.5, dir: 0 },
  });
  assert.deepEqual(resolveComponentTrigger(comp, "tap", idleProps, "idle", 60, [200, 200], { x: 2.5, y: -1 }), {
    timeline: "poke",
    params: { tapX: 1, tapY: 0, partTapX: 1, dir: 1 },
  });

  // 7. Validation errors on malformed triggers
  const broken = structuredClone(mascot) as Record<string, any>;
  broken.component.triggers = [
    { on: "ghostEvent", play: "ghostTimeline", space: "world", extra: 1 },
    { on: "tap", when: { missingProp: true, state: "ghostState" }, play: "twist", params: { unknownParam: 1, dir: "badVar + 1" } },
  ];
  const issuePaths = checkDocument(broken).issues.map((issue) => issue.path).sort();
  assert.deepEqual(issuePaths, [
    "component.triggers[0].extra",
    "component.triggers[0].on",
    "component.triggers[0].play",
    "component.triggers[0].space",
    "component.triggers[1].params.dir",
    "component.triggers[1].params.unknownParam",
    "component.triggers[1].when.missingProp",
    "component.triggers[1].when.state",
  ]);
});

test("procedural wave contours (#13) validate, lay out with default viewBox, and animate wave.phase/secondaryPhase smoothly", () => {
  const orbi = {
    bba: 0,
    name: "orbiWave",
    fps: 60,
    component: {
      width: "hug",
      height: "hug",
      parts: {
        bodyCloud: {
          type: "path",
          wave: {
            lobes: 7,
            baseRadius: 50.8,
            amplitude: 6.4,
            phase: 0,
            secondaryLobes: 5,
            secondaryAmplitude: 2.4,
            secondaryPhase: 0,
          },
          fill: "token:shared.text.navy",
        },
      },
      states: {
        idle: {},
        excited: { "bodyCloud.wave.amplitude": 9.2 },
      },
      machine: [{ state: "idle" }],
      timelines: {
        viscousIdle: {
          duration: 180,
          loop: true,
          tracks: [
            { part: "bodyCloud", field: "wave.phase", keys: [[0, 0, "linear"], [180, 6.2832]] },
            { part: "bodyCloud", field: "wave.secondaryPhase", keys: [[0, 0, "linear"], [180, -6.2832]] },
          ],
        },
      },
    },
  };

  assert.deepEqual(checkDocument(orbi).issues, []);
  const doc = loadDocument(JSON.stringify(orbi));
  const comp = doc.component!;
  const props = resolveProps(comp);
  const grey = () => [0.5, 0.5, 0.5, 1] as RGBA;
  const stubMeasure = () => [0, 0] as [number, number];

  // Default viewBox hugs to 2 * (50.8 + 6.4 + 2.4) = 119.2
  const laid = layoutComponent(comp, props, [300, 300], stubMeasure);
  assert.ok(Math.abs(laid.size[0] - 119.2) < 1e-6);
  assert.ok(Math.abs(laid.size[1] - 119.2) < 1e-6);

  const idleLooks = componentLooks(comp, props, "idle", grey);
  const d0 = resolvedPathData(idleLooks.bodyCloud!);
  assert.ok(d0.startsWith("M") && d0.includes(" C") && d0.endsWith(" Z"));

  const tl = prepareComponentTimeline(comp, props, "viscousIdle", 60, {}, laid.size);
  const midLooks = applyComponentTimeline(idleLooks, sampleComponentTimeline(tl, 45));
  assert.ok(Math.abs((midLooks.bodyCloud!["wave.phase"] as number) - 1.5708) < 1e-3);
  assert.ok(Math.abs((midLooks.bodyCloud!["wave.secondaryPhase"] as number) - -1.5708) < 1e-3);
  const d45 = resolvedPathData(midLooks.bodyCloud!);
  assert.notEqual(d0, d45, "animated wave phase must produce a distinct flowing contour");

  const excitedLooks = componentLooks(comp, props, "excited", grey);
  assert.equal(excitedLooks.bodyCloud!["wave.amplitude"], 9.2);
  assert.notEqual(resolvedPathData(excitedLooks.bodyCloud!), d0);

  // Malformed wave reports precise issues
  const broken = structuredClone(orbi) as Record<string, any>;
  broken.component.parts.bodyCloud.wave = { lobes: 7, samples: 3, unknownKey: 1 };
  const badPaths = checkDocument(broken).issues.map((i) => i.path).sort();
  assert.deepEqual(badPaths, [
    "component.parts.bodyCloud.wave.baseRadius",
    "component.parts.bodyCloud.wave.samples",
    "component.parts.bodyCloud.wave.unknownKey",
  ]);
});

test("continuous hover pointer bindings (#14) validate, evaluate pointerX/pointerY, and spring back to rest", () => {
  const orbi = {
    bba: 0,
    name: "orbiGaze",
    fps: 60,
    component: {
      width: 200,
      height: 200,
      parts: {
        eyeGaze: { type: "ellipse", width: 40, height: 40, fill: "token:shared.text.navy" },
      },
      states: { idle: {} },
      machine: [{ state: "idle" }],
      bindings: [
        { part: "eyeGaze", field: "translateX", expr: "(pointerX - 0.5) * 32", when: { hovered: true }, spring: "token:motion.fieldFocus" },
        { part: "eyeGaze", field: "translateY", expr: "(pointerY - 0.5) * 26", when: { hovered: true }, spring: { response: 0.2, damping: 0.85 } },
      ],
    },
  };

  assert.deepEqual(checkDocument(orbi).issues, []);
  const doc = loadDocument(JSON.stringify(orbi));
  const comp = doc.component!;
  const props = resolveProps(comp);
  const grey = () => [0.5, 0.5, 0.5, 1] as RGBA;
  const baseLooks = componentLooks(comp, props, "idle", grey);

  // Sync evaluation while hovered at top-right corner (1, 0)
  const hoveredLooks = evaluateComponentBindings(comp, baseLooks, props, { hovered: true }, "idle", 60, [200, 200], { x: 1, y: 0 });
  assert.ok(Math.abs((hoveredLooks.eyeGaze!.translateX as number) - 16) < 1e-6);
  assert.ok(Math.abs((hoveredLooks.eyeGaze!.translateY as number) - -13) < 1e-6);

  // Not hovered -> returns base look unchanged
  const restLooks = evaluateComponentBindings(comp, baseLooks, props, { hovered: false }, "idle", 60, [200, 200], { x: 1, y: 0 });
  assert.equal(restLooks.eyeGaze!.translateX, 0);
  assert.equal(restLooks.eyeGaze!.translateY, 0);

  // Stateful spring smoothing moves smoothly toward target and returns smoothly on hover leave
  const states: BindingSpringState[] = [];
  const step1 = stepComponentBindings(comp, baseLooks, states, props, { hovered: true }, "idle", 60, [200, 200], { x: 1, y: 0 }, 0.016, false);
  assert.equal(step1.active, true);
  assert.ok((step1.looks.eyeGaze!.translateX as number) > 0 && (step1.looks.eyeGaze!.translateX as number) < 16);

  // After ~1s of steps, spring settles at target
  let cur = step1;
  for (let i = 0; i < 80; i++) {
    cur = stepComponentBindings(comp, baseLooks, states, props, { hovered: true }, "idle", 60, [200, 200], { x: 1, y: 0 }, 0.016, false);
  }
  assert.equal(cur.active, false);
  assert.ok(Math.abs((cur.looks.eyeGaze!.translateX as number) - 16) < 1e-2);

  // Leaving hover springs back toward 0
  const leave1 = stepComponentBindings(comp, baseLooks, states, props, { hovered: false }, "idle", 60, [200, 200], { x: 1, y: 0 }, 0.016, false);
  assert.equal(leave1.active, true);
  assert.ok((leave1.looks.eyeGaze!.translateX as number) < 16 && (leave1.looks.eyeGaze!.translateX as number) > 0);
  for (let i = 0; i < 80; i++) {
    cur = stepComponentBindings(comp, baseLooks, states, props, { hovered: false }, "idle", 60, [200, 200], { x: 1, y: 0 }, 0.016, false);
  }
  assert.equal(cur.active, false);
  assert.ok(Math.abs(cur.looks.eyeGaze!.translateX as number) < 1e-2);

  // Validation catches bad binding fields
  const broken = structuredClone(orbi) as Record<string, any>;
  broken.component.bindings = [
    { part: "ghost", field: "translateX", expr: "badVar", when: { missingInput: true, state: "nope" }, spring: "notAnEasing", extra: 1 },
  ];
  const paths = checkDocument(broken).issues.map((i) => i.path).sort();
  assert.deepEqual(paths, [
    "component.bindings[0].expr",
    "component.bindings[0].extra",
    "component.bindings[0].part",
    "component.bindings[0].spring",
    "component.bindings[0].when.missingInput",
    "component.bindings[0].when.state",
  ]);
});

test("state-bound looping timelines and trigger/timeline blendIn/blendOut (#15) validate and resolve", () => {
  const orbi = {
    bba: 0,
    name: "orbiStates",
    fps: 60,
    component: {
      width: 200,
      height: 200,
      props: { thinking: { type: "bool", default: false } },
      events: { pokeRight: {}, pokeLeft: {} },
      parts: {
        body: { type: "ellipse", width: 120, height: 120, fill: "token:shared.text.navy" },
        zoneRight: { type: "rect", width: 100, height: 200, alignX: "end", tap: "pokeRight" },
        zoneLeft: { type: "rect", width: 100, height: 200, alignX: "start", tap: "pokeLeft" },
      },
      states: {
        idle: { timeline: "breathe", blendIn: "token:motion.release" },
        thinking: { timeline: "thinkLoop", blendIn: 180, blendOut: 150 },
      },
      machine: [
        { when: { thinking: true }, state: "thinking" },
        { state: "idle" },
      ],
      timelines: {
        breathe: {
          duration: 60,
          loop: true,
          tracks: [{ part: "body", field: "scale", keys: [[0, 1], [30, 1.06], [60, 1]] }],
        },
        thinkLoop: {
          duration: 40,
          loop: true,
          tracks: [{ part: "body", field: "rotate", keys: [[0, -0.1], [20, 0.1], [40, -0.1]] }],
        },
        twist: {
          duration: 24,
          blendIn: 100,
          blendOut: 200,
          params: { dir: { default: 1 } },
          tracks: [{ part: "body", field: "rotate", keys: [[0, 0], [12, "0.4 * dir"], [24, 0]] }],
        },
      },
      triggers: [
        { on: "pokeRight", play: "twist", params: { dir: 1 }, blendIn: 120, blendOut: 220, then: "resumeStateTimeline" },
        { on: "pokeLeft", play: "twist", params: { dir: -1 }, blendIn: 120, blendOut: 220, then: "stop" },
      ],
    },
  };

  assert.deepEqual(checkDocument(orbi).issues, []);
  const doc = loadDocument(JSON.stringify(orbi));
  const comp = doc.component!;
  const props = resolveProps(comp);

  assert.deepEqual(componentStateTimeline(comp, props, "idle"), {
    timeline: "breathe",
    blendIn: "token:motion.release",
  });
  assert.deepEqual(componentStateTimeline(comp, props, "thinking"), {
    timeline: "thinkLoop",
    blendIn: 180,
    blendOut: 150,
  });

  const right = resolveComponentTrigger(comp, "pokeRight", props, "idle", 60, [200, 200]);
  assert.deepEqual(right, {
    timeline: "twist",
    params: { dir: 1 },
    blendIn: 120,
    blendOut: 220,
    then: "resumeStateTimeline",
  });
  assert.equal(resolveBlendConfig(120)?.durationMs, 120);
  assert.equal(resolveBlendConfig(0), null);

  // Validation rejects unknown state timeline & bad blendIn/then
  const broken = structuredClone(orbi) as Record<string, any>;
  broken.component.states.idle.timeline = "missingLoop";
  broken.component.states.idle.blendIn = -5;
  broken.component.triggers[0].then = "invalidAction";
  const bad = checkDocument(broken).issues.map((i) => i.path).sort();
  assert.deepEqual(bad, [
    "component.states.idle.blendIn",
    "component.states.idle.timeline",
    "component.triggers[0].then",
  ]);
});

test("animatable SVG path morphing (path.d) across states, transitions, and timelines (#17)", () => {
  const pill = "M 14 2 C 18 2 21 6 21 14 C 21 22 18 26 14 26 C 10 26 7 22 7 14 C 7 6 10 2 14 2 Z";
  const happy = "M 4 17 C 7 8 21 8 24 17 C 20 13 8 13 4 17 Z";
  const sleepy = "M 4 11 C 7 20 21 20 24 11 C 20 15 8 15 4 11 Z";

  // Exact endpoints preserve original strings
  assert.equal(interpolatePathData(pill, happy, 0), pill);
  assert.equal(interpolatePathData(pill, happy, 1), happy);
  assert.equal(interpolatePathData(pill, pill, 0.5), pill);

  // Auto-subdivided closed curves + optimal cyclic rotation & winding alignment (zero twist / zero bowtie)
  assert.equal(
    interpolatePathData(pill, happy, 0.5),
    "M14 6.125 C18.125 6.125 21.75 9.25 22.5 15.5 C21.5 18.5 18 20 14 20 C10 20 6.5 18.5 5.5 15.5 C6.25 9.25 9.875 6.125 14 6.125 Z",
  );
  assert.equal(
    interpolatePathData(pill, sleepy, 0.5),
    "M14 8 C18 8 21.5 9.5 22.5 12.5 C21.75 18.75 18.125 21.875 14 21.875 C9.875 21.875 6.25 18.75 5.5 12.5 C6.5 9.5 10 8 14 8 Z",
  );
  assert.equal(
    interpolatePathData(happy, sleepy, 0.5),
    "M4 14 C7.5 11.5 20.5 11.5 24 14 C20.5 16.5 7.5 16.5 4 14 Z",
  );

  // Open paths preserve endpoint order (no cyclic rotation/reversal)
  const openA = "M 0 0 L 10 0";
  const openB = "M 0 10 Q 5 20 10 10";
  const openMid = interpolatePathData(openA, openB, 0.5);
  assert.ok(openMid.startsWith("M0 5 C") && !openMid.endsWith(" Z"));
  assert.equal(parseSvgSubpaths(openMid)[0]!.segments[0]!.x, 10);
  assert.equal(parseSvgSubpaths(openMid)[0]!.segments[0]!.y, 5);

  // Arcs and multi-subpath paths normalize and morph cleanly
  const circleArc = "M 0 10 A 10 10 0 1 1 20 10 A 10 10 0 1 1 0 10 Z";
  const diamond = "M 10 0 L 20 10 L 10 20 L 0 10 Z";
  const arcMorph = interpolatePathData(circleArc, diamond, 0.5);
  assert.equal(parseSvgSubpaths(arcMorph)[0]!.segments.length, 4);

  // Spring overshoot outside [0, 1] extrapolates cleanly
  const overshoot = interpolatePathData(happy, sleepy, 1.1);
  assert.ok(overshoot.startsWith("M4 10.4 C"));

  // Component with states, transitions, and timeline tracks animating path.d
  const eyeDoc = {
    bba: 0,
    name: "morphEye",
    fps: 60,
    component: {
      width: 28,
      height: 28,
      props: {
        mood: { type: "enum", values: ["idle", "happy", "sleepy"], default: "idle" },
      },
      parts: {
        leftEye: {
          type: "path",
          viewBox: [0, 0, 28, 28],
          d: pill,
          fill: "token:shared.surfaces.page",
        },
      },
      states: {
        idle: {},
        happy: { "leftEye.d": happy },
        sleepy: { "leftEye.d": sleepy },
      },
      machine: [
        { when: { mood: "happy" }, state: "happy" },
        { when: { mood: "sleepy" }, state: "sleepy" },
        { state: "idle" },
      ],
      transitions: [
        { from: "*", to: "*", duration: 12, easing: "linear" },
      ],
      timelines: {
        wink: {
          duration: 24,
          tracks: [
            {
              part: "leftEye",
              field: "d",
              keys: [
                [0, pill, "linear"],
                [12, happy, "linear"],
                [24, sleepy],
              ],
            },
          ],
        },
      },
    },
  };

  assert.deepEqual(checkDocument(eyeDoc).issues, []);
  const doc = loadDocument(JSON.stringify(eyeDoc));
  const comp = doc.component!;
  const grey = () => [0.5, 0.5, 0.5, 1] as RGBA;
  const idleLooks = componentLooks(comp, resolveProps(comp, { mood: "idle" }), "idle", grey);
  const happyLooks = componentLooks(comp, resolveProps(comp, { mood: "happy" }), "happy", grey);
  const transition = componentTransition(comp, "idle", "happy", 60)!;
  const midTransition = sampleComponentTransition(transition, idleLooks, happyLooks, 6, 60);
  assert.equal(midTransition.leftEye!.d, interpolatePathData(pill, happy, 0.5));

  // Interruptible mid-transition morphing (blend from midTransition to sleepy)
  const sleepyLooks = componentLooks(comp, resolveProps(comp, { mood: "sleepy" }), "sleepy", grey);
  const chained = blendLooks(midTransition, sleepyLooks, 0.5);
  assert.equal(parseSvgSubpaths(String(chained.leftEye!.d))[0]!.segments.length, 4);

  // Timeline path morph track sampling + applying
  const wink = prepareComponentTimeline(comp, resolveProps(comp), "wink", 60, {}, [28, 28]);
  assert.equal(sampleComponentTimeline(wink, 0).leftEye!.d, pill);
  assert.equal(sampleComponentTimeline(wink, 6).leftEye!.d, interpolatePathData(pill, happy, 0.5));
  assert.equal(sampleComponentTimeline(wink, 12).leftEye!.d, happy);
  assert.equal(sampleComponentTimeline(wink, 18).leftEye!.d, interpolatePathData(happy, sleepy, 0.5));
  assert.equal(sampleComponentTimeline(wink, 24).leftEye!.d, sleepy);
  const applied = applyComponentTimeline(idleLooks, sampleComponentTimeline(wink, 6));
  assert.equal(applied.leftEye!.d, interpolatePathData(pill, happy, 0.5));

  // Validation rejects invalid SVG path data in states, variants, and timelines, and rejects d on non-path parts
  const broken = structuredClone(eyeDoc) as Record<string, any>;
  broken.component.states.happy["leftEye.d"] = "not a path";
  broken.component.timelines.wink.tracks[0].keys[1][1] = 42;
  const badPaths = checkDocument(broken).issues.map((i) => i.path).sort();
  assert.deepEqual(badPaths, [
    "component.states.happy.leftEye.d",
    "component.timelines.wink.tracks[0].keys[1]",
  ]);
});
