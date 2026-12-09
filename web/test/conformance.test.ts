import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  cuesBetween,
  loadDocument,
  prepareTimeline,
  sampleParticle,
  sampleTimeline,
  sequenceSeed,
  sequenceTimeline,
  type RGBA,
  type Shape,
} from "../src/index.js";

/**
 * The cross-platform contract: every runtime loads each fixture, samples the
 * listed frames and must match the expected values within 1e-4, with cues
 * in exactly the listed order. The Swift and Kotlin runtimes port this test.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURES = join(ROOT, "fixtures");
const TOLERANCE = 1e-4;

interface Expected {
  sequences?: Record<string, string[]>;
  params?: Record<string, number>;
  tokens?: Record<string, RGBA>;
  timelines: Record<
    string,
    {
      samples: Array<{ frame: number; values: Record<string, number | number[]> }>;
      cues: Array<[number, string] | [number, string, number]>;
      nodes?: Array<{ name: string; x: number; y: number; shape: ExpectedShape }>;
      particles?: Array<{
        emitter: string;
        i: number;
        start: number;
        life: number;
        shape: ExpectedShape;
        samples: Array<{ frame: number; values: Record<string, number> | null }>;
      }>;
    }
  >;
}

interface ExpectedShape {
  widthScale?: number;
  type: string;
  width: number;
  height: number;
  cornerRadius: number;
  fill: number[];
}

function sameShape(actual: Shape, expected: ExpectedShape, where: string): void {
  assert.equal(actual.type, expected.type, `${where}: type`);
  close(actual.width, expected.width, `${where}: width`);
  close(actual.height, expected.height, `${where}: height`);
  close(actual.cornerRadius, expected.cornerRadius, `${where}: cornerRadius`);
  close(actual.fill, expected.fill, `${where}: fill`);
  if (expected.widthScale !== undefined) close(actual.widthScale, expected.widthScale, `${where}: widthScale`);
}

function close(actual: unknown, expected: unknown, where: string): void {
  if (typeof expected === "number") {
    assert.equal(typeof actual, "number", `${where}: expected a number`);
    assert.ok(Math.abs((actual as number) - expected) <= TOLERANCE, `${where}: got ${actual}, expected ${expected}`);
    return;
  }
  const parts = expected as unknown[];
  assert.ok(Array.isArray(actual) && actual.length === parts.length, `${where}: expected ${parts.length} parts`);
  parts.forEach((part, index) => close((actual as unknown[])[index], part, `${where}[${index}]`));
}

for (const file of readdirSync(FIXTURES).filter((name) => name.endsWith(".bba.json")).sort()) {
  test(`fixture ${file}`, () => {
    const doc = loadDocument(readFileSync(join(FIXTURES, file), "utf8"));
    const expected = JSON.parse(readFileSync(join(FIXTURES, file.replace(".bba.json", ".expected.json")), "utf8")) as Expected;
    assert.deepEqual(Object.keys(expected.timelines).sort(), Object.keys(doc.timelines).sort());
    for (const [sequence, picks] of Object.entries(expected.sequences ?? {})) {
      const seed = sequenceSeed(doc, sequence, expected.params);
      let previous: number | null = null;
      const played = picks.map((_, index) => {
        previous = sequenceTimeline(doc, sequence, seed, index, previous);
        return doc.sequences[sequence]!.random[previous]!;
      });
      assert.deepEqual(played, picks, `${sequence}: pick order`);
    }
    for (const [name, want] of Object.entries(expected.timelines)) {
      const timeline = prepareTimeline(doc, name, {
        ...(expected.params ? { params: expected.params } : {}),
        resolveColor: (token) => expected.tokens?.[token] ?? assert.fail(`no token ${token}`),
      });
      for (const sample of want.samples) {
        const frame = sampleTimeline(timeline, sample.frame);
        for (const [key, value] of Object.entries(sample.values)) {
          const [target, prop] = [key.slice(0, key.indexOf(".")), key.slice(key.indexOf(".") + 1)];
          close(frame[target]?.[prop] ?? assert.fail(`${name}@${sample.frame}: missing ${key}`), value, `${name}@${sample.frame} ${key}`);
        }
      }
      const cues = cuesBetween(timeline, -1, timeline.duration);
      assert.deepEqual(
        cues.map((cue) => [cue.frame, cue.emit]),
        want.cues.map((cue) => [cue[0], cue[1]]),
        `${name}: cue order`,
      );
      cues.forEach((cue, index) => {
        const value = want.cues[index]![2];
        if (value === undefined) assert.equal(cue.value, undefined);
        else close(cue.value!, value, `${name} cue ${index}`);
      });

      assert.equal(timeline.nodes.length, want.nodes?.length ?? 0, `${name}: node count`);
      want.nodes?.forEach((node, index) => {
        const actual = timeline.nodes[index]!;
        assert.equal(actual.name, node.name);
        close(actual.x, node.x, `${name} ${node.name}.x`);
        close(actual.y, node.y, `${name} ${node.name}.y`);
        sameShape(actual.shape, node.shape, `${name} ${node.name}`);
      });
      assert.equal(timeline.particles.length, want.particles?.length ?? 0, `${name}: particle count`);
      want.particles?.forEach((expected, index) => {
        const particle = timeline.particles[index]!;
        const where = `${name} ${expected.emitter}[${expected.i}]`;
        assert.equal(particle.emitter, expected.emitter);
        assert.equal(particle.index, expected.i);
        close(particle.start, expected.start, `${where}.start`);
        close(particle.life, expected.life, `${where}.life`);
        sameShape(particle.shape, expected.shape, where);
        for (const sample of expected.samples) {
          const values = sampleParticle(particle, sample.frame / timeline.fps);
          if (sample.values === null) {
            assert.equal(values, null, `${where}@${sample.frame}: should be hidden`);
            continue;
          }
          assert.ok(values, `${where}@${sample.frame}: should be alive`);
          for (const [prop, value] of Object.entries(sample.values)) close(values[prop]!, value, `${where}@${sample.frame}.${prop}`);
        }
      });

      const stepped: string[] = [];
      for (let frame = -1; frame < timeline.duration; frame += 1) {
        stepped.push(...cuesBetween(timeline, frame, Math.min(frame + 1, timeline.duration)).map((cue) => cue.emit));
      }
      assert.deepEqual(stepped, cues.map((cue) => cue.emit), `${name}: stepping frame by frame fires the same cues`);
    }
  });
}
