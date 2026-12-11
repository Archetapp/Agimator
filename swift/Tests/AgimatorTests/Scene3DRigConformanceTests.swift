@testable import Agimator
import Foundation
import XCTest

/// Character rigging parity (spec/scene3d.md §5.5, §6.3.1, §6.7): `fixtures/scene3d/characterRig.expected.json` is
/// written by the web reference; every value here is computed the way `web/test/scene3d-rig.test.ts` computes it.
final class Scene3DRigConformanceTests: XCTestCase {
  static let tolerance = 1e-4

  private func rigDocument() throws -> BBADocument {
    let url = Scene3DConformanceTests.root.appendingPathComponent("fixtures/scene3d/characterRig.bba.json")
    return try BBADocument(json: String(contentsOf: url, encoding: .utf8))
  }

  private func restPose(_ scene: BBAScene3D) -> BBAScene3DEvaluatedPose {
    BBAScene3DEvaluatedPose(nodes: [:], cameraPosition: (0, 0, 0), cameraLookAt: (0, 0, 0), cameraFov: 30, peel: nil, materials: nil)
  }

  private func approx(_ actual: Double, _ expected: Double, _ label: String, eps: Double = tolerance, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(actual, expected, accuracy: eps, label, file: file, line: line)
  }

  private func approxVec(_ actual: [Double], _ expected: [Double], _ label: String, eps: Double = tolerance, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(actual.count >= expected.count, true, "\(label) length", file: file, line: line)
    for (i, e) in expected.enumerated() where i < actual.count {
      XCTAssertEqual(actual[i], e, accuracy: eps, "\(label)[\(i)]", file: file, line: line)
    }
  }

  private func vec(_ v: BBAVec3) -> [Double] { [v.x, v.y, v.z] }

  func testCharacterRigMatchesExpectedHeadsWeightsSolvesSkinsLayersAndSprings() throws {
    let doc = try rigDocument()
    let scene = try BBAScene3DEvaluator.prepare(doc)
    let expURL = Scene3DConformanceTests.root.appendingPathComponent("fixtures/scene3d/characterRig.expected.json")
    let expected = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: expURL)) as? [String: Any])

    // Bind-pose joint heads.
    let bind = BBAScene3DRig.bindMatrices(scene)
    let bindHeads = try XCTUnwrap(expected["bindHeads"] as? [String: [Double]])
    for (name, head) in bindHeads {
      let node = try XCTUnwrap(scene.nodeMap[name], name)
      approxVec(vec(BBAScene3DRig.nodeHead(node, world: try XCTUnwrap(bind[name]))), head, "bindHeads.\(name)")
    }

    // Auto-weights: joint order and values per sampled vertex.
    let autoWeights = try XCTUnwrap(expected["autoWeights"] as? [String: [String: Any]])
    for (name, exp) in autoWeights {
      let node = try XCTUnwrap(scene.nodeMap[name])
      let skin = try XCTUnwrap(node.skin)
      var bare = node
      bare.skin = nil
      let rest = try XCTUnwrap(BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: bare, pose: restPose(scene), conform: false).first)
      XCTAssertEqual(rest.positions.count / 3, exp["vertices"] as? Int, "\(name) vertex count")
      let w = BBAScene3DRig.skinWeights(scene, node: node, slot: 0, positions: rest.positions)
      for s in try XCTUnwrap(exp["samples"] as? [[String: Any]]) {
        let v = try XCTUnwrap(s["vertex"] as? Int)
        let joints = (0..<w.k).map { skin.joints[w.joints[v * w.k + $0]] }
        XCTAssertEqual(joints, s["joints"] as? [String], "\(name)[\(v)] joints")
        approxVec(Array(w.weights[(v * w.k)..<(v * w.k + w.k)]), try XCTUnwrap(s["weights"] as? [Double]), "\(name)[\(v)] weights")
      }
    }

    // Rig-solved poses: states, a transition, a dance loop with the upper-body layer (override and additive).
    let dance = try doc.timeline("dance")
    let talk = try doc.timeline("talk")
    let toCrouch = try doc.timeline("toCrouch")
    let upper = try XCTUnwrap(scene.layers.first)
    let standRest = BBAScene3DEvaluator.evaluateState(scene, state: "stand")
    let crouchRest = BBAScene3DEvaluator.evaluateState(scene, state: "crouch")
    func poseFor(_ p: [String: Any]) -> BBAScene3DEvaluatedPose {
      if p["label"] as? String == "standRest" { return standRest }
      if p["label"] as? String == "crouchRest" { return crouchRest }
      if let tf = p["transitionFrame"] as? Double {
        return BBAScene3DEvaluator.evaluateTransitionToPose(scene, startPose: standRest, endPose: crouchRest, frame: toCrouch.sample(atFrame: tf))
      }
      let base = BBAScene3DEvaluator.evaluateIdleFrame(scene, basePose: standRest, frame: dance.sample(atFrame: p["danceFrame"] as? Double ?? 0))
      guard p["layer"] != nil else { return base }
      var layer = upper
      if let mode = p["mode"] as? String { layer.mode = mode }
      return BBAScene3DEvaluator.applyLayer(
        scene, restPose: standRest, pose: base, layer: layer, frame: talk.sample(atFrame: p["talkFrame"] as? Double ?? 0),
        weight: p["weight"] as? Double ?? upper.weight)
    }
    let poses = try XCTUnwrap(expected["poses"] as? [[String: Any]])
    XCTAssertFalse(poses.isEmpty)
    for p in poses {
      let label = p["label"] as? String ?? "?"
      let solved = BBAScene3DRig.solve(scene, pose: poseFor(p))
      XCTAssertTrue(solved.rigSolved, label)
      let worlds = BBAScene3DRig.worldMatrices(scene, nodes: solved.nodes)
      for (name, exp) in try XCTUnwrap(p["nodes"] as? [String: [String: [Double]]]) {
        let t = try XCTUnwrap(solved.nodes[name], "\(label).\(name)")
        let node = try XCTUnwrap(scene.nodeMap[name])
        let world = try XCTUnwrap(worlds[name])
        approxVec([t.translateX, t.translateY, t.translateZ], try XCTUnwrap(exp["translate"]), "\(label).\(name).translate")
        approxVec([t.rotateX, t.rotateY, t.rotateZ], try XCTUnwrap(exp["rotate"]), "\(label).\(name).rotate")
        approxVec(vec(BBAScene3DRig.nodeHead(node, world: world)), try XCTUnwrap(exp["head"]), "\(label).\(name).head")
        approxVec(Array(world[12..<15]), try XCTUnwrap(exp["origin"]), "\(label).\(name).origin")
      }
      for (name, samples) in try XCTUnwrap(p["skinned"] as? [String: [[String: Any]]]) {
        let mesh = try XCTUnwrap(BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: try XCTUnwrap(scene.nodeMap[name]), pose: solved).first)
        for s in samples {
          let v = try XCTUnwrap(s["vertex"] as? Int)
          approxVec(Array(mesh.positions[(v * 3)..<(v * 3 + 3)]), try XCTUnwrap(s["position"] as? [Double]), "\(label).\(name)[\(v)].position")
          approxVec(Array(mesh.normals[(v * 3)..<(v * 3 + 3)]), try XCTUnwrap(s["normal"] as? [Double]), "\(label).\(name)[\(v)].normal")
        }
      }
    }

    // A fixed-step springFollow sequence on one persistent rig state.
    let spring = try XCTUnwrap(expected["spring"] as? [String: Any])
    let dt = try XCTUnwrap(spring["dt"] as? Double)
    let state = BBAScene3DRigState()
    for f in try XCTUnwrap(spring["frames"] as? [[String: Any]]) {
      let frame = try XCTUnwrap(f["frame"] as? Int)
      var pose = BBAScene3DEvaluator.evaluateState(scene, state: "stand")
      pose.nodes["bodyCtrl"]!.translateX += try XCTUnwrap(f["bodyCtrlX"] as? Double)
      let solved = BBAScene3DRig.solve(scene, pose: pose, state: state, dt: frame == 0 ? 0 : dt)
      let ear = try XCTUnwrap(solved.nodes["earL"])
      approxVec([ear.rotateX, ear.rotateY, ear.rotateZ], try XCTUnwrap(f["earLRotate"] as? [Double]), "spring@\(frame)")
      XCTAssertEqual(state.settled, f["settled"] as? Bool, "spring@\(frame).settled")
    }
  }

  func testPivotTurnsAboutThePivotAndRenderersGetTheMatchingTranslation() throws {
    let json = """
    {"bba": 0, "name": "rigTest", "fps": 60, "params": {}, "targets": {"transition": {}}, "timelines": {},
     "scene3d": {"nodes": [
       {"name": "head", "type": "sphere", "position": [1, 2, 3], "pivot": [0, -0.5, 0], "rotation": [0, 0, \(Double.pi / 2)], "scale": [2, 2, 2]},
       {"name": "b", "type": "sphere", "position": [1, 2, 3], "rotation": [0.3, 0, 0]}
     ]}}
    """
    let scene = try BBAScene3DEvaluator.prepare(try BBADocument(json: json))
    let node = try XCTUnwrap(scene.nodeMap["head"])
    let m = BBAScene3DRig.localMatrix(node: node, node.base)
    approx(m[4] * -0.5 + m[12], 1, "pivot.x")
    approx(m[5] * -0.5 + m[13], 1.5, "pivot.y")
    approxVec(vec(BBAScene3DRig.pivotTranslation(node: node, node.base)), [0, 1.5, 3], "pivotTranslation")
    let plain = try XCTUnwrap(scene.nodeMap["b"])
    approxVec(vec(BBAScene3DRig.pivotTranslation(node: plain, plain.base)), [1, 2, 3], "noPivot")
  }

  func testRigValidationNamesTheBrokenField() throws {
    let json = """
    {"bba": 0, "name": "rigTest", "fps": 60, "params": {}, "targets": {"transition": {}}, "timelines": {},
     "scene3d": {
       "nodes": [
         {"name": "thigh", "type": "joint", "children": [{"name": "shin", "type": "joint", "position": [0, -0.5, 0], "children": [{"name": "ctrlInside", "type": "group"}]}]},
         {"name": "ctrl", "type": "group"},
         {"name": "slab", "type": "box", "skin": {"joints": ["thigh"]}},
         {"name": "skinMesh", "type": "mesh", "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0]], "faces": [[0, 1, 2]], "skin": {"joints": ["thigh", "nope"], "weights": [[1, 0]], "influences": 7}},
         {"name": "bone", "type": "joint", "length": [1]},
         {"name": "ball", "type": "sphere", "length": 1},
         {"name": "torso", "type": "sphere", "skin": {"joints": ["spine"]}, "children": [{"name": "spine", "type": "joint"}]}
       ],
       "constraints": [
         {"type": "ik", "chain": ["shin", "thigh"], "target": "ctrl"},
         {"type": "ik", "chain": ["thigh", "shin"], "target": "ctrlInside"},
         {"type": "ik", "chain": ["thigh"], "target": "ctrl"},
         {"type": "pin", "node": "ctrl", "axes": "xw"},
         {"type": "springFollow", "node": "ghost", "mode": "wobble"}
       ],
       "layers": [
         {"name": "upper", "mask": ["thigh", "missing"], "timeline": "nope", "mode": "blend"},
         {"name": "upper", "mask": []}
       ]
     }}
    """
    var issues: [String] = []
    do {
      _ = try BBADocument(json: json)
      XCTFail("expected validation issues")
    } catch let error as BBALoadError {
      issues = error.issues.map { "\($0.path): \($0.message)" }
    }
    func has(_ fragment: String) {
      XCTAssertTrue(issues.contains { $0.contains(fragment) }, "expected an issue containing \(fragment) in:\n\(issues.joined(separator: "\n"))")
    }
    has("nodes[2].skin: skin needs a surface that bends")
    has("No node named \"nope\"")
    has("skin.weights: Must have 3 rows")
    has("skin.influences: Must be a whole number from 1 to 4")
    has("nodes[4].length: Must be a number or expression")
    has("nodes[5].length: length is only for joint nodes")
    has("\"spine\" can't drive the skin of \"torso\"")
    has("\"thigh\" must be a descendant of \"shin\"")
    has("can't sit inside the chain it moves")
    has("constraints[2].chain: Needs exactly two node names")
    has("constraints[3].axes: Must name world axes")
    has("constraints[4].node: No node named \"ghost\"")
    has("constraints[4].mode: Must be \"rotate\" or \"translate\"")
    has("layers[0].mask: No node named \"missing\"")
    has("layers[0].timeline: No timeline named \"nope\"")
    has("layers[0].mode: Must be \"override\" or \"additive\"")
    has("layers[1].name: Duplicate layer name \"upper\"")
    has("layers[1].mask: Needs a non-empty list of node names")
  }

  func testTwoBoneIKReachesAndStraightensOutOfRange() throws {
    let scene = try BBAScene3DEvaluator.prepare(try rigDocument())
    var pose = BBAScene3DEvaluator.evaluateState(scene, state: "crouch")
    pose.nodes["footLCtrl"]!.translateX = -0.4
    pose.nodes["footLCtrl"]!.translateZ = 0.2
    let w = BBAScene3DRig.worldMatrices(scene, nodes: BBAScene3DRig.solve(scene, pose: pose).nodes)
    func head(_ n: String) -> [Double] { vec(BBAScene3DRig.nodeHead(scene.nodeMap[n]!, world: w[n]!)) }
    let foot = head("footL"), knee = head("shinL"), hip = head("thighL")
    approxVec(foot, head("footLCtrl"), "foot reaches target")
    func dist(_ a: [Double], _ b: [Double]) -> Double { sqrt(zip(a, b).map { ($0 - $1) * ($0 - $1) }.reduce(0, +)) }
    approx(dist(knee, hip), 0.45, "thigh length")
    approx(dist(foot, knee), 0.45, "shin length")
    XCTAssertGreaterThan(knee[2], hip[2], "knee bends toward the pole")

    var far = BBAScene3DEvaluator.evaluateState(scene, state: "stand")
    far.nodes["footLCtrl"]!.translateY = -3
    let fw = BBAScene3DRig.worldMatrices(scene, nodes: BBAScene3DRig.solve(scene, pose: far).nodes)
    let fFoot = vec(BBAScene3DRig.nodeHead(scene.nodeMap["footL"]!, world: fw["footL"]!))
    let fHip = vec(BBAScene3DRig.nodeHead(scene.nodeMap["thighL"]!, world: fw["thighL"]!))
    approx(dist(fFoot, fHip), 0.9, "full reach", eps: 1e-3)
  }

  func testPinHoldsTheWorldPositionAndASolvedPoseIsNotSolvedTwice() throws {
    let scene = try BBAScene3DEvaluator.prepare(try rigDocument())
    var step = BBAScene3DEvaluator.evaluateState(scene, state: "stand")
    step.nodes["bodyCtrl"]!.translateX = 0.4
    step.nodes["footRCtrl"]!.translateY += 0.1
    let stepped = BBAScene3DRig.solve(scene, pose: step)
    let sw = BBAScene3DRig.worldMatrices(scene, nodes: stepped.nodes)
    approxVec(vec(BBAScene3DRig.nodeHead(scene.nodeMap["footRCtrl"]!, world: sw["footRCtrl"]!)), [0.18, 0.15, 0], "pinned + own lift")
    // A solved pose comes back unchanged, even with spring state.
    let again = BBAScene3DRig.solve(scene, pose: stepped, state: BBAScene3DRigState(), dt: 1)
    XCTAssertEqual(again.nodes["earL"], stepped.nodes["earL"])
    XCTAssertEqual(again.nodes["thighR"], stepped.nodes["thighR"])
  }

  func testSkinningKeepsTheBindPoseAndFollowsItsJoints() throws {
    let scene = try BBAScene3DEvaluator.prepare(try rigDocument())
    let leg = try XCTUnwrap(scene.nodeMap["legL"])
    var bare = leg
    bare.skin = nil
    let unskinned = try XCTUnwrap(BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: bare, pose: restPose(scene), conform: false).first)
    let atBind = try XCTUnwrap(BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: leg, pose: restPose(scene)).first)
    approxVec(atBind.positions, unskinned.positions, "bind positions", eps: 1e-9)
    // glTF semantics: moving the skinned node itself doesn't move its surface in world space.
    let pose = BBAScene3DEvaluator.evaluateState(scene, state: "stand")
    var moved = pose
    moved.nodes["legL"]!.translateX = 2
    let before = BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: leg, pose: BBAScene3DRig.solve(scene, pose: pose))[0]
    let solvedMoved = BBAScene3DRig.solve(scene, pose: moved)
    let after = BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: leg, pose: solvedMoved)[0]
    let wb = BBAScene3DRig.worldMatrices(scene, nodes: pose.nodes)["legL"]!
    let wa = BBAScene3DRig.worldMatrices(scene, nodes: solvedMoved.nodes)["legL"]!
    for i in stride(from: 0, to: before.positions.count, by: 30) {
      let pb = BBAScene3DRig.xformPoint(wb, (before.positions[i], before.positions[i + 1], before.positions[i + 2]))
      let pa = BBAScene3DRig.xformPoint(wa, (after.positions[i], after.positions[i + 1], after.positions[i + 2]))
      approxVec(vec(pa), vec(pb), "vertex \(i / 3)", eps: 1e-9)
    }
  }

  func testSpringsStepInFixedSubstepsWhateverTheFrameRate() throws {
    let scene = try BBAScene3DEvaluator.prepare(try rigDocument())
    func run(_ fps: Int) -> Double {
      let state = BBAScene3DRigState()
      _ = BBAScene3DRig.solve(scene, pose: BBAScene3DEvaluator.evaluateState(scene, state: "stand"), state: state, dt: 0)
      var r = 0.0
      for _ in 0..<(fps / 2) {
        var pose = BBAScene3DEvaluator.evaluateState(scene, state: "stand")
        pose.nodes["bodyCtrl"]!.translateX = 0.3
        r = BBAScene3DRig.solve(scene, pose: pose, state: state, dt: 1 / Double(fps)).nodes["earL"]!.rotateZ
      }
      return r
    }
    approx(run(60), run(120), "60 vs 120 fps", eps: 1e-9)
    approx(run(60), run(240), "60 vs 240 fps", eps: 1e-9)
  }

  func testLayersDriveOnlyTheirMask() throws {
    let doc = try rigDocument()
    let scene = try BBAScene3DEvaluator.prepare(doc)
    let rest = BBAScene3DEvaluator.evaluateState(scene, state: "stand")
    let base = BBAScene3DEvaluator.evaluateIdleFrame(scene, basePose: rest, frame: try doc.timeline("dance").sample(atFrame: 15))
    let talkFrame = try doc.timeline("talk").sample(atFrame: 10)
    var layer = try XCTUnwrap(scene.layers.first)
    let full = BBAScene3DEvaluator.applyLayer(scene, restPose: rest, pose: base, layer: layer, frame: talkFrame, weight: 1)
    approx(full.nodes["neck"]!.rotateY, 0.3, "override neck yaw = talk")
    approx(full.nodes["neck"]!.rotateX, 0, "override drops the dance's neck nod")
    approx(full.nodes["bodyCtrl"]!.translateX, base.nodes["bodyCtrl"]!.translateX, "unmasked body keeps dancing")
    layer.mode = "additive"
    let half = BBAScene3DEvaluator.applyLayer(scene, restPose: rest, pose: base, layer: layer, frame: talkFrame, weight: 0.5)
    approx(half.nodes["neck"]!.rotateY, 0.15, "additive half talk yaw")
    approx(half.nodes["neck"]!.rotateX, base.nodes["neck"]!.rotateX, "additive keeps the dance nod")
  }

  func testRaycastSeesTheRigSolvedSkinnedCharacter() throws {
    let scene = try BBAScene3DEvaluator.prepare(try rigDocument())
    let pose = BBAScene3DEvaluator.evaluateState(scene, state: "crouch")
    XCTAssertNotNil(BBAScene3DEvaluator.raycast(scene, pose: pose, normalizedX: 0.5, normalizedY: 0.45, aspect: 1))
  }

  @MainActor
  func testControllerPlaysFadesAndStopsLayers() throws {
    let controller = try BBAScene3DController(document: try rigDocument())
    defer { controller.stop() }
    var now = 1000.0
    controller.clockNow = { now }
    XCTAssertEqual(controller.playingLayers.map(\.name), ["upper"], "a layer with a timeline starts playing")
    controller.stopLayer("upper")
    XCTAssertTrue(controller.playingLayers.isEmpty)

    XCTAssertTrue(controller.playLayer("upper", blendMs: 0))
    now += 0.2
    controller.stopLayer("upper", blendMs: 200)
    now += 0.1
    XCTAssertEqual(controller.playingLayers.count, 1, "still fading out")
    approx(controller.playingLayers[0].weight, 0.375, "weight halfway through the fade")
    now += 0.2
    controller.snap(to: "stand") // presents a frame, which drops the finished fade
    XCTAssertTrue(controller.playingLayers.isEmpty, "stopped after the fade")

    XCTAssertTrue(controller.playLayer("upper", timeline: "dance", blendMs: 100, weight: 0.5))
    XCTAssertFalse(controller.playLayer("nope"))
    controller.setLayerWeight("upper", 1)
    approx(controller.playingLayers[0].weight, 1, "weight set")
  }
}
