import { checkDocument, checkTheme, type Document, type RawProp, type Theme } from "../../web/src/index.js";
import { isObject, type Json, type JsonObject, type Workspace, type WorkspaceDocument } from "../../studio/core/index.js";
import { identifier as swiftIdent, typeName } from "./codegen-swift.js";
import { double as kotlinDouble, entryName as kotlinEntry, identifier as kotlinIdent } from "./codegen-kotlin.js";

function extractTokens(sourceText: string): string[] {
  const found = new Set<string>();
  for (const match of sourceText.matchAll(/"token:([A-Za-z0-9.]+)(?:[" ]|$)/g)) {
    if (match[1]) found.add(match[1]);
  }
  return [...found].sort();
}

function swiftCaseName(raw: string): string {
  const parts = raw.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const camel = parts.map((part, index) => (index === 0 ? part : part[0]!.toUpperCase() + part.slice(1))).join("");
  return swiftIdent(camel || raw);
}

function swiftCueCase(emit: string): string {
  return swiftIdent(
    emit
      .split(".")
      .map((part, index) => (index === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
      .join(""),
  );
}

function swiftPropLiteral(name: string, prop: RawProp): string {
  switch (prop.type) {
    case "text":
      return JSON.stringify(prop.default ?? name);
    case "number": {
      const value = Number(prop.default ?? 0);
      return Number.isInteger(value) ? value.toFixed(1) : String(value);
    }
    case "bool":
      return String(prop.default ?? false);
    case "enum":
      return `.${swiftIdent(String(prop.default ?? prop.values?.[0] ?? "default"))}`;
    case "list": {
      const items = Array.isArray(prop.default) ? prop.default : [];
      return `[${items.map((item) => `.${swiftIdent(String(item))}`).join(", ")}]`;
    }
  }
}

function tsPropLiteral(name: string, prop: RawProp): string {
  switch (prop.type) {
    case "text":
      return JSON.stringify(prop.default ?? name);
    case "number":
      return String(Number(prop.default ?? 0));
    case "bool":
      return String(Boolean(prop.default ?? false));
    case "enum":
      return JSON.stringify(prop.default ?? prop.values?.[0] ?? "");
    case "list":
      return JSON.stringify(Array.isArray(prop.default) ? prop.default : []);
  }
}

function kotlinPropLiteral(name: string, prop: RawProp): string {
  switch (prop.type) {
    case "text":
      return JSON.stringify(prop.default ?? name);
    case "number":
      return kotlinDouble(Number(prop.default ?? 0));
    case "bool":
      return String(Boolean(prop.default ?? false));
    case "enum":
      return `${typeName(name)}.${kotlinEntry(String(prop.default ?? prop.values?.[0] ?? "default"))}`;
    case "list": {
      const items = Array.isArray(prop.default) ? prop.default : [];
      return items.length === 0 ? "emptyList()" : `listOf(${items.map((item) => `${typeName(name)}.${kotlinEntry(String(item))}`).join(", ")})`;
    }
  }
}

function formatThemeSection(tokens: string[], theme: Theme | null): string[] {
  if (!theme || tokens.length === 0) return [];
  const colorLines: string[] = [];
  const textStyleLines: string[] = [];
  const radiusLines: string[] = [];
  const spacingLines: string[] = [];
  const shadowLines: string[] = [];
  const motionLines: string[] = [];
  const missingTokens: string[] = [];

  for (const token of tokens) {
    const color = theme.colors[token];
    if (color) {
      const entries = theme.appearances
        .filter((appearance) => typeof color[appearance] === "string")
        .map((appearance) => `${appearance}: \`${color[appearance]}\``)
        .join(", ");
      const rawDoc = (color as unknown as Record<string, unknown>).doc;
      const docNote = typeof rawDoc === "string" && rawDoc.trim() ? ` — ${rawDoc.trim()}` : "";
      colorLines.push(`- \`token:${token}\` — ${entries}${docNote}`);
      continue;
    }
    const style = theme.textStyles[token];
    if (style) {
      const font = theme.fonts[style.font];
      const fontDesc = font ? `${style.font} (iOS: \`${font.ios}\`, Android: \`${font.android}\`, Web: \`${font.web}\`)` : style.font;
      const extras = [
        `${style.size}pt`,
        `weight ${style.weight}`,
        `lineHeight ${style.lineHeight}pt`,
        style.tracking ? `tracking ${style.tracking}` : "",
        style.scalesWith ? `scalesWith \`${style.scalesWith}\`` : "",
      ]
        .filter(Boolean)
        .join(", ");
      textStyleLines.push(`- \`token:${token}\` — ${fontDesc}; ${extras}`);
      continue;
    }
    const radius = theme.radii?.[token];
    if (radius) {
      radiusLines.push(`- \`token:${token}\` — ${radius.value}pt${radius.doc ? ` — ${radius.doc}` : ""}`);
      continue;
    }
    const space = theme.spacing?.[token];
    if (space) {
      spacingLines.push(`- \`token:${token}\` — ${space.value}pt${space.doc ? ` — ${space.doc}` : ""}`);
      continue;
    }
    const shadow = theme.shadows?.[token];
    if (shadow) {
      shadowLines.push(`- \`token:${token}\` — color \`${shadow.color}\`, opacity ${shadow.opacity}, radius ${shadow.radius}, offset (${shadow.offsetX}, ${shadow.offsetY})${shadow.doc ? ` — ${shadow.doc}` : ""}`);
      continue;
    }
    const motion = theme.motion?.[token];
    if (motion) {
      motionLines.push(`- \`token:${token}\` — ${motion.duration}s, \`${motion.easing}\`${motion.doc ? ` — ${motion.doc}` : ""}`);
      continue;
    }
    missingTokens.push(token);
  }

  if (
    colorLines.length === 0 &&
    textStyleLines.length === 0 &&
    radiusLines.length === 0 &&
    spacingLines.length === 0 &&
    shadowLines.length === 0 &&
    motionLines.length === 0 &&
    missingTokens.length === 0
  ) {
    return [];
  }

  const lines = ["## Resolved Theme Tokens", ""];
  if (colorLines.length > 0) lines.push("### Colors", ...colorLines, "");
  if (textStyleLines.length > 0) lines.push("### Text Styles", ...textStyleLines, "");
  if (radiusLines.length > 0) lines.push("### Corner Radii", ...radiusLines, "");
  if (spacingLines.length > 0) lines.push("### Spacing", ...spacingLines, "");
  if (shadowLines.length > 0) lines.push("### Shadows", ...shadowLines, "");
  if (motionLines.length > 0) lines.push("### Motion", ...motionLines, "");
  if (missingTokens.length > 0) {
    lines.push("### Unresolved Tokens", ...missingTokens.map((t) => `- \`token:${t}\` (not defined in current workspace theme)`), "");
  }
  return lines;
}

function formatComponentUsage(doc: Document): string[] {
  const component = doc.component!;
  const type = typeName(doc.name);
  const props = Object.entries(component.props ?? {});
  const sampleProps = props.slice(0, 3);
  const events = Object.keys(component.events ?? {});
  const firstEvent = events[0];
  const timelines = Object.keys(component.timelines ?? {});
  const firstTimeline = timelines[0];

  const swiftArgs = sampleProps.map(([k, p]) => `${swiftIdent(k)}: ${swiftPropLiteral(k, p)}`).join(", ");
  const tsArgs = sampleProps.map(([k, p]) => `${k}: ${tsPropLiteral(k, p)}`).join(", ");
  const kotlinArgs = sampleProps.map(([k, p]) => `${kotlinIdent(k)} = ${kotlinPropLiteral(k, p)}`).join(", ");

  const swiftSnippet = [
    "import Agimator",
    "",
    `let view = try ${type}.makeView(${swiftArgs ? `.init(${swiftArgs})` : ""})`,
    ...(firstEvent ? [`view.on(${type}.Event.${swiftIdent(firstEvent)}.rawValue) { /* handle ${firstEvent} */ }`] : []),
    ...(firstTimeline ? [`view.play(${type}.Timeline.${swiftIdent(firstTimeline)}.rawValue)`] : []),
  ];

  const tsSnippet = [
    `import { ${doc.name} } from "@brainblast/animator";`,
    "",
    `const view = ${doc.name}.create({ ${tsArgs} });`,
    ...(firstEvent ? [`view.on(${JSON.stringify(firstEvent)}, () => { /* handle ${firstEvent} */ });`] : []),
    "view.mount(container);",
    ...(firstTimeline ? [`view.play(${JSON.stringify(firstTimeline)});`] : []),
  ];

  const kotlinSnippet = [
    ...(firstTimeline ? ["val timelines = rememberComponentTimelineController()"] : []),
    `${type}.Content(`,
    `    props = ${type}.Props(${kotlinArgs}),`,
    ...(firstTimeline ? ["    timelines = timelines,"] : []),
    ...(firstEvent ? [`    onEvent = { event -> if (event == ${type}.EventName.${kotlinEntry(firstEvent)}) { /* handle ${firstEvent} */ } },`] : []),
    ")",
    ...(firstTimeline ? [`// Trigger timeline: timelines.play(${type}.TimelineName.${kotlinEntry(firstTimeline)}.id)`] : []),
  ];

  return [
    "## Platform Usage",
    "",
    "### Swift (iOS)",
    "```swift",
    ...swiftSnippet,
    "```",
    "",
    "### Web (TypeScript)",
    "```ts",
    ...tsSnippet,
    "```",
    "",
    "### Android (Kotlin / Compose)",
    "```kotlin",
    ...kotlinSnippet,
    "```",
    "",
  ];
}

function formatScene3DUsage(doc: Document): string[] {
  const scene = doc.scene3d!;
  const type = typeName(doc.name);
  const states = Object.keys(scene.states ?? {});
  const actions = Object.keys(scene.actions ?? {});
  const params = Object.entries(doc.params);
  const firstState = states[0];
  const secondState = states[1] ?? states[0];
  const firstAction = actions[0];
  const hasFlight = scene.flight !== undefined;

  const swiftParamArgs = params
    .slice(0, 4)
    .map(([k, p]) => `${swiftIdent(k)}: ${Number.isInteger(p.default) ? p.default.toFixed(1) : p.default}`)
    .join(", ");
  const tsParamArgs = params
    .slice(0, 4)
    .map(([k, p]) => `${k}: ${p.default}`)
    .join(", ");
  const kotlinParamArgs = params
    .slice(0, 4)
    .map(([k, p]) => `${kotlinIdent(k)} = ${kotlinDouble(p.default)}`)
    .join(", ");

  const swiftSnippet = [
    "import Agimator",
    "",
    `let doc = try ${type}.bundled.get()`,
    `let controller = try ${type}.makeController(document: doc${swiftParamArgs ? `, params: .init(${swiftParamArgs})` : ""})`,
    ...(secondState ? [`controller.transition(to: .${swiftCaseName(secondState)})`] : []),
    ...(firstAction ? [`controller.runAction(.${swiftCaseName(firstAction)})`] : []),
    ...(hasFlight ? [`// For hero flight transitions, use ${type}.makeFlightController(document: doc)`] : []),
  ];

  const tsSnippet = [
    `import { ${doc.name}Scene3D } from "@brainblast/animator";`,
    "",
    `const controller = ${doc.name}Scene3D.create(document, canvas${tsParamArgs ? `, { params: { ${tsParamArgs} } }` : ""});`,
    ...(firstState ? [`controller.snap(${JSON.stringify(firstState)});`] : []),
    ...(secondState && secondState !== firstState ? [`controller.transition(${JSON.stringify(secondState)});`] : []),
    ...(firstAction ? [`controller.runAction(${JSON.stringify(firstAction)});`] : []),
  ];

  const kotlinSnippet = [
    `val params = ${type}.Params(${kotlinParamArgs})`,
    ...(firstState ? [`val initialState = ${type}.state(${type}.StateName.${kotlinEntry(firstState)})`] : []),
    ...(firstAction ? [`val action = ${type}.action(${type}.ActionName.${kotlinEntry(firstAction)})`] : []),
  ];

  return [
    "## Platform Usage",
    "",
    "### Swift (iOS / macOS)",
    "```swift",
    ...swiftSnippet,
    "```",
    "",
    "### Web (TypeScript)",
    "```ts",
    ...tsSnippet,
    "```",
    "",
    "### Android (Kotlin)",
    "```kotlin",
    ...kotlinSnippet,
    "```",
    "",
  ];
}

function formatAnimationUsage(doc: Document): string[] {
  const type = typeName(doc.name);
  const timelines = Object.keys(doc.timelines);
  const firstTimeline = timelines[0] ?? "main";
  const targets = Object.keys(doc.targets);
  const hasScene = Object.keys(doc.nodes).length > 0;
  const params = Object.entries(doc.params);
  const emits = [...new Set(Object.values(doc.timelines).flatMap((tl) => (tl.cues ?? []).map((cue) => cue.emit)))];
  const firstCue = emits[0];

  const swiftParamArgs = params
    .slice(0, 4)
    .map(([k, p]) => `${swiftIdent(k)}: ${Number.isInteger(p.default) ? p.default.toFixed(1) : p.default}`)
    .join(", ");
  const swiftLayerArgs = targets.map((t) => `${swiftIdent(t)}: ${t}Layer`).join(", ");

  const swiftCallArgs: string[] = [`.${swiftIdent(firstTimeline)}`];
  if (targets.length > 0) swiftCallArgs.push(`layers: .init(${swiftLayerArgs})`);
  if (hasScene) swiftCallArgs.push("scene: sceneLayer");
  if (swiftParamArgs) swiftCallArgs.push(`params: .init(${swiftParamArgs})`);

  const swiftSnippet = [
    "import Agimator",
    "",
    `let player = try ${type}.player(${swiftCallArgs.join(", ")})`,
    ...(firstCue ? [`player.on(${type}.Cue.${swiftCueCase(firstCue)}) { _ in /* handle ${firstCue} */ }`] : []),
    "player.play()",
  ];

  const tsTargetsObj = targets.length > 0 ? `{ ${targets.join(", ")} }` : "{}";
  const tsOptionsParts: string[] = [];
  if (hasScene) tsOptionsParts.push("scene: containerEl");
  if (params.length > 0) {
    const pStr = params
      .slice(0, 4)
      .map(([k, p]) => `${k}: ${p.default}`)
      .join(", ");
    tsOptionsParts.push(`params: { ${pStr} }`);
  }
  const tsOptions = tsOptionsParts.length > 0 ? `, { ${tsOptionsParts.join(", ")} }` : "";

  const tsSnippet = [
    `import { ${doc.name} } from "@brainblast/animator";`,
    "",
    `const player = ${doc.name}.player(${JSON.stringify(firstTimeline)}, ${tsTargetsObj}${tsOptions});`,
    ...(firstCue ? [`player.on(${JSON.stringify(firstCue)}, () => { /* handle ${firstCue} */ });`] : []),
    "player.play();",
  ];

  const kotlinParams = params
    .slice(0, 4)
    .map(([k, p]) => `${kotlinIdent(k)} = ${kotlinDouble(p.default)}`)
    .join(", ");
  const kotlinSnippet = [
    `val player = ${type}.rememberPlayer(`,
    `    ${type}.TimelineName.${kotlinEntry(firstTimeline)},`,
    ...(kotlinParams ? [`    ${type}.Params(${kotlinParams}),`] : []),
    ")",
    "LaunchedEffect(player) {",
    ...(firstCue ? [`    player.on(${type}.CueName.${kotlinEntry(firstCue)}) { /* handle ${firstCue} */ }`] : []),
    "    player.play()",
    "}",
    ...(hasScene ? ["AnimatorScene(player)"] : []),
    ...targets.slice(0, 2).map((t) => `// Attach Modifier.animatorTarget(player, ${type}.TargetName.${kotlinEntry(t)})`),
  ];

  return [
    "## Platform Usage",
    "",
    "### Swift (iOS)",
    "```swift",
    ...swiftSnippet,
    "```",
    "",
    "### Web (TypeScript)",
    "```ts",
    ...tsSnippet,
    "```",
    "",
    "### Android (Kotlin / Compose)",
    "```kotlin",
    ...kotlinSnippet,
    "```",
    "",
  ];
}

function showJson(value: Json | undefined): string {
  return typeof value === "string" ? (value === "" ? '""' : value) : JSON.stringify(value);
}

function compactPartTree(parts: Json | undefined, depth: number, lines: string[]): void {
  if (!isObject(parts)) return;
  for (const [name, part] of Object.entries(parts)) {
    if (!isObject(part)) continue;
    const doc = typeof part.doc === "string" && part.doc.trim() ? ` — ${part.doc.trim()}` : "";
    lines.push(`${"  ".repeat(depth)}- \`${name}\` (${String(part.type)})${doc}`);
    compactPartTree(part.children, depth + 1, lines);
  }
}

function compactScene3DTree(nodes: Json | undefined, depth: number, lines: string[]): void {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!isObject(node)) continue;
    const mat = typeof node.material === "string" ? `, material \`${node.material}\`` : "";
    lines.push(`${"  ".repeat(depth)}- \`${String(node.name)}\` (${String(node.type)}${mat})`);
    compactScene3DTree(node.children, depth + 1, lines);
  }
}

function formatContractSummary(document: WorkspaceDocument): string[] {
  const raw = document.raw;
  const lines: string[] = ["## Interface & Overview", ""];

  if (document.kind === "component" && isObject(raw.component)) {
    const comp = raw.component;
    lines.push(`- **Size:** width \`${showJson(comp.width ?? "hug")}\`, height \`${showJson(comp.height ?? "hug")}\``);
    const states = isObject(comp.states) ? Object.keys(comp.states) : [];
    if (states.length > 0) lines.push(`- **States:** ${states.map((s) => `\`${s}\``).join(", ")}`);
    const events = isObject(comp.events) ? Object.keys(comp.events) : [];
    if (events.length > 0) lines.push(`- **Events:** ${events.map((e) => `\`${e}\``).join(", ")}`);
    lines.push("");

    const props = isObject(comp.props) ? Object.entries(comp.props) : [];
    if (props.length > 0) {
      lines.push("### Props");
      for (const [name, prop] of props) {
        if (!isObject(prop)) continue;
        const enumVals = Array.isArray(prop.values) ? ` (${(prop.values as string[]).map((v) => `\`${v}\``).join(" | ")})` : "";
        const def = prop.default !== undefined ? `, default \`${showJson(prop.default)}\`` : "";
        const doc = typeof prop.doc === "string" && prop.doc.trim() ? ` — ${prop.doc.trim()}` : "";
        lines.push(`- \`${name}\`: ${String(prop.type)}${enumVals}${def}${doc}`);
      }
      lines.push("");
    }

    const transitions = Array.isArray(comp.transitions) ? comp.transitions : [];
    if (transitions.length > 0) {
      lines.push("### Transitions");
      for (const entry of transitions) {
        if (!isObject(entry)) continue;
        lines.push(`- \`${String(entry.from ?? "any")}\` → \`${String(entry.to ?? "any")}\`: \`${showJson(entry.duration)}\` frames, \`${String(entry.easing ?? "linear")}\``);
      }
      lines.push("");
    }

    const timelines = isObject(comp.timelines) ? Object.entries(comp.timelines) : [];
    if (timelines.length > 0) {
      lines.push("### Timelines");
      for (const [name, tl] of timelines) {
        if (!isObject(tl)) continue;
        const tracks = Array.isArray(tl.tracks) ? tl.tracks.filter(isObject) : [];
        const cues = Array.isArray(tl.cues) ? tl.cues.filter(isObject) : [];
        const params = isObject(tl.params)
          ? Object.entries(tl.params)
              .map(([k, v]) => `\`${k}=${showJson(isObject(v) ? v.default : v)}\``)
              .join(", ")
          : "";
        const fields = [...new Set(tracks.map((t) => `${String(t.part)}.${String(t.field)}`))];
        const cueList = cues.map((c) => `\`${String(c.emit)}\`@${showJson(c.at)}`).join(", ");
        const meta = [
          `\`${showJson(tl.duration)}\` frames`,
          params ? `params ${params}` : "",
          `${tracks.length} track${tracks.length === 1 ? "" : "s"}${fields.length > 0 ? ` (${fields.slice(0, 6).join(", ")}${fields.length > 6 ? `, +${fields.length - 6} more` : ""})` : ""}`,
          cueList ? `cues: ${cueList}` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        const doc = typeof tl.doc === "string" && tl.doc.trim() ? ` — ${tl.doc.trim()}` : "";
        lines.push(`- \`${name}\`: ${meta}${doc}`);
      }
      lines.push("");
    }

    if (isObject(comp.parts)) {
      lines.push("### Parts Tree");
      compactPartTree(comp.parts, 0, lines);
      lines.push("");
    }
    return lines;
  }

  if (isObject(raw.params)) {
    lines.push("### Params");
    for (const [name, param] of Object.entries(raw.params)) {
      const def = isObject(param) ? param.default : param;
      const doc = isObject(param) && typeof param.doc === "string" && param.doc.trim() ? ` — ${param.doc.trim()}` : "";
      lines.push(`- \`${name}\` = \`${showJson(def)}\`${doc}`);
    }
    lines.push("");
  }

  if (isObject(raw.targets) && Object.keys(raw.targets).length > 0) {
    lines.push("### Host Targets");
    for (const [name, target] of Object.entries(raw.targets)) {
      const doc = isObject(target) && typeof target.doc === "string" && target.doc.trim() ? ` — ${target.doc.trim()}` : "";
      lines.push(`- \`${name}\`${doc}`);
    }
    lines.push("");
  }

  if (isObject(raw.nodes) && Object.keys(raw.nodes).length > 0) {
    lines.push("### Scene Nodes (requires a `scene` container)");
    for (const [name, node] of Object.entries(raw.nodes)) {
      if (!isObject(node)) continue;
      const count = node.count !== undefined ? `, count ${showJson(node.count)}` : "";
      const doc = typeof node.doc === "string" && node.doc.trim() ? ` — ${node.doc.trim()}` : "";
      lines.push(`- \`${name}\` (${String(node.type)}${count})${doc}`);
    }
    lines.push("");
  }

  if (isObject(raw.scene3d)) {
    const scene = raw.scene3d;
    const states = isObject(scene.states) ? Object.keys(scene.states) : [];
    const actions = isObject(scene.actions) ? Object.keys(scene.actions) : [];
    if (states.length > 0) {
      const initial = typeof scene.initialState === "string" ? ` (initial: \`${scene.initialState}\`)` : "";
      lines.push(`- **3D States:** ${states.map((s) => `\`${s}\``).join(", ")}${initial}`);
    }
    if (actions.length > 0) {
      lines.push(`- **3D Actions:** ${actions.map((a) => `\`${a}\``).join(", ")}`);
    }
    if (isObject(scene.flight)) lines.push("- **Hero Flight:** enabled (`scene3d.flight`)");
    if (Array.isArray(scene.nodes) && scene.nodes.length > 0) {
      lines.push("", "### 3D Nodes");
      compactScene3DTree(scene.nodes, 0, lines);
    }
    lines.push("");
  }

  const timelines = isObject(raw.timelines) ? Object.entries(raw.timelines) : [];
  if (timelines.length > 0) {
    lines.push("### Timelines");
    for (const [name, tl] of timelines) {
      if (!isObject(tl)) continue;
      const tracks = Array.isArray(tl.tracks) ? tl.tracks.filter(isObject) : [];
      const cues = Array.isArray(tl.cues) ? tl.cues.filter(isObject) : [];
      const cueList = cues.map((c) => `\`${String(c.emit)}\`@${showJson(c.at)}`).join(", ");
      const meta = [
        `\`${showJson(tl.duration)}\` frames`,
        tracks.length > 0 ? `${tracks.length} track${tracks.length === 1 ? "" : "s"}` : "",
        cueList ? `cues: ${cueList}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const doc = typeof tl.doc === "string" && tl.doc.trim() ? ` — ${tl.doc.trim()}` : "";
      lines.push(`- \`${name}\`: ${meta}${doc}`);
    }
    lines.push("");
  }

  if (isObject(raw.sequences) && Object.keys(raw.sequences).length > 0) {
    lines.push(`- **Sequences:** ${Object.keys(raw.sequences).map((s) => `\`${s}\``).join(", ")}`, "");
  }

  return lines;
}

/**
 * Builds a self-contained Markdown handoff prompt for an AI coding agent
 * describing one Agimator document: contract, resolved theme tokens,
 * platform integration snippets (Swift / Web / Android), and canonical `.agim` JSON.
 */
export function agentBriefForDocument(
  document: WorkspaceDocument,
  options: { sourceText: string; sourcePath: string; theme: JsonObject | null },
): string {
  const checkedDoc = checkDocument(document.raw).doc;
  const checkedTheme = options.theme ? (checkTheme(options.theme).theme ?? null) : null;
  const isScene3D = isObject(document.raw.scene3d);
  const kindLabel = isScene3D ? "3D Scene (scene3d)" : document.kind === "component" ? "Interactive Component" : "2D Animation";
  const fps = Number(document.raw.fps ?? 60);
  const reduceMotion = typeof document.raw.reduceMotion === "string" ? document.raw.reduceMotion : null;

  const lines: string[] = [
    `# Agimator Agent Handoff: \`${document.name}\``,
    "",
    `- **Kind:** ${kindLabel}`,
    `- **Canonical file:** \`${options.sourcePath}\``,
    `- **FPS:** ${fps}${reduceMotion ? ` · **Reduce Motion:** \`${reduceMotion}\`` : ""}`,
  ];
  if (typeof document.raw.doc === "string" && document.raw.doc.trim()) {
    lines.push(`- **Description:** ${document.raw.doc.trim()}`);
  }
  lines.push("");

  // Compact, scannable contract summary (avoids duplicating raw keyframe tables already in the JSON below)
  lines.push(...formatContractSummary(document));

  // Only the theme tokens referenced by this document
  const referencedTokens = extractTokens(options.sourceText);
  lines.push(...formatThemeSection(referencedTokens, checkedTheme));

  // Platform usage snippets tailored to this exact document
  if (checkedDoc) {
    if (checkedDoc.scene3d) lines.push(...formatScene3DUsage(checkedDoc));
    else if (checkedDoc.component) lines.push(...formatComponentUsage(checkedDoc));
    else lines.push(...formatAnimationUsage(checkedDoc));
  }

  // Canonical .agim JSON source
  lines.push(
    "## Canonical `.agim` Source",
    "",
    "```json",
    options.sourceText.trim(),
    "```",
    "",
    "## Agent Notes",
    `- To add or update this document in an Agimator repo, save the JSON above to \`${options.sourcePath}\` and run \`npm run agimator -- validate && npm run agimator -- codegen && npm run agimator -- build\`.`,
    "- If connected to Agimator Studio via MCP (`npm run agimator -- mcp`), prefer Studio commands (`describe`, `run_command`, `render_frame`) so changes stay validated and visible live.",
    "- If implementing without the Agimator runtime, match the specification, timing, resolved Light/Dark tokens, and JSON source above.",
    "",
  );

  return lines.join("\n");
}

/**
 * Builds a workspace-wide Markdown handoff for an AI coding agent when no single document is selected
 * (e.g., from the Theme studio or full workspace overview).
 */
export function agentBriefForWorkspace(workspace: Workspace, options?: { version?: string }): string {
  const docs = workspace.names().map((name) => workspace.get(name)!);
  const components = docs.filter((d) => d.kind === "component");
  const scenes3d = docs.filter((d) => d.kind === "animation" && isObject(d.raw.scene3d));
  const animations = docs.filter((d) => d.kind === "animation" && !isObject(d.raw.scene3d));
  const checkedTheme = workspace.theme ? (checkTheme(workspace.theme).theme ?? null) : null;

  const lines: string[] = [
    "# Agimator Workspace Agent Handoff",
    "",
    `- **Documents:** ${docs.length} total (${components.length} components, ${animations.length} 2D animations, ${scenes3d.length} 3D scenes)${options?.version ? ` · **Version:** ${options.version}` : ""}`,
    "",
  ];

  const addList = (heading: string, list: WorkspaceDocument[]) => {
    if (list.length === 0) return;
    lines.push(`## ${heading}`, "");
    for (const doc of list) {
      const summary = typeof doc.raw.doc === "string" && doc.raw.doc.trim() ? ` — ${doc.raw.doc.trim().split("\n")[0]}` : "";
      lines.push(`- \`${doc.name}\`${summary}`);
    }
    lines.push("");
  };

  addList("Components", components);
  addList("2D Animations", animations);
  addList("3D Scenes", scenes3d);

  if (checkedTheme && workspace.theme) {
    lines.push(
      "## Theme Tokens",
      "",
      `- **Name:** \`${checkedTheme.name}\``,
      `- **Appearances:** ${checkedTheme.appearances.join(", ")}`,
      `- **Colors:** ${Object.keys(checkedTheme.colors).length} · **Text Styles:** ${Object.keys(checkedTheme.textStyles).length} · **Fonts:** ${Object.keys(checkedTheme.fonts).length}`,
      "",
      "```json",
      JSON.stringify(workspace.theme, null, 2),
      "```",
      "",
    );
  }

  lines.push(
    "## Agent Notes",
    "- Use `npm run agimator -- mcp` to inspect, edit, and render documents live via MCP.",
    "- Run `npm run agimator -- validate && npm run agimator -- codegen && npm run agimator -- build` after editing `.agim` / `.bba.json` or theme files.",
    "",
  );

  return lines.join("\n");
}
