import {
  checkTheme, evaluateScene3DIdleFrame, evaluateScene3DState, loadDocument, prepareScene3D,
  prepareTimeline, sampleTimeline, Scene3DWebRenderer, themeColorResolver,
} from "../../web/src/index.js";
import { Scene3DFrameProfiler, type Scene3DFrameSample } from "../../web/src/scene3d-profiler.js";

interface PerfInput {
  doc: unknown;
  theme: unknown;
  state?: string;
  frames: number;
  width: number;
  height: number;
  instrumented: boolean;
}

function perf(input: PerfInput) {
  const doc = loadDocument(JSON.stringify(input.doc));
  if (!doc.scene3d) throw new Error("Expected a scene3d document");
  const checked = checkTheme(input.theme);
  const theme = doc.theme ?? checked.theme;
  if (!theme) throw new Error(`Invalid benchmark theme: ${checked.issues.map(issue => `${issue.path}: ${issue.message}`).join(", ")}`);
  const resolveColor = themeColorResolver(theme, "light");
  const scene = prepareScene3D(doc.scene3d, {}, { resolveColor, defaultParams: doc.params as never });
  const state = input.state ?? scene.initialState;
  const config = scene.states[state];
  if (!config && state !== scene.initialState) throw new Error(`Unknown scene3d state "${state}"`);
  const idle = scene.idle;
  const loop = config?.timeline ? config : idle && (!idle.whenState || idle.whenState.includes(state)) ? idle : undefined;
  const timeline = loop?.timeline ? prepareTimeline(doc, loop.timeline, { resolveColor }) : undefined;
  const base = evaluateScene3DState(scene, state);
  const joints = [...new Set(Object.values(scene.nodeMap).flatMap(node => node.skin?.joints ?? []))].sort();
  const animated = joints.length ? joints : Object.keys(base.nodes).sort().slice(0, 1);
  const canvas = document.createElement("canvas");
  canvas.width = input.width;
  canvas.height = input.height;
  document.body.append(canvas);
  const renderer = new Scene3DWebRenderer(canvas, scene, {});
  const gl = canvas.getContext("webgl2");
  if (!gl) throw new Error("WebGL2 unavailable");
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const backend = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const profiler = new Scene3DFrameProfiler(input.frames + 5);
  if (input.instrumented) renderer.frameProfiler = profiler;
  const totals: number[] = [], waits: number[] = [], cpu: number[] = [];
  const pixel = new Uint8Array(4);
  try {
    for (let frame = 0; frame < input.frames + 5; frame++) {
      const time = frame / 60;
      let pose = base;
      if (timeline && timeline.duration > 0) {
        const sample = (time * timeline.fps * (loop?.speed ?? 1)) % timeline.duration;
        pose = evaluateScene3DIdleFrame(scene, base, sampleTimeline(timeline, sample));
      } else {
        const nodes = { ...base.nodes };
        for (const name of animated) {
          const node = nodes[name];
          if (node) nodes[name] = { ...node, rotateZ: node.rotateZ + 0.03 * Math.sin(frame * 0.7) };
        }
        pose = { ...base, nodes };
      }
      const start = performance.now();
      renderer.render(pose, { timeSec: time, rigTimeSec: time, furTimeSec: time });
      const submitted = performance.now();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      if (frame >= 5) {
        const end = performance.now();
        totals.push(end - start);
        waits.push(end - submitted);
        cpu.push(submitted - start);
      }
    }
    if (gl.isContextLost()) throw new Error("WebGL context lost during benchmark");
    const measured = profiler.samples().slice(-input.frames);
    const samples: Scene3DFrameSample[] = totals.map((total, i) => ({
      phases: { ...measured[i]?.phases, total },
      counters: measured[i]?.counters ?? {},
    }));
    return { samples, waits, cpu, backend };
  } finally {
    renderer.dispose();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
  }
}

Object.assign(window, { bbaScene3DPerf: perf });
