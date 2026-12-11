import type { RawComponent, RawPart } from "../../web/src/index.js";

/** What generated bindings say about a text prop the component shows or speaks (spec components §2.1). */
export const LOCALIZED_TEXT_NOTE = "Shown as is: pass text already localized for the reader.";

/** The text props a text part, a variant or the accessibility label reads with `"=name"`: copy people read or hear. */
export function displayedTextProps(component: RawComponent): Set<string> {
  const shown = new Set<string>();
  const read = (value: unknown) => {
    if (typeof value === "string" && value.startsWith("=")) shown.add(value.slice(1));
  };
  const visit = (parts: Record<string, RawPart> | undefined) => {
    for (const part of Object.values(parts ?? {})) {
      if (part.type === "text") read((part as { text?: unknown }).text);
      visit(part.children);
    }
  };
  visit(component.parts);
  const overrides = (entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return;
    for (const [key, value] of Object.entries(entry)) {
      if (key === "states") Object.values(value as Record<string, unknown>).forEach(overrides);
      else if (key.endsWith(".text")) read(value);
    }
  };
  for (const values of Object.values(component.variants ?? {})) Object.values(values).forEach(overrides);
  read(component.accessibility?.label);
  return shown;
}

/** Each prop's doc for generated bindings: the file's own, plus `LOCALIZED_TEXT_NOTE` on a text prop that is shown or spoken. */
export function propDocs(component: RawComponent): Map<string, string | undefined> {
  const shown = displayedTextProps(component);
  const docs = new Map<string, string | undefined>();
  for (const [name, prop] of Object.entries(component.props ?? {})) {
    const note = prop.type === "text" && shown.has(name) ? LOCALIZED_TEXT_NOTE : undefined;
    docs.set(name, [prop.doc, note].filter(Boolean).join(prop.doc && !/[.!?]$/.test(prop.doc) ? ". " : " ") || undefined);
  }
  return docs;
}
