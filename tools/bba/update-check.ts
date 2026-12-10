import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

export interface UpdateInfo {
  current: string;
  latest: string;
  updateAvailable: boolean;
  releaseUrl: string;
  upgradeCommand: string;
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

  if (!options.force) {
    const cached = readCache();
    if (cached && Date.now() - cached.checkedAt < CACHE_TTL_MS) {
      return {
        current,
        latest: cached.latest,
        updateAvailable: isNewerVersion(cached.latest, current),
        releaseUrl: RELEASE_URL,
        upgradeCommand: "npx agimator@latest studio",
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
      upgradeCommand: "npx agimator@latest studio",
    };
  } catch {
    return null;
  }
}

export function formatUpdateNotice(info: UpdateInfo): string {
  return [
    `Update available: agimator ${info.current} → ${info.latest}`,
    `  Upgrade: npm install agimator@latest  (or npx agimator@latest studio)`,
    `  Notes:   ${info.releaseUrl}`,
  ].join("\n");
}
