import Foundation
import Metal
import QuartzCore
import SceneKit
import XCTest
@testable import Agimator

final class Scene3DPerfTests: XCTestCase {
  private struct Input: Decodable {
    let state: String?
    let frames: Int
    let width: Int
    let height: Int
  }

  private struct Sample: Encodable {
    let phases: [String: Double]
    let counters: [String: Int]
  }

  private struct Result: Encodable {
    let backend: String
    let samples: [Sample]
    let cpu: [Double]
  }

  @MainActor
  func testBenchmark() throws {
    let environment = ProcessInfo.processInfo.environment
    guard let directory = environment["BBA_SCENE3D_PERF_INPUT"] else { throw XCTSkip("Run the Agimator perf command") }
    let input = URL(fileURLWithPath: directory, isDirectory: true)
    let options = try JSONDecoder().decode(Input.self, from: Data(contentsOf: input.appendingPathComponent("options.json")))
    let doc = try BBADocument(json: String(contentsOf: input.appendingPathComponent("scene.agim"), encoding: .utf8))
    let theme = try BBATheme(json: String(contentsOf: input.appendingPathComponent("theme.json"), encoding: .utf8))
    let colors = (doc.theme ?? theme).colorResolver(.light)
    let scene = try BBAScene3DEvaluator.prepare(doc, resolveColor: colors)
    let state = options.state ?? scene.initialState
    XCTAssertTrue(state == scene.initialState || scene.states[state] != nil, "Unknown scene3d state: \(state)")
    let config = scene.states[state]
    let idle = scene.idle.flatMap { $0.whenState?.contains(state) == false ? nil : $0 }
    let timelineName = config?.timeline ?? idle?.timeline
    let speed = config?.timeline != nil ? (config?.speed ?? 1) : (idle?.speed ?? 1)
    let timeline = timelineName.flatMap { BBAPreparer.prepare(doc, timeline: $0, params: [:], resolveColor: colors).timeline }
    let base = BBAScene3DEvaluator.evaluateState(scene, state: state)
    let skinnedJoints = Set(scene.nodeMap.values.flatMap { $0.skin?.joints ?? [] }).sorted()
    let joints = skinnedJoints.isEmpty ? Array(base.nodes.keys.sorted().prefix(1)) : skinnedJoints

    let device = try XCTUnwrap(MTLCreateSystemDefaultDevice())
    let queue = try XCTUnwrap(device.makeCommandQueue())
    let graph = BBAScene3DGraph()
    graph.configure(scene3d: scene)
    graph.furViewportHeight = Double(options.height)
    let renderer = SCNRenderer(device: device, options: nil)
    renderer.scene = graph.scnScene
    renderer.pointOfView = graph.cameraNode
    renderer.technique = graph.furTechnique(device: device)
    let size = CGSize(width: CGFloat(options.width), height: CGFloat(options.height))
    #if BBA_PERF_PHASES
    let profiler = BBAScene3DFrameProfiler(capacity: options.frames)
    graph.frameProfiler = profiler
    #endif

    var samples: [Sample] = []
    var cpu: [Double] = []
    for frame in 0..<(options.frames + 5) {
      try autoreleasepool {
        let time = Double(frame) / 60
        var pose = base
        if let timeline, timeline.duration > 0 {
          let sample = (time * timeline.fps * speed).truncatingRemainder(dividingBy: timeline.duration)
          pose = BBAScene3DEvaluator.evaluateIdleFrame(scene, basePose: base, frame: timeline.sample(atFrame: sample))
        } else {
          for joint in joints {
            pose.nodes[joint]?.rotateZ += 0.03 * sin(Double(frame) * 0.7)
          }
        }
        let start = CACurrentMediaTime()
        #if BBA_PERF_PHASES
        let opened = profiler.beginFrame()
        graph.applyPose(pose, rigTimeSec: time, furTimeSec: time)
        profiler.begin("render submit")
        #else
        graph.applyPose(pose, rigTimeSec: time)
        #endif
        let submitted = CACurrentMediaTime()
        graph.captureTransmissionTexture(device: device, commandQueue: queue, pixelSize: size, waitUntilCompleted: true)
        _ = renderer.snapshot(atTime: time, with: size, antialiasingMode: .multisampling4X)
        let end = CACurrentMediaTime()
        #if BBA_PERF_PHASES
        profiler.end()
        profiler.endFrame(opened)
        #endif
        if frame >= 5 {
          var phases = ["total": (end - start) * 1_000]
          var counters: [String: Int] = [:]
          #if BBA_PERF_PHASES
          let measured = try XCTUnwrap(profiler.samples.last)
          phases.merge(measured.phases) { measuredTotal, _ in measuredTotal }
          counters = measured.counters
          #endif
          samples.append(Sample(phases: phases, counters: counters))
          cpu.append((submitted - start) * 1_000)
        }
      }
    }
    let output = try JSONEncoder().encode(Result(backend: "macOS SceneKit / \(device.name)", samples: samples, cpu: cpu))
    try output.write(to: input.appendingPathComponent("result.json"), options: .atomic)
  }
}
