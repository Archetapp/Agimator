import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import { CHROME } from "../../tools/bba/render-frame.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const source = (name: string) => readFileSync(join(ROOT, "components", `${name}.bba.json`), "utf8");
const themeJson = () => JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8"));

/** Mounts real DomComponents in headless Chrome and reports what the page shows. */
async function inBrowser<T>(script: string, after?: (page: import("puppeteer-core").Page, value: T) => Promise<T>): Promise<T> {
  const bundle = await build({ entryPoints: [join(ROOT, "web/src/index.ts")], bundle: true, write: false, format: "iife", globalName: "BBA", platform: "browser", logLevel: "silent" });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--hide-scrollbars", "--disable-gpu"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 800, height: 600 });
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"></body></html>');
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    await page.evaluate(`window.SOURCES = ${JSON.stringify({ depthButton: source("depthButton"), widgetCard: source("widgetCard"), chatBubble: source("chatBubble") })}; window.THEME = ${JSON.stringify(themeJson())};`);
    const value = (await page.evaluate(script)) as T;
    return after ? await after(page, value) : value;
  } finally {
    await browser.close();
  }
}

const SETUP = `
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const style = () => ({ fontFamily: "system-ui, sans-serif", fontSize: 15, fontWeight: 600, lineHeight: 18 });
  const chip = (title) => new BBA.DomComponent(BBA.loadDocument(SOURCES.depthButton), { props: { size: "chip", title }, theme: THEME, resolveTextStyle: style, resolveColor: () => [0.5, 0.5, 0.5, 1], reduceMotion: true });
  const label = (component) => component.partElement("label");
  const fits = (component) => {
    const element = label(component);
    const probe = document.createElement("span");
    Object.assign(probe.style, { font: getComputedStyle(element).font, whiteSpace: "pre", position: "absolute", visibility: "hidden" });
    probe.textContent = element.textContent;
    document.body.append(probe);
    const natural = probe.getBoundingClientRect().width;
    probe.remove();
    return natural <= element.getBoundingClientRect().width + 0.5;
  };
  const reference = (title) => { const box = document.createElement("div"); box.style.width = "700px"; document.body.append(box); const c = chip(title); c.mount(box); const width = c.element.getBoundingClientRect().width; c.destroy(); box.remove(); return width; };
`;

test("a hugging chip in a shrink-to-fit or unsized container shows its whole label once it has room", { skip: !existsSync(CHROME) && "Chrome not found" }, async () => {
  const result = await inBrowser<Record<string, unknown>>(`(async () => {
    ${SETUP}
    const full = reference("However");
    const row = document.createElement("div");
    Object.assign(row.style, { display: "flex", flexWrap: "wrap", gap: "8px", width: "300px" });
    document.body.append(row);
    const shrink = document.createElement("div");
    Object.assign(shrink.style, { display: "inline-flex", padding: "0 24px", boxSizing: "border-box" });
    row.append(shrink);
    const inRow = chip("Got it");
    inRow.mount(shrink);
    await frames();
    inRow.setProps({ title: "However" });
    const hidden = document.createElement("div");
    hidden.style.display = "none";
    document.body.append(hidden);
    const later = chip("Got it");
    later.mount(hidden);
    const zero = document.createElement("div");
    zero.style.width = "0px";
    document.body.append(zero);
    const narrowFirst = chip("Why not therefore?");
    narrowFirst.mount(zero);
    await frames();
    hidden.style.display = "block";
    zero.style.width = "400px";
    await frames();
    await frames();
    const narrow = document.createElement("div");
    narrow.style.width = "90px";
    document.body.append(narrow);
    const capped = chip("Why not therefore?");
    capped.mount(narrow);
    await frames();
    return {
      full, inRow: inRow.element.getBoundingClientRect().width, inRowFits: fits(inRow),
      later: later.element.getBoundingClientRect().width, laterFull: reference("Got it"), laterFits: fits(later),
      zero: narrowFirst.element.getBoundingClientRect().width, zeroFull: reference("Why not therefore?"), zeroFits: fits(narrowFirst),
      capped: capped.element.getBoundingClientRect().width, cappedFits: fits(capped),
    };
  })()`);
  assert.ok(Math.abs((result.inRow as number) - (result.full as number)) < 0.5, `in an inline-flex chip row: ${result.inRow} vs ${result.full}`);
  assert.equal(result.inRowFits, true);
  assert.ok(Math.abs((result.later as number) - (result.laterFull as number)) < 0.5, "mounted while hidden");
  assert.equal(result.laterFits, true);
  assert.ok(Math.abs((result.zero as number) - (result.zeroFull as number)) < 0.5, "mounted at zero width, then given room");
  assert.equal(result.zeroFits, true);
  assert.equal(result.capped, 90, "a chip truncates only past the width actually offered");
  assert.equal(result.cappedFits, false);
});

test("host content in a part takes taps, and a press on it doesn't press the component", { skip: !existsSync(CHROME) && "Chrome not found" }, async () => {
  const result = await inBrowser<Record<string, unknown>>(`(async () => {
    ${SETUP}
    const box = document.createElement("div");
    box.style.width = "343px";
    document.body.append(box);
    const card = new BBA.DomComponent(BBA.loadDocument(SOURCES.widgetCard), { props: { bodyHeight: 60 }, theme: THEME, resolveTextStyle: style, resolveColor: () => [1, 1, 1, 1], reduceMotion: true });
    card.mount(box);
    const hostButton = document.createElement("button");
    Object.assign(hostButton.style, { width: "100%", height: "100%" });
    let clicks = 0;
    hostButton.addEventListener("click", () => clicks++);
    card.partElement("body").append(hostButton);
    const second = document.createElement("div");
    second.style.width = "343px";
    document.body.append(second);
    const button = new BBA.DomComponent(BBA.loadDocument(SOURCES.depthButton), { props: { title: "GO", trailingIcon: true }, theme: THEME, resolveTextStyle: style, resolveColor: () => [1, 1, 1, 1], reduceMotion: true });
    button.mount(second);
    const icon = document.createElement("span");
    Object.assign(icon.style, { display: "block", width: "100%", height: "100%" });
    let iconClicks = 0;
    icon.addEventListener("click", () => iconClicks++);
    button.partElement("trailingIconSlot").append(icon);
    let taps = 0;
    button.on("tap", () => taps++);
    const states = [];
    button.onState((state) => states.push(state));
    await frames();
    const center = (element) => { const r = element.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    window.counts = () => ({ clicks, iconClicks, taps, states: states.slice() });
    return { cardHit: document.elementFromPoint(...center(hostButton)) === hostButton, iconHit: document.elementFromPoint(...center(icon)) === icon, card: center(hostButton), icon: center(icon), button: center(button.partElement("label")) };
  })()`, async (page, value) => {
    const at = (name: string) => value[name] as [number, number];
    await page.mouse.click(...at("card"));
    await page.mouse.click(...at("icon"));
    const afterIcon = await page.evaluate("window.counts()");
    await page.mouse.click(...at("button"));
    return { ...value, afterIcon, afterButton: await page.evaluate("window.counts()") };
  });
  assert.equal(result.cardHit, true, "widgetCard's body slot content is hit-testable");
  assert.equal(result.iconHit, true, "a slot inside a pressable component is hit-testable");
  const afterIcon = result.afterIcon as { clicks: number; iconClicks: number; taps: number; states: string[] };
  assert.deepEqual([afterIcon.clicks, afterIcon.iconClicks, afterIcon.taps], [1, 1, 0], "the host's content took the clicks and the button didn't tap");
  assert.ok(!afterIcon.states.includes("pressed"), "a press on the host's content doesn't press the button");
  const afterButton = result.afterButton as { taps: number; states: string[] };
  assert.equal(afterButton.taps, 1, "the component's own face still presses and taps");
  assert.ok(afterButton.states.includes("pressed"));
});

test("a chat bubble sizes to the host's rich content in its content part, and a link in it takes clicks", { skip: !existsSync(CHROME) && "Chrome not found" }, async () => {
  const result = await inBrowser<Record<string, unknown>>(`(async () => {
    ${SETUP}
    const row = document.createElement("div");
    row.style.width = "343px";
    document.body.append(row);
    const bubble = new BBA.DomComponent(BBA.loadDocument(SOURCES.chatBubble), { props: { role: "received", tail: "leading", text: "x = 3/4", hostContent: true, contentWidth: 150, contentHeight: 44 }, theme: THEME, resolveTextStyle: style, resolveColor: () => [0.9, 0.9, 0.9, 1], reduceMotion: true });
    bubble.mount(row);
    const rich = document.createElement("div");
    rich.innerHTML = 'So <b>x</b> = <a href="#math">3/4</a>';
    let clicks = 0;
    rich.querySelector("a").addEventListener("click", (event) => { event.preventDefault(); clicks++; });
    bubble.partElement("content").append(rich);
    await frames();
    const link = rich.querySelector("a").getBoundingClientRect();
    window.counts = () => clicks;
    return { size: [bubble.element.getBoundingClientRect().width, bubble.element.getBoundingClientRect().height], link: [link.left + link.width / 2, link.top + link.height / 2] };
  })()`, async (page, value) => {
    await page.mouse.click(...(value.link as [number, number]));
    return { ...value, clicks: await page.evaluate("window.counts()") };
  });
  assert.deepEqual(result.size, [5 + 14 + 150 + 14, 10 + 44 + 10]);
  assert.equal(result.clicks, 1);
});

test("declarative tap-to-timeline triggers fire from part zones and root taps with normalized tapX/tapY", { skip: !existsSync(CHROME) && "Chrome not found" }, async () => {
  const result = await inBrowser<Record<string, unknown>>(`(async () => {
    ${SETUP}
    const mascotDoc = BBA.loadDocument(JSON.stringify({
      bba: 0,
      name: "orbiTest",
      fps: 60,
      component: {
        width: 200,
        height: 200,
        events: {
          patHead: { doc: "Top tapped" },
          pokeLeft: { doc: "Left tapped" },
        },
        parts: {
          body: { type: "rect", width: 200, height: 200, fill: "token:shared.progress.fill" },
          zoneHead: { type: "rect", width: 120, height: 50, alignX: "center", alignY: "start", tap: "patHead" },
          zoneLeft: { type: "rect", width: 60, height: 100, alignX: "start", alignY: "center", tap: "pokeLeft" },
        },
        states: { idle: {} },
        machine: [{ state: "idle" }],
        timelines: {
          celebrate: {
            duration: 12,
            hold: true,
            tracks: [{ part: "body", field: "scale", keys: [[0, 1.25], [12, 1.25]] }],
            cues: [{ at: 0, emit: "celebrated" }],
          },
          twist: {
            duration: 12,
            hold: true,
            params: { dir: { default: 1 } },
            tracks: [{ part: "body", field: "translateX", keys: [[0, "dir * 30"], [12, "dir * 30"]] }],
            cues: [{ at: 0, emit: "twisted" }],
          },
          poke: {
            duration: 12,
            hold: true,
            params: { tapX: { default: 0.5 }, tapY: { default: 0.5 }, dir: { default: 0 } },
            tracks: [
              { part: "body", field: "translateX", keys: [[0, "dir * 40"], [12, "dir * 40"]] },
              { part: "body", field: "translateY", keys: [[0, "(tapY - 0.5) * 40"], [12, "(tapY - 0.5) * 40"]] },
            ],
            cues: [{ at: 0, emit: "poked" }],
          },
        },
        triggers: [
          { on: "patHead", play: "celebrate" },
          { on: "pokeLeft", play: "twist", params: { dir: -1 } },
          { on: "tap", play: "poke", params: { dir: "tapX * 2 - 1" } },
        ],
      },
    }));

    const box = document.createElement("div");
    box.style.width = "200px";
    document.body.append(box);
    const orbi = new BBA.DomComponent(mascotDoc, {
      theme: THEME,
      resolveTextStyle: style,
      resolveColor: () => [0.2, 0.6, 1, 1],
      reduceMotion: true,
    });
    orbi.mount(box);
    const log = [];
    for (const ev of ["patHead", "pokeLeft", "tap", "celebrated", "twisted", "poked"]) {
      orbi.on(ev, () => log.push(ev));
    }
    await frames();
    const r = orbi.element.getBoundingClientRect();
    window.readState = () => ({ log: log.slice(), bodyTransform: orbi.partElement("body").style.transform });
    return {
      headPt: [r.left + 100, r.top + 20],
      leftPt: [r.left + 20, r.top + 100],
      rootRightBottomPt: [r.left + 150, r.top + 150],
    };
  })()`, async (page, value) => {
    const pt = (name: string) => value[name] as [number, number];
    await page.mouse.click(...pt("headPt"));
    const afterHead = await page.evaluate("window.readState()");
    await page.mouse.click(...pt("leftPt"));
    const afterLeft = await page.evaluate("window.readState()");
    await page.mouse.click(...pt("rootRightBottomPt"));
    const afterRoot = await page.evaluate("window.readState()");
    return { afterHead, afterLeft, afterRoot };
  });

  const afterHead = result.afterHead as { log: string[]; bodyTransform: string };
  const afterLeft = result.afterLeft as { log: string[]; bodyTransform: string };
  const afterRoot = result.afterRoot as { log: string[]; bodyTransform: string };
  assert.deepEqual(afterHead.log, ["patHead", "celebrated"]);
  assert.ok(afterHead.bodyTransform.includes("scale(1.25, 1.25)"), `expected celebrate scale, got ${afterHead.bodyTransform}`);
  assert.deepEqual(afterLeft.log, ["patHead", "celebrated", "pokeLeft", "twisted"]);
  assert.ok(afterLeft.bodyTransform.includes("translate(-30px, 0px)"), `expected twist -30px, got ${afterLeft.bodyTransform}`);
  assert.deepEqual(afterRoot.log, ["patHead", "celebrated", "pokeLeft", "twisted", "tap", "poked"]);
  // tapX = 150/200 = 0.75 => dir = 0.5 => translateX = 20px; tapY = 150/200 = 0.75 => translateY = 10px
  assert.ok(afterRoot.bodyTransform.includes("translate(20px, 10px)"), `expected directional poke (20px, 10px), got ${afterRoot.bodyTransform}`);
});

test("DomComponent.blendFromCurrent smoothly eases when switching timelines and clearTimelineBlend restores exact frames", { skip: !existsSync(CHROME) }, async () => {
  const result = await inBrowser<{ atA: number; midBlend: number; exactB: number }>(`(async () => {
    ${SETUP}
    const doc = BBA.loadDocument(JSON.stringify({
      bba: 0,
      name: "blendSwitch",
      fps: 60,
      component: {
        width: 100,
        height: 100,
        parts: { body: { type: "rect", width: 100, height: 100, fill: "token:shared.surfaces.card" } },
        states: { idle: {} },
        machine: [{ state: "idle" }],
        timelines: {
          a: { duration: 60, tracks: [{ part: "body", field: "translateX", keys: [[0, 100], [60, 100]] }] },
          b: { duration: 60, tracks: [{ part: "body", field: "translateX", keys: [[0, 0], [60, 0]] }] },
        },
      },
    }));

    const box = document.createElement("div");
    box.style.width = "100px";
    document.body.append(box);
    const comp = new BBA.DomComponent(doc, {
      theme: THEME,
      resolveTextStyle: style,
      resolveColor: () => [0.2, 0.4, 0.9, 1],
      reduceMotion: false,
    });
    comp.mount(box);
    const readX = () => {
      const m = comp.partElement("body").style.transform.match(/translate\\(([-0-9.]+)px/);
      return m ? Number(m[1]) : NaN;
    };

    comp.showTimelineFrame("a", 30);
    const atA = readX();

    // Switch to timeline b with a 240ms cross-fade: mid-blend should be strictly between 0 and 100.
    comp.blendFromCurrent(240);
    await new Promise((r) => setTimeout(r, 40));
    comp.showTimelineFrame("b", 2);
    const midBlend = readX();

    // Clearing the blend restores exact frame value (0).
    comp.clearTimelineBlend();
    comp.showTimelineFrame("b", 2);
    const exactB = readX();

    comp.destroy();
    return { atA, midBlend, exactB };
  })()`);

  const { atA, midBlend, exactB } = result as { atA: number; midBlend: number; exactB: number };
  assert.equal(atA, 100);
  assert.ok(midBlend > 5 && midBlend < 95, `expected mid-blend translateX between 5 and 95, got ${midBlend}`);
  assert.equal(exactB, 0);
});

test("DomComponent renders animated wave contours (#13), tracks hover pointerX/Y springs (#14), and crossfades state/triggered timelines (#15)", { skip: !existsSync(CHROME) }, async () => {
  const result = await inBrowser<{
    dInitial: string;
    dAfterBreathe: string;
    eyeHovered: [number, number];
    eyeRest: [number, number];
    dResumed1: string;
    dResumed2: string;
  }>(`(async () => {
    ${SETUP}
    const doc = BBA.loadDocument(JSON.stringify({
      bba: 0,
      name: "orbiLive",
      fps: 60,
      component: {
        width: 160,
        height: 160,
        events: { pokeRight: {} },
        parts: {
          bodyCloud: {
            type: "path",
            width: 160,
            height: 160,
            wave: {
              lobes: 7,
              baseRadius: 50,
              amplitude: 6,
              phase: 0,
              secondaryLobes: 5,
              secondaryAmplitude: 2,
              secondaryPhase: 0,
            },
            fill: "token:shared.button.primaryBackground",
          },
          eyeGaze: {
            type: "ellipse",
            width: 30,
            height: 30,
            fill: "token:shared.text.primary",
          },
          zoneRight: {
            type: "rect",
            width: 80,
            height: 160,
            alignX: "end",
            tap: "pokeRight",
          },
        },
        states: {
          idle: { timeline: "breathe", blendIn: 120 },
        },
        machine: [{ state: "idle" }],
        timelines: {
          breathe: {
            duration: 30,
            loop: true,
            tracks: [
              { part: "bodyCloud", field: "wave.phase", keys: [[0, 0, "linear"], [30, 6.2832]] },
              { part: "bodyCloud", field: "translateY", keys: [[0, 0], [15, -10], [30, 0]] },
            ],
          },
          twist: {
            duration: 12,
            params: { dir: { default: 1 } },
            tracks: [
              { part: "bodyCloud", field: "rotate", keys: [[0, 0], [6, "0.6 * dir"], [12, 0]] },
            ],
          },
        },
        triggers: [
          { on: "pokeRight", play: "twist", params: { dir: 1 }, blendIn: 100, blendOut: 120, then: "resumeStateTimeline" },
        ],
        bindings: [
          { part: "eyeGaze", field: "translateX", expr: "(pointerX - 0.5) * 40", when: { hovered: true }, spring: { response: 0.12, damping: 0.9 } },
          { part: "eyeGaze", field: "translateY", expr: "(pointerY - 0.5) * 30", when: { hovered: true }, spring: { response: 0.12, damping: 0.9 } },
        ],
      },
    }));

    const box = document.createElement("div");
    box.style.width = "160px";
    document.body.append(box);
    const comp = new BBA.DomComponent(doc, {
      theme: THEME,
      resolveTextStyle: style,
      resolveColor: () => [0.2, 0.4, 0.9, 1],
      reduceMotion: false,
    });
    comp.mount(box);

    const pathEl = comp.partElement("bodyCloud").querySelector("path");
    const dInitial = pathEl.getAttribute("d") || "";
    await new Promise((r) => setTimeout(r, 120));
    const dAfterBreathe = pathEl.getAttribute("d") || "";

    const readEye = () => {
      const m = comp.partElement("eyeGaze").style.transform.match(/translate\\(([-0-9.]+)px,\\s*([-0-9.]+)px\\)/);
      return m ? [Number(m[1]), Number(m[2])] : [NaN, NaN];
    };

    // Continuous pointer hover toward bottom-right (x=1, y=1) -> target (+20, +15)
    const rect = comp.element.getBoundingClientRect();
    comp.element.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse", clientX: rect.left + rect.width, clientY: rect.top + rect.height, bubbles: true }));
    comp.element.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: rect.left + rect.width, clientY: rect.top + rect.height, bubbles: true }));
    await new Promise((r) => setTimeout(r, 260));
    const eyeHovered = readEye();

    // Pointer leaves -> eyes spring back toward (0, 0)
    comp.element.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse", bubbles: true }));
    await new Promise((r) => setTimeout(r, 280));
    const eyeRest = readEye();

    // Trigger twist on pokeRight and verify it completes and resumes breathe
    const rightX = rect.left + rect.width * 0.75;
    const midY = rect.top + rect.height * 0.5;
    comp.element.dispatchEvent(new PointerEvent("pointerdown", { button: 0, clientX: rightX, clientY: midY, bubbles: true }));
    comp.element.dispatchEvent(new PointerEvent("pointerup", { button: 0, clientX: rightX, clientY: midY, bubbles: true }));
    await new Promise((r) => setTimeout(r, 420));
    const dResumed1 = pathEl.getAttribute("d") || "";
    await new Promise((r) => setTimeout(r, 100));
    const dResumed2 = pathEl.getAttribute("d") || "";

    comp.destroy();
    return { dInitial, dAfterBreathe, eyeHovered, eyeRest, dResumed1, dResumed2 };
  })()`);

  const r = result as {
    dInitial: string;
    dAfterBreathe: string;
    eyeHovered: [number, number];
    eyeRest: [number, number];
    dResumed1: string;
    dResumed2: string;
  };
  assert.ok(r.dInitial.startsWith("M") && r.dInitial.includes(" C") && r.dInitial.endsWith(" Z"));
  assert.notEqual(r.dInitial, r.dAfterBreathe, "state-bound breathe timeline should auto-play and animate wave contour");
  assert.ok(r.eyeHovered[0] > 14 && r.eyeHovered[1] > 10, `expected hovered eyes to track toward (+20, +15), got ${JSON.stringify(r.eyeHovered)}`);
  assert.ok(Math.abs(r.eyeRest[0]) < 2 && Math.abs(r.eyeRest[1]) < 2, `expected eyes to spring back near (0, 0), got ${JSON.stringify(r.eyeRest)}`);
  assert.notEqual(r.dResumed1, r.dResumed2, "state-bound breathe timeline should resume animating after triggered twist finishes");
});

test("DomComponent.releaseTimelineFrame resumes state-bound timelines after scrubbing without stomping active triggers (#16)", { skip: !existsSync(CHROME) }, async () => {
  const result = await inBrowser<{
    frozenDiff: boolean;
    resumedDiff: boolean;
    triggerRotated: number;
    postTriggerResumedDiff: boolean;
  }>(`(async () => {
    ${SETUP}
    const doc = BBA.loadDocument(JSON.stringify({
      bba: 0,
      name: "orbiRelease",
      fps: 60,
      component: {
        width: 160,
        height: 160,
        events: { pokeLeft: {}, pokeRight: {} },
        parts: {
          body: { type: "rect", width: 120, height: 120, alignX: "center", alignY: "center", fill: "token:shared.button.primaryBackground" },
          zoneLeft: { type: "rect", width: 80, height: 160, alignX: "start", tap: "pokeLeft" },
          zoneRight: { type: "rect", width: 80, height: 160, alignX: "end", tap: "pokeRight" },
        },
        states: {
          idle: { timeline: "breathe", blendIn: 60 },
        },
        machine: [{ state: "idle" }],
        timelines: {
          breathe: {
            duration: 24,
            loop: true,
            tracks: [{ part: "body", field: "translateY", keys: [[0, 0], [12, -20], [24, 0]] }],
          },
          celebrate: {
            duration: 18,
            params: { dir: { default: 1 } },
            tracks: [{ part: "body", field: "rotate", keys: [[0, 0], [9, "1.2 * dir"], [18, 0]] }],
          },
        },
        triggers: [
          { on: "pokeLeft", play: "celebrate", params: { dir: -1 }, then: "resumeStateTimeline" },
          { on: "pokeRight", play: "celebrate", params: { dir: 1 }, then: "resumeStateTimeline" },
        ],
      },
    }));

    const box = document.createElement("div");
    box.style.width = "160px";
    document.body.append(box);
    const comp = new BBA.DomComponent(doc, {
      theme: THEME,
      resolveTextStyle: style,
      resolveColor: () => [0.2, 0.4, 0.9, 1],
      reduceMotion: false,
    });
    comp.mount(box);

    const readTransform = () => comp.partElement("body").style.transform;
    const readRotate = () => {
      const m = readTransform().match(/rotate\\(([-0-9.]+)rad\\)/);
      return m ? Number(m[1]) : 0;
    };

    // 1. Freeze on a scrubbed frame — state timeline stops advancing while frozen.
    comp.showTimelineFrame("breathe", 12);
    const frozen1 = readTransform();
    await new Promise((r) => setTimeout(r, 90));
    const frozen2 = readTransform();
    const frozenDiff = frozen1 !== frozen2;

    // 2. Release frozen frame — state-bound breathe resumes automatically.
    comp.releaseTimelineFrame();
    const res1 = readTransform();
    await new Promise((r) => setTimeout(r, 120));
    const res2 = readTransform();
    const resumedDiff = res1 !== res2;

    // 3. Tap zoneLeft to fire pokeLeft -> celebrate(dir: -1), then call releaseTimelineFrame()
    //    (simulating React's timelineEngaged effect cleanup) — must NOT stomp celebrate!
    const rect = comp.element.getBoundingClientRect();
    const leftX = rect.left + rect.width * 0.25;
    const midY = rect.top + rect.height * 0.5;
    comp.element.dispatchEvent(new PointerEvent("pointerdown", { button: 0, clientX: leftX, clientY: midY, bubbles: true }));
    comp.element.dispatchEvent(new PointerEvent("pointerup", { button: 0, clientX: leftX, clientY: midY, bubbles: true }));
    comp.releaseTimelineFrame();

    let minRot = 0;
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 20));
      minRot = Math.min(minRot, readRotate());
    }

    // 4. After celebrate finishes, breathe resumes cleanly via then: "resumeStateTimeline".
    await new Promise((r) => setTimeout(r, 260));
    const post1 = readTransform();
    await new Promise((r) => setTimeout(r, 120));
    const post2 = readTransform();

    comp.destroy();
    return {
      frozenDiff,
      resumedDiff,
      triggerRotated: minRot,
      postTriggerResumedDiff: post1 !== post2,
    };
  })()`);

  assert.equal(result.frozenDiff, false, "showTimelineFrame should hold frozen frame");
  assert.equal(result.resumedDiff, true, "releaseTimelineFrame should resume state-bound breathe timeline");
  assert.ok(result.triggerRotated < -0.25, `expected celebrate(dir: -1) to rotate negatively without being stomped, got ${result.triggerRotated}`);
  assert.equal(result.postTriggerResumedDiff, true, "breathe should resume via then: resumeStateTimeline after celebrate finishes");
});

test("DomComponent morphs SVG path.d smoothly across state transitions and timeline scrubbing (#17)", { skip: !existsSync(CHROME) }, async () => {
  const pill = "M 14 2 C 18 2 21 6 21 14 C 21 22 18 26 14 26 C 10 26 7 22 7 14 C 7 6 10 2 14 2 Z";
  const happy = "M 4 17 C 7 8 21 8 24 17 C 20 13 8 13 4 17 Z";
  const sleepy = "M 4 11 C 7 20 21 20 24 11 C 20 15 8 15 4 11 Z";

  const result = await inBrowser<{
    dIdle: string;
    dMidState: string;
    dHappy: string;
    dMidTimeline: string;
  }>(`(async () => {
    ${SETUP}
    const pill = ${JSON.stringify(pill)};
    const happy = ${JSON.stringify(happy)};
    const sleepy = ${JSON.stringify(sleepy)};
    const doc = BBA.loadDocument(JSON.stringify({
      bba: 0,
      name: "morphEyeDom",
      fps: 60,
      component: {
        width: 28,
        height: 28,
        props: { mood: { type: "enum", values: ["idle", "happy", "sleepy"], default: "idle" } },
        parts: {
          leftEye: { type: "path", viewBox: [0, 0, 28, 28], d: pill, fill: "token:shared.text.primary" },
        },
        states: {
          idle: {},
          happy: { "leftEye.d": happy },
          sleepy: { "leftEye.d": sleepy },
        },
        machine: [
          { when: { mood: "happy" }, state: "happy" },
          { when: { mood: "sleepy" }, state: "sleepy" },
          { state: "idle" },
        ],
        transitions: [{ from: "*", to: "*", duration: 12, easing: "linear" }],
        timelines: {
          wink: {
            duration: 24,
            tracks: [{ part: "leftEye", field: "d", keys: [[0, pill, "linear"], [12, happy, "linear"], [24, sleepy]] }],
          },
        },
      },
    }));

    const box = document.createElement("div");
    box.style.width = "28px";
    document.body.append(box);
    const comp = new BBA.DomComponent(doc, {
      theme: THEME,
      resolveTextStyle: style,
      resolveColor: () => [1, 1, 1, 1],
      reduceMotion: false,
    });
    comp.mount(box);

    const pathEl = comp.partElement("leftEye").querySelector("path");
    const dIdle = pathEl.getAttribute("d") || "";
    comp.showTransitionAt("idle", "happy", 0.5);
    const dMidState = pathEl.getAttribute("d") || "";
    comp.showTransitionAt("idle", "happy", 1);
    const dHappy = pathEl.getAttribute("d") || "";
    comp.showTimelineFrame("wink", 18);
    const dMidTimeline = pathEl.getAttribute("d") || "";

    comp.destroy();
    return { dIdle, dMidState, dHappy, dMidTimeline };
  })()`);

  assert.equal(result.dIdle, pill);
  assert.equal(
    result.dMidState,
    "M14 6.125 C18.125 6.125 21.75 9.25 22.5 15.5 C21.5 18.5 18 20 14 20 C10 20 6.5 18.5 5.5 15.5 C6.25 9.25 9.875 6.125 14 6.125 Z",
  );
  assert.equal(result.dHappy, happy);
  assert.equal(
    result.dMidTimeline,
    "M4 14 C7.5 11.5 20.5 11.5 24 14 C20.5 16.5 7.5 16.5 4 14 Z",
  );
});
