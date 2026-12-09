import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { swiftSource, typeName } from "../../tools/bba/codegen-swift.js";
import { typescriptSource } from "../../tools/bba/codegen-ts.js";
import { formatDocumentText } from "../../tools/bba/format.js";
import {
  SplitMix64,
  checkDocument,
  cubic,
  evaluateExpression,
  loadDocument,
  parseEasing,
  prepareTimeline,
  sampleTimeline,
  springResponse,
  Player,
  type Clock,
  type Frame,
} from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("easing", () => {
  test("cubic matches a brute-force solve of the same curve", () => {
    const [x1, y1, x2, y2] = [0.55, 0, 0.9, 0.6];
    const easing = cubic(x1, y1, x2, y2);
    const bezier = (a: number, b: number, t: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
    for (const p of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      let best = 0;
      for (let step = 0; step <= 200000; step += 1) {
        const t = step / 200000;
        if (Math.abs(bezier(x1, x2, t) - p) < Math.abs(bezier(x1, x2, best) - p)) best = t;
      }
      assert.ok(Math.abs(easing.progress(p, 1) - bezier(y1, y2, best)) < 1e-5, `p=${p}`);
    }
  });

  test("named curves keep their known symmetries", () => {
    assert.ok(Math.abs(parseEasing("easeInOut").progress(0.5, 1) - 0.5) < 1e-9);
    assert.ok(Math.abs(parseEasing("cubic(0,0,1,1)").progress(0.3, 1) - 0.3) < 1e-6);
    for (const p of [0.2, 0.5, 0.9]) {
      assert.ok(Math.abs(parseEasing("quadIn").progress(p, 1) - p * p) < 1e-9, `quadIn ${p}`);
      assert.ok(Math.abs(parseEasing("quadOut").progress(p, 1) - (1 - (1 - p) ** 2)) < 1e-9, `quadOut ${p}`);
    }
    const easeIn = parseEasing("easeIn");
    const easeOut = parseEasing("easeOut");
    for (const p of [0.2, 0.4, 0.7]) assert.ok(Math.abs(easeIn.progress(p, 1) + easeOut.progress(1 - p, 1) - 1) < 1e-6);
  });

  test("springs land exactly on the end value", () => {
    for (const source of ["spring(0.68)", "spring(0.3, 2)", "springResponse(0.55, 0.72)", "springResponse(0.4, 1.5)"]) {
      assert.equal(parseEasing(source).progress(1, 0.6), 1, source);
      assert.equal(parseEasing(source).progress(0, 0.6), 0, source);
    }
  });

  test("the UIKit spring matches the web's springEasing samples", () => {
    const damping = 0.72;
    const duration = 0.55;
    const omega = 4.6 / (damping * duration);
    const omegaD = omega * Math.sqrt(1 - damping * damping);
    const easing = parseEasing(`spring(${damping})`);
    for (let i = 1; i < 48; i += 1) {
      const t = (i / 48) * duration;
      const web = 1 - Math.exp(-damping * omega * t) * (Math.cos(omegaD * t) + ((damping * omega) / omegaD) * Math.sin(omegaD * t));
      assert.ok(Math.abs(easing.progress(i / 48, duration) - web) < 1e-12);
    }
  });

  test("a critically damped spring follows 1 - e^(-wt)(1 + wt)", () => {
    const omega = (2 * Math.PI) / 0.3;
    const t = 0.1;
    assert.ok(Math.abs(springResponse(0.3, 1).progress(t / 1, 1) - (1 - Math.exp(-omega * t) * (1 + omega * t))) < 1e-12);
  });

  test("bad easings are rejected", () => {
    for (const source of ["bounce", "cubic(1,2,3)", "cubic(2,0,0,1)", "spring(0)", "spring(a)"]) {
      assert.throws(() => parseEasing(source), source);
    }
  });
});

describe("random", () => {
  test("SplitMix64 matches the published seed-0 sequence", () => {
    const generator = new SplitMix64(0);
    assert.equal(generator.nextBits(), 0xe220a8397b1dcdafn);
    assert.equal(generator.nextBits(), 0x6e789e6aa1b965f4n);
    assert.equal(generator.nextBits(), 0x06c45d188009454fn);
  });
});

describe("expressions", () => {
  test("units and precedence", () => {
    assert.equal(evaluateExpression("-170u", { unit: 2 }), -340);
    assert.equal(evaluateExpression("=2+3*4", {}), 14);
    assert.ok(Math.abs(evaluateExpression("180deg", {}) - Math.PI) < 1e-12);
  });

  test("errors name the problem", () => {
    assert.throws(() => evaluateExpression("tilt + 1", {}), /Unknown name "tilt"/);
    assert.throws(() => evaluateExpression("min(1)", {}), /min\(\) takes 2/);
    assert.throws(() => evaluateExpression("1 +", {}), /Expected a number/);
    assert.throws(() => evaluateExpression("1/0", {}), /not a finite number/);
    assert.throws(() => evaluateExpression("2 # 3", {}), /Unexpected character/);
  });
});

describe("validation", () => {
  const base = () => ({
    bba: 0,
    name: "sample",
    fps: 60,
    targets: { box: {} },
    timelines: { main: { duration: 10, tracks: [{ target: "box", prop: "opacity", keys: [[0, 0], [10, 1]] }] } },
  });

  const issuesFor = (mutate: (doc: ReturnType<typeof base> & Record<string, unknown>) => void) => {
    const doc = base() as ReturnType<typeof base> & Record<string, unknown>;
    mutate(doc);
    return checkDocument(doc).issues.map((issue) => issue.path);
  };

  test("a good file has no issues", () => assert.deepEqual(issuesFor(() => {}), []));

  test("each kind of mistake points at its field", () => {
    const track = (doc: ReturnType<typeof base>) => doc.timelines.main.tracks[0]! as Record<string, unknown>;
    assert.deepEqual(issuesFor((doc) => (doc.colour = "red")), ["colour"]);
    assert.deepEqual(issuesFor((doc) => (track(doc).prop = "wobble")), ["timelines.main.tracks[0].prop"]);
    assert.deepEqual(issuesFor((doc) => (track(doc).target = "missing")), ["timelines.main.tracks[0].target"]);
    assert.deepEqual(issuesFor((doc) => (track(doc).keys = [[5, 0], [2, 1]])), ["timelines.main.tracks[0].keys[1][0]"]);
    assert.deepEqual(issuesFor((doc) => (track(doc).keys = [[0, 0, "wobbly"], [10, 1]])), ["timelines.main.tracks[0].keys[0][2]"]);
    assert.deepEqual(issuesFor((doc) => (track(doc).keys = [[0, "size*2"], [10, 1]])), ["timelines.main.tracks[0].keys[0][1]"]);
    assert.deepEqual(issuesFor((doc) => (track(doc).keys = [[0, 0], [12, 1]])), ["timelines.main.tracks[0].keys[1][0]"]);
    assert.deepEqual(
      issuesFor((doc) => {
        doc.timelines.main.tracks.push({ target: "box", prop: "cornerRadius", keys: [[0, 1]] });
        doc.timelines.main.tracks.push({ target: "box", prop: "cornerRadius", keys: [[0, 2]] });
      }),
      ["timelines.main.tracks[2]"],
    );
    assert.deepEqual(issuesFor((doc) => doc.timelines.main.tracks.push({ target: "box", prop: "opacity", keys: [[0, 1]] })), []);
    assert.deepEqual(
      issuesFor((doc) => doc.timelines.main.tracks.push({ target: "box", prop: "backgroundColor", keys: [[0, "#ff0000" as unknown as number]] })),
      ["timelines.main.tracks[1].keys[0][1]"],
    );
  });
});

class ManualClock implements Clock {
  time = 0;
  private pending: Array<() => void> = [];

  now(): number {
    return this.time;
  }

  request(callback: () => void): unknown {
    this.pending.push(callback);
    return callback;
  }

  cancel(handle: unknown): void {
    this.pending = this.pending.filter((callback) => callback !== handle);
  }

  advance(ms: number): void {
    this.time += ms;
    const due = this.pending;
    this.pending = [];
    for (const callback of due) callback();
  }
}

describe("player", () => {
  const dropIn = () => loadDocument(readFileSync(join(ROOT, "animations/pathCoinDropIn.bba.json"), "utf8"));

  test("plays to the end, firing every cue once in order", () => {
    const clock = new ManualClock();
    const frames: Frame[] = [];
    const player = new Player(dropIn(), "fall", (frame) => frames.push(frame), { clock });
    const fired: string[] = [];
    player.on("*", (cue) => fired.push(cue.emit));
    let ended = 0;
    player.onEnd(() => (ended += 1));
    player.play({ delay: 0.1 });
    clock.advance(50);
    assert.equal(frames.length, 0, "nothing moves during the delay");
    for (let tick = 0; tick < 120 && player.isPlaying; tick += 1) clock.advance(1000 / 60);
    assert.equal(ended, 1);
    assert.deepEqual(fired, [
      "haptic.start", "haptic.tick", "haptic.tick", "haptic.tick", "haptic.tick",
      "landed", "haptic.land", "haptic.land", "haptic.land", "settled",
    ]);
    const last = frames[frames.length - 1]!;
    assert.equal(last.coin!.translateY, 0);
    assert.equal(last.spin!.rotateX, 0);
  });

  test("Reduce Motion jumps to the end and drops haptics", () => {
    const frames: Frame[] = [];
    const player = new Player(dropIn(), "fall", (frame) => frames.push(frame), { clock: new ManualClock(), reduceMotion: true });
    const fired: string[] = [];
    player.on("*", (cue) => fired.push(cue.emit));
    player.play();
    assert.equal(frames.length, 1);
    assert.equal(frames[0]!.coin!.opacity, 1);
    assert.deepEqual(fired, ["landed", "settled"]);
  });

  test("seeking shows a frame without firing cues", () => {
    const frames: Frame[] = [];
    const player = new Player(dropIn(), "fall", (frame) => frames.push(frame), { clock: new ManualClock() });
    let fired = 0;
    player.on("*", () => (fired += 1));
    player.seek(22);
    assert.equal(fired, 0);
    assert.ok((frames[0]!.coin!.translateY as number) < 0);
  });
});

describe("stacking", () => {
  test("a fall plus a hump traces the iOS quadratic throw arc exactly", () => {
    const doc = loadDocument(readFileSync(join(ROOT, "animations/pathCoinDropIn.bba.json"), "utf8"));
    for (const [fromX, fromY] of [[-120, 80], [40, -260], [0, 0]] as const) {
      const timeline = prepareTimeline(doc, "throw", { params: { fromX, fromY, unit: 1.5 } });
      const peakY = Math.min(fromY, 0) - 110 * 1.5;
      for (let frame = 0; frame <= 44; frame += 2.75) {
        const t = frame / 44;
        const x = (1 - t) ** 2 * fromX + 2 * (1 - t) * t * (fromX / 2);
        const y = (1 - t) ** 2 * fromY + 2 * (1 - t) * t * peakY;
        const coin = sampleTimeline(timeline, frame).coin!;
        assert.ok(Math.abs((coin.translateX as number) - x) < 1e-6, `x at ${frame}`);
        assert.ok(Math.abs((coin.translateY as number) - y) < 1e-6, `y at ${frame} from ${fromX},${fromY}`);
      }
    }
  });
});

describe("files", () => {
  test("generated Swift and TypeScript match every animation file", () => {
    for (const file of readdirSync(join(ROOT, "animations")).filter((name) => name.endsWith(".bba.json"))) {
      const text = readFileSync(join(ROOT, "animations", file), "utf8");
      const doc = loadDocument(text);
      const generated = readFileSync(join(ROOT, "swift/Sources/AgimatorLibrary/Generated", `${typeName(doc.name)}.swift`), "utf8");
      assert.equal(generated, swiftSource(doc, `animations/${file}`, text), `${file}: run npm run bba -- codegen`);
      const generatedTs = readFileSync(join(ROOT, "web/generated", `${doc.name}.ts`), "utf8");
      assert.equal(generatedTs, typescriptSource(doc, `animations/${file}`, text), `${file}: run npm run bba -- codegen`);
    }
  });

  test("every animation and fixture is in canonical format", () => {
    for (const folder of ["animations", "fixtures"]) {
      for (const file of readdirSync(join(ROOT, folder)).filter((name) => name.endsWith(".bba.json"))) {
        const text = readFileSync(join(ROOT, folder, file), "utf8");
        assert.equal(formatDocumentText(text), text, `${folder}/${file} needs bba fmt`);
        assert.equal(formatDocumentText(formatDocumentText(text)), formatDocumentText(text));
      }
    }
  });
});
