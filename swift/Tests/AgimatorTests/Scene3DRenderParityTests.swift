#if canImport(SceneKit)
@testable import Agimator
import AgimatorLibrary
import Foundation
import ImageIO
import Metal
import SceneKit
import UniformTypeIdentifiers
import XCTest

/// Cross-platform render parity checks.
///
/// `BBAScene3DLightUniforms.pack` must match the canonical packing in `fixtures/scene3d/lightPacking.expected.json`
/// (generated from web `scene3dLightUniforms`; Android checks the same file).
final class Scene3DRenderParityTests: XCTestCase {
  static let root = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent()

  func testLightPackingMatchesSharedFixture() throws {
    let expURL = Self.root.appendingPathComponent("fixtures/scene3d/lightPacking.expected.json")
    let expected = try XCTUnwrap(
      try JSONSerialization.jsonObject(with: Data(contentsOf: expURL)) as? [String: Any]
    )
    let fixtures = try XCTUnwrap(expected["fixtures"] as? [String: [String: [Double]]])
    for (name, want) in fixtures {
      let url = Self.root.appendingPathComponent("fixtures/scene3d/\(name).bba.json")
      let doc = try BBADocument(json: String(contentsOf: url, encoding: .utf8))
      let scene = try BBAScene3DEvaluator.prepare(doc)
      try assertPacked(BBAScene3DLightUniforms.pack(scene.lights), want, label: name)
    }
    let noLights = try XCTUnwrap(expected["noLights"] as? [String: [Double]])
    try assertPacked(BBAScene3DLightUniforms.pack([]), noLights, label: "noLights")
  }

  private func assertPacked(_ u: BBAScene3DLightUniforms, _ want: [String: [Double]], label: String) throws {
    func flat(_ v: [BBAScene3DLightUniforms.BBAVec3Value]) -> [Double] { v.flatMap { [$0.x, $0.y, $0.z] } }
    let actual: [String: [Double]] = [
      "ambient": flat([u.ambient]),
      "directions": flat(u.directions),
      "colors": flat(u.colors),
    ]
    for key in ["ambient", "directions", "colors"] {
      let w = try XCTUnwrap(want[key], "\(label).\(key)")
      let a = try XCTUnwrap(actual[key])
      XCTAssertEqual(a.count, w.count, "\(label).\(key) length")
      for (i, (x, y)) in zip(a, w).enumerated() {
        XCTAssertEqual(x, y, accuracy: 1e-4, "\(label).\(key)[\(i)]")
      }
    }
  }

  /// Every CPU mesh builder must wind triangles counter-clockwise around its outward normals: SceneKit culls
  /// clockwise faces, and the shared shading model flips normals on back faces.
  func testMeshBuildersWindCounterClockwise() {
    typealias M = BBAScene3DEvaluator.IndexedMesh
    let wave = BBAScene3DWave(lobes: 6, amplitude: 0.05, phase: 0.3, secondaryLobes: 3, secondaryAmplitude: 0.02)
    let square = [BBAScene3DExtrudeShape(outer: [(0, 0), (1, 0), (1, 1), (0, 1)], holes: [])]
    let meshes: [(String, [M])] = [
      ("waveSphere", [BBAScene3DEvaluator.evaluateWaveSphereMesh(radiusXY: 1, radiusZ: 0.9, wave: wave, segments: 32, latSegments: 16)]),
      ("waveSphere flat", [BBAScene3DEvaluator.evaluateWaveSphereMesh(radiusXY: 1, radiusZ: 0.9, wave: wave, segments: 32, latSegments: 16, flatShading: true)]),
      ("lathe", [BBAScene3DEvaluator.evaluateLatheMesh(profile: [(0, -0.5), (0.4, -0.4), (0.5, 0), (0.3, 0.5), (0, 0.6)], segments: 24)]),
      ("extrude", BBAScene3DEvaluator.evaluateExtrudeShapes(shapes: square, depth: 0.3, chamferRadius: 0.03)),
      ("extrude flipY", BBAScene3DEvaluator.evaluateExtrudeShapes(shapes: square, depth: 0.3, chamferRadius: 0.03, flipY: true)),
      ("tube", [BBAScene3DEvaluator.evaluateTubeMesh(path: [(0, 0, 0), (1, 0.5, 0), (2, 0, 0.5)], radius: 0.1, segments: 16, tubeSegments: 8)]),
      ("tube closed", [BBAScene3DEvaluator.evaluateTubeMesh(path: [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)], radius: 0.1, segments: 16, tubeSegments: 8, closed: true)]),
      ("subdividedPlane", [BBAScene3DEvaluator.evaluateSubdividedPlaneMesh(width: 1, height: 1, cols: 4, rows: 4)]),
      ("mesh", [BBAScene3DEvaluator.evaluateCustomMesh(vertices: [(0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)], faces: [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], flatShading: false)]),
    ]
    for (label, subs) in meshes {
      for (i, m) in subs.enumerated() {
        XCTAssertFalse(m.indices.isEmpty, "\(label)[\(i)] is empty")
        XCTAssertEqual(Self.clockwiseTriangles(m), 0, "\(label)[\(i)] has clockwise triangles")
      }
    }
  }

  static func clockwiseTriangles(_ m: BBAScene3DEvaluator.IndexedMesh) -> Int {
    let p = m.positions, n = m.normals, idx = m.indices
    var bad = 0
    var k = 0
    while k + 2 < idx.count {
      let a = Int(idx[k]) * 3, b = Int(idx[k + 1]) * 3, c = Int(idx[k + 2]) * 3
      k += 3
      let e1 = (p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2])
      let e2 = (p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2])
      let g = (e1.1 * e2.2 - e1.2 * e2.1, e1.2 * e2.0 - e1.0 * e2.2, e1.0 * e2.1 - e1.1 * e2.0)
      if (g.0 * g.0 + g.1 * g.1 + g.2 * g.2).squareRoot() < 1e-12 { continue }
      let d = g.0 * (n[a] + n[b] + n[c]) + g.1 * (n[a + 1] + n[b + 1] + n[c + 1]) + g.2 * (n[a + 2] + n[b + 2] + n[c + 2])
      if d <= 0 { bad += 1 }
    }
    return bad
  }

  // MARK: - Pixel goldens

  /// Renders every scene in `fixtures/scene3d/goldens/scenes.json` through SceneKit (with the optical transmission
  /// pre-pass, as the live view does) and compares it with this runtime's committed golden
  /// `fixtures/scene3d/goldens/<name>.ios.png`. Set `BBA_UPDATE_GOLDENS=1` to rewrite the goldens instead.
  /// Cross-runtime parity (ios vs web vs android) is checked over the committed goldens by
  /// web/test/scene3d-goldens.test.ts. Renders and diff heatmaps also go to the temp dir (`bba-parity/`).
  @MainActor
  func testSceneKitRenderMatchesGoldens() throws {
    guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else {
      throw XCTSkip("No Metal device")
    }
    let goldens = Self.root.appendingPathComponent("fixtures/scene3d/goldens")
    let update = ProcessInfo.processInfo.environment["BBA_UPDATE_GOLDENS"] == "1"
    let outDir = FileManager.default.temporaryDirectory.appendingPathComponent("bba-parity")
    try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
    let list = try XCTUnwrap(
      try JSONSerialization.jsonObject(with: Data(contentsOf: goldens.appendingPathComponent("scenes.json"))) as? [String: Any]
    )
    let width = try XCTUnwrap(list["width"] as? Int)
    let height = try XCTUnwrap(list["height"] as? Int)
    let scenes = try XCTUnwrap(list["scenes"] as? [String: String])
    let theme = try BBATheme(json: String(contentsOf: Self.root.appendingPathComponent("theme/agimator.theme.json"), encoding: .utf8))
    for (name, path) in scenes.sorted(by: { $0.key < $1.key }) {
      let doc = try BBADocument(json: String(contentsOf: Self.root.appendingPathComponent(path), encoding: .utf8))
      let scene = try BBAScene3DEvaluator.prepare(doc, resolveColor: (doc.theme ?? theme).colorResolver(.light))
      let graph = BBAScene3DGraph()
      graph.configure(scene3d: scene)
      // Fur shells for this viewport (BBAScene3DFur.shellCount), as web uses its canvas height.
      graph.furViewportHeight = Double(height)
      graph.applyPose(BBAScene3DEvaluator.evaluateState(scene, state: scene.initialState))
      let size = CGSize(width: width, height: height)
      graph.captureTransmissionTexture(device: device, commandQueue: queue, pixelSize: size, waitUntilCompleted: true)
      let renderer = SCNRenderer(device: device, options: nil)
      renderer.scene = graph.scnScene
      renderer.pointOfView = graph.cameraNode
      renderer.autoenablesDefaultLighting = false
      renderer.technique = graph.furTechnique(device: device)
      let image = renderer.snapshot(atTime: 0, with: size, antialiasingMode: .multisampling4X)
      #if canImport(AppKit)
      let cg = try XCTUnwrap(image.cgImage(forProposedRect: nil, context: nil, hints: nil))
      #else
      let cg = try XCTUnwrap(image.cgImage)
      #endif
      let ios = try XCTUnwrap(Self.rgba(cg, width: width, height: height))
      Self.writePNG(ios, width: width, height: height, to: outDir.appendingPathComponent("\(name).ios.png"))
      let goldenURL = goldens.appendingPathComponent("\(name).ios.png")
      if update {
        Self.writePNG(ios, width: width, height: height, to: goldenURL)
        print("[goldens] wrote \(goldenURL.path)")
        continue
      }
      guard let golden = Self.loadRGBA(goldenURL) else { throw XCTSkip("Missing \(goldenURL.path)") }
      let (mean, bad, heat) = Self.compareOnWhite(ios, golden.pixels)
      Self.writePNG(heat, width: width, height: height, to: outDir.appendingPathComponent("\(name).diff.png"))
      print("[goldens] \(name): mean \(String(format: "%.2f", mean))/255, \(String(format: "%.2f", bad * 100))% pixels > 24/255")
      XCTAssertLessThan(mean, Self.parityMeanLimit, "\(name): mean per-channel difference vs ios golden \(mean)")
      XCTAssertLessThan(bad, Self.parityBadLimit, "\(name): \(bad * 100)% of pixels differ from the ios golden by more than 24/255")
    }
  }

  // Same-runtime regression tolerance (GPU/driver noise on antialiased silhouettes).
  static let parityMeanLimit = 1.5
  static let parityBadLimit = 0.025

  static func loadRGBA(_ url: URL) -> (pixels: [UInt8], width: Int, height: Int)? {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let cg = CGImageSourceCreateImageAtIndex(src, 0, nil),
          let px = rgba(cg, width: cg.width, height: cg.height) else { return nil }
    return (px, cg.width, cg.height)
  }

  /// Premultiplied sRGB RGBA8, top row first.
  static func rgba(_ cg: CGImage, width: Int, height: Int) -> [UInt8]? {
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    guard let space = CGColorSpace(name: CGColorSpace.sRGB), let ctx = CGContext(
      data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
    return pixels
  }

  static func writePNG(_ pixels: [UInt8], width: Int, height: Int, to url: URL) {
    var copy = pixels
    guard let space = CGColorSpace(name: CGColorSpace.sRGB), let ctx = CGContext(
      data: &copy, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ), let img = ctx.makeImage(),
      let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else { return }
    CGImageDestinationAddImage(dest, img, nil)
    CGImageDestinationFinalize(dest)
  }

  /// Composites both premultiplied images over white, then returns the mean per-channel difference, the fraction
  /// of pixels with a channel off by more than 24/255, and a grayscale heatmap (×4) of the per-pixel worst channel.
  static func compareOnWhite(_ a: [UInt8], _ b: [UInt8]) -> (mean: Double, bad: Double, heat: [UInt8]) {
    var total = 0, bad = 0
    var heat = [UInt8](repeating: 255, count: a.count)
    for p in stride(from: 0, to: a.count, by: 4) {
      var worst = 0
      for c in 0..<3 {
        let wa = Int(a[p + c]) + (255 - Int(a[p + 3]))
        let wb = Int(b[p + c]) + (255 - Int(b[p + 3]))
        let d = abs(wa - wb)
        total += d
        worst = max(worst, d)
      }
      if worst > 24 { bad += 1 }
      let h = UInt8(max(0, 255 - min(255, worst * 4)))
      heat[p] = h; heat[p + 1] = h; heat[p + 2] = h; heat[p + 3] = 255
    }
    return (Double(total) / Double(a.count / 4 * 3), Double(bad) / Double(a.count / 4), heat)
  }
}
#endif
