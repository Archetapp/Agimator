import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Local live-reload runner for Agimator Studio development (`npm run studio`).
 *
 * Runs three coordinated watchers with zero extra dependencies:
 * 1. `tsc --watch` for `web/src`, `studio/core`, and `tools/bba`
 * 2. `esbuild --watch` for `studio/app/main.tsx` (~50ms rebuilds)
 * 3. `node --watch` on `build/tools/bba/studio-server.js` with `AGIMATOR_DEV_RELOAD=1`
 *
 * Studio's open browser tab auto-reloads CSS without flicker and reloads on JS/server rebuilds.
 */

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function localBin(name: string): string {
  const ext = process.platform === "win32" ? ".cmd" : "";
  const bin = join(PACKAGE_ROOT, "node_modules", ".bin", `${name}${ext}`);
  return existsSync(bin) ? bin : `${name}${ext}`;
}

function parseFlag(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : undefined;
}

const argv = process.argv.slice(2);
const port = parseFlag(argv, "--port") ?? process.env.BBA_EDITOR_PORT ?? "4142";
const rootArg = parseFlag(argv, "--root") ?? process.env.AGIMATOR_ROOT;

const esbuildBin = localBin("esbuild");
const tscBin = localBin("tsc");

const esbuildArgs = [
  "studio/app/main.tsx",
  "--bundle",
  "--format=esm",
  "--jsx=automatic",
  "--sourcemap",
  "--outfile=studio/app/build/main.js",
  "--log-level=warning",
];

// Initial Studio bundle so the first page load always has fresh assets.
execFileSync(esbuildBin, esbuildArgs, { cwd: PACKAGE_ROOT, stdio: "inherit" });

const children: ChildProcess[] = [];
let shuttingDown = false;

function shutdown(code = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore already exited child
      }
    }
  }
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const tscWatch = spawn(tscBin, ["-p", "tsconfig.json", "--watch", "--preserveWatchOutput"], {
  cwd: PACKAGE_ROOT,
  stdio: "inherit",
});
children.push(tscWatch);

const esbuildWatch = spawn(esbuildBin, [...esbuildArgs, "--watch"], {
  cwd: PACKAGE_ROOT,
  stdio: "inherit",
});
children.push(esbuildWatch);

const serverEntry = join(PACKAGE_ROOT, "build/tools/bba/studio-server.js");
const serverWatch = spawn(
  process.execPath,
  [
    "--watch",
    "--watch-preserve-output",
    `--watch-path=${join(PACKAGE_ROOT, "build/web/src")}`,
    `--watch-path=${join(PACKAGE_ROOT, "build/studio/core")}`,
    `--watch-path=${join(PACKAGE_ROOT, "build/tools/bba")}`,
    serverEntry,
  ],
  {
    cwd: PACKAGE_ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      BBA_EDITOR_PORT: port,
      ...(rootArg ? { AGIMATOR_ROOT: resolve(rootArg) } : {}),
      AGIMATOR_DEV_RELOAD: "1",
    },
  },
);
children.push(serverWatch);

console.log("Agimator Studio dev watch active (tsc + esbuild + auto-restart + browser live reload).");

serverWatch.on("exit", (code) => {
  if (!shuttingDown) shutdown(code ?? 0);
});
