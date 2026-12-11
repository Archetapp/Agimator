import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { scene3DPhases } from "../../web/src/scene3d-profiler.js";
import { openScene3DPerfPage } from "./scene3d-goldens.js";

const exec = promisify(execFile);
const platforms = ["web", "ios", "android"] as const;
type Platform = typeof platforms[number];

export interface PerfOptions {
  state?: string;
  frames: number;
  width: number;
  height: number;
  platform: Platform | "all";
  against?: string;
}

export function parsePerfArgs(args: readonly string[]): PerfOptions & { doc: string } {
  const doc = args[0];
  if (!doc || doc.startsWith("--")) throw new Error("Usage: agimator perf <doc> [--state <name>] [--frames 60] [--size 1200x1000] [--platform web|ios|android|all] [--against <ref>]");
  const options: PerfOptions & { doc: string } = { doc, frames: 60, width: 1200, height: 1000, platform: "all" };
  const seen = new Set<string>();
  for (let index = 1; index < args.length; index += 2) {
    const flag = args[index]!;
    if (!["--state", "--frames", "--size", "--platform", "--against"].includes(flag)) throw new Error(`Unknown perf option ${flag}`);
    if (seen.has(flag)) throw new Error(`Duplicate perf option ${flag}`);
    seen.add(flag);
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    switch (flag) {
      case "--state": options.state = value; break;
      case "--against": options.against = value; break;
      case "--frames":
        if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 1000) throw new Error("--frames must be an integer from 1 to 1000");
        options.frames = Number(value);
        break;
      case "--size": {
        const size = /^(\d+)x(\d+)$/.exec(value);
        const width = Number(size?.[1]), height = Number(size?.[2]);
        if (!(width >= 1 && width <= 4096 && height >= 1 && height <= 4096)) throw new Error("--size must be WIDTHxHEIGHT with each dimension from 1 to 4096");
        options.width = width;
        options.height = height;
        break;
      }
      case "--platform":
        if (value !== "all" && !platforms.includes(value as Platform)) throw new Error("--platform must be web, ios, android, or all");
        options.platform = value as PerfOptions["platform"];
        break;
    }
  }
  return options;
}

interface Measurements {
  backend: string;
  samples: { phases: Record<string, number>; counters: Record<string, number> }[];
  waits?: number[];
  cpu: number[];
}

interface Percentiles {
  median: number;
  p95: number;
}

interface Table {
  backend: string;
  frames: number;
  timings: Record<string, Percentiles>;
  counters: Record<string, number>;
}

interface Result {
  platform: Platform;
  current?: Table;
  unavailable?: string;
  baseline?: Table;
  baselineUnavailable?: string;
  delta?: Record<string, Percentiles>;
}

function percentiles(values: number[]): Percentiles {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return {
    median: values.length % 2 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2,
    p95: values[Math.ceil(values.length * 0.95) - 1]!,
  };
}

function summarize(raw: Measurements, frames: number, platform: Platform, instrumented: boolean): Table {
  if (raw.samples.length !== frames || raw.cpu.length !== frames || (raw.waits && raw.waits.length !== frames)) {
    throw new Error(`Expected ${frames} measured frames, got ${raw.samples.length}`);
  }
  const timings: Table["timings"] = {};
  // Native renderers can instrument additional phases, such as individual skinned surfaces.
  const phases = new Set<string>(scene3DPhases);
  for (const sample of raw.samples) {
    for (const phase of Object.keys(sample.phases)) phases.add(phase);
  }
  for (const phase of phases) {
    if (instrumented || phase === "total") {
      timings[phase] = percentiles(raw.samples.map(sample => sample.phases[phase] ?? 0));
    }
  }
  timings[platform === "ios" ? "graph update CPU" : "CPU before GPU wait"] = percentiles(raw.cpu);
  if (raw.waits) timings["GPU completion wait"] = percentiles(raw.waits);
  const counters: Table["counters"] = {};
  for (const { counters: frame } of raw.samples) {
    for (const [key, count] of Object.entries(frame)) counters[key] = (counters[key] ?? 0) + count;
  }
  return { backend: raw.backend, frames, timings, counters };
}

async function runCommand(command: string, args: string[], cwd: string, env = process.env): Promise<string> {
  try {
    return (await exec(command, args, { cwd, env, timeout: 600_000, maxBuffer: 16 * 1024 * 1024 })).stdout;
  } catch (error) {
    const failure = error as Error & { stdout?: string; stderr?: string; killed?: boolean };
    const details = [failure.stderr, failure.stdout].filter(Boolean).join("\n").trim();
    if (failure.killed) throw new Error(`${command} timed out after 10 minutes`);
    throw new Error(details.slice(-4000) || failure.message);
  }
}

async function runSwift(root: string, harnessRoot: string, dir: string, instrumented: boolean): Promise<Measurements> {
  if (process.platform !== "darwin") throw new Error("SceneKit benchmark requires macOS");
  const test = "swift/Tests/AgimatorTests/Scene3DPerfTests.swift";
  if (root !== harnessRoot) {
    await copyFile(join(harnessRoot, test), join(root, test));
    if (!instrumented) {
      // Older graphs expose the rig clock only. Use it for the fur step in this disposable checkout.
      const graph = join(root, "swift/Sources/Agimator/Scene3DView.swift");
      const source = await readFile(graph, "utf8");
      const call = "stepFur(timeSec: CACurrentMediaTime())";
      const at = source.indexOf(call, source.indexOf("func applyPose("));
      if (at !== -1 && at < source.indexOf("func resetPeelCache")) {
        await writeFile(graph, source.slice(0, at) + "stepFur(timeSec: rigTimeSec ?? CACurrentMediaTime())" + source.slice(at + call.length));
      }
    }
  }
  await rm(join(dir, "result.json"), { force: true });
  await runCommand("swift", [
    "test", "-c", "release", "-Xswiftc", "-enable-testing",
    ...(instrumented ? ["-Xswiftc", "-DBBA_PERF_PHASES"] : []),
    "--filter", "Scene3DPerfTests/testBenchmark",
  ], root, { ...process.env, BBA_SCENE3D_PERF_INPUT: dir });
  return JSON.parse(await readFile(join(dir, "result.json"), "utf8")) as Measurements;
}

async function runAndroid(root: string, dir: string, input: object): Promise<Measurements> {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(homedir(), "Library/Android/sdk");
  const adb = join(sdk, "platform-tools/adb");
  if (!existsSync(adb)) throw new Error("Android SDK adb is unavailable; set ANDROID_HOME");
  const devices = (await runCommand(adb, ["devices"], root)).split("\n")
    .flatMap(line => line.endsWith("\tdevice") ? [line.split("\t")[0]!] : []);
  const serial = process.env.ANDROID_SERIAL ?? (devices.length === 1 ? devices[0] : undefined);
  if (!serial || !devices.includes(serial)) throw new Error("Connect one Android device or set ANDROID_SERIAL to a connected device");
  const studioJdk = "/Applications/Android Studio.app/Contents/jbr/Contents/Home";
  const env = { ...process.env, ANDROID_HOME: sdk, ANDROID_SERIAL: serial };
  const javaHome = process.env.JAVA_HOME ?? (existsSync(studioJdk) ? studioJdk : undefined);
  const resultName = `perf-${process.pid}-${Date.now()}.json`;
  const inputPath = join(dir, "input.json");
  await writeFile(inputPath, JSON.stringify({ ...input, resultName }));
  const android = join(root, "android");
  await runCommand("./gradlew", [
    ":library:connectedDebugAndroidTest",
    "-Pandroid.testInstrumentationRunnerArguments.class=com.brainblast.animator.Scene3DPerfTest",
    "-Pandroid.injected.androidTest.leaveApksInstalledAfterRun=true",
    `-PbbaPerfInput=${inputPath}`,
    "-q",
  ], android, { ...env, ...(javaHome ? { JAVA_HOME: javaHome } : {}) });
  const remote = `/sdcard/Android/data/com.brainblast.animator.test/files/${resultName}`;
  const bytes = await runCommand(adb, ["-s", serial, "shell", "cat", remote], root);
  await runCommand(adb, ["-s", serial, "shell", "rm", remote], root);
  return JSON.parse(bytes) as Measurements;
}

export async function runScene3DPerf(harnessRoot: string, doc: unknown, theme: unknown, options: PerfOptions) {
  const dir = await mkdtemp(join(tmpdir(), "agimator-perf-"));
  const checkout = join(dir, "baseline");
  let revision: string | undefined;
  let baselineError: string | undefined;
  let worktreeAdded = false;
  try {
    if (options.against) {
      try {
        revision = (await runCommand("git", ["rev-parse", "--verify", "--end-of-options", `${options.against}^{commit}`], harnessRoot)).trim();
        await runCommand("git", ["worktree", "add", "--detach", checkout, revision], harnessRoot);
        worktreeAdded = true;
      } catch (error) {
        baselineError = (error as Error).message;
      }
    }
    const input = { ...options, doc, theme: theme ?? { bbaTheme: 0, name: "perf", appearances: ["light"], colors: { "perf.reference": { light: "#000000" } } } };
    await writeFile(join(dir, "options.json"), JSON.stringify(options));
    await writeFile(join(dir, "scene.agim"), JSON.stringify(doc));
    await writeFile(join(dir, "theme.json"), JSON.stringify(input.theme));
    const measure = async (platform: Platform, root: string) => {
      if (platform === "ios") {
        const instrumented = existsSync(join(root, "swift/Sources/Agimator/Scene3DFrameProfiler.swift"));
        return summarize(await runSwift(root, harnessRoot, dir, instrumented), options.frames, platform, instrumented);
      }
      if (platform === "android") {
        if (!existsSync(join(root, "android/library/src/androidTest/java/com/brainblast/animator/Scene3DPerfTest.kt"))) {
          throw new Error("This revision predates the Android benchmark harness");
        }
        return summarize(await runAndroid(root, dir, input), options.frames, platform, true);
      }
      const page = await openScene3DPerfPage(root, harnessRoot);
      try {
        const instrumented = existsSync(join(root, "web/src/scene3d-profiler.ts"));
        return summarize(await page.perf({ ...input, instrumented }), options.frames, platform, instrumented);
      } finally {
        await page.close();
      }
    };
    const results: Result[] = [];
    // Keep runners serial so GPU contention from this command does not skew the measurements.
    for (const platform of options.platform === "all" ? platforms : [options.platform]) {
      const result: Result = { platform };
      try {
        result.current = await measure(platform, harnessRoot);
      } catch (error) {
        result.unavailable = (error as Error).message;
      }
      if (options.against) {
        if (worktreeAdded && result.current) {
          try {
            result.baseline = await measure(platform, checkout);
            result.delta = {};
            for (const [phase, current] of Object.entries(result.current.timings)) {
              const baseline = result.baseline.timings[phase];
              if (baseline) result.delta[phase] = { median: current.median - baseline.median, p95: current.p95 - baseline.p95 };
            }
          } catch (error) {
            result.baselineUnavailable = (error as Error).message;
          }
        } else {
          result.baselineUnavailable = baselineError ?? "Current run unavailable";
        }
      }
      results.push(result);
    }
    return { state: options.state, frames: options.frames, width: options.width, height: options.height, against: options.against, revision, results };
  } finally {
    if (worktreeAdded) await runCommand("git", ["worktree", "remove", "--force", checkout], harnessRoot);
    await rm(dir, { recursive: true, force: true });
  }
}

export function formatPerf(report: Awaited<ReturnType<typeof runScene3DPerf>>): string {
  const lines = [`${report.frames} frames · ${report.width}x${report.height}${report.state ? ` · ${report.state}` : ""}`];
  for (const result of report.results) {
    const { current, baseline, delta } = result;
    if (!current) {
      lines.push(`\n${result.platform} unavailable — ${result.unavailable}`);
      if (result.baselineUnavailable) lines.push(`Baseline unavailable — ${result.baselineUnavailable}`);
      continue;
    }
    lines.push(`\n${result.platform} · ${current.backend}`);
    if (baseline) lines.push(`Baseline ${report.against} (${report.revision?.slice(0, 8)}) · ${baseline.backend}`);
    if (result.baselineUnavailable) lines.push(`Baseline unavailable — ${result.baselineUnavailable}`);
    const columns = baseline ? ["median", "p95", "base med", "base p95", "Δ median", "Δ p95"] : ["median", "p95"];
    lines.push("Phase (ms)".padEnd(36) + columns.map(column => column.padStart(10)).join(""));
    for (const [phase, value] of Object.entries(current.timings)) {
      const before = baseline?.timings[phase];
      const change = delta?.[phase];
      const numbers = [value.median, value.p95, ...(baseline ? [before?.median, before?.p95, change?.median, change?.p95] : [])];
      lines.push(phase.padEnd(36) + numbers.map(number => (number?.toFixed(2) ?? "—").padStart(10)).join(""));
    }
    if (Object.keys(current.counters).length) lines.push(`Counters across measured frames · ${Object.entries(current.counters).map(([name, count]) => `${name} ${count}`).join(" · ")}`);
  }
  return lines.join("\n");
}
