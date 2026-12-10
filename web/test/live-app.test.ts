import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { test } from "node:test";
import {
  captureLiveApp,
  formatLiveAppsList,
  formatLiveCaptureSummary,
  formatSimRuntime,
  LiveClientRegistry,
  pngDimensions,
  type HostDeviceInfo,
  type LiveCaptureReport,
} from "../../tools/bba/live-app.js";

// Valid 1x1 PNG (67 bytes) for deterministic tests without spawning simulators
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("pngDimensions parses PNG IHDR width and height and rejects non-PNG buffers", () => {
  const buf = Buffer.from(TINY_PNG_BASE64, "base64");
  assert.deepEqual(pngDimensions(buf), { width: 1, height: 1 });
  assert.equal(pngDimensions(Buffer.from("not a png")), null);
});

test("formatSimRuntime formats CoreSimulator identifiers cleanly", () => {
  assert.equal(formatSimRuntime("com.apple.CoreSimulator.SimRuntime.iOS-27-2"), "iOS 27.2");
  assert.equal(formatSimRuntime("com.apple.CoreSimulator.SimRuntime.xrOS-2-0"), "xrOS 2.0");
});

test("LiveClientRegistry handles SSE registration, bidirectional capture request, and /api/live/report resolution", async () => {
  const events: string[] = [];
  const registry = new LiveClientRegistry((clients) => {
    events.push(`clients:${clients.length}`);
  });

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.url === "/live" && req.method === "GET") {
      registry.add(req, res, { animations: ["answerOption"] });
      return;
    }
    if (req.url === "/api/live/report" && req.method === "POST") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as LiveCaptureReport;
        const ok = registry.resolveReport(body);
        res.writeHead(ok ? 200 : 404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok }));
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const controller = new AbortController();
  try {
    const sseResponse = await fetch(`${baseUrl}/live`, {
      headers: {
        "X-BBA-Client-Id": "ios-brainblast-1",
        "X-BBA-App": "Brainblast",
        "X-BBA-Bundle": "com.brainblast.app",
        "X-BBA-Platform": "iOS",
        "X-BBA-Device": "iPhone 18 Pro",
        "X-BBA-OS": "27.2",
        "X-BBA-Simulator": "1",
        "X-BBA-Simulator-UDID": "SIM-UDID-1",
        "X-BBA-Capabilities": "capture,inspect",
      },
      signal: controller.signal,
    });
    assert.equal(sseResponse.status, 200);
    assert.equal(registry.size, 1);
    const [client] = registry.list();
    assert.equal(client?.id, "ios-brainblast-1");
    assert.equal(client?.appName, "Brainblast");
    assert.equal(client?.supportsCapture, true);
    assert.equal(client?.simulatorUdid, "SIM-UDID-1");

    // Read SSE stream in background and respond to the `capture` event over HTTP POST
    const reader = sseResponse.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let currentEvent = "";
    const readerTask = (async () => {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (line.startsWith("event: ")) currentEvent = line.slice(7).trim();
            else if (line.startsWith("data: ") && currentEvent === "capture") {
              const payload = JSON.parse(line.slice(6)) as { requestId: string };
              await fetch(`${baseUrl}/api/live/report`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  requestId: payload.requestId,
                  ok: true,
                  imageBase64: TINY_PNG_BASE64,
                  mimeType: "image/png",
                  width: 393,
                  height: 852,
                  inspection: {
                    appName: "Brainblast",
                    appearance: "light",
                    screenSize: { width: 393, height: 852, scale: 3 },
                    viewControllers: ["QuestionViewController"],
                    liveDocuments: ["answerOption"],
                    components: [
                      {
                        doc: "answerOption",
                        state: "loading",
                        props: { loading: true, title: "42" },
                        playingTimeline: { name: "loading", frame: 12.5, loop: true },
                        frame: { x: 16, y: 420, width: 361, height: 64 },
                        visible: true,
                        appearance: "light",
                        liveOverride: true,
                        ownerViewController: "QuestionViewController",
                      },
                    ],
                  },
                }),
              });
            }
          }
        }
      } catch {
        // Aborted when test tears down
      }
    })();

    const result = await captureLiveApp(
      registry,
      { doc: "answerOption" },
      {
        discoverHost: async () => ({ simulators: [], android: [] }),
      },
    );

    assert.equal(result.ok, true);
    assert.equal(result.source, "live-link");
    assert.equal(result.image, TINY_PNG_BASE64);
    assert.match(result.summary, /Brainblast/);
    assert.match(result.summary, /answerOption: state="loading"/);
    assert.match(result.summary, /"loading": true|loading: true/);
    assert.match(result.summary, /playingTimeline="loading"@f12\.5\(loop\)/);
    assert.match(result.summary, /QuestionViewController/);

    controller.abort();
    await readerTask;
  } finally {
    controller.abort();
    server.close();
  }
  assert.ok(events.includes("clients:1"));
});

test("captureLiveApp falls back to most recently used booted iOS simulator and respects explicit target", async () => {
  const sims: HostDeviceInfo[] = [
    { kind: "ios-simulator", id: "UDID-NEW", udid: "UDID-NEW", name: "iPhone 18 Pro", runtime: "iOS 27.2", lastUsedAt: "2026-12-09T19:29:06Z" },
    { kind: "ios-simulator", id: "UDID-OLD", udid: "UDID-OLD", name: "iPhone 17", runtime: "iOS 27.0", lastUsedAt: "2026-12-07T18:20:09Z" },
  ];
  const capturedIds: string[] = [];

  const autoResult = await captureLiveApp(
    null,
    {},
    {
      discoverHost: async () => ({ simulators: sims, android: [] }),
      captureHost: async (device) => {
        capturedIds.push(device.id);
        return { image: TINY_PNG_BASE64, mimeType: "image/png", width: 780, height: 1690 };
      },
    },
  );
  assert.equal(autoResult.ok, true);
  assert.equal(autoResult.source, "ios-simulator");
  assert.equal(autoResult.targetId, "UDID-NEW");
  assert.deepEqual(capturedIds, ["UDID-NEW"]);
  assert.match(autoResult.summary, /iPhone 18 Pro/);
  assert.match(autoResult.summary, /Other reachable targets.*iPhone 17/);

  const targeted = await captureLiveApp(
    null,
    { target: "iPhone 17" },
    {
      discoverHost: async () => ({ simulators: sims, android: [] }),
      captureHost: async (device) => {
        capturedIds.push(device.id);
        return { image: TINY_PNG_BASE64, mimeType: "image/png", width: 780, height: 1690 };
      },
    },
  );
  assert.equal(targeted.ok, true);
  assert.equal(targeted.targetId, "UDID-OLD");
  assert.deepEqual(capturedIds, ["UDID-NEW", "UDID-OLD"]);

  const none = await captureLiveApp(
    null,
    {},
    {
      discoverHost: async () => ({ simulators: [], android: [] }),
    },
  );
  assert.equal(none.ok, false);
  assert.equal(none.source, "none");
  assert.match(none.summary, /No live app/);
});

test("formatLiveAppsList and formatLiveCaptureSummary produce readable summaries", () => {
  const listText = formatLiveAppsList({
    listeners: 0,
    clients: [],
    simulators: [{ kind: "ios-simulator", id: "ABC", name: "iPhone 18 Pro", runtime: "iOS 27.2" }],
    android: [{ kind: "android-device", id: "emulator-5554", name: "Pixel 9" }],
  });
  assert.match(listText, /Booted iOS Simulators: 1/);
  assert.match(listText, /Connected Android devices\/emulators: 1/);

  const summary = formatLiveCaptureSummary({
    source: "ios-simulator",
    targetLabel: "iOS Simulator: iPhone 18 Pro (iOS 27.2)",
    targetId: "ABC",
    width: 780,
    height: 1690,
    availableTargets: { clients: [], simulators: [], android: [] },
  });
  assert.equal(summary.split("\n")[0], "Live app: iOS Simulator: iPhone 18 Pro (iOS 27.2) (780×1690)");
});
