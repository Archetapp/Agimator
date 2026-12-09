import { componentCommands } from "./commands-component.js";
import { componentTimelineCommands } from "./commands-component-timeline.js";
import { documentCommands } from "./commands-document.js";
import { scene3dCommands } from "./commands-scene3d.js";
import { timelineCommands } from "./commands-timeline.js";
import { Registry } from "./registry.js";

export * from "./json.js";
export * from "./workspace.js";
export * from "./registry.js";
export { applyPatch, type PatchOperation } from "./patch.js";
export { blankAnimation, blankComponent } from "./commands-document.js";
export { buildScene3DPreset } from "./commands-scene3d.js";
export { componentOf, findPart } from "./commands-component.js";
export { AgentSession, type StagedChange, type StagedSummary } from "./agent-session.js";
export * from "./agent-widgets.js";
export { describeDocument } from "./describe.js";

/** Every command the editor, `bba run`, `bba mcp` and the agent dock share. */
export function createRegistry(): Registry {
  return new Registry([...documentCommands, ...componentCommands, ...componentTimelineCommands, ...timelineCommands, ...scene3dCommands]);
}
