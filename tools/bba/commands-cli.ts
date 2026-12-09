import { relative } from "node:path";
import { CommandError, createRegistry, type Json } from "../../studio/core/index.js";
import { loadWorkspace, saveDocuments } from "../../studio/core/files.js";

/** `bba commands [--json] [area]`: every command with its arguments. */
export function listCommands(args: string[]): number {
  const registry = createRegistry();
  const area = args.find((arg) => !arg.startsWith("--"));
  const commands = registry.list().filter((command) => !area || command.area === area);
  if (args.includes("--json")) {
    process.stdout.write(`${JSON.stringify(commands.map(({ run: _run, ...rest }) => rest), null, 2)}\n`);
    return 0;
  }
  for (const command of commands) {
    const argList = Object.entries(command.args).map(([name, spec]) => (spec.optional ? `[${name}]` : name)).join(" ");
    console.log(`${command.name.padEnd(26)} ${argList}`);
    console.log(`${"".padEnd(26)} ${command.doc}`);
  }
  return 0;
}

/** `bba run <command> ['{json args}'] [--dry-run]`: runs one command on the source files and saves what changed. */
export function runCommand(root: string, args: string[]): number {
  const [name, json] = args.filter((arg) => !arg.startsWith("--"));
  if (!name) {
    console.log("usage: bba run <command> '{\"arg\": value}' [--dry-run]   (bba commands lists them)");
    return 1;
  }
  let parsed: Record<string, Json>;
  try {
    parsed = json ? (JSON.parse(json) as Record<string, Json>) : {};
  } catch (error) {
    console.log(`✗ arguments are not valid JSON: ${(error as Error).message}`);
    return 1;
  }
  const workspace = loadWorkspace(root);
  try {
    const outcome = createRegistry().run(workspace, null, name, parsed);
    if (outcome.changed.length === 0) console.log(`✓ ${name}: nothing changed`);
    else if (args.includes("--dry-run")) console.log(`✓ ${name} would change ${outcome.changed.join(", ")} (dry run, nothing written)`);
    else for (const path of saveDocuments(workspace, root, outcome.changed)) console.log(`✓ ${name}: ${relative(process.cwd(), path)}`);
    if (outcome.result !== undefined && outcome.result !== null) console.log(`  result: ${JSON.stringify(outcome.result)}`);
    return 0;
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    console.log(`✗ ${error.message}`);
    return 1;
  }
}
