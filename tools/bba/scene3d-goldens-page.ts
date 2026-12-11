// Browser half of the Scene3D golden tools (tools/bba/scene3d-goldens.ts openScene3DPage): renders a Scene3D
// document with the real WebGL2 renderer and returns a PNG data URL, or probes pixels (Scene3DWebRenderer.probe).
import {
  checkTheme,
  evaluateScene3DState,
  prepareScene3D,
  Scene3DWebRenderer,
  themeColorResolver,
  type Scene3DProbeResult,
} from "../../web/src/index.js";

interface GoldenInput {
  doc: { scene3d: unknown; params?: Record<string, unknown> };
  theme: unknown;
  width: number;
  height: number;
  /** Replaces the canonical fragment shader (scene3d-sweep.ts). */
  fragmentSource?: string;
}

function setUp(input: GoldenInput) {
  const theme = checkTheme(input.theme).theme;
  const scene = prepareScene3D(input.doc.scene3d as never, {}, {
    ...(theme ? { resolveColor: themeColorResolver(theme, "light") } : {}),
    defaultParams: (input.doc.params ?? {}) as never,
  });
  document.body.replaceChildren();
  const canvas = document.createElement("canvas");
  canvas.width = input.width;
  canvas.height = input.height;
  document.body.appendChild(canvas);
  const renderer = new Scene3DWebRenderer(canvas, scene, input.fragmentSource ? { fragmentSource: input.fragmentSource } : {});
  return { canvas, renderer, pose: evaluateScene3DState(scene, scene.initialState) };
}

/** Frees the context now: a sweep renders hundreds of frames and Chrome caps live WebGL contexts. */
function tearDown(canvas: HTMLCanvasElement, renderer: Scene3DWebRenderer): void {
  renderer.dispose();
  canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
  canvas.remove();
}

const api = window as unknown as {
  bbaRenderGolden: (input: GoldenInput) => string;
  bbaProbeGolden: (input: GoldenInput & { pixels: Array<[number, number]> }) => Scene3DProbeResult;
};

api.bbaRenderGolden = (input) => {
  const { canvas, renderer, pose } = setUp(input);
  renderer.render(pose);
  const url = canvas.toDataURL("image/png");
  tearDown(canvas, renderer);
  return url;
};

api.bbaProbeGolden = (input) => {
  const { canvas, renderer, pose } = setUp(input);
  const result = renderer.probe(pose, input.pixels);
  tearDown(canvas, renderer);
  return result;
};
