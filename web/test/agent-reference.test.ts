import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { checkDocument, checkTheme, evaluateScene3DState, prepareScene3D, themeColorResolver } from "../src/index.js";
import {
  AGENT_EXAMPLES,
  CAPABILITIES_CHEATSHEET,
  readSpecTopic,
  SPEC_TOPIC_FILES,
  specOutline,
  type SpecTopic,
} from "../../tools/bba/agent-reference.js";
import { AGENT_DOCS_OUTPUT, renderAgentDocs } from "../../tools/bba/gen-agent-docs.js";
import { executeBrowserTool } from "../../studio/app/browser-agent.js";

const ROOT = resolve(import.meta.dirname, "../../..");
const texts = Object.fromEntries(
  (Object.keys(SPEC_TOPIC_FILES) as SpecTopic[]).map((topic) => [topic, readFileSync(join(ROOT, SPEC_TOPIC_FILES[topic]), "utf8")]),
) as Record<SpecTopic, string>;

test("the in-browser agent's spec copy matches spec/ (run `npm run agent-docs`)", () => {
  assert.equal(readFileSync(join(ROOT, AGENT_DOCS_OUTPUT), "utf8"), renderAgentDocs(ROOT), `${AGENT_DOCS_OUTPUT} is stale: run npm run agent-docs`);
});

test("every cheat-sheet example is a document the validator accepts, and it prepares with the workspace theme", () => {
  const theme = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8"))).theme!;
  for (const example of AGENT_EXAMPLES) {
    const { doc, issues } = checkDocument(example.document);
    assert.deepEqual(issues, [], `${example.title}: ${JSON.stringify(issues)}`);
    const scene = prepareScene3D(doc!.scene3d!, {}, { theme, resolveColor: themeColorResolver(theme, "dark"), defaultParams: doc!.params ?? {} });
    assert.ok(evaluateScene3DState(scene, scene.initialState), example.title);
    for (const path of example.show) assert.ok(CAPABILITIES_CHEATSHEET.includes(`"${path.split(".").pop()}": `), `${example.title}: ${path} shown`);
  }
});

test("get_spec answers long documents with an outline and serves sections by number, heading words or body text", () => {
  const outline = readSpecTopic(texts, "scene3d");
  assert.equal(outline.isError, false);
  assert.ok(outline.text.includes("6.3.1 Rig constraints"), "outline lists the rig section");
  assert.ok(outline.text.length < 8000, "the outline is short");
  assert.equal(readSpecTopic(texts, "scene3d", "all").text, texts.scene3d);
  assert.equal(readSpecTopic(texts, "format").text, texts.format, "short documents come whole");

  const rig = readSpecTopic(texts, "scene3d", "6.3.1").text;
  assert.match(rig, /^### 6\.3\.1 Rig constraints/);
  assert.ok(rig.includes('"type": "ik"') && !rig.includes("### 6.4"), "the section ends at the next heading");
  assert.equal(readSpecTopic(texts, "scene3d", "rig constraints").text, rig);
  assert.match(readSpecTopic(texts, "scene3d", "layers").text, /^### 6\.7 Animation layers/);
  assert.match(readSpecTopic(texts, "scene3d", "6").text, /^## 6\. States/, "a number matches its whole chapter");
  assert.ok(readSpecTopic(texts, "scene3d", "fur").text.includes("**Fur.**"), "fur is found in §4.1's bullets");

  const missing = readSpecTopic(texts, "scene3d", "zzqx frobnicate");
  assert.equal(missing.isError, true);
  assert.ok(missing.text.includes(specOutline(texts.scene3d)));
  assert.equal(readSpecTopic(texts, "nope").isError, true);

  const node = readSpecTopic(texts, "schema", "scene3dNode");
  assert.match(node.text, /^"scene3dNode": \{/);
  assert.ok(readSpecTopic(texts, "schema").text.includes("scene3dNode"), "the schema outline lists its definitions");
  assert.equal(readSpecTopic(texts, "capabilities").text, CAPABILITIES_CHEATSHEET);
});

test("the in-browser agent has get_spec over its embedded spec copy", () => {
  const answer = executeBrowserTool("get_spec", { topic: "scene3d", section: "6.3.1" }, {} as never, {} as never);
  assert.equal(answer.ok, true);
  assert.match(answer.text, /^### 6\.3\.1 Rig constraints/);
  assert.ok(executeBrowserTool("get_spec", {}, {} as never, {} as never).text.startsWith("Agimator (.agim) Capabilities"));
});
