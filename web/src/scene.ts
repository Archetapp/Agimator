import { parseColorRef, resolveColorRef } from "./component-color.js";
import { ExpressionError, evaluateNode, parseExpression, type Node } from "./expr.js";
import type { ColorResolver, Document, Issue, Particle, RawShape, RawStrokesNode, SceneNode, Shape } from "./types.js";

/** Properties an emitter's `props` may set on each particle. */
export const PARTICLE_PROPS = new Set(["translateX", "translateY", "rotate", "scale", "scaleX", "scaleY", "opacity", "zIndex"]);


/** A particle's values at one moment, or `null` while it is not alive. */
export type ParticleValues = Record<string, number> | null;

class SceneWork {
  constructor(
    private readonly issues: Issue[],
    private readonly resolveColor: ColorResolver,
  ) {}

  parse(raw: number | string, path: string): Node | undefined {
    if (typeof raw === "number") return { kind: "number", value: raw, unit: "" };
    try {
      return parseExpression(raw);
    } catch (error) {
      this.issues.push({ path, message: `"${raw}": ${(error as Error).message}` });
      return undefined;
    }
  }

  number(raw: number | string | undefined, fallback: number, scope: Record<string, number>, path: string): number {
    if (raw === undefined) return fallback;
    const node = this.parse(raw, path);
    if (!node) return fallback;
    try {
      const value = evaluateNode(node, scope);
      if (Number.isFinite(value)) return value;
      this.issues.push({ path, message: `"${raw}" is not a finite number` });
    } catch (error) {
      const message = error instanceof ExpressionError ? error.message : String(error);
      this.issues.push({ path, message: `"${raw}": ${message}` });
    }
    return fallback;
  }

  color(token: string | undefined, path: string): [number, number, number, number] {
    if (token === undefined || !parseColorRef(token)) {
      this.issues.push({ path, message: `Fills must be theme tokens like "token:shared.text.primary", optionally with brightness(…), saturation(…) or alpha(…), got ${JSON.stringify(token)}` });
      return [0, 0, 0, 0];
    }
    return resolveColorRef(token, this.resolveColor, path) as [number, number, number, number];
  }

  shape(raw: RawShape | RawStrokesNode, scope: Record<string, number>, path: string, index = 0): Shape {
    const fills = Array.isArray(raw.fill) ? raw.fill : [raw.fill];
    if (fills.length === 0) this.issues.push({ path: `${path}.fill`, message: "Needs at least one fill" });
    return {
      type: raw.type,
      widthScale: raw.type === "strokes" ? this.number(raw.widthScale, 1, scope, `${path}.widthScale`) : 1,
      width: this.number(raw.width, 0, scope, `${path}.width`),
      height: this.number(raw.height, 0, scope, `${path}.height`),
      cornerRadius: raw.type === "strokes" ? 0 : this.number(raw.cornerRadius, 0, scope, `${path}.cornerRadius`),
      fill: this.color(fills[index % Math.max(fills.length, 1)], `${path}.fill`),
    };
  }
}

/**
 * Resolves a document's scene for one set of params: shape nodes with their
 * place and color, and every emitter particle with its `let` values, start,
 * life and parsed props.
 */
export function prepareScene(
  doc: Document,
  scope: Record<string, number>,
  resolveColor: ColorResolver,
  issues: Issue[],
): { nodes: SceneNode[]; particles: Particle[] } {
  const work = new SceneWork(issues, resolveColor);
  const nodes: SceneNode[] = [];
  const particles: Particle[] = [];
  for (const [name, raw] of Object.entries(doc.nodes)) {
    const path = `nodes.${name}`;
    if (raw.type !== "emitter") {
      nodes.push({
        name,
        x: work.number(raw.x, 0, scope, `${path}.x`),
        y: work.number(raw.y, 0, scope, `${path}.y`),
        shape: work.shape(raw, scope, path),
      });
      continue;
    }
    const count = Math.max(0, Math.floor(work.number(raw.count, 0, scope, `${path}.count`)));
    const seed = work.number(raw.seed, 0, scope, `${path}.seed`);
    const props: Particle["props"] = [];
    for (const [prop, source] of Object.entries(raw.props)) {
      if (!PARTICLE_PROPS.has(prop)) {
        issues.push({ path: `${path}.props.${prop}`, message: `Particles can't animate "${prop}"` });
        continue;
      }
      const expression = work.parse(source, `${path}.props.${prop}`);
      if (expression) props.push({ prop, expression });
    }
    const issuesBefore = issues.length;
    for (let index = 0; index < count; index += 1) {
      const particleScope: Record<string, number> = { ...scope, seed, i: index };
      for (const [letName, source] of Object.entries(raw.let ?? {})) {
        particleScope[letName] = work.number(source, 0, particleScope, `${path}.let.${letName}`);
      }
      const particle: Particle = {
        emitter: name,
        index,
        start: work.number(raw.start, 0, particleScope, `${path}.start`),
        life: work.number(raw.life, 0, particleScope, `${path}.life`),
        shape: work.shape(raw.shape, particleScope, `${path}.shape`, index),
        scope: particleScope,
        props,
      };
      particles.push(particle);
      if (index === 0) sampleParticleChecked(particle, particle.start, issues, path);
      if (issues.length > issuesBefore) break;
    }
  }
  return { nodes, particles };
}

function sampleParticleChecked(particle: Particle, seconds: number, issues: Issue[], path: string): void {
  try {
    sampleParticle(particle, seconds);
  } catch (error) {
    issues.push({ path: `${path}.props`, message: (error as Error).message });
  }
}

/**
 * A particle's props at `seconds` after the timeline starts: `null` before
 * `start` and after `start + life`, otherwise each prop evaluated with `t`
 * set to the particle's age.
 */
export function sampleParticle(particle: Particle, seconds: number): ParticleValues {
  const age = seconds - particle.start;
  if (age < 0 || age > particle.life) return null;
  const scope = { ...particle.scope, t: age };
  const values: Record<string, number> = {};
  for (const { prop, expression } of particle.props) {
    const value = evaluateNode(expression, scope);
    if (!Number.isFinite(value)) throw new ExpressionError(`${particle.emitter}[${particle.index}].${prop} is not finite at t=${age}`, 0);
    values[prop] = value;
  }
  return values;
}
