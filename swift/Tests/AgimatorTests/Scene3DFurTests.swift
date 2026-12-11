@testable import Agimator
import Foundation
import XCTest

/// Fur parity (spec/scene3d.md §4.1, Fur motion, Fur groom, Fur strands): `BBAScene3DFurDynamics`,
/// `BBAScene3DFur.colliders`, `buildGroom`, `buildStrands`, `hash` and `shellCount` replay `fixtures/scene3d/furMotion.expected.json`, generated from the web reference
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

  /// The groom (colliders and per-vertex comb and length) and outline strands of the fixture's furry body, in the
  /// scene's starting pose, as web `groomCase` builds them; and `hash` and `shellCount` samples.
  func testFurGroomStrandsAndShellCountsMatchSharedFixture() throws {
    let fx = try fixture()
    let groomFx = try XCTUnwrap(fx["groom"] as? [String: Any])
    let docObject = try XCTUnwrap(groomFx["document"])
    let json = try XCTUnwrap(String(data: JSONSerialization.data(withJSONObject: docObject), encoding: .utf8))
    let nodeName = try XCTUnwrap(groomFx["node"] as? String)
    let seam = try XCTUnwrap((groomFx["seam"] as? NSNumber)?.doubleValue)
    let strandDensity = try XCTUnwrap((groomFx["strandDensity"] as? NSNumber)?.doubleValue)
    let comb = try XCTUnwrap((groomFx["comb"] as? NSNumber)?.doubleValue)
    let want = try XCTUnwrap(groomFx["expected"] as? [String: Any])

    let scene = try BBAScene3DEvaluator.prepare(try BBADocument(json: json))
    let pose = BBAScene3DEvaluator.evaluateState(scene, state: scene.initialState)
    let worlds = BBAScene3DEvaluator.nodeWorldMatrices(scene, pose: pose)
    let colliders = BBAScene3DFur.colliders(nodes: scene.nodes, worlds: worlds)
    var checked = 0
    func near(_ got: [Double], _ ref: [Double], _ what: String) {
      XCTAssertEqual(got.count, ref.count, "\(what) length")
      for (i, (a, b)) in zip(got, ref).enumerated() where abs(a - b) > 1e-4 {
        XCTFail("\(what)[\(i)]: \(a) vs \(b)")
        return
      }
      checked += got.count
    }
    let wantColliders = try XCTUnwrap(want["colliders"] as? [[String: Any]])
    XCTAssertEqual(colliders.map { "\($0.node):\($0.kind.rawValue)" }, wantColliders.map { "\($0["node"] ?? ""):\($0["kind"] ?? "")" })
    for (i, (c, w)) in zip(colliders, wantColliders).enumerated() {
      near([c.scale.x, c.scale.y, c.scale.z], Self.doubles(w["scale"]), "colliders[\(i)].scale")
      near([c.size.x, c.size.y, c.size.z], Self.doubles(w["size"]), "colliders[\(i)].size")
      near(c.inverse, Self.doubles(w["inverse"]), "colliders[\(i)].inverse")
    }

    let spec = try XCTUnwrap(scene.nodeMap[nodeName])
    let mesh = try XCTUnwrap(BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: spec, pose: pose).first)
    // Web meshes hold Float32 positions and normals.
    let positions = mesh.positions.map { Double(Float($0)) }
    let normals = mesh.normals.map { Double(Float($0)) }
    let groom = BBAScene3DFur.buildGroom(
      positions: positions, normals: normals, world: try XCTUnwrap(worlds[nodeName]), colliders: colliders,
      node: nodeName, seam: seam, comb: comb)
    near(groom.map(Double.init), Self.doubles(want["groom"]), "groom")

    let strands = BBAScene3DFur.buildStrands(
      positions: positions, normals: normals, uvs: mesh.uvs.map { Double(Float($0)) }, tangents: [],
      indices: mesh.indices.map(Int.init), density: strandDensity, groom: groom)
    let wantStrands = try XCTUnwrap(want["strands"] as? [String: Any])
    XCTAssertEqual(strands.count, (wantStrands["count"] as? NSNumber)?.intValue)
    XCTAssertGreaterThan(strands.count, 0)
    XCTAssertEqual(strands.indices.map(Double.init), Self.doubles(wantStrands["indices"]))
    for (key, got) in [("positions", strands.positions), ("normals", strands.normals), ("strand", strands.strand), ("groom", strands.groom)] {
      near(got.map(Double.init), Self.doubles(wantStrands[key]), "strands.\(key)")
    }

    let hashes = try XCTUnwrap(fx["hashes"] as? [[String: Any]])
    XCTAssertFalse(hashes.isEmpty)
    for h in hashes {
      let a = try XCTUnwrap((h["a"] as? NSNumber)?.intValue), b = try XCTUnwrap((h["b"] as? NSNumber)?.intValue)
      XCTAssertEqual(BBAScene3DFur.hash(a, b), try XCTUnwrap((h["value"] as? NSNumber)?.doubleValue), "hash(\(a), \(b))")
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
    print("[furGroom] \(colliders.count) colliders, \(groom.count / 4) groomed vertices, \(strands.count) strands, \(checked) values")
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
       "materials": {"m": {"fur": 0.05, "furStiffness": 0.2, "furDamping": 0.6, "furFlow": 0.5, "furFlowRotation": 1, "furClump": 0.8,
                           "furComb": 0.7, "furSeam": 2, "furCurl": 0.9, "furStrands": 0},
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
    XCTAssertEqual([m.furComb, m.furSeam, m.furCurl, m.furStrands], [0.7, 2, 0.9, 0])
    XCTAssertEqual([d.furComb, d.furSeam, d.furCurl, d.furStrands], [0, 1, 0.25, 0.5])
    XCTAssertThrowsError(try BBADocument(json: """
    {"bba": 0, "name": "bad", "fps": 60, "params": {}, "timelines": {}, "scene3d": {"wind": {"strength": -1}, "nodes": []}}
    """))
    XCTAssertThrowsError(try BBADocument(json: """
    {"bba": 0, "name": "bad", "fps": 60, "params": {}, "timelines": {}, "scene3d": {"wind": {"gust": 2, "speed": 1}, "nodes": []}}
    """))
  }
}
