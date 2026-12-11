/** The `agimator --help` text. The docs site (tools/bba/docs-site.ts) builds agimator.com/docs/cli from it. */
export const USAGE = `agimator <command> [options]

  init [dir] [--template web|react|vue|ios|swiftui|android|react-native|flutter|all] [--force] [--no-mcp]
                          Scaffold a new Agimator workspace with starter templates and .mcp.json
  studio [--port 4142]    Launch Agimator Studio locally for the current workspace
  validate [files]        Check .agim / .bba.json files against schema and theme tokens
  fmt [--check] [files]   Write files in canonical form, or list files that need formatting
  fixtures [--check]      Regenerate fixtures/*.expected.json from the reference evaluator
  codegen [--check]       Write typed Swift, TypeScript and Kotlin bindings
  codegen-file <file> --lang swift|swiftui|ts|react|vue|kotlin|react-native|flutter [--out <path>] [--package <kotlin.package>] [--runtime-import <module>]
                          Generate standalone typed bindings or framework wrappers for one .agim file.
                          The output embeds the file and needs only the published runtime (Swift
                          \`Agimator\`, Kotlin \`agimator-compose\`, npm \`agimator\`). Kotlin goes in --package
                          (default agimator.generated); TypeScript imports --runtime-import (default agimator).
  import <file.svg|figma.json|figma-url> [--name <name>] [--node <id>] [--out <path>] [--theme <file>]
                          Convert SVG vector artwork or Figma frames into theme-token-backed .agim components
  gltf import <model.glb|.gltf> [--name <name>] [--fit-height <units>] [--fps <n>] [--play <clip>] [--out <path>|--stdout] [--force]
                          Convert a glTF 2.0 scene (joints, skins, morph targets, materials, clips) into a scene3d .agim
  gltf export <doc|file.agim> [--out <file.glb>] [--timelines a,b] [--state <name>] [--no-bake]
                          Write a scene3d document as a .glb: meshes, skins, morph targets, materials, baked rig animation
  gltf retarget <source.glb> --doc <name> [--clip <name|index>] [--as <timeline>] [--map <map.json>]
                [--root-motion full|inPlace|none | --in-place] [--state <name>] [--no-state]
                          Retarget a humanoid clip (Mixamo-style bone names) onto a document's joints
  perf <doc> [--state <name>] [--frames 60] [--size 1200x1000] [--platform web|ios|android|all] [--against <git-ref>]
                          Benchmark scene3d frames and print per-phase median and p95 in milliseconds
  build [--check]         Write the workspace bundle (theme + components + animations)
  commands [--json] [area]
                          List the Studio/MCP commands and their arguments
  run <command> '<json>' [--dry-run]
                          Run one command on workspace files and save what changed
  mcp                     Start the Agimator MCP server over stdio for AI coding agents
  mcp --http [--port 4143] [--host 127.0.0.1] [--path /mcp] [--token <secret>]
                          Start the Streamable HTTP MCP server for remote/cloud coding agents
  mcp --list              List all MCP tools and their schemas
  mcp --call <tool> '<json>' [--out file.png]
                          Call one MCP tool directly from the shell
  update [--install]      Check npm for a newer Agimator release (pass --install to upgrade)
  upgrade [--check]       Upgrade Agimator to the latest release in place
  --version, -v           Print the installed Agimator version

Global flags:
  --root <dir>            Target a specific workspace directory (default: auto-detected from cwd)`;
