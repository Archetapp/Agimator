import { useEffect, useMemo, useState, type ReactElement } from "react";
import { checkDocument, checkTheme } from "../../web/src/index.js";
import type { Json, JsonObject } from "../core/index.js";
import { Icon } from "./icons.js";
import { run, toast, update, updateTheme, useStudio } from "./store.js";

/**
 * Slide-over JSON Source Inspector & Editor (⌘E): lets a human inspect and edit
 * 100% of any document (or `brainblast.theme.json` when in Theme) with live validation and one-click Apply.
 */
export function SourceDrawer(): ReactElement | null {
  const { sourceOpen, area, selection, documents, themeRaw } = useStudio();
  const isTheme = area === "theme";
  const document = !isTheme && selection.doc ? documents[selection.doc] : undefined;
  const serialized = useMemo(
    () => (isTheme ? (themeRaw ? JSON.stringify(themeRaw, null, 2) : "") : document ? JSON.stringify(document.raw, null, 2) : ""),
    [isTheme, themeRaw, document?.raw],
  );
  const [text, setText] = useState(serialized);

  useEffect(() => {
    setText(serialized);
  }, [serialized, sourceOpen]);

  const validation = useMemo<{ ok: boolean; error?: string; parsed?: JsonObject }>(() => {
    if (isTheme) {
      if (!themeRaw) return { ok: false, error: "No theme loaded" };
      try {
        const parsed = JSON.parse(text) as unknown;
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          return { ok: false, error: "Theme root must be a JSON object" };
        }
        const { issues } = checkTheme(parsed);
        if (issues.length > 0) {
          return { ok: false, error: `${issues[0]!.path || "(theme)"}: ${issues[0]!.message}` };
        }
        return { ok: true, parsed: parsed as JsonObject };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" };
      }
    }

    if (!document) return { ok: false, error: "No document selected" };
    try {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return { ok: false, error: "Document root must be a JSON object" };
      }
      const obj = parsed as JsonObject;
      if (obj.name !== document.name) {
        return { ok: false, error: `Document name must stay "${document.name}"` };
      }
      const { issues } = checkDocument(obj);
      if (issues.length > 0) {
        return { ok: false, error: `${issues[0]!.path || "(root)"}: ${issues[0]!.message}` };
      }
      return { ok: true, parsed: obj };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" };
    }
  }, [text, isTheme, themeRaw, document]);

  if (!sourceOpen) return null;

  const dirty = text !== serialized;

  const apply = async () => {
    if (!validation.ok || !validation.parsed) return;
    if (isTheme) {
      const parsed = validation.parsed;
      const ok = await updateTheme((draft) => {
        for (const key of Object.keys(draft)) delete draft[key];
        Object.assign(draft, parsed);
      }, "Edit theme JSON");
      if (ok) toast("Updated theme");
      return;
    }

    if (!document) return;
    const ops: Array<{ op: "add" | "replace" | "remove"; path: string; value?: Json }> = [];
    const currentKeys = new Set(Object.keys(document.raw));
    const nextKeys = new Set(Object.keys(validation.parsed));
    for (const key of currentKeys) {
      if (!nextKeys.has(key)) ops.push({ op: "remove", path: `/${key}` });
    }
    for (const key of nextKeys) {
      if (key === "name") continue;
      const nextVal = validation.parsed[key]!;
      if (!currentKeys.has(key)) {
        ops.push({ op: "add", path: `/${key}`, value: nextVal });
      } else if (JSON.stringify(document.raw[key]) !== JSON.stringify(nextVal)) {
        ops.push({ op: "replace", path: `/${key}`, value: nextVal });
      }
    }
    if (ops.length === 0) return toast("No changes to apply");
    const outcome = await run("patch.apply", {
      doc: document.name,
      label: `Edit JSON (${document.name})`,
      patch: ops as unknown as Json,
    });
    if (outcome) toast(`Updated ${document.name}`);
  };

  const close = () => update({ sourceOpen: false });
  const title = isTheme ? "theme/brainblast.theme.json" : document ? `${document.name}.bba.json` : "JSON Source";

  return (
    <div
      className="source-scrim"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && validation.ok && dirty) {
          e.preventDefault();
          void apply();
        }
      }}
    >
      <div className="source-drawer">
        <div className="source-head">
          <span className="title-icon">
            <Icon name="code" size={14} />
          </span>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <b style={{ fontSize: 13 }}>{title}</b>
            <span className="note">Live-validated JSON source · changes apply as one undo step</span>
          </div>
          <span className="spacer" />
          <button
            className="button quiet sm"
            disabled={!serialized}
            onClick={() => {
              void navigator.clipboard.writeText(text);
              toast("Copied JSON to clipboard");
            }}
          >
            <Icon name="copy" size={12} /> Copy
          </button>
          <button className="icon-button" onClick={close} title="Close (Esc)">
            <Icon name="close" size={14} />
          </button>
        </div>

        {serialized ? (
          <textarea
            className="source-editor"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                close();
                return;
              }
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && validation.ok && dirty) {
                e.preventDefault();
                void apply();
                return;
              }
              if (!(e.metaKey || e.ctrlKey)) e.stopPropagation();
            }}
          />
        ) : (
          <div className="note" style={{ padding: 24 }}>
            Select a document to inspect its JSON source.
          </div>
        )}

        <div className="source-foot">
          <div className={`source-status ${validation.ok ? "ok" : "error"}`}>
            <Icon name={validation.ok ? "check" : "close"} size={13} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 340 }} title={validation.error}>
              {validation.ok ? (dirty ? "Valid · ready to apply" : "Valid · synced") : validation.error}
            </span>
          </div>
          <span className="spacer" />
          {dirty ? (
            <button className="button quiet sm" onClick={() => setText(serialized)}>
              Revert
            </button>
          ) : null}
          <button className="button sm" disabled={!validation.ok || !dirty} onClick={() => void apply()}>
            Apply Changes
          </button>
        </div>
      </div>
    </div>
  );
}
