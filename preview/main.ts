import {
  bindElements,
  isSensoryCue,
  loadDocument,
  LoadError,
  placeholderColor,
  Player,
  PrepareError,
  type Document,
  WebAnimationsPlayer,
  applyParticle,
  createSceneElements,
  sampleTimeline,
  themeColor,
  currentAppearance,
  type SceneElements,
  type Cue,
  type DomBinding,
  type Frame,
  type RGBA,
  type Timeline,
} from "../web/src/index.js";
import { brainblastBundle } from "../web/generated/bundle.js";
import { ComponentView } from "./components.js";
import { CueLog, TrackPanel, drawCueMarks } from "./panels.js";
import { genericStage } from "./stages/generic.js";
import { cardConfettiStage } from "./stages/cardConfetti.js";
import { coinLightningStage } from "./stages/coinLightning.js";
import { pathCoinDropInStage } from "./stages/pathCoinDropIn.js";
import type { Stage, StageBuilder } from "./stages/types.js";

interface CatalogEntry {
  name: string;
  path: string;
  group: string;
  doc: string;
}

interface FixtureInputs {
  params?: Record<string, number>;
  tokens?: Record<string, RGBA>;
}

const STAGES: Record<string, StageBuilder> = {
  pathCoinDropIn: pathCoinDropInStage,
  cardConfetti: cardConfettiStage,
  coinLightning: coinLightningStage,
};

/** What the preview needs from either driver. */
interface Playable {
  readonly timeline: Timeline;
  readonly frame: number;
  readonly isPlaying: boolean;
  on(emit: string, handler: (cue: Cue) => void): void;
  onEnd(handler: () => void): void;
  play(): void;
  pause(): void;
  resume(): void;
  seek(frame: number): void;
  cancel(): void;
  values(): Frame;
  setSpeed(speed: number): void;
}

function referencePlayable(player: Player, binding: DomBinding): Playable {
  let latest: Frame = {};
  const originalApply = binding.apply;
  binding.apply = (frame) => {
    latest = frame;
    originalApply(frame);
  };
  return {
    get timeline() { return player.timeline; },
    get frame() { return player.frame; },
    get isPlaying() { return player.isPlaying; },
    on: (emit, handler) => void player.on(emit, handler),
    onEnd: (handler) => player.onEnd(handler),
    play: () => player.play(),
    pause: () => player.pause(),
    resume: () => player.resume(),
    seek: (frame) => player.seek(frame),
    cancel: () => player.cancel(),
    values: () => latest,
    setSpeed: (speed) => (player.speed = speed),
  };
}

function webPlayable(player: WebAnimationsPlayer): Playable {
  return {
    get timeline() { return player.timeline; },
    get frame() { return player.frame; },
    get isPlaying() { return player.isPlaying; },
    on: (emit, handler) => void player.on(emit, handler),
    onEnd: (handler) => player.onEnd(handler),
    play: () => player.play(),
    pause: () => player.seek(player.frame),
    resume: () => player.resume(),
    seek: (frame) => player.seek(frame),
    cancel: () => player.stop(),
    values: () => sampleTimeline(player.timeline, player.frame),
    setSpeed: () => undefined,
  };
}
const LOOP_PAUSE_MS = 700;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  animation: $<HTMLSelectElement>("animation"),
  timeline: $<HTMLSelectElement>("timeline"),
  stage: $<HTMLDivElement>("stage"),
  play: $<HTMLButtonElement>("play"),
  restart: $<HTMLButtonElement>("restart"),
  scrubber: $<HTMLInputElement>("scrubber"),
  frame: $<HTMLOutputElement>("frame"),
  cueMarks: $<HTMLDivElement>("cueMarks"),
  speed: $<HTMLSelectElement>("speed"),
  loop: $<HTMLInputElement>("loop"),
  reduceMotion: $<HTMLInputElement>("reduceMotion"),
  driver: $<HTMLSelectElement>("driver"),
  params: $<HTMLDivElement>("params"),
  haptic: $<HTMLSpanElement>("haptic"),
  lastCue: $<HTMLSpanElement>("lastCue"),
  source: $<HTMLPreElement>("source"),
  size: $<HTMLSpanElement>("size"),
  error: $<HTMLParagraphElement>("error"),
};

const componentView = new ComponentView($("componentStage"), $("componentControls"), $("componentReadout"));

/** Shows the component view or the animation view. */
function showMode(component: boolean): void {
  $("componentColumn").hidden = !component;
  $("animationColumn").hidden = component;
  $("animationPanels").hidden = component;
  $("timelineLabel").hidden = component;
}

const tracks = new TrackPanel($("tracks"));
const cueLog = new CueLog($("cueLog"));

const state: {
  catalog: CatalogEntry[];
  doc?: Document;
  inputs: FixtureInputs;
  params: Record<string, number>;
  player?: Playable;
  binding?: DomBinding;
  stage?: Stage;
  loopTimer?: number;
  scrubbing: boolean;
} = { catalog: [], inputs: {}, params: {}, scrubbing: false };

function showError(error: unknown): void {
  const text = error instanceof LoadError || error instanceof PrepareError ? error.message : String(error);
  ui.error.textContent = text;
  ui.error.hidden = false;
}

async function gzipSize(text: string): Promise<number> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return (await new Response(stream).arrayBuffer()).byteLength;
}

function flashHaptic(value: number | undefined): void {
  ui.haptic.classList.add("on");
  ui.haptic.style.opacity = String(0.35 + 0.65 * (value ?? 0.6));
  window.setTimeout(() => ui.haptic.classList.remove("on"), 70);
}

function resolveColor(token: string): RGBA {
  return state.inputs.tokens?.[token] ?? themeColor(brainblastBundle().theme, token, currentAppearance()) ?? placeholderColor(token);
}

function teardown(): void {
  window.clearTimeout(state.loopTimer);
  state.player?.cancel();
  state.binding?.release();
  state.stage = undefined;
  ui.stage.replaceChildren();
}

function build(autoplay: boolean): void {
  const doc = state.doc;
  if (!doc) return;
  teardown();
  ui.error.hidden = true;
  ui.lastCue.textContent = "";
  const stage = (STAGES[doc.name] ?? genericStage)(ui.stage, doc);
  let binding = bindElements(stage.targets);
  let player: Playable;
  const options = {
    params: { ...state.params, ...stage.params },
    resolveColor,
    reduceMotion: ui.reduceMotion.checked,
    ...(stage.scene ? { scene: stage.scene } : {}),
  };
  try {
    if (ui.driver.value === "waapi") {
      player = webPlayable(new WebAnimationsPlayer(doc, ui.timeline.value, stage.targets, options));
    } else {
      let scene: SceneElements | null = null;
      const reference = new Player(
        doc,
        ui.timeline.value,
        (frame, at) => {
          binding.apply(frame);
          scene?.particles.forEach((element, index) => applyParticle(element, reference.timeline.particles[index]!, at / reference.timeline.fps));
        },
        { ...options, speed: Number(ui.speed.value) },
      );
      if (stage.scene && (reference.timeline.nodes.length > 0 || reference.timeline.particles.length > 0)) {
        scene = createSceneElements(reference.timeline, stage.scene);
        binding = bindElements({ ...stage.targets, ...scene.nodes });
      }
      player = referencePlayable(reference, binding);
    }
  } catch (error) {
    showError(error);
    return;
  }
  player.on("*", (cue) => {
    cueLog.add(cue);
    ui.lastCue.textContent = `${cue.emit} @ ${cue.frame.toFixed(1)}`;
    if (isSensoryCue(cue.emit) && cue.emit.startsWith("haptic.")) flashHaptic(cue.value);
    stage.onCue?.(cue);
  });
  player.onEnd(() => {
    if (!ui.loop.checked || ui.reduceMotion.checked) return;
    state.loopTimer = window.setTimeout(() => restart(), LOOP_PAUSE_MS);
  });
  Object.assign(state, { player, binding, stage });
  ui.scrubber.max = String(player.timeline.duration);
  tracks.show(player.timeline);
  drawCueMarks(ui.cueMarks, player.timeline);
  if (autoplay) restart();
  else player.seek(0);
}

function restart(): void {
  window.clearTimeout(state.loopTimer);
  cueLog.clear();
  state.stage?.reset?.();
  state.player?.play();
}

function renderParams(doc: Document): void {
  ui.params.replaceChildren();
  state.params = {};
  for (const [name, param] of Object.entries(doc.params)) {
    const value = state.inputs.params?.[name] ?? param.default;
    state.params[name] = value;
    const label = document.createElement("label");
    label.title = param.doc ?? "";
    label.textContent = name;
    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    input.value = String(value);
    input.addEventListener("change", () => {
      const parsed = Number(input.value);
      if (!Number.isFinite(parsed)) return;
      state.params[name] = parsed;
      build(true);
    });
    label.append(input);
    ui.params.append(label);
  }
}

async function selectAnimation(name: string): Promise<void> {
  const entry = state.catalog.find((item) => item.name === name) ?? state.catalog[0];
  if (!entry) return;
  ui.animation.value = entry.name;
  if (location.hash.slice(1) !== entry.name) history.replaceState(null, "", `#${entry.name}`);
  const text = await (await fetch(`../${entry.path}`, { cache: "no-store" })).text();
  ui.source.textContent = text;
  ui.size.textContent = `${text.length.toLocaleString()} B · ${(await gzipSize(text)).toLocaleString()} B gzipped`;
  state.inputs = {};
  if (entry.group === "fixtures") {
    const response = await fetch(`../${entry.path.replace(".bba.json", ".expected.json")}`, { cache: "no-store" });
    if (response.ok) state.inputs = (await response.json()) as FixtureInputs;
  }
  try {
    state.doc = loadDocument(text);
  } catch (error) {
    teardown();
    showError(error);
    return;
  }
  if (state.doc.component) {
    teardown();
    showMode(true);
    componentView.show(state.doc);
    return;
  }
  componentView.clear();
  showMode(false);
  ui.timeline.replaceChildren(...Object.keys(state.doc.timelines).map((timeline) => new Option(timeline, timeline)));
  renderParams(state.doc);
  build(true);
}

function updateReadouts(): void {
  const player = state.player;
  if (player) {
    const frame = player.frame;
    if (!state.scrubbing) ui.scrubber.value = String(frame);
    ui.frame.textContent = `${frame.toFixed(1)} / ${+player.timeline.duration.toFixed(2)}`;
    ui.play.textContent = player.isPlaying ? "Pause" : "Play";
    tracks.update(frame, player.timeline, player.values());
  }
  requestAnimationFrame(updateReadouts);
}

function wireControls(): void {
  ui.animation.addEventListener("change", () => void selectAnimation(ui.animation.value));
  ui.timeline.addEventListener("change", () => build(true));
  ui.reduceMotion.addEventListener("change", () => build(true));
  ui.driver.addEventListener("change", () => build(true));
  ui.restart.addEventListener("click", () => restart());
  ui.speed.addEventListener("change", () => {
    state.player?.setSpeed(Number(ui.speed.value));
  });
  ui.play.addEventListener("click", () => {
    const player = state.player;
    if (!player) return;
    window.clearTimeout(state.loopTimer);
    if (player.isPlaying) player.pause();
    else if (player.frame >= player.timeline.duration) restart();
    else player.resume();
  });
  ui.scrubber.addEventListener("input", () => {
    state.scrubbing = true;
    window.clearTimeout(state.loopTimer);
    state.stage?.reset?.();
    state.player?.seek(Number(ui.scrubber.value));
  });
  ui.scrubber.addEventListener("change", () => (state.scrubbing = false));
  window.addEventListener("hashchange", () => void selectAnimation(location.hash.slice(1)));
}

async function start(): Promise<void> {
  wireControls();
  state.catalog = (await (await fetch("./catalog.json", { cache: "no-store" })).json()) as CatalogEntry[];
  for (const group of ["components", "animations", "fixtures"]) {
    const optgroup = document.createElement("optgroup");
    optgroup.label = group;
    for (const entry of state.catalog.filter((item) => item.group === group)) optgroup.append(new Option(entry.name, entry.name));
    ui.animation.append(optgroup);
  }
  requestAnimationFrame(updateReadouts);
  await selectAnimation(location.hash.slice(1) || "pathCoinDropIn");
}

start().catch(showError);
