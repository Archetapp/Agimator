#if canImport(SceneKit)
@testable import Agimator
import AgimatorLibrary
import Metal
import SceneKit
import XCTest

/// The GPU `waveSphere` / wave-conform shader modifiers must render the same image as the
/// CPU mesh path (`BBAScene3DEvaluator.evaluateWaveSphereMesh` / `evaluateConformedMesh`).
final class Scene3DGPUDeformTests: XCTestCase {
  @MainActor
  func testOrbiGpuWaveDeformMatchesCpuMeshes() throws {
    guard let device = MTLCreateSystemDefaultDevice() else { throw XCTSkip("No Metal device") }
    let doc = try Orbi3d.document.get()
    let scene = try BBAScene3DEvaluator.prepare(doc, resolveColor: doc.theme?.colorResolver(.light))

    var poses: [(String, BBAScene3DEvaluatedPose)] = []
    for state in ["idle", "happy", "dizzy"] where scene.states[state] != nil {
      poses.append((state, BBAScene3DEvaluator.evaluateState(scene, state: state)))
    }
    // Mid-animation wave with both lobes phased and the body squashed, as the idle loop produces.
    var animated = BBAScene3DEvaluator.evaluateState(scene, state: scene.initialState)
    var body = try XCTUnwrap(animated.nodes["blobBody"] ?? scene.nodeMap["blobBody"]?.base)
    body.wavePhase = 1.37
    body.waveSecondaryPhase = -0.81
    body.waveAmplitude *= 1.4
    body.scaleX *= 1.06
    body.scaleY *= 0.95
    animated.nodes["blobBody"] = body
    poses.append(("animated", animated))

    for (label, pose) in poses {
      let gpu = try XCTUnwrap(render(scene, pose: pose, gpu: true, device: device), label)
      let cpu = try XCTUnwrap(render(scene, pose: pose, gpu: false, device: device), label)
      let (meanDiff, badFraction) = compare(gpu, cpu)
      XCTAssertLessThan(meanDiff, 1.5, "\(label): mean per-channel difference \(meanDiff)")
      XCTAssertLessThan(badFraction, 0.01, "\(label): \(badFraction * 100)% of pixels differ by more than 24/255")
    }
  }

  @MainActor
  private func render(_ scene: BBAScene3D, pose: BBAScene3DEvaluatedPose, gpu: Bool, device: MTLDevice) -> [UInt8]? {
    BBAScene3DGraph.gpuDeformEnabled = gpu
    defer { BBAScene3DGraph.gpuDeformEnabled = true }
    let graph = BBAScene3DGraph()
    graph.configure(scene3d: scene)
    graph.applyPose(pose)
    let renderer = SCNRenderer(device: device, options: nil)
    renderer.scene = graph.scnScene
    renderer.pointOfView = graph.cameraNode
    renderer.autoenablesDefaultLighting = false
    let image = renderer.snapshot(atTime: 0, with: CGSize(width: Self.side, height: Self.side), antialiasingMode: .none)
    #if canImport(AppKit)
    guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
    #else
    guard let cg = image.cgImage else { return nil }
    #endif
    var pixels = [UInt8](repeating: 0, count: Self.side * Self.side * 4)
    guard let ctx = CGContext(
      data: &pixels, width: Self.side, height: Self.side, bitsPerComponent: 8, bytesPerRow: Self.side * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: Self.side, height: Self.side))
    return pixels
  }

  private static let side = 192

  private func compare(_ a: [UInt8], _ b: [UInt8]) -> (mean: Double, badFraction: Double) {
    var total = 0
    var bad = 0
    for p in stride(from: 0, to: a.count, by: 4) {
      var worst = 0
      for c in 0..<4 {
        let d = abs(Int(a[p + c]) - Int(b[p + c]))
        total += d
        worst = max(worst, d)
      }
      if worst > 24 { bad += 1 }
    }
    return (Double(total) / Double(a.count), Double(bad) / Double(a.count / 4))
  }
}
#endif
