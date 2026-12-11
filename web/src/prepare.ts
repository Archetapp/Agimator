import { isValidPathData } from "./component-path.js";
import { EasingError, linear, parseEasing } from "./easing.js";
import { ExpressionError, evaluateExpression } from "./expr.js";
import { PROPERTIES, isCustomProperty, scene3DTrackPropertyKind } from "./props.js";
import { prepareScene } from "./scene.js";
import { StrokesError, parseStrokes } from "./strokes.js";
import type {
  ColorResolver,
  Cue,
  Document,
  Issue,
  Key,
  RawKey,
  RawTrack,
  RawValue,
  Timeline,
  Track,
  Value,
  ValueKind,
} from "./types.js";
import { currentAppearance } from "./appearance.js";
import { themeColorResolver } from "./theme.js";

/** Options for turning a document's timeline into something playable. */
export interface PrepareOptions {
  params?: Record<string, number>;
  resolveColor?: ColorResolver;
}

/** A timeline that could not be prepared, with every problem found. */
export class PrepareError extends Error {
  constructor(readonly issues: Issue[]) {
    super(issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"));
  }
}

const TOKEN_PATTERN = /^token:[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;

/** The document's bundle theme in the current appearance, or mid grey when it has none. */
export function defaultColors(doc: Document): ColorResolver {
  return doc.theme ? themeColorResolver(doc.theme, currentAppearance()) : placeholderColor;
}

/** Stands in for a theme when only checking a file: every token is mid grey. */
export const placeholderColor: ColorResolver = () => [0.5, 0.5, 0.5, 1];

/** The kind of value a property holds; custom `x-` properties take theirs from the first key. */
export function kindOf(track: RawTrack, allowScene3DProps = false): ValueKind | undefined {
  const known = PROPERTIES[track.prop];
  if (known) return known.kind;
  if (allowScene3DProps) {
    const s3dKind = scene3DTrackPropertyKind(track.prop);
    if (s3dKind) return s3dKind;
  }
  if (!isCustomProperty(track.prop)) return undefined;
  const first = track.keys[0]?.[1];
  if (Array.isArray(first)) return "point";
  if (typeof first === "string" && first.startsWith("token:")) return "color";
  return "scalar";
}

class Preparer {
  readonly issues: Issue[] = [];

  constructor(
    private readonly scope: Record<string, number>,
    private readonly resolveColor: ColorResolver,
  ) {}

  number(raw: number | string, path: string): number | undefined {
    if (typeof raw === "number") {
      if (Number.isFinite(raw)) return raw;
      this.issues.push({ path, message: "Must be a finite number" });
      return undefined;
    }
    try {
      return evaluateExpression(raw, this.scope);
    } catch (error) {
      const message = error instanceof ExpressionError ? error.message : String(error);
      this.issues.push({ path, message: `"${raw}": ${message}` });
      return undefined;
    }
  }

  value(raw: RawValue, kind: ValueKind, path: string): Value | undefined {
    if (kind === "path") {
      if (!isValidPathData(raw)) {
        this.issues.push({ path, message: `Path data must be a valid SVG path string starting with M/m, got ${JSON.stringify(raw)}` });
        return undefined;
      }
      return raw;
    }
    if (kind === "strokes") {
      if (typeof raw !== "string") {
        this.issues.push({ path, message: "Strokes are written as a string of x,y,width triples" });
        return undefined;
      }
      try {
        return parseStrokes(raw);
      } catch (error) {
        this.issues.push({ path, message: error instanceof StrokesError ? error.message : String(error) });
        return undefined;
      }
    }
    if (kind === "color") {
      if (typeof raw !== "string" || !TOKEN_PATTERN.test(raw)) {
        this.issues.push({ path, message: `Colors must be theme tokens like "token:shared.text.primary", got ${JSON.stringify(raw)}` });
        return undefined;
      }
      return [...this.resolveColor(raw.slice("token:".length))];
    }
    if (kind === "point") {
      if (!Array.isArray(raw) || raw.length < 2) {
        this.issues.push({ path, message: "Points must be a list of at least two numbers" });
        return undefined;
      }
      const parts = raw.map((part, index) => this.number(part, `${path}[${index}]`));
      return parts.every((part) => part !== undefined) ? (parts as number[]) : undefined;
    }
    if (Array.isArray(raw)) {
      this.issues.push({ path, message: "Expected a single number, not a list" });
      return undefined;
    }
    if (typeof raw === "string" && raw.startsWith("token:")) {
      this.issues.push({ path, message: "A color token can't animate a number property" });
      return undefined;
    }
    return this.number(raw, path);
  }

  track(raw: RawTrack, path: string, duration: number, allowScene3DProps = false): Track | undefined {
    const kind = kindOf(raw, allowScene3DProps);
    if (!kind) {
      this.issues.push({ path: `${path}.prop`, message: `Unknown property "${raw.prop}"; custom ones start with "x-"` });
      return undefined;
    }
    const keys: Key[] = [];
    raw.keys.forEach((rawKey: RawKey, index) => {
      const keyPath = `${path}.keys[${index}]`;
      const frame = this.number(rawKey[0], `${keyPath}[0]`);
      const value = this.value(rawKey[1], kind, `${keyPath}[1]`);
      let easing = linear;
      try {
        easing = parseEasing(rawKey[2]);
      } catch (error) {
        this.issues.push({ path: `${keyPath}[2]`, message: error instanceof EasingError ? error.message : String(error) });
      }
      if (frame === undefined || value === undefined) return;
      const previous = keys[keys.length - 1];
      if (previous && frame < previous.frame) {
        this.issues.push({ path: `${keyPath}[0]`, message: `Key at frame ${frame} comes before the previous key at ${previous.frame}` });
      }
      if (frame < 0 || frame > duration) {
        this.issues.push({ path: `${keyPath}[0]`, message: `Frame ${frame} is outside the timeline (0 to ${duration})` });
      }
      if (PROPERTIES[raw.prop]?.holdOnly && rawKey[2] !== undefined && rawKey[2] !== "hold" && index < raw.keys.length - 1) {
        this.issues.push({ path: `${keyPath}[2]`, message: `"${raw.prop}" only supports "hold"` });
      }
      if (kind === "point" && Array.isArray(value) && previous && Array.isArray(previous.value) && previous.value.length !== value.length) {
        this.issues.push({ path: `${keyPath}[1]`, message: "Every point in a track needs the same number of parts" });
      }
      keys.push({ frame, value, easing: PROPERTIES[raw.prop]?.holdOnly ? parseEasing("hold") : easing });
    });
    if ((raw.colorSpace !== undefined || raw.hueMode !== undefined) && kind !== "color") {
      this.issues.push({ path: `${path}.${raw.colorSpace !== undefined ? "colorSpace" : "hueMode"}`, message: `Only color tracks mix in a color space; "${raw.prop}" isn't a color` });
    }
    if (raw.hueMode !== undefined && raw.colorSpace !== "oklch") {
      this.issues.push({ path: `${path}.hueMode`, message: 'hueMode only applies to colorSpace "oklch"' });
    }
    return {
      target: raw.target,
      prop: raw.prop,
      kind,
      keys,
      ...(raw.colorSpace !== undefined ? { colorSpace: raw.colorSpace } : {}),
      ...(raw.hueMode !== undefined ? { hueMode: raw.hueMode } : {}),
    };
  }
}

/** Resolves every expression in one timeline for the given params and theme. */
export function prepareTimeline(doc: Document, timelineName: string, options: PrepareOptions = {}): Timeline {
  const { timeline, issues } = tryPrepareTimeline(doc, timelineName, options);
  if (!timeline || issues.length > 0) throw new PrepareError(issues);
  return timeline;
}

/** Like `prepareTimeline`, but returns problems instead of throwing. */
export function tryPrepareTimeline(
  doc: Document,
  timelineName: string,
  options: PrepareOptions = {},
): { timeline?: Timeline; issues: Issue[] } {
  const raw = doc.timelines[timelineName];
  if (!raw) return { issues: [{ path: "timelines", message: `No timeline named "${timelineName}"` }] };
  const scope: Record<string, number> = { unit: 1 };
  for (const [name, param] of Object.entries(doc.params)) scope[name] = param.default;
  if (raw.params) {
    for (const [name, param] of Object.entries(raw.params)) scope[name] = param.default;
  }
  const issues: Issue[] = [];
  for (const [name, value] of Object.entries(options.params ?? {})) {
    if (!(name in scope)) {
      if (doc.scene3d) scope[name] = value;
      else issues.push({ path: `params.${name}`, message: `The file declares no param "${name}"` });
    } else scope[name] = value;
  }
  const preparer = new Preparer(scope, options.resolveColor ?? defaultColors(doc));
  preparer.issues.push(...issues);
  const path = `timelines.${timelineName}`;
  const duration = preparer.number(raw.duration, `${path}.duration`) ?? 0;
  if (duration < 0) preparer.issues.push({ path: `${path}.duration`, message: "Duration can't be negative" });

  const seen = new Set<string>();
  const scene3dNodes = new Set<string>();
  const collect3DNames = (list: Array<{ name: string; children?: unknown }> | undefined) => {
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      scene3dNodes.add(entry.name);
      if (Array.isArray(entry.children)) collect3DNames(entry.children as Array<{ name: string; children?: unknown }>);
    }
  };
  if (doc.scene3d) collect3DNames(doc.scene3d.nodes);

  const tracks: Track[] = [];
  (raw.tracks ?? []).forEach((rawTrack, index) => {
    const trackPath = `${path}.tracks[${index}]`;
    const node = doc.nodes[rawTrack.target];
    if (node?.type === "emitter") {
      preparer.issues.push({ path: `${trackPath}.target`, message: `"${rawTrack.target}" is an emitter; animate its particles with props` });
    } else if (!(rawTrack.target in doc.targets) && !node && !scene3dNodes.has(rawTrack.target)) {
      preparer.issues.push({ path: `${trackPath}.target`, message: `No target or node named "${rawTrack.target}"` });
    }
    if ((rawTrack.prop === "strokes") !== (node?.type === "strokes") && (rawTrack.prop === "strokes" || node?.type === "strokes")) {
      preparer.issues.push({ path: `${trackPath}.prop`, message: `Only strokes nodes take "strokes", and they take nothing else` });
    }
    const id = `${rawTrack.target}.${rawTrack.prop}`;
    const stacks = PROPERTIES[rawTrack.prop]?.composition !== undefined && PROPERTIES[rawTrack.prop]?.composition !== "replace";
    if (seen.has(id) && !stacks) {
      preparer.issues.push({ path: trackPath, message: `"${id}" replaces its value, so only one track may animate it` });
    }
    seen.add(id);
    const isScene3DTarget = scene3dNodes.has(rawTrack.target);
    const track = preparer.track(rawTrack, trackPath, duration, isScene3DTarget);
    if (track) tracks.push(track);
  });

  const cues: Cue[] = [];
  (raw.cues ?? []).forEach((rawCue, order) => {
    const cuePath = `${path}.cues[${order}]`;
    const frame = preparer.number(rawCue.at, `${cuePath}.at`);
    const value = rawCue.value === undefined ? undefined : preparer.number(rawCue.value, `${cuePath}.value`);
    if (frame === undefined) return;
    if (frame < 0 || frame > duration) {
      preparer.issues.push({ path: `${cuePath}.at`, message: `Frame ${frame} is outside the timeline (0 to ${duration})` });
    }
    cues.push(value === undefined ? { frame, emit: rawCue.emit, order } : { frame, emit: rawCue.emit, value, order });
  });
  cues.sort((a, b) => a.frame - b.frame || a.order - b.order);

  const { nodes, particles } = prepareScene(doc, scope, options.resolveColor ?? defaultColors(doc), preparer.issues);
  return {
    timeline: { animation: doc.name, name: timelineName, fps: doc.fps, duration, tracks, cues, nodes, particles, reduceMotion: doc.reduceMotion },
    issues: preparer.issues,
  };
}
