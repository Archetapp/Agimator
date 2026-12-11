@testable import Agimator
import Foundation
import XCTest

/// Face-rig parity (spec/scene3d.md §5.4, §5.6): `fixtures/scene3d/faceRig.expected.json` is written by the web
/// reference (`tools/bba/scene3d-face-fixture.ts`): tube morph targets driven by state `morph.*` channels, and tube
/// meshes before and after `conformTo` onto a sphere and a waving waveSphere.
final class Scene3DFaceRigConformanceTests: XCTestCase {
  static let tolerance = 1e-4

  private func faceDocument() throws -> BBADocument {
    let url = Scene3DConformanceTests.root.appendingPathComponent("fixtures/scene3d/faceRig.bba.json")
    return try BBADocument(json: String(contentsOf: url, encoding: .utf8))
  }

  private func approxVec(_ actual: [Double], _ expected: [Double], _ label: String, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(actual.count, expected.count, "\(label) length", file: file, line: line)
    for (i, e) in expected.enumerated() where i < actual.count {
      XCTAssertEqual(actual[i], e, accuracy: Self.tolerance, "\(label)[\(i)]", file: file, line: line)
    }
  }

  private func checkSamples(_ mesh: BBAScene3DEvaluator.IndexedMesh, _ samples: [[String: Any]], stride: Int, _ label: String) throws {
    let count = mesh.positions.count / 3
    XCTAssertEqual(samples.count, (count + stride - 1) / stride, "\(label) sample count")
    for s in samples {
      let v = try XCTUnwrap(s["vertex"] as? Int)
      approxVec(Array(mesh.positions[(v * 3)..<(v * 3 + 3)]), try XCTUnwrap(s["position"] as? [Double]), "\(label)[\(v)].position")
      approxVec(Array(mesh.normals[(v * 3)..<(v * 3 + 3)]), try XCTUnwrap(s["normal"] as? [Double]), "\(label)[\(v)].normal")
    }
  }

  func testFaceRigMatchesExpectedMorphedTubesAndConformedMeshes() throws {
    let doc = try faceDocument()
    let scene = try BBAScene3DEvaluator.prepare(doc)
    let expURL = Scene3DConformanceTests.root.appendingPathComponent("fixtures/scene3d/faceRig.expected.json")
    let expected = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: expURL)) as? [String: Any])
    let stride = try XCTUnwrap(expected["stride"] as? Int)
    let states = try XCTUnwrap(expected["states"] as? [String: [String: Any]])
    XCTAssertEqual(Set(states.keys), ["closed", "half", "open"])
    var checkedConformed = 0
    for (stateName, stateExp) in states {
      let pose = BBAScene3DEvaluator.evaluateState(scene, state: stateName)
      let tubes = try XCTUnwrap(stateExp["tubes"] as? [String: [String: Any]])
      XCTAssertEqual(Set(tubes.keys), ["lipLine", "lowerLip", "stitch"])
      for (name, exp) in tubes {
        let label = "\(stateName).\(name)"
        let node = try XCTUnwrap(scene.nodeMap[name], label)
        XCTAssertEqual(node.type, .tube)
        let t = pose.nodes[name] ?? node.base

        let expWeights = try XCTUnwrap(exp["morphWeights"] as? [String: Double])
        XCTAssertEqual(Set(t.morphWeights.keys), Set(expWeights.keys), "\(label) morph weight names")
        for (k, w) in expWeights {
          XCTAssertEqual(t.morphWeights[k] ?? .nan, w, accuracy: Self.tolerance, "\(label).morphWeights.\(k)")
        }

        let path = BBAScene3DEvaluator.morphTubePath(node.path, morphTargets: node.morphTargetsVec3, morphWeights: t.morphWeights)
        let expPath = try XCTUnwrap(exp["path"] as? [[Double]])
        XCTAssertEqual(path.count, expPath.count, "\(label) path length")
        for (i, p) in expPath.enumerated() where i < path.count {
          approxVec([path[i].x, path[i].y, path[i].z], p, "\(label).path[\(i)]")
        }

        let local = try XCTUnwrap(BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: node, pose: pose, conform: false).first, label)
        XCTAssertEqual(local.positions.count / 3, exp["vertexCount"] as? Int, "\(label) vertexCount")
        XCTAssertEqual(local.indices.count, exp["indexCount"] as? Int, "\(label) indexCount")
        try checkSamples(local, try XCTUnwrap(exp["local"] as? [[String: Any]]), stride: stride, "\(label).local")

        if let conformedExp = exp["conformed"] as? [[String: Any]] {
          XCTAssertNotNil(node.conformTo, label)
          let conformed = try XCTUnwrap(BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: node, pose: pose).first, label)
          try checkSamples(conformed, conformedExp, stride: stride, "\(label).conformed")
          checkedConformed += 1
        } else {
          XCTAssertNil(node.conformTo, "\(label) conforms but has no expected conformed mesh")
        }
      }
    }
    XCTAssertEqual(checkedConformed, 6)
  }

  func testAttachToParsesIntoTheModels() throws {
    let scene = try BBAScene3DEvaluator.prepare(try faceDocument())
    XCTAssertEqual(scene.nodeMap["lipLine"]?.attachTo, "muzzle")
    XCTAssertEqual(scene.nodeMap["mouthHole"]?.attachTo, "lipLine")
    XCTAssertNil(scene.nodeMap["stitch"]?.attachTo)
  }

  func testTubeMorphWeightsSkipTinyAndMismatchedTargets() {
    let path: [BBAVec3] = [(0, 0, 0), (1, 0, 0)]
    let targets: [String: [BBAVec3]] = ["up": [(0, 1, 0), (1, 1, 0)], "short": [(5, 5, 5)]]
    let moved = BBAScene3DEvaluator.morphTubePath(path, morphTargets: targets, morphWeights: ["up": -0.5, "short": 1, "tiny": 1])
    XCTAssertEqual(moved[0].y, -0.5, accuracy: 1e-12)
    XCTAssertEqual(moved[1].x, 1, accuracy: 1e-12)
    let rest = BBAScene3DEvaluator.morphTubePath(path, morphTargets: targets, morphWeights: ["up": 1e-7, "short": .nan])
    XCTAssertEqual(rest.map { $0.y }, [0, 0])
  }

  private func issues(_ nodesJSON: String) -> [String] {
    let json = """
    {"bba": 0, "name": "faceTest", "fps": 60, "params": {}, "targets": {"transition": {}}, "timelines": {},
     "scene3d": {"nodes": \(nodesJSON)}}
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

  func testFaceRigValidationNamesTheBrokenField() throws {
    let found = issues("""
    [
      {"name": "head", "type": "group", "attachTo": "chin", "children": [
        {"name": "muzzle", "type": "sphere", "attachTo": "head"},
        {"name": "lip", "type": "tube", "path": [[0, 0, 0], [1, 0, 0], [2, 0, 0]],
         "morphTargets": {"open": [[0, 1, 0], [1, 1, 0]], "Bad": [[0, 0, 0], [1, 0, 0], [2, 0, 0]]}, "attachTo": "ghost"},
        {"name": "loop", "type": "sphere", "attachTo": "loop"},
        {"name": "chin", "type": "sphere"}
      ]},
      {"name": "stray", "type": "sphere", "attachTo": 3}
    ]
    """)
    func has(_ fragment: String) {
      XCTAssertTrue(found.contains { $0.contains(fragment) }, "expected an issue containing \(fragment) in:\n\(found.joined(separator: "\n"))")
    }
    func hasNot(_ fragment: String) {
      XCTAssertFalse(found.contains { $0.contains(fragment) }, "unexpected issue containing \(fragment) in:\n\(found.joined(separator: "\n"))")
    }
    has("children[1].morphTargets.open: Must have 3 [x, y, z] points matching path")
    has("children[1].morphTargets.Bad: \"Bad\" must be camelCase")
    has("children[1].attachTo: No node named \"ghost\"")
    has("children[2].attachTo: \"loop\" can't attach to \"loop\", which it contains")
    has("scene3d.nodes[0].attachTo: \"head\" can't attach to \"chin\", which it contains")
    has("scene3d.nodes[1].attachTo: Must be a node name")
    // Attaching to an ancestor is fine.
    hasNot("children[0].attachTo")

    XCTAssertEqual(issues("""
    [{"name": "head", "type": "group", "children": [
      {"name": "muzzle", "type": "sphere", "attachTo": "head"},
      {"name": "lip", "type": "tube", "path": [[0, 0, 0], [1, 0, 0]], "morphTargets": {"open": [[0, 1, 0], [1, 1, 0]]}, "morphWeights": {"open": 0.5}, "attachTo": "muzzle"}
    ]}]
    """), [])
  }
}
