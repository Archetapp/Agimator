import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** How the currently running Agimator package was installed/launched. */
export type InstallMode = "repo" | "npx" | "global" | "local";

export interface UpdateInfo {
  current: string;
  latest: string;
  updateAvailable: boolean;
  releaseUrl: string;
  upgradeCommand: string;
  installMode: InstallMode;
}

export interface UpgradeResult {
  ok: boolean;
  mode: InstallMode;
  command: string;
  output: string;
  error?: string;
}

export interface RespawnSpec {
  command: string;
  args: string[];
  cwd: string;
}

const REGISTRY_URL = "https://registry.npmjs.org/agimator/latest";
const RELEASE_URL = "https://github.com/Archetapp/Agimator/releases";
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface UpdateCache {
  checkedAt: number;
  latest: string;
}

function cachePath(): string {
  const base = process.env.XDG_CACHE_HOME || join(homedir() || tmpdir(), ".cache");
  return join(base, "agimator", "update-check.json");
}

function readCache(): UpdateCache | null {
  try {
    const file = cachePath();
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<UpdateCache>;
    if (typeof parsed.checkedAt === "number" && typeof parsed.latest === "string") {
      return { checkedAt: parsed.checkedAt, latest: parsed.latest };
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function writeCache(latest: string): void {
  try {
    const file = cachePath();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ checkedAt: Date.now(), latest }));
  } catch {
    // ignore permission/readonly errors
  }
}

/** Clears the local npm update-check cache so the next check fetches fresh metadata. */
export function clearUpdateCache(): void {
  try {
    rmSync(cachePath(), { force: true });
  } catch {
    // ignore permission errors
  }
}

/** Detects whether Agimator is running from a git checkout, npx cache, project node_modules, or global install. */
export function detectInstallMode(packageRoot: string): InstallMode {
  const abs = resolve(packageRoot);
  if (existsSync(join(abs, ".git")) && existsSync(join(abs, "studio/app/main.tsx"))) {
    return "repo";
  }
  if (/[\\/]_npx[\\/]/.test(abs)) {
    return "npx";
  }
  if (/[\\/]node_modules[\\/]agimator$/.test(abs) && existsSync(resolve(abs, "../../package.json"))) {
    return "local";
  }
  return "global";
}

/** Human-readable CLI upgrade command appropriate for the install mode. */
export function upgradeCommandFor(mode: InstallMode): string {
  switch (mode) {
    case "repo":
      return "npm run build && npm run studio:build";
    case "npx":
      return "npx -y agimator@latest studio";
    case "local":
      return "npm install agimator@latest";
    case "global":
      return "npm install -g agimator@latest";
  }
}

function npmCommand(): string {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

function npxCommand(): string {
  return process.platform === "win32" ? "npx.cmd" : "npx";
}

/**
 * Runs the in-place upgrade/rebuild step appropriate for `packageRoot`'s install mode.
 * For `"npx"`, no pre-install step is needed — the caller respawns `npx -y agimator@latest studio`.
 */
export async function performSelfUpgrade(
  packageRoot: string,
  options: { timeoutMs?: number } = {},
): Promise<UpgradeResult> {
  const abs = resolve(packageRoot);
  const mode = detectInstallMode(abs);
  const commandText = upgradeCommandFor(mode);
  const timeout = options.timeoutMs ?? 120_000;

  if (mode === "npx") {
    clearUpdateCache();
    return { ok: true, mode, command: commandText, output: "Ready to launch latest via npx." };
  }

  try {
    if (mode === "repo") {
      const r1 = await execFileAsync(npmCommand(), ["run", "build"], { cwd: abs, timeout, maxBuffer: 8 * 1024 * 1024 });
      const r2 = await execFileAsync(npmCommand(), ["run", "studio:build"], { cwd: abs, timeout, maxBuffer: 8 * 1024 * 1024 });
      clearUpdateCache();
      return { ok: true, mode, command: commandText, output: `${r1.stdout}${r2.stdout}`.trim() };
    }
    if (mode === "local") {
      const projectDir = resolve(abs, "../..");
      const r = await execFileAsync(npmCommand(), ["install", "agimator@latest"], { cwd: projectDir, timeout, maxBuffer: 8 * 1024 * 1024 });
      clearUpdateCache();
      return { ok: true, mode, command: commandText, output: r.stdout.trim() };
    }
    const r = await execFileAsync(npmCommand(), ["install", "-g", "agimator@latest"], { cwd: abs, timeout, maxBuffer: 8 * 1024 * 1024 });
    clearUpdateCache();
    return { ok: true, mode, command: commandText, output: r.stdout.trim() };
  } catch (error) {
    const err = error as Error & { stderr?: string; stdout?: string };
    const details = (err.stderr || err.stdout || err.message || String(error)).trim();
    return { ok: false, mode, command: commandText, output: (err.stdout ?? "").trim(), error: details };
  }
}

/** Computes the command/args to respawn Studio on the same port & workspace after an upgrade. */
export function respawnSpecFor(
  mode: InstallMode,
  packageRoot: string,
  workspaceRoot: string,
  port: number,
): RespawnSpec {
  const abs = resolve(packageRoot);
  if (mode === "npx") {
    return {
      command: npxCommand(),
      args: ["-y", "agimator@latest", "studio", "--port", String(port), "--root", workspaceRoot],
      cwd: workspaceRoot,
    };
  }
  const serverEntry = join(abs, "build/tools/bba/studio-server.js");
  return {
    command: process.execPath,
    args: [serverEntry],
    cwd: workspaceRoot,
  };
}

export function readInstalledVersion(packageRoot: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { version?: string };
    return String(pkg.version ?? "0.0.0");
  } catch {
    return "0.0.0";
  }
}

/** Returns true when `latest` is strictly newer than `current` (standard x.y.z semver, ignoring pre-releases). */
export function isNewerVersion(latest: string, current: string): boolean {
  if (!latest || latest.includes("-")) return false;
  const parse = (v: string) =>
    v
      .replace(/^v/, "")
      .split("-")[0]!
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(latest);
  const b = parse(current);
  for (let i = 0; i < 3; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av > bv;
  }
  return false;
}

function updateCheckDisabled(): boolean {
  return (
    process.env.AGIMATOR_NO_UPDATE_CHECK === "1" ||
    process.env.NO_UPDATE_NOTIFIER === "1" ||
    process.env.CI === "true"
  );
}

/**
 * Checks npm for a newer `agimator` release (cached 12h locally unless `force: true`).
 * Never throws; returns `null` when offline or disabled.
 */
export async function checkForUpdate(
  packageRoot: string,
  options: { force?: boolean; timeoutMs?: number } = {},
): Promise<UpdateInfo | null> {
  if (!options.force && updateCheckDisabled()) return null;
  const current = readInstalledVersion(packageRoot);
  const installMode = detectInstallMode(packageRoot);
  const upgradeCommand = upgradeCommandFor(installMode);

  if (!options.force) {
    const cached = readCache();
    if (cached && Date.now() - cached.checkedAt < CACHE_TTL_MS) {
      return {
        current,
        latest: cached.latest,
        updateAvailable: isNewerVersion(cached.latest, current),
        releaseUrl: RELEASE_URL,
        upgradeCommand,
        installMode,
      };
    }
  }

  try {
    const response = await fetch(REGISTRY_URL, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 2500),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { version?: string };
    const latest = typeof json.version === "string" ? json.version.trim() : "";
    if (!latest) return null;
    writeCache(latest);
    return {
      current,
      latest,
      updateAvailable: isNewerVersion(latest, current),
      releaseUrl: RELEASE_URL,
      upgradeCommand,
      installMode,
    };
  } catch {
    return null;
  }
}

export function formatUpdateNotice(info: UpdateInfo): string {
  return [
    `Update available: agimator ${info.current} → ${info.latest}`,
    `  Upgrade: ${info.upgradeCommand}  (or agimator upgrade)`,
    `  Notes:   ${info.releaseUrl}`,
  ].join("\n");
}
