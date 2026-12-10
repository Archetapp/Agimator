import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Metadata reported by an app connected to Studio's `/live` SSE stream. */
export interface LiveClientInfo {
  id: string;
  appName: string | null;
  bundleId: string | null;
  platform: string | null;
  deviceName: string | null;
  osVersion: string | null;
  isSimulator: boolean | null;
  simulatorUdid: string | null;
  supportsCapture: boolean;
  connectedAt: number;
}

/** A booted iOS Simulator or connected Android device/emulator reachable from this Mac. */
export interface HostDeviceInfo {
  kind: "ios-simulator" | "android-device";
  id: string;
  name: string;
  runtime?: string;
  udid?: string;
  serial?: string;
  lastUsedAt?: string;
}

/** Snapshot of one mounted `BBAComponentView` in a live-linked app. */
export interface LiveComponentInspection {
  doc: string;
  state: string;
  forcedState?: string | null;
  props?: Record<string, string | number | boolean>;
  inputs?: Record<string, boolean>;
  playingTimeline?: { name: string; frame: number; loop?: boolean } | null;
  frozenTimeline?: { name: string; frame: number } | null;
  frame?: { x: number; y: number; width: number; height: number };
  visible: boolean;
  appearance?: "light" | "dark";
  liveOverride?: boolean;
  accessibilityId?: string | null;
  ownerViewController?: string | null;
}

/** Snapshot of one mounted `BBAScene3DView` in a live-linked app. */
export interface LiveScene3DInspection {
  doc?: string | null;
  state?: string | null;
  frame?: { x: number; y: number; width: number; height: number };
  visible: boolean;
  accessibilityId?: string | null;
  ownerViewController?: string | null;
}

/** Runtime inspection payload returned by an upgraded `BBALiveLink` client. */
export interface LiveAppInspection {
  appName?: string | null;
  bundleId?: string | null;
  platform?: string | null;
  deviceName?: string | null;
  osVersion?: string | null;
  isSimulator?: boolean | null;
  simulatorUdid?: string | null;
  appearance?: "light" | "dark" | null;
  screenSize?: { width: number; height: number; scale?: number } | null;
  viewControllers?: string[];
  liveDocuments?: string[];
  components?: LiveComponentInspection[];
  scene3ds?: LiveScene3DInspection[];
}

/** Payload POSTed by a connected app to `/api/live/report` in response to a `capture` SSE event. */
export interface LiveCaptureReport {
  requestId: string;
  ok?: boolean;
  error?: string;
  imageBase64?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  inspection?: LiveAppInspection;
}

/** Summary of all reachable live apps and host devices. */
export interface LiveAppsStatus {
  listeners: number;
  clients: LiveClientInfo[];
  simulators: HostDeviceInfo[];
  android: HostDeviceInfo[];
}

/** Options for capturing a live app screen and optional component hierarchy. */
export interface LiveCaptureOptions {
  target?: string;
  doc?: string;
  maxWidth?: number;
  includeHierarchy?: boolean;
  timeoutMs?: number;
}

/** Result of capturing a live app (screenshot + optional live runtime inspection). */
export interface LiveCaptureResult {
  ok: boolean;
  source: "live-link" | "ios-simulator" | "android-device" | "none";
  targetLabel: string;
  targetId?: string;
  image?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  inspection?: LiveAppInspection;
  summary: string;
  error?: string;
  availableTargets: {
    clients: LiveClientInfo[];
    simulators: HostDeviceInfo[];
    android: HostDeviceInfo[];
  };
}

interface ConnectedLiveClient {
  info: LiveClientInfo;
  response: ServerResponse;
}

interface PendingCapture {
  clientId: string;
  resolve: (report: LiveCaptureReport) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function headerValue(request: IncomingMessage, name: string): string | null {
  const raw = request.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0]?.trim() || null;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function parseBoolHeader(value: string | null): boolean | null {
  if (value === null) return null;
  const lower = value.toLowerCase();
  if (lower === "1" || lower === "true" || lower === "yes") return true;
  if (lower === "0" || lower === "false" || lower === "no") return false;
  return null;
}

/** Reads width and height directly from a PNG buffer's IHDR chunk (no subprocess needed). */
export function pngDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null;
  if (buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

/**
 * Tracks apps connected to Studio's `/live` SSE endpoint, broadcasts document
 * updates to them, and dispatches bidirectional `capture` requests.
 */
export class LiveClientRegistry {
  private readonly clients = new Map<string, ConnectedLiveClient>();
  private readonly pending = new Map<string, PendingCapture>();
  private nextOrdinal = 1;

  constructor(private readonly onChange?: (clients: LiveClientInfo[]) => void) {}

  get size(): number {
    return this.clients.size;
  }

  list(): LiveClientInfo[] {
    return [...this.clients.values()]
      .sort((a, b) => b.info.connectedAt - a.info.connectedAt)
      .map((entry) => ({ ...entry.info }));
  }

  add(request: IncomingMessage, response: ServerResponse, hello: Record<string, unknown> = {}): LiveClientInfo {
    const requestedId = headerValue(request, "x-bba-client-id");
    const id = requestedId && !this.clients.has(requestedId) ? requestedId : `live_${this.nextOrdinal++}`;
    const caps = (headerValue(request, "x-bba-capabilities") ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
    const info: LiveClientInfo = {
      id,
      appName: headerValue(request, "x-bba-app"),
      bundleId: headerValue(request, "x-bba-bundle"),
      platform: headerValue(request, "x-bba-platform"),
      deviceName: headerValue(request, "x-bba-device"),
      osVersion: headerValue(request, "x-bba-os"),
      isSimulator: parseBoolHeader(headerValue(request, "x-bba-simulator")),
      simulatorUdid: headerValue(request, "x-bba-simulator-udid"),
      supportsCapture: caps.includes("capture"),
      connectedAt: Date.now(),
    };
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    response.write(`event: hello\ndata: ${JSON.stringify({ ...hello, clientId: id })}\n\n`);
    this.clients.set(id, { info, response });
    this.onChange?.(this.list());

    request.on("close", () => {
      this.clients.delete(id);
      for (const [reqId, wait] of this.pending.entries()) {
        if (wait.clientId === id) {
          clearTimeout(wait.timer);
          this.pending.delete(reqId);
          wait.reject(new Error(`Live client "${id}" disconnected before reporting capture.`));
        }
      }
      this.onChange?.(this.list());
    });

    return info;
  }

  broadcast(eventName: string, payload: unknown): void {
    const message = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const entry of this.clients.values()) {
      try {
        entry.response.write(message);
      } catch {
        // Ignore broken sockets; close event cleans them up
      }
    }
  }

  keepAlive(): void {
    for (const entry of this.clients.values()) {
      try {
        entry.response.write(": keep-alive\n\n");
      } catch {
        // Ignore broken sockets
      }
    }
  }

  requestCapture(
    clientId: string,
    options: { maxWidth?: number; includeHierarchy?: boolean; doc?: string; timeoutMs?: number } = {},
  ): Promise<LiveCaptureReport> {
    const client = this.clients.get(clientId);
    if (!client) return Promise.reject(new Error(`No connected live client "${clientId}".`));
    if (!client.info.supportsCapture) {
      return Promise.reject(new Error(`Live client "${clientId}" does not support in-app capture yet (rebuild with updated Agimator).`));
    }
    const requestId = `cap_${randomUUID().slice(0, 12)}`;
    const timeoutMs = Math.max(500, Math.min(20_000, options.timeoutMs ?? 6000));
    return new Promise<LiveCaptureReport>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Timed out waiting for live app "${client.info.appName ?? clientId}" to report capture.`));
      }, timeoutMs);
      this.pending.set(requestId, { clientId, resolve, reject, timer });
      try {
        const payload = {
          requestId,
          includeHierarchy: options.includeHierarchy ?? true,
          maxWidth: clampMaxWidth(options.maxWidth),
          ...(options.doc ? { doc: options.doc } : {}),
        };
        client.response.write(`event: capture\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  resolveReport(report: LiveCaptureReport): boolean {
    const wait = this.pending.get(report.requestId);
    if (!wait) return false;
    clearTimeout(wait.timer);
    this.pending.delete(report.requestId);
    wait.resolve(report);
    return true;
  }
}

export function clampMaxWidth(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 780;
  return Math.max(320, Math.min(1400, Math.round(value)));
}

/** Formats Apple SimRuntime identifiers like `com.apple.CoreSimulator.SimRuntime.iOS-27-2` -> `iOS 27.2`. */
export function formatSimRuntime(raw: string): string {
  const suffix = raw.replace(/^com\.apple\.CoreSimulator\.SimRuntime\./, "");
  const match = /^([A-Za-z]+)-(.+)$/.exec(suffix);
  if (!match) return suffix;
  return `${match[1]} ${match[2]!.replace(/-/g, ".")}`;
}

export interface HostCaptureDeps {
  platform?: NodeJS.Platform;
  discoverHost?: () => Promise<{ simulators: HostDeviceInfo[]; android: HostDeviceInfo[] }>;
  captureHost?: (
    device: HostDeviceInfo,
    options: { maxWidth: number },
  ) => Promise<{ image: string; mimeType: string; width?: number; height?: number }>;
}

/** Discovers booted iOS Simulators (macOS) and online Android devices/emulators (via adb). */
export async function discoverHostDevices(platform: NodeJS.Platform = process.platform): Promise<{
  simulators: HostDeviceInfo[];
  android: HostDeviceInfo[];
}> {
  const simulatorsPromise = (async (): Promise<HostDeviceInfo[]> => {
    if (platform !== "darwin") return [];
    try {
      const { stdout } = await execFileAsync("xcrun", ["simctl", "list", "devices", "booted", "-j"], {
        timeout: 4000,
        maxBuffer: 4 * 1024 * 1024,
      });
      const parsed = JSON.parse(stdout) as {
        devices?: Record<string, Array<{ udid?: string; name?: string; state?: string; lastUsedAt?: string }>>;
      };
      const out: HostDeviceInfo[] = [];
      for (const [runtimeKey, list] of Object.entries(parsed.devices ?? {})) {
        const runtime = formatSimRuntime(runtimeKey);
        for (const dev of list ?? []) {
          if (dev.state !== "Booted" || !dev.udid || !dev.name) continue;
          out.push({
            kind: "ios-simulator",
            id: dev.udid,
            udid: dev.udid,
            name: dev.name,
            runtime,
            ...(dev.lastUsedAt ? { lastUsedAt: dev.lastUsedAt } : {}),
          });
        }
      }
      out.sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""));
      return out;
    } catch {
      return [];
    }
  })();

  const androidPromise = (async (): Promise<HostDeviceInfo[]> => {
    try {
      const { stdout } = await execFileAsync("adb", ["devices", "-l"], {
        timeout: 2000,
        maxBuffer: 1024 * 1024,
      });
      const out: HostDeviceInfo[] = [];
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("List of devices")) continue;
        const parts = trimmed.split(/\s+/);
        const serial = parts[0];
        const state = parts[1];
        if (!serial || state !== "device") continue;
        const modelPart = parts.find((p) => p.startsWith("model:"));
        const name = modelPart ? modelPart.slice(6).replace(/_/g, " ") : serial;
        out.push({
          kind: "android-device",
          id: serial,
          serial,
          name,
        });
      }
      return out;
    } catch {
      return [];
    }
  })();

  const [simulators, android] = await Promise.all([simulatorsPromise, androidPromise]);
  return { simulators, android };
}

async function downscalePngIfNeeded(filePath: string, maxWidth: number, platform: NodeJS.Platform): Promise<Buffer> {
  let buf = readFileSync(filePath);
  const dims = pngDimensions(buf);
  if (platform === "darwin" && dims && dims.width > maxWidth) {
    try {
      await execFileAsync("sips", ["--resampleWidth", String(maxWidth), filePath], { timeout: 5000 });
      buf = readFileSync(filePath);
    } catch {
      // Keep original PNG if sips fails
    }
  }
  return buf;
}

/** Captures a PNG screenshot from a booted iOS Simulator or online Android device/emulator. */
export async function captureHostDevice(
  device: HostDeviceInfo,
  options: { maxWidth: number },
  platform: NodeJS.Platform = process.platform,
): Promise<{ image: string; mimeType: string; width?: number; height?: number }> {
  const maxWidth = clampMaxWidth(options.maxWidth);
  const tmpFile = join(tmpdir(), `agimator-live-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`);
  try {
    if (device.kind === "ios-simulator") {
      await execFileAsync("xcrun", ["simctl", "io", device.udid ?? device.id, "screenshot", "--type=png", tmpFile], {
        timeout: 8000,
      });
      const buf = await downscalePngIfNeeded(tmpFile, maxWidth, platform);
      const dims = pngDimensions(buf);
      return {
        image: buf.toString("base64"),
        mimeType: "image/png",
        ...(dims ? { width: dims.width, height: dims.height } : {}),
      };
    }

    const { stdout } = await execFileAsync("adb", ["-s", device.serial ?? device.id, "exec-out", "screencap", "-p"], {
      timeout: 8000,
      encoding: "buffer",
      maxBuffer: 32 * 1024 * 1024,
    });
    let buf: Buffer = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
    const dimsBefore = pngDimensions(buf);
    if (platform === "darwin" && dimsBefore && dimsBefore.width > maxWidth) {
      writeFileSync(tmpFile, buf);
      buf = await downscalePngIfNeeded(tmpFile, maxWidth, platform);
    }
    const dims = pngDimensions(buf);
    return {
      image: buf.toString("base64"),
      mimeType: "image/png",
      ...(dims ? { width: dims.width, height: dims.height } : {}),
    };
  } finally {
    if (existsSync(tmpFile)) {
      try {
        rmSync(tmpFile, { force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

function formatClientLabel(client: LiveClientInfo): string {
  const app = client.appName || client.bundleId || "Live-link app";
  const deviceParts = [client.deviceName, client.platform && client.osVersion ? `${client.platform} ${client.osVersion}` : client.platform].filter(Boolean);
  return deviceParts.length > 0 ? `${app} · ${deviceParts.join(" ")}` : app;
}

function formatHostLabel(device: HostDeviceInfo): string {
  if (device.kind === "ios-simulator") {
    return `iOS Simulator: ${device.name}${device.runtime ? ` (${device.runtime})` : ""}`;
  }
  return `Android: ${device.name} (${device.id})`;
}

function matchesQuery(needle: string, values: Array<string | null | undefined>): boolean {
  const q = needle.toLowerCase();
  return values.some((val) => typeof val === "string" && val.toLowerCase().includes(q));
}

function formatPropsInline(props?: Record<string, string | number | boolean>): string {
  if (!props) return "{}";
  const entries = Object.entries(props);
  if (entries.length === 0) return "{}";
  return `{ ${entries.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ")} }`;
}

/** Formats a rich, readable live-app capture report for the agent (1st line is a concise caption). */
export function formatLiveCaptureSummary(
  result: Pick<LiveCaptureResult, "source" | "targetLabel" | "targetId" | "width" | "height" | "inspection" | "availableTargets">,
  docFilter?: string,
  extraNote?: string,
): string {
  const lines: string[] = [];
  const sizeTag = result.width && result.height ? ` (${result.width}×${result.height})` : "";
  lines.push(`Live app: ${result.targetLabel}${sizeTag}`);

  if (result.targetId) {
    lines.push(`Target: ${result.targetId} (source: ${result.source})`);
  }
  if (extraNote) {
    lines.push(`Note: ${extraNote}`);
  }

  const ins = result.inspection;
  if (ins) {
    const meta: string[] = [];
    if (ins.appearance) meta.push(`appearance=${ins.appearance}`);
    if (ins.screenSize) {
      meta.push(`screen=${Math.round(ins.screenSize.width)}×${Math.round(ins.screenSize.height)}pt${ins.screenSize.scale ? ` @${ins.screenSize.scale}x` : ""}`);
    }
    if (ins.viewControllers && ins.viewControllers.length > 0) {
      meta.push(`screens=[${ins.viewControllers.join(" → ")}]`);
    }
    if (meta.length > 0) lines.push(meta.join(" · "));

    if (ins.liveDocuments && ins.liveDocuments.length > 0) {
      lines.push(`Active BBALiveDocuments overrides: ${ins.liveDocuments.join(", ")}`);
    } else if (result.source === "live-link") {
      lines.push("Active BBALiveDocuments overrides: none (all components using bundled documents)");
    }

    const components = ins.components ?? [];
    if (components.length > 0) {
      const normalizedFilter = docFilter?.trim().toLowerCase();
      const matching = normalizedFilter
        ? components.filter((c) => c.doc.toLowerCase() === normalizedFilter)
        : components;
      const shown = matching.length > 0 ? matching : components;
      lines.push(
        normalizedFilter && matching.length > 0
          ? `Mounted Agimator components matching "${docFilter}" (${matching.length}/${components.length} total on screen):`
          : `Mounted Agimator components on screen (${components.length}):`,
      );
      for (const comp of shown) {
        const flags: string[] = [];
        if (comp.forcedState) flags.push(`forced=${comp.forcedState}`);
        if (comp.playingTimeline) {
          flags.push(`playingTimeline="${comp.playingTimeline.name}"@f${comp.playingTimeline.frame}${comp.playingTimeline.loop ? "(loop)" : ""}`);
        }
        if (comp.frozenTimeline) {
          flags.push(`frozenTimeline="${comp.frozenTimeline.name}"@f${comp.frozenTimeline.frame}`);
        }
        if (comp.liveOverride !== undefined) flags.push(comp.liveOverride ? "live-override" : "bundled");
        if (comp.appearance) flags.push(comp.appearance);
        if (!comp.visible) flags.push("HIDDEN");
        const activeInputs = Object.entries(comp.inputs ?? {})
          .filter(([, on]) => on)
          .map(([k]) => k);
        if (activeInputs.length > 0) flags.push(`inputs=[${activeInputs.join(",")}]`);
        const frameStr = comp.frame
          ? ` @(${Math.round(comp.frame.x)},${Math.round(comp.frame.y)} ${Math.round(comp.frame.width)}×${Math.round(comp.frame.height)})`
          : "";
        const ownerStr = comp.ownerViewController ? ` in ${comp.ownerViewController}` : "";
        lines.push(
          `- ${comp.doc}: state="${comp.state}"${flags.length ? ` [${flags.join(", ")}]` : ""} props=${formatPropsInline(comp.props)}${frameStr}${ownerStr}`,
        );
      }
      if (normalizedFilter && matching.length === 0) {
        lines.push(`(No mounted component named "${docFilter}" found on screen; listed all ${components.length} mounted components above.)`);
      }
    } else if (result.source === "live-link") {
      lines.push("Mounted Agimator components on screen: none detected in active window.");
    }

    const scene3ds = ins.scene3ds ?? [];
    if (scene3ds.length > 0) {
      lines.push(`Mounted Agimator 3D scenes (${scene3ds.length}):`);
      for (const s of scene3ds) {
        const frameStr = s.frame
          ? ` @(${Math.round(s.frame.x)},${Math.round(s.frame.y)} ${Math.round(s.frame.width)}×${Math.round(s.frame.height)})`
          : "";
        lines.push(`- ${s.doc ?? "(scene3d)"}: state="${s.state ?? "?"}"${s.visible ? "" : " [HIDDEN]"}${frameStr}`);
      }
    }
  }

  // List alternative targets when multiple exist so the agent can switch cleanly if needed
  const others: string[] = [];
  for (const client of result.availableTargets.clients) {
    if (client.id !== result.targetId) {
      others.push(`live-link "${formatClientLabel(client)}" (id: ${client.id}, capture: ${client.supportsCapture ? "yes" : "legacy"})`);
    }
  }
  for (const sim of result.availableTargets.simulators) {
    if (sim.id !== result.targetId) {
      others.push(`iOS Simulator "${sim.name}"${sim.runtime ? ` ${sim.runtime}` : ""} (udid: ${sim.id})`);
    }
  }
  for (const dev of result.availableTargets.android) {
    if (dev.id !== result.targetId) {
      others.push(`Android "${dev.name}" (serial: ${dev.id})`);
    }
  }
  if (others.length > 0) {
    lines.push(`Other reachable targets (pass \`target\` to switch): ${others.join("; ")}`);
  }

  return lines.join("\n");
}

/** Formats `list_live_apps` text output cleanly. */
export function formatLiveAppsList(status: LiveAppsStatus): string {
  const lines: string[] = [];
  lines.push(`Live-link clients connected to Studio: ${status.clients.length}`);
  for (const c of status.clients) {
    lines.push(
      `- ${formatClientLabel(c)} [id: ${c.id}] — in-app capture & component inspection: ${c.supportsCapture ? "supported" : "legacy (simulator fallback)"}${c.simulatorUdid ? `, simulator: ${c.simulatorUdid}` : ""}`,
    );
  }
  lines.push(`Booted iOS Simulators: ${status.simulators.length}`);
  for (const s of status.simulators) {
    lines.push(`- ${s.name}${s.runtime ? ` (${s.runtime})` : ""} [udid: ${s.id}]${s.lastUsedAt ? ` · last used ${s.lastUsedAt}` : ""}`);
  }
  if (status.android.length > 0) {
    lines.push(`Connected Android devices/emulators: ${status.android.length}`);
    for (const a of status.android) {
      lines.push(`- ${a.name} [serial: ${a.id}]`);
    }
  }
  if (status.clients.length === 0 && status.simulators.length === 0 && status.android.length === 0) {
    lines.push("No live app, booted iOS Simulator, or Android device was detected. Boot a simulator or connect a DEBUG app via BBALiveLink.");
  }
  return lines.join("\n");
}

/**
 * Discovers live apps/devices and captures the best matching target (or a specific `target`).
 * Prefers bidirectional `BBALiveLink` (screenshot + live `BBAComponentView` props/state inspection),
 * automatically falling back to `xcrun simctl` (iOS Simulator) or `adb` (Android).
 */
export async function captureLiveApp(
  registry: LiveClientRegistry | null,
  options: LiveCaptureOptions = {},
  deps: HostCaptureDeps = {},
): Promise<LiveCaptureResult> {
  const platform = deps.platform ?? process.platform;
  const maxWidth = clampMaxWidth(options.maxWidth);
  const clients = registry?.list() ?? [];
  const { simulators, android } = await (deps.discoverHost ? deps.discoverHost() : discoverHostDevices(platform));
  const captureHost = deps.captureHost ?? ((device, opts) => captureHostDevice(device, opts, platform));
  const availableTargets = { clients, simulators, android };

  const captureFromClient = async (client: LiveClientInfo): Promise<LiveCaptureResult | null> => {
    if (!registry || !client.supportsCapture) return null;
    try {
      const report = await registry.requestCapture(client.id, {
        maxWidth,
        includeHierarchy: options.includeHierarchy ?? true,
        doc: options.doc,
        timeoutMs: options.timeoutMs,
      });
      if (report.ok === false || !report.imageBase64) return null;
      const mimeType = report.mimeType ?? "image/png";
      const partial: Pick<LiveCaptureResult, "source" | "targetLabel" | "targetId" | "width" | "height" | "inspection" | "availableTargets"> = {
        source: "live-link",
        targetLabel: formatClientLabel(client),
        targetId: client.id,
        width: report.width,
        height: report.height,
        inspection: report.inspection,
        availableTargets,
      };
      return {
        ok: true,
        ...partial,
        image: report.imageBase64,
        mimeType,
        summary: formatLiveCaptureSummary(partial, options.doc),
      };
    } catch {
      return null;
    }
  };

  const captureFromHost = async (device: HostDeviceInfo, note?: string): Promise<LiveCaptureResult> => {
    try {
      const shot = await captureHost(device, { maxWidth });
      const partial: Pick<LiveCaptureResult, "source" | "targetLabel" | "targetId" | "width" | "height" | "availableTargets"> = {
        source: device.kind,
        targetLabel: formatHostLabel(device),
        targetId: device.id,
        width: shot.width,
        height: shot.height,
        availableTargets,
      };
      return {
        ok: true,
        ...partial,
        image: shot.image,
        mimeType: shot.mimeType,
        summary: formatLiveCaptureSummary(partial, options.doc, note),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        source: device.kind,
        targetLabel: formatHostLabel(device),
        targetId: device.id,
        summary: `Couldn't capture ${formatHostLabel(device)}: ${message}`,
        error: message,
        availableTargets,
      };
    }
  };

  const targetQuery = options.target?.trim();
  if (targetQuery) {
    const matchedClient = clients.find((c) =>
      matchesQuery(targetQuery, [c.id, c.appName, c.bundleId, c.deviceName, c.simulatorUdid]),
    );
    if (matchedClient) {
      if (matchedClient.supportsCapture) {
        const captured = await captureFromClient(matchedClient);
        if (captured) return captured;
      }
      if (matchedClient.simulatorUdid) {
        const linkedSim = simulators.find((s) => s.id.toLowerCase() === matchedClient.simulatorUdid!.toLowerCase());
        if (linkedSim) {
          return captureFromHost(
            linkedSim,
            "Captured via iOS Simulator screenshot (in-app capture unavailable or timed out).",
          );
        }
      }
    }

    const matchedSim = simulators.find((s) => matchesQuery(targetQuery, [s.id, s.name, `${s.name} ${s.runtime ?? ""}`]));
    if (matchedSim) {
      const linkedClient = clients.find((c) => c.supportsCapture && c.simulatorUdid?.toLowerCase() === matchedSim.id.toLowerCase());
      if (linkedClient) {
        const captured = await captureFromClient(linkedClient);
        if (captured) return captured;
      }
      return captureFromHost(matchedSim);
    }

    const matchedAndroid = android.find((a) => matchesQuery(targetQuery, [a.id, a.name]));
    if (matchedAndroid) {
      return captureFromHost(matchedAndroid);
    }

    return {
      ok: false,
      source: "none",
      targetLabel: targetQuery,
      error: `No live app or device matched "${targetQuery}".`,
      summary: `No live app or device matched "${targetQuery}".\n${formatLiveAppsList({ listeners: clients.length, clients, simulators, android })}`,
      availableTargets,
    };
  }

  // Automatic smart target selection:
  // 1. Live-link client that supports in-app capture + live component hierarchy inspection
  for (const client of clients) {
    if (!client.supportsCapture) continue;
    const captured = await captureFromClient(client);
    if (captured) return captured;
  }

  // 2. Live-link client tied to a specific booted simulator
  for (const client of clients) {
    if (!client.simulatorUdid) continue;
    const linkedSim = simulators.find((s) => s.id.toLowerCase() === client.simulatorUdid!.toLowerCase());
    if (linkedSim) {
      return captureFromHost(
        linkedSim,
        `Connected live-link client "${formatClientLabel(client)}" matched this simulator. Rebuild with updated Agimator for live component prop/state inspection.`,
      );
    }
  }

  // 3. Most recently used booted iOS Simulator
  if (simulators.length > 0) {
    const legacyNote = clients.length > 0
      ? `Studio has ${clients.length} live-link listener(s) connected without in-app capture headers yet (screenshot taken from most recently used booted simulator; rebuild app with updated Agimator to also inspect live BBAComponentView props/states).`
      : "Screenshot captured from the most recently used booted iOS Simulator. Connect the DEBUG app via BBALiveLink (`brainblastdev://dev/animator`) to also inspect live component props & states.";
    return captureFromHost(simulators[0]!, legacyNote);
  }

  // 4. First connected Android device/emulator
  if (android.length > 0) {
    return captureFromHost(android[0]!);
  }

  return {
    ok: false,
    source: "none",
    targetLabel: "No live app detected",
    error: "No live-linked app, booted iOS Simulator, or connected Android device was found.",
    summary:
      "No live app, booted iOS Simulator, or connected Android device was detected. Boot an iOS Simulator, start an Android emulator, or connect a DEBUG build to Studio's `/live` endpoint (`BBALiveLink`).",
    availableTargets,
  };
}
