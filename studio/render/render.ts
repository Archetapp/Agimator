import {
  DomComponent,
  Scene3DWebRenderer,
  analyzeScene3DPose,
  checkDocument,
  checkTheme,
  componentRootSize,
  evaluateScene3DActionFrame,
  evaluateScene3DState,
  evaluateScene3DTransition,
  findScene3DTransition,
  parseHexColor,
  prepareScene3D,
  prepareTimeline,
  resolveProps,
  sampleTimeline,
  themeColor,
  themeColorResolver,
  type Appearance,
  type RGBA,
  type Scene3DDebugMode,
  type Theme,
  type Vec3,
} from "../../web/src/index.js";
import "../../web/generated/images.js";
import { EditorStage } from "../app/stage.js";
import { cssColor, webTextStyle } from "../app/theme-css.js";

/** What `render_frame` asks the page to draw. */
export interface RenderInput {
  raw: unknown;
  theme: unknown;
  state?: string | null;
  /** Multiple scene3d states to render side by side (e.g. ["front", "opened", "back"]). */
  states?: string[];
  /** Scene3d transition start state when rendering a transition filmstrip. */
  fromState?: string;
  /** Scene3d transition destination state when rendering a transition filmstrip. */
  toState?: string;
  /** Scene3d action name to render at `frame` or `frames`. */
  action?: string;
  /** Optional scene3d drag-orbit yaw override in radians. */
  orbitYaw?: number;
  /** Optional scene3d drag-orbit pitch override in radians. */
  orbitPitch?: number;
  /** Optional multi-angle camera views for scene3d inspection (e.g. ["default", "threeQuarter", "top"]). */
  views?: string[];
  /** Optional scene3d debug shading mode: "shaded" (default), "normals", or "wireframe". */
  debug?: Scene3DDebugMode;
  /** Optional scene3d color slot overrides (slotName -> "#RRGGBB"). */
  colorSlots?: Record<string, string>;
  props?: Record<string, string | number | boolean>;
  appearances: Appearance[];
  frame?: number;
  /** Several frames side by side (a filmstrip), for timelines and animations. */
  frames?: number[];
  timeline?: string;
  /** Several prop and state combinations side by side, e.g. every palette. */
  cases?: Array<{ props?: Record<string, string | number | boolean>; state?: string | null }>;
  /** Component timeline or scene3d params, e.g. a throw's origin or book dimensions. */
  params?: Record<string, number>;
  width?: number;
  height?: number;
  /** Pixels per point in the PNG (default 2), to look closely at small things like a coin's glints. */
  scale?: number;
}

function color(theme: Theme, token: string, appearance: Appearance): string {
  const value = themeColor(theme, token, appearance);
  return value ? cssColor(value) : "transparent";
}

function themeVariables(element: HTMLElement, theme: Theme, appearance: Appearance): void {
  for (const token of Object.keys(theme.colors)) element.style.setProperty(`--${token.replace(/\./g, "-")}`, color(theme, token, appearance));
}

function surface(root: HTMLElement, theme: Theme, appearance: Appearance, caption: string, width: number): HTMLElement {
  const panel = document.createElement("div");
  themeVariables(panel, theme, appearance);
  Object.assign(panel.style, { width: `${width}px`, padding: "18px 24px 28px", borderRadius: "16px", background: color(theme, "shared.surfaces.page", appearance), display: "flex", flexDirection: "column", gap: "16px", font: "600 11px -apple-system, system-ui, sans-serif" });
  const label = document.createElement("div");
  label.textContent = caption;
  label.style.color = color(theme, "shared.text.slate", appearance);
  panel.append(label);
  root.append(panel);
  return panel;
}

/** Draws a component in its state, or an animation at a frame, once per appearance, side by side. */
async function render(input: RenderInput): Promise<{ width: number; height: number }> {
  const root = document.getElementById("root")!;
  root.replaceChildren();
  Object.assign(root.style, { display: "inline-flex", alignItems: "flex-start", gap: "16px", padding: "16px", height: "auto", background: "transparent" });
  const theme = checkTheme(input.theme).theme;
  if (!theme) throw new Error("The theme is not valid");
  const { doc, issues } = checkDocument(input.raw);
  if (!doc) throw new Error(issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "));
  const width = input.width ?? 360;
  for (const appearance of input.appearances) {
    const name = appearance === "light" ? "Light" : "Dark";
    if (doc.component) {
      const timelineName = input.timeline && doc.component.timelines?.[input.timeline] ? input.timeline : null;
      if (input.timeline && !timelineName) throw new Error(`${doc.name} has no timeline "${input.timeline}"; it has ${Object.keys(doc.component.timelines ?? {}).join(", ") || "none"}`);
      const cases = input.cases ?? [{ props: {}, state: input.state ?? null }];
      for (const entry of cases)
      for (const frame of timelineName ? (input.frames ?? [input.frame ?? 0]) : [null]) {
        const timelineWith = timelineName ? ((doc.component.timelines?.[timelineName] as { with?: Record<string, string | number | boolean> } | undefined)?.with ?? {}) : {};
        const props = { ...timelineWith, ...(input.props ?? {}), ...(entry.props ?? {}) };
        const timelineState = timelineName ? doc.component.timelines?.[timelineName]?.state : undefined;
        const state = entry.state ?? input.state ?? timelineState ?? null;
        const shown = Object.entries(entry.props ?? {}).map(([key, value]) => `${key} ${String(value)}`).join(", ");
        const caption = `${name} · ${state ?? "idle"}${shown ? ` · ${shown}` : ""}${timelineName ? ` · ${timelineName} ${frame}` : ""}`;
        const panel = surface(root, theme, appearance, caption, width);
        const slot = document.createElement("div");
        const resolvedRoot = componentRootSize(doc.component, resolveProps(doc.component, props));
        if (resolvedRoot.height === "fill") slot.style.height = `${input.height ?? 72}px`;
        if (timelineName) Object.assign(slot.style, { marginTop: `${input.height ?? 200}px`, marginBottom: "24px" });
        panel.append(slot);
        const component = new DomComponent(doc, { props, theme, resolveColor: themeColorResolver(theme, appearance), resolveTextStyle: (token) => webTextStyle(theme, token), reduceMotion: true });
        component.mount(slot);
        if (state) component.showState(state);
        if (timelineName && frame !== null) component.showTimelineFrame(timelineName, frame, input.params ?? {});
      }
      continue;
    }
    if (doc.scene3d) {
      const resolveColor = themeColorResolver(theme, appearance);
      const parsedColorSlots: Record<string, RGBA> = {};
      for (const [slot, hex] of Object.entries(input.colorSlots ?? {})) {
        if (typeof hex === "string" && hex.startsWith("#")) parsedColorSlots[slot] = parseHexColor(hex);
      }
      const scene = prepareScene3D(doc.scene3d, input.params ?? {}, {
        resolveColor,
        colorSlots: parsedColorSlots,
        defaultParams: doc.params,
        theme,
      });
      const stageHeight = input.height ?? 340;
      const dpr = Math.min(4, Math.max(1, input.scale ?? 2));
      const debugMode: Scene3DDebugMode = input.debug ?? "shaded";
      const requestedViews = Array.isArray(input.views) && input.views.length > 0 ? input.views : ["default"];

      const cameraForView = (
        viewName: string,
        pose: ReturnType<typeof evaluateScene3DState>,
      ): { position: Vec3; lookAt: Vec3; fov: number } => {
        if (viewName === "default") {
          return { position: pose.cameraPosition, lookAt: pose.cameraLookAt, fov: pose.cameraFov };
        }
        const analysis = analyzeScene3DPose(scene, pose);
        const center: Vec3 = analysis.sceneBounds?.center ?? pose.cameraLookAt;
        const size = analysis.sceneBounds?.size ?? [2, 2, 1];
        const radius = Math.max(1.0, Math.hypot(size[0], size[1], size[2]) * 0.5);
        const fovRad = ((pose.cameraFov * Math.PI) / 180) * 0.5;
        const dist = Math.max(3.2, (radius / Math.max(0.15, Math.sin(fovRad))) * 1.15);
        const [cx, cy, cz] = center;
        switch (viewName) {
          case "front":
            return { position: [cx, cy, cz + dist], lookAt: center, fov: pose.cameraFov };
          case "back":
            return { position: [cx, cy, cz - dist], lookAt: center, fov: pose.cameraFov };
          case "left":
            return { position: [cx - dist, cy, cz], lookAt: center, fov: pose.cameraFov };
          case "right":
          case "side":
            return { position: [cx + dist, cy, cz], lookAt: center, fov: pose.cameraFov };
          case "top":
            // Slight +Z offset avoids gimbal singularity with up=(0,1,0) while giving a clear top-down spine cross-section
            return { position: [cx, cy + dist * 0.96, cz + dist * 0.28], lookAt: center, fov: pose.cameraFov };
          case "threeQuarter":
          default:
            return { position: [cx + dist * 0.58, cy + dist * 0.42, cz + dist * 0.72], lookAt: center, fov: pose.cameraFov };
        }
      };

      const drawScenePanel = (caption: string, pose: ReturnType<typeof evaluateScene3DState>) => {
        for (const viewName of requestedViews) {
          const viewTag = requestedViews.length > 1 || viewName !== "default" ? ` · ${viewName}` : "";
          const debugTag = debugMode !== "shaded" ? ` · ${debugMode}` : "";
          const panel = surface(root, theme, appearance, `${caption}${viewTag}${debugTag}`, width);
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(stageHeight * dpr);
          Object.assign(canvas.style, {
            width: `${width}px`,
            height: `${stageHeight}px`,
            borderRadius: "10px",
            background: color(theme, "shared.surfaces.grouped", appearance),
          });
          panel.append(canvas);
          const renderer = new Scene3DWebRenderer(canvas, scene);
          for (const [slot, rgba] of Object.entries(parsedColorSlots)) {
            renderer.setSlotColor(slot, rgba);
          }
          const cam = cameraForView(viewName, pose);
          renderer.render(pose, {
            debug: debugMode,
            cameraPosition: cam.position,
            cameraLookAt: cam.lookAt,
            cameraFov: cam.fov,
          });
        }
      };

      const hasOrbit = input.orbitYaw !== undefined || input.orbitPitch !== undefined;
      const orbitArg = hasOrbit ? { yaw: input.orbitYaw ?? 0, pitch: input.orbitPitch ?? 0 } : {};
      if (input.fromState && input.toState) {
        const rule = findScene3DTransition(scene, input.fromState, input.toState);
        const tlName = input.timeline ?? rule?.timeline ?? Object.keys(doc.timelines)[0];
        const targetName = rule?.target ?? "transition";
        const startPose = evaluateScene3DState(scene, input.fromState, orbitArg);
        const declaredParams: Record<string, number> = {};
        for (const [k, v] of Object.entries(input.params ?? {})) {
          if (k === "unit" || k in doc.params) declaredParams[k] = v;
        }
        if (tlName && doc.timelines[tlName]) {
          const prepared = prepareTimeline(doc, tlName, { params: declaredParams, resolveColor });
          for (const f of input.frames ?? [input.frame ?? 0]) {
            const pose = evaluateScene3DTransition(scene, startPose, input.toState, prepared, f, targetName);
            drawScenePanel(`${name} · ${input.fromState}→${input.toState} · f${f}`, pose);
          }
        }
      } else if (input.action && scene.actions[input.action]) {
        const action = scene.actions[input.action]!;
        const baseState = input.state ?? action.requireState ?? scene.initialState;
        const basePose = evaluateScene3DState(scene, baseState, orbitArg);
        const declaredParams: Record<string, number> = {};
        for (const [k, v] of Object.entries(input.params ?? {})) {
          if (k === "unit" || k in doc.params) declaredParams[k] = v;
        }
        const prepared = prepareTimeline(doc, action.timeline, { params: declaredParams, resolveColor });
        for (const f of input.frames ?? [input.frame ?? 0]) {
          const sampled = sampleTimeline(prepared, f);
          const pose = evaluateScene3DActionFrame(scene, basePose, action, sampled);
          drawScenePanel(`${name} · ${input.action} · frame ${f}`, pose);
        }
      } else {
        const allStates = Object.keys(scene.states);
        const targetStates = input.states && input.states.length > 0
          ? input.states
          : input.state === "*"
            ? allStates
            : [input.state ?? scene.initialState];
        for (const st of targetStates) {
          const pose = evaluateScene3DState(scene, st, orbitArg);
          const orbitTag = hasOrbit ? ` · orbit(${(input.orbitYaw ?? 0).toFixed(2)},${(input.orbitPitch ?? 0).toFixed(2)})` : "";
          drawScenePanel(`${name} · ${st}${orbitTag}`, pose);
        }
      }
      continue;
    }
    const timeline = input.timeline ?? Object.keys(doc.timelines)[0] ?? "main";
    for (const frame of input.frames ?? [input.frame ?? 0]) {
      const panel = surface(root, theme, appearance, `${name} · ${timeline} · frame ${frame}`, width);
      const host = document.createElement("div");
      host.className = "stage-host";
      Object.assign(host.style, { position: "relative", height: `${input.height ?? 360}px`, overflow: "hidden", borderRadius: "10px", background: color(theme, "shared.surfaces.grouped", appearance) });
      panel.append(host);
      new EditorStage(host, () => undefined, themeColorResolver(theme, appearance)).load(doc, timeline, frame);
    }
  }
  await document.fonts.ready;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return { width: root.scrollWidth, height: root.scrollHeight };
}

(window as unknown as { bbaRender: typeof render }).bbaRender = render;
