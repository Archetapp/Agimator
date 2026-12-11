# Benchmarks

Agimator's Scene3D benchmark replays the same document and pose sequence through WebGL, SceneKit, and OpenGL ES. Use it to see which parts of a frame cost the most and to compare revisions on the same machine.

## Teddy bear results

The [pinned teddy bear](../fixtures/perf/teddyBear.agim) uses six skinned parts and a [pinned material theme](../fixtures/perf/teddyBear.theme.json). These runs sampled 60 frames of the `dancing` state at 1200 × 1000 after five warmup frames. Times are in milliseconds.

| Runtime | Renderer | Median | p95 | Reference median | Reference p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| Web | Headless Chrome, ANGLE on Apple M4 Max Metal | 98.20 | 119.20 | 27.20 | 35.80 |
| Apple | Offscreen SceneKit on macOS, Apple M4 Max | 222.98 | 307.90 | 222.89 | 293.16 |
| Android | Android 16 emulator, ANGLE with SwiftShader | 778.82 | 887.07 | — | — |

The [reference revision](https://github.com/Archetapp/Agimator/commit/28448b99) includes the web runtime's in-place fur re-skinning change. It predates the Android benchmark harness. The Apple figures come from running the benchmark body with an optimized standalone Swift compiler build on macOS. The Android figures characterize this software-rendered emulator run.

### Where the frame time goes

Each cell shows median / p95 in milliseconds for the profiled worktree.

| Phase | Web | Apple | Android |
| --- | ---: | ---: | ---: |
| Rig solve | 0.30 / 0.40 | 0.14 / 0.18 | 1.15 / 1.63 |
| Pose apply / node transforms | 0.10 / 0.10 | 3.05 / 3.98 | 0.36 / 0.58 |
| Skinning | 1.90 / 2.60 | 1.21 / 1.75 | 11.06 / 12.95 |
| Dynamic meshes | 0.50 / 0.90 | 0.16 / 0.22 | 1.08 / 2.03 |
| Fur groom bake | 57.00 / 62.80 | 6.39 / 8.59 | 0.00 / 0.00 |
| Fur strands/shells sync | 12.20 / 14.20 | 44.01 / 58.79 | 0.59 / 0.95 |
| Buffer upload / geometry rebuild | 5.30 / 6.60 | 120.29 / 164.29 | 19.82 / 22.16 |
| Render submit | 1.10 / 1.50 | 48.73 / 66.25 | 3.65 / 5.14 |
| GPU completion wait | 20.25 / 33.60 | Included in snapshot | 741.31 / 849.76 |

The median describes a typical frame. The p95 describes the slow tail. Timed phases exclude their nested phases, and total measures each frame through completion, excluding timeline sampling. Chrome waits for WebGL readback and Android waits for GLES completion. SceneKit's render phase includes its synchronous snapshot. The output also totals counters for mesh and geometry rebuilds, buffer uploads, and fur reuse.

## Reproduce the benchmarks

From an Agimator source checkout with npm dependencies installed, profile every available runtime or select one with `--platform`. The `--against` flag runs the same fixture in a temporary Git worktree. Positive deltas mean the current run took longer.

```bash
npm run bba -- perf fixtures/perf/teddyBear.agim --state dancing --platform all
npm run bba -- perf fixtures/perf/teddyBear.agim --state dancing --platform web --against origin/main
```

Use `--frames` and `--size` to change the sample count and viewport. The harness advances at a fixed 60 Hz. It plays the state or idle loop and applies a small deterministic rotation for static poses. Agents can also call the [MCP perf tool](/docs/mcp#perf) with a workspace document name to receive structured timings.

| Platform flag | Setup | Benchmark source |
| --- | --- | --- |
| `web` | Headless Chrome with WebGL. Set `BBA_CHROME` to override the Chrome executable. | [Browser harness](../tools/bba/scene3d-perf-page.ts) |
| `ios` | macOS with Metal and Swift. The CLI invokes the release XCTest harness. | [SceneKit harness](../swift/Tests/AgimatorTests/Scene3DPerfTests.swift) |
| `android` | Android SDK, JDK, and a connected device or emulator. Set `ANDROID_HOME` and use `ANDROID_SERIAL` to select a device when several are connected. | [GLES instrumentation harness](../android/library/src/androidTest/java/com/brainblast/animator/Scene3DPerfTest.kt) |

The [CLI runner](../tools/bba/scene3d-perf.ts) coordinates the platforms and Git comparisons. Two smaller fixtures isolate [fur shells](../fixtures/perf/furShells.agim) and [glTF skinning](../fixtures/perf/gltfSkin.agim).
