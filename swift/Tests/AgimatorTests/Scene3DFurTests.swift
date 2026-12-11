@testable import Agimator
import Foundation
import XCTest

/// Fur motion parity (spec/scene3d.md §4.1, Fur motion): `BBAScene3DFurDynamics`, `BBAScene3DFur.buildFins` and
/// `BBAScene3DFur.shellCount` replay `fixtures/scene3d/furMotion.expected.json`, generated from the web reference
/// (web/test/scene3d-fur.test.ts; Android checks the same file).
final class Scene3DFurTests: XCTestCase {
  static let root = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent()

  private func fixture() throws -> [String: Any] {
    let url = Self.root.appendingPathComponent("fixtures/scene3d/furMotion.expected.json")
    return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
  }

  private static func doubles(_ v: Any?) -> [Double] { (v as? [NSNumber])?.map(\.doubleValue) ?? [] }

  func testFurMotionMatchesSharedFixture() throws {
    let fx = try fixture()
    let m = try XCTUnwrap(fx["material"] as? [String: Double])
    let material = BBAScene3DFurMotionMaterial(
      furStiffness: m["furStiffness"] ?? 0, furDamping: m["furDamping"] ?? 0, furFlow: m["furFlow"] ?? 0,
      furFlowRotation: m["furFlowRotation"] ?? 0)
    let w = try XCTUnwrap(fx["wind"] as? [String: Any])
    let dir = Self.doubles(w["direction"])
    let wind = BBAScene3DWind(
      direction: (dir[0], dir[1], dir[2]), strength: (w["strength"] as? Double) ?? 0, gust: (w["gust"] as? Double) ?? 0)
    let cases = try XCTUnwrap(fx["cases"] as? [[String: Any]])
    XCTAssertFalse(cases.isEmpty)
    var checked = 0
    var maxError = 0.0
    for c in cases {
      let name = try XCTUnwrap(c["name"] as? String)
      let useWind = (c["wind"] as? Bool) ?? false
      let reduceMotion = (c["reduceMotion"] as? Bool) ?? false
      let frames = try XCTUnwrap(c["frames"] as? [[String: Any]])
      let expected = try XCTUnwrap(c["expected"] as? [[String: Any]])
      XCTAssertEqual(frames.count, expected.count, name)
      let dynamics = BBAScene3DFurDynamics()
      for (i, (frame, want)) in zip(frames, expected).enumerated() {
        let time = try XCTUnwrap((frame["time"] as? NSNumber)?.doubleValue)
        let u = dynamics.motion(
          key: "node", world: Self.doubles(frame["world"]), material: material, wind: useWind ? wind : nil,
          timeSec: time, reduceMotion: reduceMotion)
        for (key, got) in [("bend", u.bend), ("swirl", u.swirl), ("wind", u.wind)] {
          let ref = Self.doubles(want[key])
          XCTAssertEqual(ref.count, 4, "\(name)[\(i)].\(key)")
          for k in 0..<min(4, ref.count) {
            maxError = max(maxError, abs(got[k] - ref[k]))
            XCTAssertEqual(got[k], ref[k], accuracy: 1e-4, "\(name)[\(i)].\(key)[\(k)]")
          }
        }
        XCTAssertEqual(dynamics.active, want["active"] as? Bool, "\(name)[\(i)].active")
        checked += 1
      }
    }
    XCTAssertGreaterThan(checked, 100)
    print("[furMotion] \(checked) frames, max |Δ| \(maxError)")
  }

  func testFurFinsAndShellCountsMatchSharedFixture() throws {
    let fx = try fixture()
    let fins = try XCTUnwrap(fx["fins"] as? [String: Any])
    let built = BBAScene3DFur.buildFins(
      positions: Self.doubles(fins["positions"]), normals: Self.doubles(fins["normals"]), uvs: Self.doubles(fins["uvs"]),
      tangents: Self.doubles(fins["tangents"]), indices: Self.doubles(fins["indices"]).map { Int($0) })
    let want = try XCTUnwrap(fins["expected"] as? [String: Any])
    XCTAssertEqual(built.indices.map(Double.init), Self.doubles(want["indices"]))
    for (key, got) in [("positions", built.positions), ("normals", built.normals), ("fin", built.fin)] {
      let ref = Self.doubles(want[key])
      XCTAssertEqual(got.count, ref.count, key)
      for (a, b) in zip(got, ref) { XCTAssertEqual(Double(a), b, accuracy: 1e-6, key) }
    }
    let counts = try XCTUnwrap(fx["shellCounts"] as? [[String: Double]])
    XCTAssertFalse(counts.isEmpty)
    for s in counts {
      XCTAssertEqual(
        BBAScene3DFur.shellCount(
          pileLength: s["pileLength"] ?? 0, distance: s["distance"] ?? 0, fovDeg: s["fovDeg"] ?? 0,
          viewportHeight: s["viewportHeight"] ?? 0),
        Int(s["shells"] ?? 0), "\(s)")
    }
  }

  /// Fur settles to hang under gravity alone once the node stops (web "fur swings on after the node stops").
  func testFurSettlesUnderGravity() {
    let dynamics = BBAScene3DFurDynamics()
    let material = BBAScene3DFurMotionMaterial(furStiffness: 0.3, furDamping: 0.25)
    var world: [Double] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    for i in 0...20 {
      world[12] = Double(i) * 0.05
      _ = dynamics.motion(key: "n", world: world, material: material, wind: nil, timeSec: Double(i) / 60)
    }
    XCTAssertTrue(dynamics.active)
    var last = BBAScene3DFurMotionUniforms.zero
    for i in 1...240 {
      last = dynamics.motion(key: "n", world: world, material: material, wind: nil, timeSec: 20.0 / 60 + Double(i) / 60)
    }
    XCTAssertFalse(dynamics.active)
    XCTAssertEqual(last.bend.y, -0.9 * 0.7 * 0.7, accuracy: 1e-3)
    dynamics.endFrame(seen: [])
    XCTAssertFalse(dynamics.active)
  }

  func testWindAndFurMaterialFieldsParseAndValidate() throws {
    let doc = try BBADocument(json: """
    {"bba": 0, "name": "furWind", "fps": 60, "params": {}, "timelines": {},
     "scene3d": {"wind": {"direction": [0, 0, 1], "strength": 0.4},
       "camera": {"fov": 30, "position": [0, 0, 5], "lookAt": [0, 0, 0]}, "lights": [],
       "materials": {"m": {"fur": 0.05, "furStiffness": 0.2, "furDamping": 0.6, "furFlow": 0.5, "furFlowRotation": 1, "furClump": 0.8},
                     "d": {"fur": 0.05, "furStiffness": 3}},
       "nodes": [{"name": "ball", "type": "sphere", "radius": 1, "materials": ["m"]}]}}
    """)
    let scene = try BBAScene3DEvaluator.prepare(doc)
    let wind = try XCTUnwrap(scene.wind)
    XCTAssertEqual(wind, BBAScene3DWind(direction: (0, 0, 1), strength: 0.4, gust: 0.5))
    let m = try XCTUnwrap(scene.materials["m"])
    XCTAssertEqual([m.furStiffness, m.furDamping, m.furFlow, m.furFlowRotation, m.furClump], [0.2, 0.6, 0.5, 1, 0.8])
    let d = try XCTUnwrap(scene.materials["d"])
    XCTAssertEqual([d.furStiffness, d.furDamping, d.furFlow, d.furFlowRotation, d.furClump], [1, 0.35, 0, 0, 0.4])
    XCTAssertThrowsError(try BBADocument(json: """
    {"bba": 0, "name": "bad", "fps": 60, "params": {}, "timelines": {}, "scene3d": {"wind": {"strength": -1}, "nodes": []}}
    """))
    XCTAssertThrowsError(try BBADocument(json: """
    {"bba": 0, "name": "bad", "fps": 60, "params": {}, "timelines": {}, "scene3d": {"wind": {"gust": 2, "speed": 1}, "nodes": []}}
    """))
  }
}
