@testable import Agimator
import Foundation
import XCTest

/// glTF skin parity (spec/scene3d.md §5.5, §5.7): `fixtures/scene3d/gltfSkin.bba.json` is a document the glTF
/// importer wrote (sparse skin weights, imported clips), and `gltfSkin.expected.json` holds the skinned vertices the
/// web reference computes for it (`buildGltfSkinExpected` in `tools/bba/scene3d-gltf-fixture.ts`).
final class Scene3DGltfSkinConformanceTests: XCTestCase {
  static let tolerance = 1e-4

  private func gltfDocument() throws -> BBADocument {
    let url = Scene3DConformanceTests.root.appendingPathComponent("fixtures/scene3d/gltfSkin.bba.json")
    return try BBADocument(json: String(contentsOf: url, encoding: .utf8))
  }

  private func approxVec(_ actual: [Double], _ expected: [Double], _ label: String, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(actual.count, expected.count, "\(label) length", file: file, line: line)
    for (i, e) in expected.enumerated() where i < actual.count {
      XCTAssertEqual(actual[i], e, accuracy: Self.tolerance, "\(label)[\(i)]", file: file, line: line)
    }
  }

  private func xformPoint(_ m: [Double], _ p: ArraySlice<Double>) -> [Double] {
    let x = p[p.startIndex], y = p[p.startIndex + 1], z = p[p.startIndex + 2]
    return [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
    ]
  }

  func testGltfSkinMatchesExpectedSkinnedVerticesMorphWeightsAndRigidProp() throws {
    let doc = try gltfDocument()
    let scene = try BBAScene3DEvaluator.prepare(doc)
    let expURL = Scene3DConformanceTests.root.appendingPathComponent("fixtures/scene3d/gltfSkin.expected.json")
    let expected = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: expURL)) as? [String: Any])
    let skinned = try XCTUnwrap(expected["skinned"] as? String)
    let body = try XCTUnwrap(scene.nodeMap[skinned])
    XCTAssertNotNil(body.skin?.weights, "\(skinned) has explicit (sparse) weights")
    let hatNode = try XCTUnwrap(scene.nodeMap["hat"])
    let samples = try XCTUnwrap(expected["samples"] as? [[String: Any]])
    XCTAssertEqual(samples.count, 8)

    var checkedVertices = 0
    for sample in samples {
      let stateName = try XCTUnwrap(sample["state"] as? String)
      let frame = try XCTUnwrap(sample["frame"] as? Double)
      let label = "\(stateName)@\(frame)"
      let state = try XCTUnwrap(scene.states[stateName], label)
      let statePose = BBAScene3DEvaluator.evaluateState(scene, state: stateName)
      var pose = statePose
      if let tlName = state.timeline {
        let tl = try doc.timeline(tlName)
        pose = BBAScene3DEvaluator.evaluateIdleFrame(scene, basePose: statePose, frame: tl.sample(atFrame: frame))
      }
      let solved = BBAScene3DRig.solve(scene, pose: pose)
      let worlds = BBAScene3DRig.worldMatrices(scene, nodes: solved.nodes)

      let expWeights = try XCTUnwrap(sample["morphWeights"] as? [String: Double])
      let actualWeights = solved.nodes[skinned]?.morphWeights ?? [:]
      XCTAssertEqual(Set(actualWeights.keys), Set(expWeights.keys), "\(label) morph weight names")
      for (k, w) in expWeights {
        XCTAssertEqual(actualWeights[k] ?? .nan, w, accuracy: Self.tolerance, "\(label).morphWeights.\(k)")
      }

      let mesh = try XCTUnwrap(BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: body, pose: solved).first, label)
      let m = try XCTUnwrap(worlds[skinned], label)
      for v in try XCTUnwrap(sample["vertices"] as? [[String: Any]]) {
        let i = try XCTUnwrap(v["vertex"] as? Int)
        XCTAssertLessThan(i * 3 + 2, mesh.positions.count, "\(label) vertex \(i)")
        guard i * 3 + 2 < mesh.positions.count else { continue }
        approxVec(xformPoint(m, mesh.positions[(i * 3)..<(i * 3 + 3)]), try XCTUnwrap(v["position"] as? [Double]), "\(label).\(skinned)[\(i)]")
        checkedVertices += 1
      }

      let hat = try XCTUnwrap(BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: hatNode, pose: solved).first, label)
      approxVec(xformPoint(try XCTUnwrap(worlds["hat"]), hat.positions[12..<15]), try XCTUnwrap(sample["hatApex"] as? [Double]), "\(label).hatApex")
    }
    XCTAssertGreaterThan(checkedVertices, 0)
  }

  private func issues(_ weights: String) -> [String] {
    let json = """
    {"bba": 0, "name": "skinTest", "fps": 60, "params": {}, "targets": {"transition": {}}, "timelines": {},
     "scene3d": {"nodes": [
       {"name": "a", "type": "joint", "children": [{"name": "b", "type": "joint", "position": [0, 1, 0]}]},
       {"name": "m", "type": "mesh", "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0]], "faces": [[0, 1, 2]],
        "skin": {"joints": ["a", "b"], "weights": \(weights)}}
     ]}}
    """
    do {
      _ = try BBADocument(json: json)
      return []
    } catch let error as BBALoadError {
      return error.issues.map { "\($0.path): \($0.message)" }
    } catch {
      XCTFail("unexpected error \(error)")
      return []
    }
  }

  func testSparseSkinWeightRowsValidate() throws {
    let message = "scene3d.nodes[1].skin.weights: Must have 3 rows (one per vertex), each 2 non-negative numbers (one per joint) or [jointIndex, weight] pairs with distinct indices from 0 to 1"
    for (label, rows) in [
      ("duplicate index", "[[[0, 1], [0, 0.5]], [1, 0], [[1, 1]]]"),
      ("out-of-range index", "[[[2, 1]], [1, 0], [[1, 1]]]"),
      ("negative index", "[[[-1, 1]], [1, 0], [[1, 1]]]"),
      ("fractional index", "[[[0.5, 1]], [1, 0], [[1, 1]]]"),
      ("negative weight", "[[[0, -1]], [1, 0], [[1, 1]]]"),
      ("short pair", "[[[0]], [1, 0], [[1, 1]]]"),
      ("mixed row", "[[1, [1, 0.5]], [1, 0], [[1, 1]]]"),
      ("wrong dense length", "[[1], [1, 0], [[1, 1]]]"),
    ] {
      XCTAssertEqual(issues(rows), [message], label)
    }
    XCTAssertEqual(issues("[[], [1, 0], [[1, 0.25], [0, 0.75]]]"), [])
  }

  func testSparseRowsExpandToDenseRows() throws {
    let json = """
    {"bba": 0, "name": "skinTest", "fps": 60, "params": {}, "targets": {"transition": {}}, "timelines": {},
     "scene3d": {"nodes": [
       {"name": "a", "type": "joint", "children": [{"name": "b", "type": "joint", "position": [0, 1, 0]}]},
       {"name": "m", "type": "mesh", "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0]], "faces": [[0, 1, 2]],
        "skin": {"joints": ["a", "b"], "weights": [[], [1, 0], [[1, 0.25], [0, 0.75]]]}}
     ]}}
    """
    let scene = try BBAScene3DEvaluator.prepare(try BBADocument(json: json))
    XCTAssertEqual(scene.nodeMap["m"]?.skin?.weights, [[], [1, 0], [0.75, 0.25]])
  }
}
