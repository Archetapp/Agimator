import assert from "node:assert/strict";
import { test } from "node:test";
import type { WorkspaceDocument } from "../../studio/core/index.js";
import type { Theme } from "../src/index.js";
import {
  cycleAnimFilter,
  findActiveLibraryIndex,
  getOutlineItems,
  getThemeColorNamespaces,
  getVisibleLibraryItems,
  getVisibleThemeItems,
  handleStudioKeyDown,
  stepContextTab,
  stepIndex,
  stepPrimaryList,
  stepSecondaryList,
} from "../../studio/app/keyboard.js";
import { current, select, setSidebarFocus, switchArea, update } from "../../studio/app/store.js";

function makeDocs(): Record<string, WorkspaceDocument> {
  return {
    depthButton: {
      name: "depthButton",
      kind: "component",
      raw: {
        name: "depthButton",
        component: {
          parts: {
            body: { type: "rect", children: { label: { type: "text", text: "Go" } } },
          },
          states: { idle: {}, hovered: {}, pressed: {} },
          timelines: {
            pop: { duration: 24, tracks: [] },
            shake: { duration: 18, tracks: [] },
          },
        },
      },
    },
    tabSelection: {
      name: "tabSelection",
      kind: "component",
      raw: {
        name: "tabSelection",
        component: {
          parts: { capsule: { type: "rect" } },
          states: { idle: {} },
          timelines: {
            slide: { duration: 22, tracks: [] },
          },
        },
      },
    },
    confettiBurst: {
      name: "confettiBurst",
      kind: "animation",
      raw: {
        name: "confettiBurst",
        timelines: {
          burst: { duration: 60, tracks: [] },
          settle: { duration: 30, tracks: [] },
        },
        nodes: { particles: { type: "emitter", count: 24 } },
      },
    },
    hardcoverBook: {
      name: "hardcoverBook",
      kind: "animation",
      raw: {
        name: "hardcoverBook",
        scene3d: {
          initialState: "closed",
          states: { closed: {}, opened: {} },
          nodes: [{ name: "cover", type: "box", children: [{ name: "spine", type: "box" }] }],
        },
        timelines: { open: { duration: 40, tracks: [] } },
      },
    },
  };
}

function makeTheme(): Theme {
  return {
    name: "test",
    appearances: ["light", "dark"],
    colors: {
      "brand.accent.blue": { light: "#2563eb", dark: "#60a5fa" },
      "brand.accent.green": { light: "#16a34a", dark: "#4ade80" },
      "surface.page": { light: "#ffffff", dark: "#0b0e14" },
    },
    fonts: {
      rounded: { ios: "rounded", android: "sans-serif", web: "system-ui" },
      mono: { ios: "monospaced", android: "monospace", web: "monospace" },
    },
    textStyles: {
      "type.body": { font: "rounded", size: 15, weight: 500, lineHeight: 20 },
      "type.title": { font: "rounded", size: 22, weight: 700, lineHeight: 28 },
    },
    radii: {
      "radius.sm": { value: 8 },
      "radius.lg": { value: 18 },
    },
  };
}

function fireKey(key: string, opts: Partial<KeyboardEvent> = {}): { prevented: boolean } {
  let prevented = false;
  const event = {
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    isComposing: false,
    target: null,
    preventDefault() {
      prevented = true;
    },
    ...opts,
  } as unknown as KeyboardEvent;
  handleStudioKeyDown(event);
  return { prevented };
}

test("stepIndex clamps or wraps cleanly", () => {
  assert.equal(stepIndex(-1, 5, 1, false), 0);
  assert.equal(stepIndex(-1, 5, -1, false), 4);
  assert.equal(stepIndex(0, 5, -1, false), 0);
  assert.equal(stepIndex(4, 5, 1, false), 4);
  assert.equal(stepIndex(0, 5, -1, true), 4);
  assert.equal(stepIndex(4, 5, 1, true), 0);
  assert.equal(stepIndex(0, 0, 1, true), -1);
});

test("Animations library navigation walks standalone 2D, 3D, and component timelines in visual order", () => {
  const docs = makeDocs();
  update({
    documents: docs,
    area: "animations",
    sidebarQuery: "",
    animFilter: "all",
    palette: { open: false, command: null, args: {} },
    sourceOpen: false,
    menu: null,
    shortcutsOpen: false,
  });

  const items = getVisibleLibraryItems(current());
  assert.deepEqual(
    items.map((i) => i.key),
    [
      "animation:confettiBurst",
      "animation:hardcoverBook",
      "component-timeline:depthButton.pop",
      "component-timeline:depthButton.shake",
      "component-timeline:tabSelection.slide",
    ],
  );

  select({ doc: "confettiBurst" });
  assert.equal(findActiveLibraryIndex(items, current().selection, docs), 0);

  // Step down through 2D -> 3D -> component timeline 1 -> component timeline 2 -> next component timeline
  assert.equal(stepPrimaryList(1), true);
  assert.equal(current().selection.doc, "hardcoverBook");

  assert.equal(stepPrimaryList(1), true);
  assert.equal(current().selection.doc, "depthButton");
  assert.equal(current().selection.timeline, "pop");

  assert.equal(stepPrimaryList(1), true);
  assert.equal(current().selection.doc, "depthButton");
  assert.equal(current().selection.timeline, "shake");

  assert.equal(stepPrimaryList(1), true);
  assert.equal(current().selection.doc, "tabSelection");
  assert.equal(current().selection.timeline, "slide");

  // Clamped at bottom
  assert.equal(stepPrimaryList(1), false);

  // Step back up with ArrowUp via handleStudioKeyDown
  assert.equal(fireKey("ArrowUp").prevented, true);
  assert.equal(current().selection.doc, "depthButton");
  assert.equal(current().selection.timeline, "shake");
});

test("Animations filter (`f`) and search query constrain keyboard list stepping", () => {
  const docs = makeDocs();
  update({ documents: docs, area: "animations", animFilter: "all", sidebarQuery: "" });

  cycleAnimFilter(1);
  assert.equal(current().animFilter, "standalone");
  assert.deepEqual(getVisibleLibraryItems(current()).map((i) => i.key), ["animation:confettiBurst"]);

  cycleAnimFilter(1);
  assert.equal(current().animFilter, "3d");
  assert.deepEqual(getVisibleLibraryItems(current()).map((i) => i.key), ["animation:hardcoverBook"]);

  cycleAnimFilter(1);
  assert.equal(current().animFilter, "component");
  assert.deepEqual(getVisibleLibraryItems(current()).map((i) => i.key), [
    "component-timeline:depthButton.pop",
    "component-timeline:depthButton.shake",
    "component-timeline:tabSelection.slide",
  ]);

  update({ sidebarQuery: "slide" });
  assert.deepEqual(getVisibleLibraryItems(current()).map((i) => i.key), [
    "component-timeline:tabSelection.slide",
  ]);
});

test("Components outline (Shift+Arrows), state cycling ([ / ]), and workspace keys (1 / 2 / 3)", () => {
  const docs = makeDocs();
  update({
    documents: docs,
    theme: makeTheme(),
    area: "components",
    sidebarQuery: "",
    animFilter: "all",
    componentBottomTab: "states",
  });
  select({ doc: "depthButton" });

  // Outline includes root + parts
  const outline = getOutlineItems(current());
  assert.deepEqual(
    outline.map((o) => (o.kind === "part" ? o.part : null)),
    [null, "body", "label"],
  );

  // Shift+ArrowDown walks layers
  assert.equal(stepSecondaryList(1), true);
  assert.equal(current().selection.part, "body");
  assert.equal(stepSecondaryList(1), true);
  assert.equal(current().selection.part, "label");

  // ] cycles component states: Live (null) -> idle -> hovered -> pressed -> null
  assert.equal(current().selection.state, null);
  assert.equal(stepContextTab(1), true);
  assert.equal(current().selection.state, "idle");
  assert.equal(stepContextTab(1), true);
  assert.equal(current().selection.state, "hovered");
  assert.equal(stepContextTab(-1), true);
  assert.equal(current().selection.state, "idle");

  // 1 / 2 / 3 workspace switching
  fireKey("2");
  assert.equal(current().area, "animations");
  // depthButton has timelines so switching to Animations keeps depthButton focused!
  assert.equal(current().selection.doc, "depthButton");

  fireKey("3");
  assert.equal(current().area, "theme");

  fireKey("1");
  assert.equal(current().area, "components");
  assert.equal(current().selection.doc, "depthButton");
});

test("Theme navigation walks tokens, namespaces, and sections cleanly", () => {
  const theme = makeTheme();
  update({
    documents: makeDocs(),
    theme,
    area: "theme",
    themeSection: "colors",
    themeNamespace: null,
    themeQuery: "",
    themeSelection: null,
  });

  assert.deepEqual(getThemeColorNamespaces(theme), [null, "brand.accent", "surface"]);
  assert.deepEqual(getVisibleThemeItems(theme, "colors", null, ""), [
    "brand.accent.blue",
    "brand.accent.green",
    "surface.page",
  ]);

  // j / ArrowDown steps through tokens
  fireKey("j");
  assert.equal(current().themeSelection, "brand.accent.blue");
  fireKey("ArrowDown");
  assert.equal(current().themeSelection, "brand.accent.green");

  // Shift+ArrowDown steps color namespaces
  fireKey("ArrowDown", { shiftKey: true });
  assert.equal(current().themeNamespace, "brand.accent");
  assert.equal(current().themeSelection, null);

  // ] steps Theme section from colors -> fonts
  fireKey("]");
  assert.equal(current().themeSection, "fonts");

  // ? toggles Shortcuts modal and Esc closes it
  fireKey("?");
  assert.equal(current().shortcutsOpen, true);
  fireKey("Escape");
  assert.equal(current().shortcutsOpen, false);

  // d toggles Light / Dark appearance
  const prevApp = current().appearance;
  fireKey("d");
  assert.notEqual(current().appearance, prevApp);
  switchArea("components");
});

test("ArrowUp / ArrowDown walks Layers when outline has focus (including from root)", () => {
  const docs = makeDocs();
  update({
    documents: docs,
    area: "components",
    sidebarQuery: "",
    sidebarFocus: "library",
    palette: { open: false, command: null, args: {} },
    sourceOpen: false,
    menu: null,
    shortcutsOpen: false,
  });
  select({ doc: "depthButton", part: null, state: null });
  assert.equal(current().selection.part, null);
  assert.equal(current().sidebarFocus, "library");

  // Focusing the Layers outline (e.g. clicking the root row) routes plain ArrowDown/ArrowUp to layers
  setSidebarFocus("outline");
  assert.equal(fireKey("ArrowDown").prevented, true);
  assert.equal(current().selection.doc, "depthButton");
  assert.equal(current().selection.part, "body");

  assert.equal(fireKey("ArrowDown").prevented, true);
  assert.equal(current().selection.doc, "depthButton");
  assert.equal(current().selection.part, "label");

  // Clamped at bottom of layers — does NOT jump to the next component in the library
  assert.equal(fireKey("ArrowDown").prevented, true);
  assert.equal(current().selection.doc, "depthButton");
  assert.equal(current().selection.part, "label");

  // ArrowUp / k walk back up to root
  assert.equal(fireKey("ArrowUp").prevented, true);
  assert.equal(current().selection.part, "body");
  assert.equal(fireKey("k").prevented, true);
  assert.equal(current().selection.part, null);

  // Clamped at root — stays on depthButton
  assert.equal(fireKey("ArrowUp").prevented, true);
  assert.equal(current().selection.doc, "depthButton");
  assert.equal(current().selection.part, null);

  // Escape from root in Layers steps focus back out to Library
  fireKey("Escape");
  assert.equal(current().sidebarFocus, "library");

  // Plain ArrowDown now walks the Components library again
  assert.equal(fireKey("ArrowDown").prevented, true);
  assert.equal(current().selection.doc, "tabSelection");
  assert.equal(current().selection.part, null);

  // Selecting a part (e.g. clicking on the canvas) focuses outline so arrows step layers
  select({ doc: "depthButton" });
  select({ part: "body" });
  assert.equal(current().sidebarFocus, "outline");
  assert.equal(fireKey("ArrowDown").prevented, true);
  assert.equal(current().selection.part, "label");

  // Escape first clears part -> root (keeping outline focus), second Escape -> library
  fireKey("Escape");
  assert.equal(current().selection.part, null);
  assert.equal(current().sidebarFocus, "outline");
  fireKey("Escape");
  assert.equal(current().sidebarFocus, "library");
});

test("ArrowUp / ArrowDown walks Animation outline when outline has focus", () => {
  const docs = makeDocs();
  update({
    documents: docs,
    area: "animations",
    animFilter: "all",
    sidebarQuery: "",
    sidebarFocus: "library",
    palette: { open: false, command: null, args: {} },
    sourceOpen: false,
    menu: null,
    shortcutsOpen: false,
  });
  select({ doc: "confettiBurst" });

  // Focus the Scene outline and step from timeline -> timeline -> scene node
  setSidebarFocus("outline");
  assert.equal(fireKey("ArrowDown").prevented, true);
  assert.equal(current().selection.doc, "confettiBurst");
  assert.equal(current().selection.timeline, "settle");

  assert.equal(fireKey("ArrowDown").prevented, true);
  assert.equal(current().selection.doc, "confettiBurst");
  assert.equal(current().selection.node, "particles");

  assert.equal(fireKey("ArrowUp").prevented, true);
  assert.equal(current().selection.node, null);
  assert.equal(current().selection.timeline, "settle");

  // Returning focus to Library walks documents again
  setSidebarFocus("library");
  assert.equal(fireKey("ArrowDown").prevented, true);
  assert.equal(current().selection.doc, "hardcoverBook");
});
