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
const themeJson = () => JSON.parse(readFileSync(join(ROOT, "theme/brainblast.theme.json"), "utf8"));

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
