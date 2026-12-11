import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  WebScene3DController,
  checkDocument,
  evaluateScene3DActionFrame,
  evaluateScene3DIdleFrame,
  evaluateScene3DState,
  evaluateScene3DTransition,
  findScene3DTransition,
  prepareTimeline,
  sampleTimeline,
  themeColor,
  themeColorResolver,
  type Appearance,
  type Document,
  type Theme,
  type Timeline,
} from "../../web/src/index.js";
import { isObject, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { Icon } from "./icons.js";
import { setActivePlayable, stopPlayback, togglePlay, type Playable } from "./playback.js";
import { current, openPalette, run, select, toast, update, useStudio } from "./store.js";
import { cssColor } from "./theme-css.js";

function surfaceColor(theme: Theme, token: string, appearance: Appearance): string {
  const candidates = token === "shared.surfaces.page" ? [token, "surface.page"] : [token];
  for (const candidate of candidates) {
    const color = themeColor(theme, candidate, appearance);
    if (color) return cssColor(color);
  }
  if (token === "shared.surfaces.page") return appearance === "dark" ? "#0b0e14" : "#f6f8fc";
  return "transparent";
}

function capitalize(str: string): string {
  return str ? str[0]!.toUpperCase() + str.slice(1) : "";
}

/** Interactive WebGL 3D stage for `scene3d` documents inside Agimator Studio, with Pose, Transition, and Action modes wired to the bottom timeline. */
export function Scene3DCanvas({ document }: { document: WorkspaceDocument }): ReactElement {
  const { theme, appearance, selection, frame, playing, draft, scene3dStage } = useStudio();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<WebScene3DController | null>(null);
  const poseScrubActiveRef = useRef(false);
  const raw = draft?.doc === document.name ? draft.raw : document.raw;
  const rawScene = raw.scene3d as JsonObject;
  const states = useMemo(() => (isObject(rawScene.states) ? Object.keys(rawScene.states) : []), [rawScene]);
  const actions = useMemo(() => (isObject(rawScene.actions) ? Object.keys(rawScene.actions) : []), [rawScene]);
  const initialState = typeof rawScene.initialState === "string" ? rawScene.initialState : (states[0] ?? "");
  const activeState = selection.state && states.includes(selection.state) ? selection.state : initialState;

  const fromState = scene3dStage.fromState && states.includes(scene3dStage.fromState) ? scene3dStage.fromState : (states[0] ?? "");
  const toState = scene3dStage.toState && states.includes(scene3dStage.toState) ? scene3dStage.toState : (states[1] ?? states[0] ?? "");
  const activeAction = scene3dStage.action && actions.includes(scene3dStage.action) ? scene3dStage.action : (actions[0] ?? "");

  const declaredParams = isObject(raw.params) ? (raw.params as Record<string, JsonObject>) : {};
  const declaredProps = isObject(rawScene.props) ? (rawScene.props as Record<string, JsonObject>) : {};
  const [paramValues, setParamValues] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const [k, spec] of Object.entries(declaredParams)) {
      if (isObject(spec) && typeof spec.default === "number") out[k] = spec.default;
    }
    return out;
  });
  const [propValues, setPropValues] = useState<Record<string, string | number | boolean>>(() => {
    const out: Record<string, string | number | boolean> = {};
    for (const [k, spec] of Object.entries(declaredProps)) {
      if (isObject(spec) && spec.default !== undefined && (typeof spec.default === "string" || typeof spec.default === "number" || typeof spec.default === "boolean")) {
        out[k] = spec.default;
      }
    }
    return out;
  });
  const [lastEvent, setLastEvent] = useState<string | null>(null);

  const source = JSON.stringify(raw);
  const paramsKey = JSON.stringify(paramValues);
  const propsKey = JSON.stringify(propValues);

  useEffect(() => {
    const next: Record<string, number> = {};
    for (const [k, spec] of Object.entries(declaredParams)) {
      if (isObject(spec) && typeof spec.default === "number") next[k] = spec.default;
    }
    setParamValues(next);
    const nextProps: Record<string, string | number | boolean> = {};
    for (const [k, spec] of Object.entries(declaredProps)) {
      if (isObject(spec) && spec.default !== undefined && (typeof spec.default === "string" || typeof spec.default === "number" || typeof spec.default === "boolean")) {
        nextProps[k] = spec.default;
      }
    }
    setPropValues(nextProps);
  }, [document.name]);

  const scrubPlan = useMemo(() => {
    if (!theme) return null;
    const { doc } = checkDocument(raw);
    if (!doc || !doc.scene3d) return null;
    const resolveColor = themeColorResolver(theme, appearance);
    const declaredOnly: Record<string, number> = {};
    for (const [k, v] of Object.entries(paramValues)) {
      if (k === "unit" || k in doc.params) declaredOnly[k] = v;
    }

    if (scene3dStage.mode === "transition" && fromState && toState) {
      const rule = findScene3DTransition({ transitions: doc.scene3d.transitions ?? [] } as never, fromState, toState);
      const timelineName = rule?.timeline ?? Object.keys(doc.timelines)[0];
      const targetName = rule?.target ?? "transition";
      if (!timelineName || !doc.timelines[timelineName]) return null;
      try {
        const prepared = prepareTimeline(doc, timelineName, { params: declaredOnly, resolveColor });
        const isExact = Boolean(rule && rule.from === fromState && rule.to === toState);
        return { kind: "transition" as const, doc, timelineName, targetName, prepared, isExact, fromState, toState, autoEngage: true as const };
      } catch {
        return null;
      }
    }

    if (scene3dStage.mode === "action" && activeAction && doc.scene3d.actions?.[activeAction]) {
      const actionDef = doc.scene3d.actions[activeAction]!;
      const timelineName = actionDef.timeline;
      if (!doc.timelines[timelineName]) return null;
      try {
        const actionParams: Record<string, number> = { ...declaredOnly };
        if (actionDef.params) {
          for (const [k, v] of Object.entries(actionDef.params)) {
            if (typeof v === "number" && Number.isFinite(v)) actionParams[k] = v;
          }
        }
        const prepared = prepareTimeline(doc, timelineName, { params: actionParams, resolveColor });
        return { kind: "action" as const, doc, timelineName, actionName: activeAction, prepared, autoEngage: true as const };
      } catch {
        return null;
      }
    }

    if (scene3dStage.mode === "pose") {
      const selectedTl = selection.timeline && doc.timelines[selection.timeline] ? selection.timeline : null;
      if (selectedTl) {
        const isActionTl = Object.values(doc.scene3d.actions ?? {}).some((a) => a.timeline === selectedTl);
        const isTransitionTl = (doc.scene3d.transitions ?? []).some((tr) => tr.timeline === selectedTl);
        if (!isActionTl && !isTransitionTl) {
          const activeDef = activeState ? doc.scene3d.states?.[activeState] : undefined;
          const matchingState =
            activeDef?.timeline === selectedTl
              ? activeState
              : (Object.entries(doc.scene3d.states ?? {}).find(([, st]) => st.timeline === selectedTl)?.[0] ?? activeState ?? doc.scene3d.initialState);
          try {
            const prepared = prepareTimeline(doc, selectedTl, { params: declaredOnly, resolveColor });
            return { kind: "idle" as const, doc, timelineName: selectedTl, baseState: matchingState, prepared, autoEngage: false as const };
          } catch {
            return null;
          }
        }
      }
    }

    return null;
  }, [source, paramsKey, theme, appearance, scene3dStage.mode, fromState, toState, activeAction, selection.timeline, activeState]);

  useEffect(() => {
    if (scrubPlan?.autoEngage && selection.timeline !== scrubPlan.timelineName) {
      select({ timeline: scrubPlan.timelineName, track: null, key: null, cue: null });
    }
  }, [scrubPlan?.autoEngage, scrubPlan?.timelineName]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !theme) return;
    const { doc, issues } = checkDocument(raw);
    if (!doc || !doc.scene3d) {
      toast(issues[0]?.message ?? "Invalid scene3d document", "error");
      return;
    }
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
    };
    resize();

    const controller = new WebScene3DController(doc as Document, canvas, {
      params: paramValues,
      props: propValues,
      theme,
      resolveColor: themeColorResolver(theme, appearance),
      interactive: true,
      onEvent: (emit) => {
        setLastEvent(emit);
        toast(emit);
      },
      onStateChange: (next) => {
        if (scene3dStage.mode === "pose") select({ state: next });
      },
    });
    if (activeState && activeState !== controller.currentState) {
      controller.snap(activeState);
    }
    controllerRef.current = controller;

    const observer = new ResizeObserver(() => {
      resize();
      controller.render();
    });
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      controller.destroy();
      controllerRef.current = null;
    };
  }, [source, theme, appearance]);

  useEffect(() => {
    controllerRef.current?.updateParams(paramValues);
  }, [paramsKey]);

  useEffect(() => {
    controllerRef.current?.setProps(propValues);
  }, [propsKey]);

  useEffect(() => {
    if (scene3dStage.mode !== "pose") return;
    const controller = controllerRef.current;
    if (!controller || !activeState) return;
    if (controller.currentState !== activeState) {
      if (draft?.doc === document.name) controller.snap(activeState);
      else controller.transition(activeState);
    }
  }, [activeState, scene3dStage.mode, draft?.doc]);

  const renderScrubbedFrame = (atFrame: number, plan: NonNullable<typeof scrubPlan>): void => {
    const controller = controllerRef.current;
    if (!controller) return;
    const clamped = Math.max(0, Math.min(plan.prepared.duration, atFrame));
    const timeSec = clamped / Math.max(1, plan.prepared.fps);
    if (plan.kind === "transition") {
      const startPose = evaluateScene3DState(controller.scene, plan.fromState);
      const pose = evaluateScene3DTransition(controller.scene, startPose, plan.toState, plan.prepared, clamped, plan.targetName);
      controller.showScrubbedPose(pose, timeSec);
    } else if (plan.kind === "action") {
      const action = controller.scene.actions[plan.actionName];
      if (!action) return;
      const baseState = action.requireState ?? controller.scene.initialState;
      const basePose = evaluateScene3DState(controller.scene, baseState);
      const sampled = sampleTimeline(plan.prepared, clamped);
      const pose = evaluateScene3DActionFrame(controller.scene, basePose, action, sampled);
      controller.showScrubbedPose(pose, timeSec);
    } else {
      const basePose = evaluateScene3DState(controller.scene, plan.baseState || controller.scene.initialState);
      const sampled = sampleTimeline(plan.prepared, clamped);
      const pose = evaluateScene3DIdleFrame(controller.scene, basePose, sampled);
      controller.showScrubbedPose(pose, timeSec);
    }
  };

  useEffect(() => {
    if (!scrubPlan) {
      setActivePlayable(null);
      return;
    }
    let raf = 0;
    let currentFrame = 0;
    const timeline: Timeline = scrubPlan.prepared;
    const playable: Playable = {
      get frame() {
        return currentFrame;
      },
      get duration() {
        return timeline.duration;
      },
      get fps() {
        return timeline.fps;
      },
      show(at: number) {
        if (!scrubPlan.autoEngage) poseScrubActiveRef.current = true;
        currentFrame = Math.max(0, Math.min(timeline.duration, at));
        renderScrubbedFrame(currentFrame, scrubPlan);
      },
      play(from: number, onEnd: () => void) {
        if (!scrubPlan.autoEngage) poseScrubActiveRef.current = true;
        cancelAnimationFrame(raf);
        const startFrame = from >= timeline.duration - 0.1 ? 0 : Math.max(0, from);
        const startTime = performance.now();
        const tick = (now: number) => {
          const elapsed = ((now - startTime) / 1000) * timeline.fps;
          const next = startFrame + elapsed;
          if (next >= timeline.duration) {
            currentFrame = timeline.duration;
            renderScrubbedFrame(currentFrame, scrubPlan);
            onEnd();
            return;
          }
          currentFrame = next;
          renderScrubbedFrame(currentFrame, scrubPlan);
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      pause() {
        cancelAnimationFrame(raf);
      },
    };
    setActivePlayable(playable);
    const st = current();
    if (scrubPlan.autoEngage) {
      poseScrubActiveRef.current = false;
      playable.show(st.frame);
    } else if (poseScrubActiveRef.current || st.frame > 0 || st.playing) {
      playable.show(st.frame);
    }
    return () => {
      cancelAnimationFrame(raf);
      setActivePlayable(null, playable);
    };
  }, [scrubPlan]);

  useEffect(() => {
    if (!playing && scrubPlan && (scrubPlan.autoEngage || poseScrubActiveRef.current)) {
      renderScrubbedFrame(frame, scrubPlan);
    }
  }, [frame, playing, scrubPlan, propsKey, paramsKey]);

  useEffect(() => {
    if (scene3dStage.mode === "pose") {
      poseScrubActiveRef.current = false;
      if (controllerRef.current && activeState) {
        controllerRef.current.snap(activeState);
      }
    }
  }, [scene3dStage.mode]);

  const setMode = (mode: "pose" | "transition" | "action") => {
    if (mode === "pose") poseScrubActiveRef.current = false;
    stopPlayback();
    update({
      playing: false,
      frame: 0,
      scene3dStage: {
        mode,
        fromState: fromState || states[0] || null,
        toState: toState || states[1] || states[0] || null,
        action: activeAction || actions[0] || null,
      },
    });
  };

  const createCustomTransition = async () => {
    if (!fromState || !toState) return;
    const tlName = `${fromState}To${capitalize(toState)}`;
    const existingTimelines = isObject(raw.timelines) ? raw.timelines : {};
    if (!(tlName in existingTimelines)) {
      await run("timeline.add", { doc: document.name, timeline: tlName, duration: 36 });
      await run("track.add", { doc: document.name, timeline: tlName, target: "transition", prop: "x-pose", at: 0, value: 0 });
      await run("key.add", { doc: document.name, timeline: tlName, track: 0, at: 36, value: 1 });
      await run("key.setEase", { doc: document.name, timeline: tlName, track: 0, key: 0, easing: "spring(0.82, 0.42)" });
    }
    await run("scene3d.setTransition", { doc: document.name, from: fromState, to: toState, timeline: tlName, target: "transition" });
    select({ timeline: tlName });
    toast(`Created custom transition "${tlName}" for ${fromState} → ${toState}`);
  };

  const bg = theme ? surfaceColor(theme, "shared.surfaces.page", appearance) : "#14161c";
  const isPoseScrub = scene3dStage.mode === "pose" && scrubPlan?.kind === "idle" && (poseScrubActiveRef.current || playing || frame > 0);
  const stageLabel =
    scene3dStage.mode === "transition"
      ? `3D Transition · ${fromState} → ${toState} · f${frame.toFixed(0)}`
      : scene3dStage.mode === "action"
        ? `3D Action · ${activeAction} · f${frame.toFixed(0)}`
        : isPoseScrub
          ? `3D Timeline · ${scrubPlan.timelineName} · f${frame.toFixed(0)}`
          : `3D Pose · ${activeState || "rest"}`;

  return (
    <>
      <div className="canvas-tools">
        <span className="seg" title="Switch between editing static Poses, scrubbing From→To Transitions, and scrubbing Actions">
          <button className={scene3dStage.mode === "pose" ? "on" : ""} onClick={() => setMode("pose")}>
            Pose
          </button>
          <button className={scene3dStage.mode === "transition" ? "on" : ""} onClick={() => setMode("transition")} disabled={states.length < 2}>
            Transition
          </button>
          {actions.length > 0 ? (
            <button className={scene3dStage.mode === "action" ? "on" : ""} onClick={() => setMode("action")}>
              Action
            </button>
          ) : null}
        </span>

        <span className="tool-sep" />

        {scene3dStage.mode === "pose" ? (
          <>
            {states.length > 0 ? (
              <span className="seg">
                {states.map((st) => (
                  <button
                    key={st}
                    className={activeState === st ? "on" : ""}
                    onClick={() => {
                      poseScrubActiveRef.current = false;
                      stopPlayback();
                      update({ frame: 0 });
                      select({ state: st });
                      controllerRef.current?.transition(st);
                    }}
                  >
                    {st}
                  </button>
                ))}
              </span>
            ) : null}
            <button className="chip" onClick={() => openPalette("scene3d.setState", { doc: document.name })}>
              + State
            </button>
            {actions.map((act) => (
              <button
                key={act}
                className="chip"
                onClick={() => {
                  poseScrubActiveRef.current = false;
                  stopPlayback();
                  controllerRef.current?.runAction(act);
                }}
              >
                <Icon name="play" size={10} /> {act}
              </button>
            ))}
            <button
              className="chip"
              onClick={() => {
                poseScrubActiveRef.current = false;
                stopPlayback();
                update({ frame: 0 });
                controllerRef.current?.snap(activeState);
              }}
            >
              Reset Orbit
            </button>
            {Object.entries(declaredProps).map(([propName, spec]) => {
              if (!isObject(spec)) return null;
              if (spec.type === "enum" && Array.isArray(spec.values)) {
                return (
                  <select
                    key={propName}
                    className="prop-select"
                    title={propName}
                    value={String(propValues[propName] ?? spec.default ?? spec.values[0] ?? "")}
                    onChange={(e) => setPropValues((prev) => ({ ...prev, [propName]: e.target.value }))}
                  >
                    {spec.values.map((v) => (
                      <option key={String(v)} value={String(v)}>
                        {propName}: {String(v)}
                      </option>
                    ))}
                  </select>
                );
              }
              return null;
            })}
          </>
        ) : null}

        {scene3dStage.mode === "transition" ? (
          <>
            <select
              className="prop-select"
              value={fromState}
              onChange={(e) => update({ frame: 0, playing: false, scene3dStage: { ...scene3dStage, mode: "transition", fromState: e.target.value } })}
            >
              {states.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <button
              className="chip"
              title="Swap From and To states"
              onClick={() => update({ frame: 0, playing: false, scene3dStage: { ...scene3dStage, mode: "transition", fromState: toState, toState: fromState } })}
            >
              ⇄
            </button>
            <select
              className="prop-select"
              value={toState}
              onChange={(e) => update({ frame: 0, playing: false, scene3dStage: { ...scene3dStage, mode: "transition", toState: e.target.value } })}
            >
              {states.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <button className="chip" onClick={() => togglePlay()}>
              <Icon name={playing ? "pause" : "play"} size={11} /> {playing ? "Pause" : "Play"}
            </button>
            {scrubPlan?.kind === "transition" ? (
              <span className="chip on">
                {scrubPlan.timelineName}
                {scrubPlan.isExact ? "" : " (*)"}
              </span>
            ) : null}
            {scrubPlan?.kind === "transition" && !scrubPlan.isExact ? (
              <button className="chip" onClick={() => void createCustomTransition()}>
                + Override {fromState}→{toState}
              </button>
            ) : null}
          </>
        ) : null}

        {scene3dStage.mode === "action" ? (
          <>
            <span className="seg">
              {actions.map((act) => (
                <button
                  key={act}
                  className={activeAction === act ? "on" : ""}
                  onClick={() => update({ frame: 0, playing: false, scene3dStage: { ...scene3dStage, mode: "action", action: act } })}
                >
                  {act}
                </button>
              ))}
            </span>
            <button className="chip" onClick={() => togglePlay()}>
              <Icon name={playing ? "pause" : "play"} size={11} /> {playing ? "Pause" : "Play"}
            </button>
          </>
        ) : null}

        <span className="note" style={{ marginLeft: "auto" }}>
          {scene3dStage.mode === "pose" ? `Drag to orbit${lastEvent ? ` · ${lastEvent}` : ""}` : "Scrub timeline or press Space"}
        </span>
      </div>

      <div
        className="stage-viewport"
        onPointerDown={(event) => {
          if (!(event.target as HTMLElement).closest("canvas, button, input, select")) {
            select({ part: null });
          }
        }}
      >
        <div className="stage-card" style={{ background: bg }}>
          <span className="stage-card-badge">{stageLabel}</span>
          <canvas
            ref={canvasRef}
            style={{ width: "100%", height: "100%", display: "block", cursor: scene3dStage.mode === "pose" ? "grab" : "default", touchAction: "none" }}
          />
        </div>
      </div>

      {Object.keys(declaredParams).length > 0 ? (
        <div className="params-strip">
          <span className="note" style={{ fontWeight: 700, textTransform: "uppercase", fontSize: 10, letterSpacing: "0.05em" }}>
            Params
          </span>
          {Object.entries(declaredParams).map(([key, spec]) => {
            const def = isObject(spec) && typeof spec.default === "number" ? spec.default : 1;
            const min = isObject(spec) && typeof spec.min === "number" ? spec.min : Math.max(0.05, def * 0.25);
            const max = isObject(spec) && typeof spec.max === "number" ? spec.max : Math.max(def * 2.5, def + 1);
            const val = paramValues[key] ?? def;
            return (
              <div key={key} className="param-pill">
                <label>{key}</label>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={(max - min) / 100}
                  value={val}
                  onChange={(e) => setParamValues((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
                />
                <span className="val">{val.toFixed(2)}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
