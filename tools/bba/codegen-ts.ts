import type { Document } from "../../web/src/index.js";

/** How a generated TypeScript module reaches the runtime and its own document. */
export interface TypescriptModuleOptions {
  /**
   * For a module used outside this repo (`agimator codegen-file`): the file's text is embedded, so the module needs
   * no generated bundle, and the runtime comes from the published package (`runtimeImport`, default `agimator`).
   * Without it the module imports `../src/index.js` and reads the repo's `./bundle.js`.
   */
  standalone?: { runtimeImport?: string };
}

/** The module the generated code imports the runtime from. */
export function typescriptRuntimeImport(options: TypescriptModuleOptions = {}): string {
  return options.standalone ? (options.standalone.runtimeImport ?? "agimator") : "../src/index.js";
}

/**
 * The runtime names the document loader needs beyond the module's own, and the loader itself: `load()` reads the
 * repo bundle, or (standalone) parses the embedded file once and gives it the theme set with `set<Type>Theme`.
 */
export function typescriptDocumentLoader(
  name: string,
  type: string,
  sourceText: string,
  options: TypescriptModuleOptions = {},
): { imports: string[]; head: string[]; load: string[] } {
  if (!options.standalone) {
    return {
      imports: [],
      head: ['import { brainblastBundle } from "./bundle.js";'],
      load: ["function load(): Document {", `  return (loaded ??= brainblastBundle().documents[${JSON.stringify(name)}]!);`, "}"],
    };
  }
  return {
    imports: ["loadDocument", "type Theme"],
    head: [],
    load: [
      `/** \`${name}\`'s file, embedded so this module needs only the \`${options.standalone.runtimeImport ?? "agimator"}\` runtime. */`,
      `const SOURCE = ${JSON.stringify(sourceText)};`,
      "",
      "let parsed: Document | undefined;",
      "let theme: Theme | undefined;",
      "",
      `/** The theme \`${name}\`'s \`token:\` colors and text styles read, e.g. \`checkTheme(yourThemeJson).theme\`. Set it before first use; \`undefined\` clears it. */`,
      `export function set${type}Theme(next: Theme | undefined): void {`,
      "  theme = next;",
      "  loaded = undefined;",
      "}",
      "",
      "function load(): Document {",
      "  parsed ??= loadDocument(SOURCE);",
      "  return (loaded ??= theme ? { ...parsed, theme } : parsed);",
      "}",
    ],
  };
}

/** `import { a, b } from "x";` with `extra` names added after `names`. */
export function typescriptImport(names: string[], extra: string[], from: string): string {
  return `import { ${[...names, ...extra].join(", ")} } from "${from}";`;
}


function pascal(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function docComment(text: string | undefined, indent: string): string[] {
  if (!text) return [];
  return [`${indent}/** ${text.replace(/\*\//g, "* /").replace(/\s+/g, " ").trim()} */`];
}

function union(values: string[]): string {
  return values.length === 0 ? "never" : values.map((value) => JSON.stringify(value)).join(" | ");
}

/** The generated TypeScript for one animation file. */
export function typescriptSource(doc: Document, sourcePath: string, sourceText: string, options: TypescriptModuleOptions = {}): string {
  const type = pascal(doc.name);
  const params: Array<[string, number, string | undefined]> = Object.entries(doc.params).map(([name, param]) => [name, param.default, param.doc]);
  if (!("unit" in doc.params)) params.unshift(["unit", 1, "Screen points per design point"]);
  const hasScene = Object.keys(doc.nodes).length > 0;
  const sequences = Object.keys(doc.sequences);
  const emits = [...new Set(Object.values(doc.timelines).flatMap((timeline) => (timeline.cues ?? []).map((cue) => cue.emit)))];
  const loader = typescriptDocumentLoader(doc.name, type, sourceText, options);
  return [
    typescriptImport(["prepareTimeline", "WebAnimationsPlayer", "WebSequencePlayer", "type ColorResolver", "type Document", "type Timeline"], loader.imports, typescriptRuntimeImport(options)),
    ...loader.head,
    "",
    `/** The timelines in \`${sourcePath}\`. */`,
    `export type ${type}Timeline = ${union(Object.keys(doc.timelines))};`,
    "",
    `/** Every cue \`${sourcePath}\` emits. */`,
    `export type ${type}Cue = ${union(emits)};`,
    "",
    `/** Numbers the host can pass to \`${doc.name}\`. Unset ones use the file's defaults. */`,
    `export interface ${type}Params {`,
    ...params.flatMap(([name, value, paramDoc]) => [...docComment(`${paramDoc ? `${paramDoc}. ` : ""}Default ${value}.`, "  "), `  ${name}?: number;`]),
    "}",
    "",
    `/** The elements \`${doc.name}\`'s targets bind to. */`,
    `export interface ${type}Targets {`,
    ...Object.entries(doc.targets).flatMap(([name, target]) => [...docComment(target.doc, "  "), `  ${name}: Element;`]),
    "}",
    "",
    "let loaded: Document | undefined;",
    "",
    "function defined(params: object | undefined): Record<string, number> {",
    "  return Object.fromEntries(Object.entries(params ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === \"number\"));",
    "}",
    "",
    ...loader.load,
    "",
    "/**",
    ...(doc.doc ? [` * ${doc.doc.replace(/\*\//g, "* /")}`, " *"] : []),
    ` * Generated by \`bba codegen\` from \`${sourcePath}\`. Edit that file, not this one.`,
    " */",
    `export const ${doc.name} = {`,
    "  /** The parsed file. */",
    "  document: load,",
    "",
    `  /** A player for \`timeline\` on \`targets\`${hasScene ? ", drawing its scene into `options.scene`" : ""}. Register cues, then call \`play()\`. */`,
    `  player(timeline: ${type}Timeline, targets: ${type}Targets, options: { params?: ${type}Params; reduceMotion?: boolean; resolveColor?: ColorResolver${hasScene ? "; scene: Element" : ""} }${hasScene ? "" : " = {}"}) {`,
    `    return new WebAnimationsPlayer<${type}Cue>(load(), timeline, { ...targets }, {`,
    "      params: defined(options.params),",
    ...(hasScene ? ["      scene: options.scene,"] : []),
    "      ...(options.resolveColor ? { resolveColor: options.resolveColor } : {}),",
    "      ...(options.reduceMotion === undefined ? {} : { reduceMotion: options.reduceMotion }),",
    "    });",
    "  },",
    "",
    ...(sequences.length === 0
      ? []
      : [
          "  /** Plays `sequence`'s timelines in seeded random order until stopped. */",
          `  sequence(sequence: ${union(sequences)}, targets: ${type}Targets, options: { params?: ${type}Params; reduceMotion?: boolean; resolveColor?: ColorResolver${hasScene ? "; scene: Element" : ""} }${hasScene ? "" : " = {}"}) {`,
          "    return new WebSequencePlayer(load(), sequence, { ...targets }, {",
          "      params: defined(options.params),",
          ...(hasScene ? ["      scene: options.scene,"] : []),
          "      ...(options.resolveColor ? { resolveColor: options.resolveColor } : {}),",
          "      ...(options.reduceMotion === undefined ? {} : { reduceMotion: options.reduceMotion }),",
          "    });",
          "  },",
          "",
        ]),
    "  /** `timeline` resolved for `params`, for reading frames, cue times and values. */",
    `  prepared(timeline: ${type}Timeline, params: ${type}Params = {}): Timeline {`,
    "    return prepareTimeline(load(), timeline, { params: defined(params) });",
    "  },",
    "};",
    "",
  ].join("\n");
}

/** The generated TypeScript holding the bundle every module reads its document from. */
export function typescriptBundleSource(bundle: string, hasImages = false): string {
  return [
    'import { checkBundle, type Bundle } from "../src/index.js";',
    ...(hasImages ? ['import "./images.js";'] : []),
    "",
    `const SOURCE: unknown = ${bundle.trim()};`,
    "",
    "let loaded: Bundle | undefined;",
    "",
    "/** `dist/agimator.bundle.json`, the app's one animator file (theme, components, animations), as shipped in this package version. Generated by `agimator codegen`. */",
    "export function brainblastBundle(): Bundle {",
    "  return (loaded ??= checkBundle(SOURCE));",
    "}",
    "",
  ].join("\n");
}

/** `web/generated/images.ts`: every bundled image as a data URL, registered with the runtime on import. */
export function typescriptImagesSource(images: Map<string, Buffer>): string {
  return [
    'import { registerImages } from "../src/index.js";',
    "",
    "/** The bundled images (`images/`) as PNG data URLs, by name. Generated by `bba codegen`. */",
    "export const BUNDLED_IMAGES: Record<string, string> = {",
    ...[...images].map(([name, bytes]) => `  ${name}: "data:image/png;base64,${bytes.toString("base64")}",`),
    "};",
    "",
    "registerImages(BUNDLED_IMAGES);",
    "",
  ].join("\n");
}
