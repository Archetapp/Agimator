import { useEffect, useRef, useState, type DragEvent, type ReactElement } from "react";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import {
  bindingPresetsForField,
  buildMachineRule,
  coerceConditionValue,
  collectBindingVariables,
  collectConditionKeys,
  collectPartFields,
  collectTriggerEvents,
  conditionsFromWhen,
  defaultBindingCombineMode,
  evalTriggerParamsForTest,
  findActiveMachineRuleIndex,
  formatBlendBadge,
  formatSpringBadge,
  insertMachineRule,
  moveListItem,
  parseBlendDraft,
  parseSpringDraft,
  serializeBindingExpr,
  serializeBlendDraft,
  serializeSpringDraft,
  validateBindingExpr,
  validateTriggerParamExpr,
  whenFromConditions,
  type BlendDraft,
  type ConditionEntry,
  type ConditionKeySpec,
  type SpringDraft,
} from "./component-rules-model.js";
import { componentTimelines } from "./ComponentTimeline.js";
import { Group } from "./fields.js";
import { Icon } from "./icons.js";
import { openComponentTimelineEditor, openMenu, run, select, toast, triggerComponentTest, useStudio } from "./store.js";

const TRIGGER_PARAM_VARS = ["tapX", "tapY", "partTapX", "partTapY", "width", "height"];

/** Shared structured `when` condition builder for state machine rules, triggers, and reactive bindings. */
function ConditionListEditor({
  entries,
  keySpecs,
  onChange,
  emptyLabel,
  quickChips,
}: {
  entries: ConditionEntry[];
  keySpecs: ConditionKeySpec[];
  onChange: (next: ConditionEntry[]) => void;
  emptyLabel: string;
  quickChips?: Array<{ label: string; key: string; value: boolean | string | number }>;
}): ReactElement {
  const byKey = new Map(keySpecs.map((spec) => [spec.key, spec]));
  const used = new Set(entries.map((e) => e.key));

  const addCondition = () => {
    const nextSpec = keySpecs.find((s) => !used.has(s.key)) ?? keySpecs[0];
    if (!nextSpec) return;
    onChange([...entries, { key: nextSpec.key, value: nextSpec.defaultValue }]);
  };

  const updateRow = (idx: number, nextEntry: ConditionEntry) => {
    const next = entries.map((e, i) => (i === idx ? nextEntry : e));
    onChange(next);
  };

  const removeRow = (idx: number) => {
    onChange(entries.filter((_, i) => i !== idx));
  };

  const groups: Array<{ label: string; items: ConditionKeySpec[] }> = [
    { label: "Inputs", items: keySpecs.filter((s) => s.category === "input") },
    { label: "Part Press", items: keySpecs.filter((s) => s.category === "partPress") },
    { label: "State", items: keySpecs.filter((s) => s.category === "state") },
    { label: "Props", items: keySpecs.filter((s) => s.category === "prop") },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="cond-editor">
      {entries.length === 0 ? (
        <div className="cond-empty">
          <span>{emptyLabel}</span>
        </div>
      ) : (
        entries.map((entry, idx) => {
          const spec = byKey.get(entry.key);
          const strVal = String(entry.value);
          return (
            <div key={idx} className="cond-row">
              <select
                className="prop-select cond-key"
                value={entry.key}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  const nextSpec = byKey.get(nextKey);
                  updateRow(idx, { key: nextKey, value: nextSpec ? nextSpec.defaultValue : true });
                }}
                onKeyDown={(e) => e.stopPropagation()}
              >
                {!spec ? <option value={entry.key}>{entry.key}</option> : null}
                {groups.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.items.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <span className="cond-eq">=</span>
              {spec?.kind === "bool" ? (
                <select
                  className="prop-select cond-val"
                  value={entry.value ? "true" : "false"}
                  onChange={(e) => updateRow(idx, { ...entry, value: e.target.value === "true" })}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  <option value="true">true</option>
                  <option value="false">false</option>
                </select>
              ) : (spec?.kind === "enum" || spec?.kind === "state") && spec.values && spec.values.length > 0 ? (
                <select
                  className="prop-select cond-val"
                  value={strVal}
                  onChange={(e) => updateRow(idx, { ...entry, value: e.target.value })}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  {!spec.values.includes(strVal) ? <option value={strVal}>{strVal}</option> : null}
                  {spec.values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="rule-input cond-val"
                  type={spec?.kind === "number" ? "number" : "text"}
                  value={strVal}
                  onChange={(e) => updateRow(idx, { ...entry, value: coerceConditionValue(e.target.value, spec) })}
                  onKeyDown={(e) => e.stopPropagation()}
                />
              )}
              <button type="button" className="clear" title="Remove condition" onClick={() => removeRow(idx)}>
                ×
              </button>
            </div>
          );
        })
      )}
      <div className="cond-actions">
        {keySpecs.length > 0 ? (
          <button type="button" className="chip sm-chip" onClick={addCondition}>
            + Condition
          </button>
        ) : null}
        {entries.length === 0 && quickChips
          ? quickChips
              .filter((chip) => byKey.has(chip.key))
              .map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  className="chip sm-chip"
                  onClick={() => onChange([{ key: chip.key, value: chip.value }])}
                >
                  + {chip.label}
                </button>
              ))
          : null}
        {entries.length > 0 ? (
          <button type="button" className="link-btn" onClick={() => onChange([])}>
            Clear all
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Compact blendIn / blendOut selector (Default | ms | Motion Token). */
function BlendControl({
  label,
  draft,
  motionTokens,
  onChange,
}: {
  label: string;
  draft: BlendDraft;
  motionTokens: string[];
  onChange: (next: BlendDraft) => void;
}): ReactElement {
  return (
    <div className="rule-field">
      <div className="rule-field-head">
        <span className="rule-label">{label}</span>
        <span className="seg small">
          <button type="button" className={draft.mode === "none" ? "on" : ""} onClick={() => onChange({ ...draft, mode: "none" })}>
            Auto
          </button>
          <button type="button" className={draft.mode === "ms" ? "on" : ""} onClick={() => onChange({ ...draft, mode: "ms" })}>
            ms
          </button>
          <button
            type="button"
            className={draft.mode === "token" ? "on" : ""}
            disabled={motionTokens.length === 0}
            onClick={() => onChange({ ...draft, mode: "token" })}
          >
            Token
          </button>
        </span>
      </div>
      {draft.mode === "ms" ? (
        <div className="rule-inline-pair">
          <input
            className="rule-input mono"
            type="number"
            min={0}
            step={20}
            value={draft.ms}
            onChange={(e) => onChange({ ...draft, ms: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <span className="rule-unit">ms</span>
        </div>
      ) : null}
      {draft.mode === "token" ? (
        <select
          className="prop-select"
          value={draft.token}
          onChange={(e) => onChange({ ...draft, token: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {!motionTokens.some((t) => `token:${t}` === draft.token) ? <option value={draft.token}>{draft.token}</option> : null}
          {motionTokens.map((t) => (
            <option key={t} value={`token:${t}`}>
              {t}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}

/* ============================================================================
   1. TRIGGERS INSPECTOR GROUP
   ============================================================================ */

interface TriggerDraft {
  on: string;
  play: string;
  when: ConditionEntry[];
  space: "component" | "part";
  params: Record<string, string>;
  blendIn: BlendDraft;
  blendOut: BlendDraft;
  then: "resumeStateTimeline" | "stop";
  doc: string;
}

function makeTriggerDraft(
  trigger: JsonObject | null,
  defaultEvent: string,
  defaultTimeline: string,
  motionTokens: string[],
): TriggerDraft {
  const params: Record<string, string> = {};
  if (trigger && isObject(trigger.params)) {
    for (const [k, v] of Object.entries(trigger.params)) {
      params[k] = typeof v === "number" || typeof v === "string" ? String(v) : "";
    }
  }
  return {
    on: trigger ? String(trigger.on ?? defaultEvent) : defaultEvent,
    play: trigger ? String(trigger.play ?? defaultTimeline) : defaultTimeline,
    when: trigger ? conditionsFromWhen(trigger.when) : [],
    space: trigger?.space === "part" ? "part" : "component",
    params,
    blendIn: parseBlendDraft(trigger?.blendIn, motionTokens),
    blendOut: parseBlendDraft(trigger?.blendOut, motionTokens),
    then: trigger?.then === "stop" ? "stop" : "resumeStateTimeline",
    doc: trigger && typeof trigger.doc === "string" ? trigger.doc : "",
  };
}

function TriggerEditorForm({
  document,
  initial,
  isNew,
  onSave,
  onCancel,
  onDelete,
  onDuplicate,
  onTest,
}: {
  document: WorkspaceDocument;
  initial: TriggerDraft;
  isNew: boolean;
  onSave: (draft: TriggerDraft) => void;
  onCancel: () => void;
  onDelete?: () => void;
  onDuplicate?: () => void;
  onTest: (draft: TriggerDraft) => void;
}): ReactElement {
  const { theme, previewProps } = useStudio();
  const component = document.raw.component as JsonObject;
  const timelines = componentTimelines(document);
  const timelineNames = Object.keys(timelines);
  const events = collectTriggerEvents(component);
  const condKeys = collectConditionKeys(component, "trigger");
  const motionTokens = Object.keys(theme?.motion ?? {}).sort();
  const docPreview = previewProps[document.name] ?? {};
  const fps = Number(document.raw.fps ?? 60);

  const [draft, setDraft] = useState<TriggerDraft>(initial);
  const hasAdvanced =
    draft.space === "part" ||
    draft.blendIn.mode !== "none" ||
    draft.blendOut.mode !== "none" ||
    draft.doc.trim().length > 0;
  const [showAdvanced, setShowAdvanced] = useState(hasAdvanced);

  const selectedTimeline = timelines[draft.play];
  const declaredParams =
    selectedTimeline && isObject(selectedTimeline.params)
      ? (selectedTimeline.params as Record<string, JsonObject>)
      : {};
  const paramNames = Array.from(new Set([...Object.keys(declaredParams), ...Object.keys(draft.params)]));

  const paramChecks = new Map(
    paramNames.map((name) => [name, validateTriggerParamExpr(draft.params[name] ?? "", component, docPreview, fps)]),
  );
  const hasInvalidParam = [...paramChecks.values()].some((c) => !c.ok);
  const canSave = Boolean(draft.on.trim() && draft.play.trim() && !hasInvalidParam);

  const insertVarIntoParam = (paramName: string, variable: string) => {
    const cur = draft.params[paramName] ?? "";
    const sep = cur.trim().length === 0 || /[+\-*/(\s]$/.test(cur) ? "" : " ";
    setDraft({ ...draft, params: { ...draft.params, [paramName]: `${cur}${sep}${variable}` } });
  };

  return (
    <div
      className="rule-editor"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSave) {
          e.preventDefault();
          e.stopPropagation();
          onSave(draft);
        }
      }}
    >
      <div className="rule-grid-2">
        <label className="rule-field">
          <span className="rule-label">When event</span>
          <select
            className="prop-select"
            value={draft.on}
            onChange={(e) => setDraft({ ...draft, on: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {!events.some((ev) => ev.name === draft.on) ? <option value={draft.on}>{draft.on}</option> : null}
            {events.map((ev) => (
              <option key={ev.name} value={ev.name} title={ev.doc}>
                {ev.name}
              </option>
            ))}
          </select>
        </label>
        <label className="rule-field">
          <span className="rule-label">Play timeline</span>
          <select
            className="prop-select"
            value={draft.play}
            onChange={(e) => {
              const nextPlay = e.target.value;
              const nextTl = timelines[nextPlay];
              const nextDeclared = nextTl && isObject(nextTl.params) ? Object.keys(nextTl.params) : [];
              const nextParams: Record<string, string> = {};
              for (const k of nextDeclared) {
                if (draft.params[k] !== undefined) nextParams[k] = draft.params[k]!;
              }
              setDraft({ ...draft, play: nextPlay, params: nextParams });
            }}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {timelineNames.length === 0 ? <option value="">No timelines</option> : null}
            {draft.play && !timelineNames.includes(draft.play) ? <option value={draft.play}>{draft.play}</option> : null}
            {timelineNames.map((tl) => {
              const dur = timelines[tl]?.duration;
              return (
                <option key={tl} value={tl}>
                  {tl} {typeof dur === "number" ? `(${dur}f)` : ""}
                </option>
              );
            })}
          </select>
        </label>
      </div>

      {paramNames.length > 0 ? (
        <div className="rule-field">
          <span className="rule-label">Timeline params</span>
          <div className="param-list">
            {paramNames.map((pName) => {
              const spec = declaredParams[pName];
              const check = paramChecks.get(pName);
              const val = draft.params[pName] ?? "";
              return (
                <div key={pName} className="param-item">
                  <div className="param-item-head">
                    <span className="param-name" title={typeof spec?.doc === "string" ? spec.doc : undefined}>
                      {pName}
                    </span>
                    <span className={`expr-status${check?.ok === false ? " err" : ""}`}>
                      {check?.ok === false ? check.error : check?.preview}
                    </span>
                  </div>
                  <input
                    className={`rule-input mono${check?.ok === false ? " invalid" : ""}`}
                    value={val}
                    placeholder={spec && typeof spec.default === "number" ? `default: ${spec.default}` : "number or expr"}
                    onChange={(e) => setDraft({ ...draft, params: { ...draft.params, [pName]: e.target.value } })}
                    onKeyDown={(e) => e.stopPropagation()}
                  />
                  <div className="expr-chips">
                    {TRIGGER_PARAM_VARS.map((v) => (
                      <button
                        key={v}
                        type="button"
                        className="expr-chip"
                        onClick={() => insertVarIntoParam(pName, v)}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="rule-field">
        <span className="rule-label">Filter (when)</span>
        <ConditionListEditor
          entries={draft.when}
          keySpecs={condKeys}
          onChange={(when) => setDraft({ ...draft, when })}
          emptyLabel="Always fires on event"
        />
      </div>

      <div className="rule-field">
        <div className="rule-field-head">
          <span className="rule-label">After playback</span>
          <span className="seg small">
            <button
              type="button"
              className={draft.then === "resumeStateTimeline" ? "on" : ""}
              onClick={() => setDraft({ ...draft, then: "resumeStateTimeline" })}
            >
              Resume state
            </button>
            <button
              type="button"
              className={draft.then === "stop" ? "on" : ""}
              onClick={() => setDraft({ ...draft, then: "stop" })}
            >
              Stop
            </button>
          </span>
        </div>
      </div>

      <button
        type="button"
        className="rule-disclosure"
        onClick={() => setShowAdvanced(!showAdvanced)}
      >
        <Icon name={showAdvanced ? "chevronDown" : "chevronRight"} size={10} />
        <span>Timing, tap space &amp; note</span>
      </button>

      {showAdvanced ? (
        <div className="rule-advanced">
          <div className="rule-field">
            <div className="rule-field-head">
              <span className="rule-label">Tap coordinates</span>
              <span className="seg small">
                <button
                  type="button"
                  className={draft.space === "component" ? "on" : ""}
                  onClick={() => setDraft({ ...draft, space: "component" })}
                >
                  Component
                </button>
                <button
                  type="button"
                  className={draft.space === "part" ? "on" : ""}
                  onClick={() => setDraft({ ...draft, space: "part" })}
                >
                  Part
                </button>
              </span>
            </div>
          </div>
          <BlendControl
            label="Blend in"
            draft={draft.blendIn}
            motionTokens={motionTokens}
            onChange={(blendIn) => setDraft({ ...draft, blendIn })}
          />
          <BlendControl
            label="Blend out"
            draft={draft.blendOut}
            motionTokens={motionTokens}
            onChange={(blendOut) => setDraft({ ...draft, blendOut })}
          />
          <label className="rule-field">
            <span className="rule-label">Note</span>
            <input
              className="rule-input"
              value={draft.doc}
              placeholder="Optional description"
              onChange={(e) => setDraft({ ...draft, doc: e.target.value })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
        </div>
      ) : null}

      <div className="rule-editor-foot">
        <button type="button" className="button sm" disabled={!canSave} onClick={() => onSave(draft)}>
          {isNew ? "Add" : "Save"}
        </button>
        <button
          type="button"
          className="button quiet sm"
          disabled={!draft.play || !(draft.play in timelines)}
          title="Fire this trigger live on the canvas"
          onClick={() => onTest(draft)}
        >
          <Icon name="play" size={10} /> Test
        </button>
        <button type="button" className="button quiet sm" onClick={onCancel}>
          Cancel
        </button>
        <span className="spacer" />
        {!isNew && onDuplicate ? (
          <button type="button" className="icon-button sm-icon" title="Duplicate trigger" onClick={onDuplicate}>
            <Icon name="copy" size={11} />
          </button>
        ) : null}
        {!isNew && onDelete ? (
          <button type="button" className="icon-button sm-icon danger-icon" title="Delete trigger" onClick={onDelete}>
            <Icon name="trash" size={11} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

function serializeTriggerParams(params: Record<string, string>): JsonObject | null {
  const out: JsonObject = {};
  for (const [k, raw] of Object.entries(params)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    out[k] = /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : trimmed;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function triggerDraftToObject(draft: TriggerDraft): JsonObject {
  const params = serializeTriggerParams(draft.params);
  const blendIn = serializeBlendDraft(draft.blendIn);
  const blendOut = serializeBlendDraft(draft.blendOut);
  return {
    on: draft.on,
    play: draft.play,
    ...(params ? { params } : {}),
    ...(blendIn !== null ? { blendIn } : {}),
    ...(blendOut !== null ? { blendOut } : {}),
    then: draft.then,
  };
}

export function TriggersGroup({ document }: { document: WorkspaceDocument }): ReactElement | null {
  const { theme, previewProps } = useStudio();
  const component = document.raw.component as JsonObject;
  const triggers = Array.isArray(component.triggers) ? (component.triggers as JsonObject[]) : [];
  const timelines = componentTimelines(document);
  const timelineNames = Object.keys(timelines);
  const events = collectTriggerEvents(component);
  const motionTokens = Object.keys(theme?.motion ?? {}).sort();
  const docPreview = previewProps[document.name] ?? {};
  const fps = Number(document.raw.fps ?? 60);

  const [editingIndex, setEditingIndex] = useState<number | "new" | null>(null);

  useEffect(() => {
    setEditingIndex(null);
  }, [document.name]);

  if (timelineNames.length === 0 && triggers.length === 0) return null;

  const fireTrigger = (triggerObj: JsonObject) => {
    const play = String(triggerObj.play ?? "");
    if (!(play in timelines)) {
      toast(`Timeline "${play}" not found`, "error");
      return;
    }
    const params = evalTriggerParamsForTest(triggerObj, component, docPreview, fps);
    const blendIn = typeof triggerObj.blendIn === "number" || typeof triggerObj.blendIn === "string" ? triggerObj.blendIn : undefined;
    const blendOut = typeof triggerObj.blendOut === "number" || typeof triggerObj.blendOut === "string" ? triggerObj.blendOut : undefined;
    const then = triggerObj.then === "stop" || triggerObj.then === "resumeStateTimeline" ? triggerObj.then : undefined;
    triggerComponentTest(document.name, { timeline: play, params, blendIn, blendOut, then });
  };

  const commitDraft = (index: number | "new", draft: TriggerDraft) => {
    const when = whenFromConditions(draft.when);
    const params = serializeTriggerParams(draft.params);
    const blendIn = serializeBlendDraft(draft.blendIn);
    const blendOut = serializeBlendDraft(draft.blendOut);
    const about = draft.doc.trim() ? draft.doc.trim() : null;

    if (index === "new") {
      void run("component.addTrigger", {
        doc: document.name,
        on: draft.on,
        play: draft.play,
        ...(when ? { when } : {}),
        ...(draft.space === "part" ? { space: "part" } : {}),
        ...(params ? { params } : {}),
        ...(blendIn !== null ? { blendIn } : {}),
        ...(blendOut !== null ? { blendOut } : {}),
        then: draft.then,
        ...(about ? { about } : {}),
      }).then((ok) => ok && setEditingIndex(null));
    } else {
      void run("component.setTrigger", {
        doc: document.name,
        index,
        on: draft.on,
        play: draft.play,
        when: when ?? null,
        space: draft.space,
        params: params ?? null,
        blendIn,
        blendOut,
        then: draft.then,
        about,
      }).then((ok) => ok && setEditingIndex(null));
    }
  };

  const duplicateTrigger = (trigger: JsonObject) => {
    void run("component.addTrigger", {
      doc: document.name,
      on: String(trigger.on ?? "tap"),
      play: String(trigger.play ?? timelineNames[0] ?? ""),
      ...(trigger.when !== undefined ? { when: trigger.when } : {}),
      ...(trigger.space !== undefined ? { space: trigger.space } : {}),
      ...(trigger.params !== undefined ? { params: trigger.params } : {}),
      ...(trigger.blendIn !== undefined ? { blendIn: trigger.blendIn } : {}),
      ...(trigger.blendOut !== undefined ? { blendOut: trigger.blendOut } : {}),
      ...(trigger.then !== undefined ? { then: trigger.then } : {}),
      ...(typeof trigger.doc === "string" ? { about: trigger.doc } : {}),
    });
  };

  const removeTrigger = (index: number) => {
    void run("component.removeTrigger", { doc: document.name, index }).then((ok) => {
      if (ok && editingIndex === index) setEditingIndex(null);
    });
  };

  return (
    <Group
      title={`Triggers (${triggers.length})`}
      action="+ Trigger"
      onAction={() => setEditingIndex(editingIndex === "new" ? null : "new")}
      collapsible
    >
      {triggers.map((trigger, index) => {
        const isEditing = editingIndex === index;
        if (isEditing) {
          return (
            <TriggerEditorForm
              key={`edit-${index}`}
              document={document}
              initial={makeTriggerDraft(trigger, events[0]?.name ?? "tap", timelineNames[0] ?? "", motionTokens)}
              isNew={false}
              onSave={(draft) => commitDraft(index, draft)}
              onCancel={() => setEditingIndex(null)}
              onDelete={() => removeTrigger(index)}
              onDuplicate={() => {
                duplicateTrigger(trigger);
                setEditingIndex(null);
              }}
              onTest={(draft) => fireTrigger(triggerDraftToObject(draft))}
            />
          );
        }

        const onName = String(trigger.on ?? "tap");
        const playName = String(trigger.play ?? "");
        const canPlay = playName in timelines;
        const whenEntries = isObject(trigger.when) ? Object.entries(trigger.when as JsonObject) : [];
        const paramEntries = isObject(trigger.params) ? Object.entries(trigger.params as JsonObject) : [];
        const inBadge = formatBlendBadge(trigger.blendIn);
        const outBadge = formatBlendBadge(trigger.blendOut);
        const hasMeta =
          whenEntries.length > 0 ||
          paramEntries.length > 0 ||
          trigger.space === "part" ||
          inBadge !== null ||
          outBadge !== null ||
          trigger.then !== undefined;

        return (
          <div
            key={index}
            className="rule-card"
            title={typeof trigger.doc === "string" ? trigger.doc : "Click to edit trigger"}
            onClick={() => setEditingIndex(index)}
            onContextMenu={(event) =>
              openMenu(event, [
                { label: "Test trigger on canvas", disabled: !canPlay, run: () => fireTrigger(trigger) },
                { label: "Edit trigger", run: () => setEditingIndex(index) },
                { label: "Duplicate", run: () => duplicateTrigger(trigger) },
                ...(canPlay
                  ? [{ label: `Edit "${playName}" keyframes`, run: () => openComponentTimelineEditor(document.name, playName) }]
                  : []),
                { label: "Delete", danger: true, run: () => removeTrigger(index) },
              ])
            }
          >
            <div className="rule-card-head">
              <span className="trigger-event-badge">
                <Icon name="zap" size={10} />
                <span>{onName}</span>
              </span>
              <span className="machine-arrow">→</span>
              <span className="machine-state">{playName || "unset"}</span>
              <span className="spacer" />
              <span className="rule-card-actions">
                <button
                  type="button"
                  className="rule-mini-btn play-mini"
                  disabled={!canPlay}
                  title={canPlay ? `Test ${onName} → ${playName} on canvas` : "Target timeline missing"}
                  onClick={(e) => {
                    e.stopPropagation();
                    fireTrigger(trigger);
                  }}
                >
                  <Icon name="play" size={9} />
                </button>
                <button
                  type="button"
                  className="rule-mini-btn"
                  title="Edit trigger"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingIndex(index);
                  }}
                >
                  <Icon name="edit" size={10} />
                </button>
                <button
                  type="button"
                  className="clear"
                  title="Remove trigger"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeTrigger(index);
                  }}
                >
                  ×
                </button>
              </span>
            </div>
            {hasMeta ? (
              <div className="rule-card-meta">
                {whenEntries.map(([k, v]) => (
                  <span key={`w-${k}`} className="meta-chip cond-chip">
                    {k}={String(v)}
                  </span>
                ))}
                {paramEntries.map(([k, v]) => (
                  <span key={`p-${k}`} className="meta-chip param-chip">
                    {k}: {String(v)}
                  </span>
                ))}
                {trigger.space === "part" ? <span className="meta-chip">part space</span> : null}
                {inBadge ? <span className="meta-chip">in {inBadge}</span> : null}
                {outBadge ? <span className="meta-chip">out {outBadge}</span> : null}
                {trigger.then === "stop" ? (
                  <span className="meta-chip">then: stop</span>
                ) : trigger.then === "resumeStateTimeline" ? (
                  <span className="meta-chip">then: resume</span>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}

      {editingIndex === "new" ? (
        <TriggerEditorForm
          key="new-trigger"
          document={document}
          initial={makeTriggerDraft(null, events[1]?.name ?? events[0]?.name ?? "tap", timelineNames[0] ?? "", motionTokens)}
          isNew
          onSave={(draft) => commitDraft("new", draft)}
          onCancel={() => setEditingIndex(null)}
          onTest={(draft) => fireTrigger(triggerDraftToObject(draft))}
        />
      ) : null}

      {triggers.length === 0 && editingIndex === null ? (
        <div className="note">Bind tap or part events directly to timelines with optional params and crossfades.</div>
      ) : null}
    </Group>
  );
}

/* ============================================================================
   2. REACTIVE BINDINGS INSPECTOR GROUP
   ============================================================================ */

interface BindingDraft {
  part: string;
  field: string;
  expr: string;
  when: ConditionEntry[];
  spring: SpringDraft;
  combine: "auto" | "add" | "replace";
  doc: string;
}

function makeBindingDraft(
  binding: JsonObject | null,
  defaultPart: string,
  defaultField: string,
  motionTokens: string[],
): BindingDraft {
  if (!binding) {
    return {
      part: defaultPart,
      field: defaultField,
      expr: "(pointerX - 0.5) * 24",
      when: [{ key: "hovered", value: true }],
      spring: motionTokens.length > 0
        ? { mode: "token", token: `token:${motionTokens.find((t) => t.includes("field") || t.includes("hover")) ?? motionTokens[0]!}`, response: "0.25", damping: "0.85", custom: "" }
        : { mode: "spring", token: "", response: "0.25", damping: "0.85", custom: "" },
      combine: "auto",
      doc: "",
    };
  }
  return {
    part: String(binding.part ?? defaultPart),
    field: String(binding.field ?? defaultField),
    expr: binding.expr !== undefined ? String(binding.expr) : "0",
    when: conditionsFromWhen(binding.when),
    spring: parseSpringDraft(binding.spring, motionTokens),
    combine: binding.additive === true ? "add" : binding.additive === false ? "replace" : "auto",
    doc: typeof binding.doc === "string" ? binding.doc : "",
  };
}

function BindingEditorForm({
  document,
  initial,
  isNew,
  onSave,
  onCancel,
  onDelete,
  onDuplicate,
}: {
  document: WorkspaceDocument;
  initial: BindingDraft;
  isNew: boolean;
  onSave: (draft: BindingDraft) => void;
  onCancel: () => void;
  onDelete?: () => void;
  onDuplicate?: () => void;
}): ReactElement {
  const { theme, previewProps } = useStudio();
  const component = document.raw.component as JsonObject;
  const partOptions = collectPartFields(component);
  const condKeys = collectConditionKeys(component, "binding");
  const variables = collectBindingVariables(component);
  const motionTokens = Object.keys(theme?.motion ?? {}).sort();
  const docPreview = previewProps[document.name] ?? {};
  const fps = Number(document.raw.fps ?? 60);

  const [draft, setDraft] = useState<BindingDraft>(initial);
  const exprInputRef = useRef<HTMLInputElement>(null);

  const activePartOpt = partOptions.find((p) => p.part === draft.part);
  const fieldOptions = activePartOpt?.fields ?? ["translateX", "translateY", "rotate", "scale", "opacity"];
  const presets = bindingPresetsForField(draft.field);
  const exprCheck = validateBindingExpr(draft.expr, component, docPreview, fps);
  const defaultMode = defaultBindingCombineMode(draft.field);
  const canSave = Boolean(draft.part && draft.field && exprCheck.ok);

  const insertVariable = (variable: string) => {
    const input = exprInputRef.current;
    if (input && typeof input.selectionStart === "number" && typeof input.selectionEnd === "number") {
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const next = `${draft.expr.slice(0, start)}${variable}${draft.expr.slice(end)}`;
      setDraft({ ...draft, expr: next });
      requestAnimationFrame(() => {
        input.focus();
        const pos = start + variable.length;
        input.setSelectionRange(pos, pos);
      });
      return;
    }
    const sep = draft.expr.trim().length === 0 || /[+\-*/(\s]$/.test(draft.expr) ? "" : " ";
    setDraft({ ...draft, expr: `${draft.expr}${sep}${variable}` });
  };

  return (
    <div
      className="rule-editor"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSave) {
          e.preventDefault();
          e.stopPropagation();
          onSave(draft);
        }
      }}
    >
      <div className="rule-grid-2">
        <label className="rule-field">
          <span className="rule-label">Part</span>
          <select
            className="prop-select"
            value={draft.part}
            onChange={(e) => {
              const nextPart = e.target.value;
              const nextOpt = partOptions.find((p) => p.part === nextPart);
              const nextField = nextOpt && nextOpt.fields.includes(draft.field) ? draft.field : (nextOpt?.fields[0] ?? "translateX");
              setDraft({ ...draft, part: nextPart, field: nextField });
            }}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {!activePartOpt && draft.part ? <option value={draft.part}>{draft.part}</option> : null}
            {partOptions.map((opt) => (
              <option key={opt.part} value={opt.part}>
                {opt.part} ({opt.type})
              </option>
            ))}
          </select>
        </label>
        <label className="rule-field">
          <span className="rule-label">Field</span>
          <select
            className="prop-select"
            value={draft.field}
            onChange={(e) => setDraft({ ...draft, field: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {!fieldOptions.includes(draft.field) && draft.field ? <option value={draft.field}>{draft.field}</option> : null}
            {fieldOptions.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="rule-field">
        <div className="rule-field-head">
          <span className="rule-label">Formula</span>
          <span className={`expr-status${exprCheck.ok ? "" : " err"}`} title={exprCheck.ok ? "Evaluated across pointer 0 → 0.5 → 1" : exprCheck.error}>
            {exprCheck.ok ? exprCheck.preview : exprCheck.error}
          </span>
        </div>
        <input
          ref={exprInputRef}
          className={`rule-input mono${exprCheck.ok ? "" : " invalid"}`}
          value={draft.expr}
          placeholder="(pointerX - 0.5) * 24"
          onChange={(e) => setDraft({ ...draft, expr: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <div className="expr-chips" title="Click to insert variable">
          {variables.map((v) => (
            <button key={v} type="button" className="expr-chip" onClick={() => insertVariable(v)}>
              {v}
            </button>
          ))}
        </div>
        {presets.length > 0 ? (
          <div className="expr-chips">
            <span className="expr-chips-label">Presets:</span>
            {presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="expr-chip preset"
                title={preset.expr}
                onClick={() => setDraft({ ...draft, expr: preset.expr })}
              >
                {preset.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="rule-field">
        <span className="rule-label">Active when</span>
        <ConditionListEditor
          entries={draft.when}
          keySpecs={condKeys}
          onChange={(when) => setDraft({ ...draft, when })}
          emptyLabel="Always active"
          quickChips={[
            { label: "hovered=true", key: "hovered", value: true },
            { label: "pressed=true", key: "pressed", value: true },
          ]}
        />
      </div>

      <div className="rule-field">
        <div className="rule-field-head">
          <span className="rule-label">Spring</span>
          <span className="seg small">
            <button
              type="button"
              className={draft.spring.mode === "none" ? "on" : ""}
              onClick={() => setDraft({ ...draft, spring: { ...draft.spring, mode: "none" } })}
            >
              None
            </button>
            <button
              type="button"
              className={draft.spring.mode === "token" ? "on" : ""}
              disabled={motionTokens.length === 0}
              onClick={() => setDraft({ ...draft, spring: { ...draft.spring, mode: "token" } })}
            >
              Token
            </button>
            <button
              type="button"
              className={draft.spring.mode === "spring" ? "on" : ""}
              onClick={() => setDraft({ ...draft, spring: { ...draft.spring, mode: "spring" } })}
            >
              Spring
            </button>
            {draft.spring.mode === "custom" ? (
              <button type="button" className="on" onClick={() => undefined}>
                Custom
              </button>
            ) : null}
          </span>
        </div>

        {draft.spring.mode === "token" ? (
          <select
            className="prop-select"
            value={draft.spring.token}
            onChange={(e) => setDraft({ ...draft, spring: { ...draft.spring, token: e.target.value } })}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {!motionTokens.some((t) => `token:${t}` === draft.spring.token) ? (
              <option value={draft.spring.token}>{draft.spring.token}</option>
            ) : null}
            {motionTokens.map((t) => (
              <option key={t} value={`token:${t}`}>
                {t}
              </option>
            ))}
          </select>
        ) : null}

        {draft.spring.mode === "spring" ? (
          <div className="rule-grid-2">
            <label className="rule-inline-labeled">
              <span>Response</span>
              <input
                className="rule-input mono"
                type="number"
                min={0.02}
                step={0.02}
                value={draft.spring.response}
                onChange={(e) => setDraft({ ...draft, spring: { ...draft.spring, response: e.target.value } })}
                onKeyDown={(e) => e.stopPropagation()}
              />
              <span className="rule-unit">s</span>
            </label>
            <label className="rule-inline-labeled">
              <span>Damping</span>
              <input
                className="rule-input mono"
                type="number"
                min={0.05}
                step={0.05}
                value={draft.spring.damping}
                onChange={(e) => setDraft({ ...draft, spring: { ...draft.spring, damping: e.target.value } })}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
          </div>
        ) : null}

        {draft.spring.mode === "custom" ? (
          <input
            className="rule-input mono"
            value={draft.spring.custom}
            placeholder="springResponse(0.25, 0.85)"
            onChange={(e) => setDraft({ ...draft, spring: { ...draft.spring, custom: e.target.value } })}
            onKeyDown={(e) => e.stopPropagation()}
          />
        ) : null}
      </div>

      <div className="rule-field">
        <div className="rule-field-head">
          <span className="rule-label">Combine</span>
          <span className="seg small">
            <button
              type="button"
              className={draft.combine === "auto" ? "on" : ""}
              onClick={() => setDraft({ ...draft, combine: "auto" })}
            >
              Auto ({defaultMode})
            </button>
            <button
              type="button"
              className={draft.combine === "add" ? "on" : ""}
              onClick={() => setDraft({ ...draft, combine: "add" })}
            >
              Add
            </button>
            <button
              type="button"
              className={draft.combine === "replace" ? "on" : ""}
              onClick={() => setDraft({ ...draft, combine: "replace" })}
            >
              Replace
            </button>
          </span>
        </div>
      </div>

      <label className="rule-field">
        <span className="rule-label">Note</span>
        <input
          className="rule-input"
          value={draft.doc}
          placeholder="Optional description"
          onChange={(e) => setDraft({ ...draft, doc: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>

      <div className="rule-editor-foot">
        <button type="button" className="button sm" disabled={!canSave} onClick={() => onSave(draft)}>
          {isNew ? "Add" : "Save"}
        </button>
        <button type="button" className="button quiet sm" onClick={onCancel}>
          Cancel
        </button>
        <span className="spacer" />
        {!isNew && onDuplicate ? (
          <button type="button" className="icon-button sm-icon" title="Duplicate binding" onClick={onDuplicate}>
            <Icon name="copy" size={11} />
          </button>
        ) : null}
        {!isNew && onDelete ? (
          <button type="button" className="icon-button sm-icon danger-icon" title="Delete binding" onClick={onDelete}>
            <Icon name="trash" size={11} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function BindingsGroup({ document }: { document: WorkspaceDocument }): ReactElement {
  const { theme, previewProps } = useStudio();
  const component = document.raw.component as JsonObject;
  const bindings = Array.isArray(component.bindings) ? (component.bindings as JsonObject[]) : [];
  const partOptions = collectPartFields(component);
  const partTypes = new Map(partOptions.map((p) => [p.part, p.type]));
  const motionTokens = Object.keys(theme?.motion ?? {}).sort();
  const docPreview = previewProps[document.name] ?? {};
  const fps = Number(document.raw.fps ?? 60);

  const [editingIndex, setEditingIndex] = useState<number | "new" | null>(null);

  useEffect(() => {
    setEditingIndex(null);
  }, [document.name]);

  const defaultPart = partOptions[0]?.part ?? "";
  const defaultField = partOptions[0]?.fields[0] ?? "translateX";

  const commitDraft = (index: number | "new", draft: BindingDraft) => {
    const expr = serializeBindingExpr(draft.expr);
    const when = whenFromConditions(draft.when);
    const spring = serializeSpringDraft(draft.spring);
    const additive = draft.combine === "add" ? true : draft.combine === "replace" ? false : null;
    const about = draft.doc.trim() ? draft.doc.trim() : null;

    if (index === "new") {
      void run("component.addBinding", {
        doc: document.name,
        part: draft.part,
        field: draft.field,
        expr,
        ...(when ? { when } : {}),
        ...(spring !== null ? { spring } : {}),
        ...(additive !== null ? { additive } : {}),
        ...(about ? { about } : {}),
      }).then((ok) => ok && setEditingIndex(null));
    } else {
      void run("component.setBinding", {
        doc: document.name,
        index,
        part: draft.part,
        field: draft.field,
        expr,
        when: when ?? null,
        spring,
        additive,
        about,
      }).then((ok) => ok && setEditingIndex(null));
    }
  };

  const duplicateBinding = (binding: JsonObject) => {
    void run("component.addBinding", {
      doc: document.name,
      part: String(binding.part ?? defaultPart),
      field: String(binding.field ?? defaultField),
      expr: binding.expr ?? 0,
      ...(binding.when !== undefined ? { when: binding.when } : {}),
      ...(binding.spring !== undefined ? { spring: binding.spring } : {}),
      ...(typeof binding.additive === "boolean" ? { additive: binding.additive } : {}),
      ...(typeof binding.doc === "string" ? { about: binding.doc } : {}),
    });
  };

  const removeBinding = (index: number) => {
    void run("component.removeBinding", { doc: document.name, index }).then((ok) => {
      if (ok && editingIndex === index) setEditingIndex(null);
    });
  };

  return (
    <Group
      title={`Reactive Bindings (${bindings.length})`}
      action="+ Binding"
      onAction={() => setEditingIndex(editingIndex === "new" ? null : "new")}
      collapsible
      defaultOpen={bindings.length > 0}
    >
      {bindings.map((binding, index) => {
        if (editingIndex === index) {
          return (
            <BindingEditorForm
              key={`edit-${index}`}
              document={document}
              initial={makeBindingDraft(binding, defaultPart, defaultField, motionTokens)}
              isNew={false}
              onSave={(draft) => commitDraft(index, draft)}
              onCancel={() => setEditingIndex(null)}
              onDelete={() => removeBinding(index)}
              onDuplicate={() => {
                duplicateBinding(binding);
                setEditingIndex(null);
              }}
            />
          );
        }

        const partName = String(binding.part ?? "");
        const fieldName = String(binding.field ?? "");
        const exprText = String(binding.expr ?? "");
        const partType = partTypes.get(partName);
        const whenEntries = isObject(binding.when) ? Object.entries(binding.when as JsonObject) : [];
        const springBadge = formatSpringBadge(binding.spring);
        const check = validateBindingExpr(exprText, component, docPreview, fps);

        return (
          <div
            key={index}
            className="rule-card binding-card"
            title={typeof binding.doc === "string" ? binding.doc : "Click to edit reactive binding"}
            onClick={() => setEditingIndex(index)}
            onContextMenu={(event) =>
              openMenu(event, [
                { label: "Edit binding", run: () => setEditingIndex(index) },
                { label: `Select "${partName}" part`, disabled: !partType, run: () => select({ part: partName }) },
                { label: "Duplicate", run: () => duplicateBinding(binding) },
                { label: "Delete", danger: true, run: () => removeBinding(index) },
              ])
            }
          >
            <div className="rule-card-head">
              <span className="binding-target">
                <Icon name={partType ?? "node"} size={11} />
                <span className="binding-part">{partName}</span>
                <span className="binding-dot">.</span>
                <span className="binding-field">{fieldName}</span>
              </span>
              <span className="spacer" />
              <span className="rule-card-actions">
                {partType ? (
                  <button
                    type="button"
                    className="rule-mini-btn"
                    title={`Inspect "${partName}" part`}
                    onClick={(e) => {
                      e.stopPropagation();
                      select({ part: partName });
                    }}
                  >
                    <Icon name="target" size={10} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="rule-mini-btn"
                  title="Edit binding"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingIndex(index);
                  }}
                >
                  <Icon name="edit" size={10} />
                </button>
                <button
                  type="button"
                  className="clear"
                  title="Remove binding"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeBinding(index);
                  }}
                >
                  ×
                </button>
              </span>
            </div>

            <div className="binding-expr-row">
              <span className="binding-eq">=</span>
              <code className={`binding-expr${check.ok ? "" : " err"}`}>{exprText}</code>
              {check.ok && check.preview ? (
                <span className="binding-eval" title="Sample output across pointer 0 → 0.5 → 1">
                  {check.preview}
                </span>
              ) : null}
            </div>

            {whenEntries.length > 0 || springBadge || typeof binding.additive === "boolean" ? (
              <div className="rule-card-meta">
                {whenEntries.map(([k, v]) => (
                  <span key={`w-${k}`} className="meta-chip cond-chip">
                    {k}={String(v)}
                  </span>
                ))}
                {springBadge ? (
                  <span className="meta-chip spring-chip" title={`Spring: ${String(binding.spring)}`}>
                    <Icon name="curve" size={9} />
                    <span>{springBadge}</span>
                  </span>
                ) : null}
                {binding.additive === true ? <span className="meta-chip">+ add</span> : null}
                {binding.additive === false ? <span className="meta-chip">= replace</span> : null}
              </div>
            ) : null}
          </div>
        );
      })}

      {editingIndex === "new" ? (
        <BindingEditorForm
          key="new-binding"
          document={document}
          initial={makeBindingDraft(null, defaultPart, defaultField, motionTokens)}
          isNew
          onSave={(draft) => commitDraft("new", draft)}
          onCancel={() => setEditingIndex(null)}
        />
      ) : null}

      {bindings.length === 0 && editingIndex === null ? (
        <div className="note">Bind part fields to pointerX/pointerY, inputs, or props with optional spring smoothing.</div>
      ) : null}
    </Group>
  );
}

/* ============================================================================
   3. STATE MACHINE INSPECTOR GROUP
   ============================================================================ */

function MachineRuleEditorForm({
  component,
  states,
  initialWhen,
  initialState,
  isNew,
  index,
  total,
  onSave,
  onCancel,
  onMove,
  onDuplicate,
  onDelete,
}: {
  component: JsonObject;
  states: string[];
  initialWhen: ConditionEntry[];
  initialState: string;
  isNew: boolean;
  index?: number;
  total: number;
  onSave: (conditions: ConditionEntry[], state: string) => void;
  onCancel: () => void;
  onMove?: (delta: -1 | 1) => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
}): ReactElement {
  const condKeys = collectConditionKeys(component, "machine");
  const [conditions, setConditions] = useState<ConditionEntry[]>(initialWhen);
  const [targetState, setTargetState] = useState<string>(initialState);

  const canSave = Boolean(targetState);

  return (
    <div
      className="rule-editor"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSave) {
          e.preventDefault();
          e.stopPropagation();
          onSave(conditions, targetState);
        }
      }}
    >
      <div className="rule-field">
        <span className="rule-label">When (all match)</span>
        <ConditionListEditor
          entries={conditions}
          keySpecs={condKeys}
          onChange={setConditions}
          emptyLabel="otherwise — fallback rule when no earlier rule matches"
          quickChips={[
            { label: "pressed=true", key: "pressed", value: true },
            { label: "hovered=true", key: "hovered", value: true },
          ]}
        />
      </div>

      <div className="rule-field">
        <span className="rule-label">Then enter state</span>
        <div className="rule-inline-pair">
          <select
            className="prop-select"
            style={{ flex: 1 }}
            value={targetState}
            onChange={(e) => setTargetState(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {!states.includes(targetState) && targetState ? <option value={targetState}>{targetState}</option> : null}
            {states.map((st) => (
              <option key={st} value={st}>
                → {st}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="button quiet sm"
            title={`Jump to "${targetState}" state to inspect overrides`}
            onClick={() => select({ state: targetState })}
          >
            Inspect
          </button>
        </div>
      </div>

      <div className="rule-editor-foot">
        <button type="button" className="button sm" disabled={!canSave} onClick={() => onSave(conditions, targetState)}>
          {isNew ? "Add" : "Save"}
        </button>
        <button type="button" className="button quiet sm" onClick={onCancel}>
          Cancel
        </button>
        <span className="spacer" />
        {!isNew && onMove && index !== undefined ? (
          <>
            <button
              type="button"
              className="icon-button sm-icon"
              disabled={index <= 0}
              title="Move rule up (higher priority)"
              onClick={() => onMove(-1)}
            >
              <Icon name="chevronUp" size={11} />
            </button>
            <button
              type="button"
              className="icon-button sm-icon"
              disabled={index >= total - 1}
              title="Move rule down (lower priority)"
              onClick={() => onMove(1)}
            >
              <Icon name="chevronDown" size={11} />
            </button>
          </>
        ) : null}
        {!isNew && onDuplicate ? (
          <button type="button" className="icon-button sm-icon" title="Duplicate rule" onClick={onDuplicate}>
            <Icon name="copy" size={11} />
          </button>
        ) : null}
        {!isNew && onDelete && total > 1 ? (
          <button type="button" className="icon-button sm-icon danger-icon" title="Delete rule" onClick={onDelete}>
            <Icon name="trash" size={11} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function StateMachineGroup({ document }: { document: WorkspaceDocument }): ReactElement {
  const { previewProps, selection } = useStudio();
  const component = document.raw.component as JsonObject;
  const states = isObject(component.states) ? Object.keys(component.states) : [];
  const rules = Array.isArray(component.machine) ? (component.machine as JsonObject[]) : [];
  const docPreview = previewProps[document.name] ?? {};
  const activeRuleIndex = selection.state === null ? findActiveMachineRuleIndex(component, docPreview) : -1;
  const condKeys = collectConditionKeys(component, "machine");

  const [machineJson, setMachineJson] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | "new" | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  useEffect(() => {
    setEditingIndex(null);
    setMachineJson(null);
    setJsonError(null);
  }, [document.name]);

  const commitRules = (next: JsonObject[], nextEditing: number | "new" | null = null) => {
    void run("component.setMachine", { doc: document.name, rules: next as unknown as Json }).then((ok) => {
      if (ok) setEditingIndex(nextEditing);
    });
  };

  const moveRule = (fromIndex: number, toIndex: number, keepEditing = false) => {
    if (toIndex < 0 || toIndex >= rules.length || fromIndex === toIndex) return;
    const next = moveListItem(rules, fromIndex, toIndex);
    commitRules(next, keepEditing ? toIndex : editingIndex === fromIndex ? toIndex : editingIndex);
  };

  const duplicateRule = (index: number) => {
    const rule = rules[index];
    if (!rule) return;
    const copy = JSON.parse(JSON.stringify(rule)) as JsonObject;
    const next = [...rules];
    next.splice(index + 1, 0, copy);
    commitRules(next, index + 1);
  };

  const removeRule = (index: number) => {
    if (rules.length <= 1) return;
    const next = rules.filter((_, i) => i !== index);
    commitRules(next, editingIndex === index ? null : editingIndex);
  };

  const applyJson = () => {
    if (machineJson === null) return;
    try {
      const parsed = JSON.parse(machineJson) as Json;
      if (!Array.isArray(parsed)) {
        setJsonError("State machine must be a JSON array of rules");
        return;
      }
      setJsonError(null);
      void run("component.setMachine", { doc: document.name, rules: parsed }).then((ok) => {
        if (ok) setMachineJson(null);
      });
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON");
    }
  };

  const defaultNewConditions: ConditionEntry[] = condKeys[0]
    ? [{ key: condKeys[0].key, value: condKeys[0].defaultValue }]
    : [];

  const handleDragStart = (index: number) => (e: DragEvent<HTMLDivElement>) => {
    setDragFrom(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(index));
  };

  const handleDragOver = (index: number) => (e: DragEvent<HTMLDivElement>) => {
    if (dragFrom === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOver !== index) setDragOver(index);
  };

  const handleDrop = (index: number) => (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (dragFrom !== null && dragFrom !== index) {
      moveRule(dragFrom, index);
    }
    setDragFrom(null);
    setDragOver(null);
  };

  const handleDragEnd = () => {
    setDragFrom(null);
    setDragOver(null);
  };

  return (
    <Group
      title={`State Machine (${rules.length})`}
      headerActions={
        machineJson === null ? (
          <>
            <button
              type="button"
              onClick={() => setEditingIndex(editingIndex === "new" ? null : "new")}
              title="Add state machine rule"
            >
              + Rule
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingIndex(null);
                setJsonError(null);
                setMachineJson(JSON.stringify(component.machine, null, 2));
              }}
              title="Edit raw JSON"
            >
              JSON
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => { setMachineJson(null); setJsonError(null); }}>
              Cancel
            </button>
            <button type="button" onClick={applyJson}>
              Apply
            </button>
          </>
        )
      }
      collapsible
    >
      {machineJson === null ? (
        <>
          {rules.map((rule, index) => {
            if (editingIndex === index) {
              return (
                <MachineRuleEditorForm
                  key={`edit-${index}`}
                  component={component}
                  states={states}
                  initialWhen={conditionsFromWhen(rule.when)}
                  initialState={String(rule.state ?? states[0] ?? "")}
                  isNew={false}
                  index={index}
                  total={rules.length}
                  onSave={(conds, st) => {
                    const nextRule = buildMachineRule(conds, st);
                    const next = rules.map((r, i) => (i === index ? nextRule : r));
                    commitRules(next, null);
                  }}
                  onCancel={() => setEditingIndex(null)}
                  onMove={(delta) => moveRule(index, index + delta, true)}
                  onDuplicate={() => duplicateRule(index)}
                  onDelete={() => removeRule(index)}
                />
              );
            }

            const condEntries = isObject(rule.when) ? Object.entries(rule.when as JsonObject) : [];
            const stateName = String(rule.state ?? "");
            const isActive = index === activeRuleIndex;
            const isDropTarget = dragOver === index && dragFrom !== null && dragFrom !== index;
            const dropClass = isDropTarget ? (dragFrom < index ? " drop-after" : " drop-before") : "";

            return (
              <div
                key={index}
                draggable
                onDragStart={handleDragStart(index)}
                onDragOver={handleDragOver(index)}
                onDrop={handleDrop(index)}
                onDragEnd={handleDragEnd}
                className={`machine-rule interactive${isActive ? " active" : ""}${dragFrom === index ? " dragging" : ""}${dropClass}`}
                title="Click to edit rule · Drag to reorder priority"
                onClick={() => setEditingIndex(index)}
                onContextMenu={(event) =>
                  openMenu(event, [
                    { label: "Edit rule", run: () => setEditingIndex(index) },
                    { label: "Move up", disabled: index <= 0, run: () => moveRule(index, index - 1) },
                    { label: "Move down", disabled: index >= rules.length - 1, run: () => moveRule(index, index + 1) },
                    { label: "Move to top", disabled: index <= 0, run: () => moveRule(index, 0) },
                    { label: "Duplicate", run: () => duplicateRule(index) },
                    { label: `Inspect "${stateName}" state`, run: () => select({ state: stateName }) },
                    { label: "Delete", danger: true, disabled: rules.length <= 1, run: () => removeRule(index) },
                  ])
                }
              >
                {isActive ? <span className="rule-active-dot" title="Active rule in Live preview" /> : null}
                <span className={`machine-cond${condEntries.length === 0 ? " fallback" : ""}`}>
                  {condEntries.length > 0
                    ? condEntries.map(([key, value]) => `${key}=${String(value)}`).join(" · ")
                    : "otherwise"}
                </span>
                <span className="machine-arrow">→</span>
                <span className="machine-state">{stateName}</span>
                <span className="rule-hover-tools">
                  <button
                    type="button"
                    className="rule-mini-btn"
                    disabled={index <= 0}
                    title="Move up"
                    onClick={(e) => {
                      e.stopPropagation();
                      moveRule(index, index - 1);
                    }}
                  >
                    <Icon name="chevronUp" size={10} />
                  </button>
                  <button
                    type="button"
                    className="rule-mini-btn"
                    disabled={index >= rules.length - 1}
                    title="Move down"
                    onClick={(e) => {
                      e.stopPropagation();
                      moveRule(index, index + 1);
                    }}
                  >
                    <Icon name="chevronDown" size={10} />
                  </button>
                  {rules.length > 1 ? (
                    <button
                      type="button"
                      className="clear"
                      title="Remove rule"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeRule(index);
                      }}
                    >
                      ×
                    </button>
                  ) : null}
                </span>
              </div>
            );
          })}

          {editingIndex === "new" ? (
            <MachineRuleEditorForm
              key="new-rule"
              component={component}
              states={states}
              initialWhen={defaultNewConditions}
              initialState={states[0] ?? "idle"}
              isNew
              total={rules.length}
              onSave={(conds, st) => {
                const nextRule = buildMachineRule(conds, st);
                const next = insertMachineRule(rules, nextRule);
                commitRules(next, null);
              }}
              onCancel={() => setEditingIndex(null)}
            />
          ) : (
            <div className="rule-list-foot">
              <button type="button" className="chip" onClick={() => setEditingIndex("new")}>
                + Rule
              </button>
              <span className="note" style={{ margin: 0 }}>Click to edit · drag to reorder</span>
            </div>
          )}
        </>
      ) : (
        <div className="rule-json-box">
          <textarea
            className="code"
            value={machineJson}
            onChange={(event) => {
              setMachineJson(event.target.value);
              setJsonError(null);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                applyJson();
              } else if (e.key === "Escape") {
                setMachineJson(null);
                setJsonError(null);
              }
            }}
          />
          {jsonError ? <div className="rule-json-error">{jsonError}</div> : null}
        </div>
      )}
    </Group>
  );
}
