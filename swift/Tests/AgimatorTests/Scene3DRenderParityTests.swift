#if canImport(SceneKit)
@testable import Agimator
import XCTest

/// Cross-platform render parity checks.
final class Scene3DRenderParityTests: XCTestCase {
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
}
#endif
