import Agimator
import Foundation
import XCTest

final class Scene3DConformanceTests: XCTestCase {
  static let root = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent()
  static let tolerance = 1e-4

  func testHardcoverBookScene3DMatchesReferenceFixture() throws {
    let bbaURL = Self.root.appendingPathComponent("fixtures/scene3d/hardcoverBook.bba.json")
    let expURL = Self.root.appendingPathComponent("fixtures/scene3d/hardcoverBook.expected.json")

    let doc = try BBADocument(json: String(contentsOf: bbaURL, encoding: .utf8))
    let expected = try XCTUnwrap(
      try JSONSerialization.jsonObject(with: Data(contentsOf: expURL)) as? [String: Any]
    )

    let params14 = try XCTUnwrap(expected["params"] as? [String: Double])
    let params28 = try XCTUnwrap(expected["thickParams"] as? [String: Double])

    let scene14 = try BBAScene3DEvaluator.prepare(doc, params: params14)
    let scene28 = try BBAScene3DEvaluator.prepare(doc, params: params28)

    XCTAssertEqual(
      try XCTUnwrap(scene28.nodeMap["pageBlock"]?.base.scaleZ),
      try XCTUnwrap(expected["thickPageBlockScaleZ"] as? Double),
      accuracy: Self.tolerance
    )
    XCTAssertEqual(
      try XCTUnwrap(scene28.nodeMap["spine"]?.base.scaleZ),
      try XCTUnwrap(expected["thickSpineScaleZ"] as? Double),
      accuracy: Self.tolerance
    )

    let expStates = try XCTUnwrap(expected["states"] as? [String: [String: Any]])
    for (stateName, expPose) in expStates {
      let pose = BBAScene3DEvaluator.evaluateState(scene14, state: stateName)
      try assertPoseMatches(pose, expPose, label: stateName)
    }

    let orbitStart = try XCTUnwrap(expected["orbitStart"] as? [String: Double])
    let startPose = BBAScene3DEvaluator.evaluateState(
      scene14,
      state: "front",
      orbitYaw: orbitStart["yaw"] ?? 0,
      orbitPitch: orbitStart["pitch"] ?? 0
    )
    let openTl = try doc.timeline("openBook")
    let openSamples = try XCTUnwrap(expected["openTransition"] as? [[String: Any]])
    for sample in openSamples {
      let frame = try XCTUnwrap(sample["frame"] as? Double)
      let expPose = try XCTUnwrap(sample["pose"] as? [String: Any])
      let pose = BBAScene3DEvaluator.evaluateTransition(scene14, startPose: startPose, toState: "opened", timeline: openTl, frame: frame)
      try assertPoseMatches(pose, expPose, label: "open@\(frame)")
    }

    let turnMidExp = try XCTUnwrap(expected["turnPageMid"] as? [String: Any])
    let openPose = BBAScene3DEvaluator.evaluateState(scene14, state: "opened")
    let turnTl = try doc.timeline("turnPage")
    let turnFrame = turnTl.sample(atFrame: try XCTUnwrap(turnMidExp["frame"] as? Double))
    let action = try XCTUnwrap(scene14.actions["turnPage"])
    let turnPose = BBAScene3DEvaluator.evaluateActionFrame(scene14, basePose: openPose, action: action, frame: turnFrame)

    XCTAssertEqual(try XCTUnwrap(turnPose.peel?.progress), try XCTUnwrap(turnMidExp["peelProgress"] as? Double), accuracy: Self.tolerance)
    XCTAssertEqual(try XCTUnwrap(turnPose.nodes["bookRoot"]?.rotateX), try XCTUnwrap(turnMidExp["bookRootRotateX"] as? Double), accuracy: Self.tolerance)
    XCTAssertEqual(try XCTUnwrap(turnPose.nodes["bookRoot"]?.rotateY), try XCTUnwrap(turnMidExp["bookRootRotateY"] as? Double), accuracy: Self.tolerance)
    XCTAssertEqual(turnPose.nodes["peelPage"]?.visible, turnMidExp["peelVisible"] as? Bool)

    let peelNode = try XCTUnwrap(scene14.nodeMap["peelPage"])
    let peelSamples = try XCTUnwrap(expected["peelMesh"] as? [[String: Any]])
    for sample in peelSamples {
      let progress = try XCTUnwrap(sample["progress"] as? Double)
      let forward = try XCTUnwrap(sample["forward"] as? Bool)
      let mesh = BBAScene3DEvaluator.evaluatePeelingSheetMesh(
        width: peelNode.width,
        height: peelNode.height,
        outerRadius: peelNode.outerRadius,
        cols: peelNode.cols,
        rows: peelNode.rows,
        maxAngle: peelNode.maxAngle,
        curlBoost: peelNode.curlBoost,
        progress: progress,
        isForward: forward
      )
      let stride = peelNode.cols + 1
      let verts = try XCTUnwrap(sample["vertices"] as? [[String: Any]])
      for v in verts {
        let i = try XCTUnwrap(v["i"] as? Int)
        let j = try XCTUnwrap(v["j"] as? Int)
        let idx = j * stride + i
        let expPos = try XCTUnwrap(v["pos"] as? [Double])
        let expNorm = try XCTUnwrap(v["norm"] as? [Double])
        for k in 0..<3 {
          XCTAssertEqual(mesh.positions[idx * 3 + k], expPos[k], accuracy: Self.tolerance, "peel(\(progress),\(forward))[\(i),\(j)].pos[\(k)]")
          XCTAssertEqual(mesh.normals[idx * 3 + k], expNorm[k], accuracy: Self.tolerance, "peel(\(progress),\(forward))[\(i),\(j)].norm[\(k)]")
        }
      }
    }
  }

  #if canImport(SceneKit)
  @MainActor
  func testScene3DSnapshotAndControllerBuildCleanly() throws {
    let bbaURL = Self.root.appendingPathComponent("fixtures/scene3d/hardcoverBook.bba.json")
    let doc = try BBADocument(json: String(contentsOf: bbaURL, encoding: .utf8))

    let controller = try BBAScene3DController(document: doc, params: ["durationHours": 18])
    XCTAssertEqual(controller.currentState, "front")
    controller.handleTap(normalizedX: 0.5)
    XCTAssertEqual(controller.currentState, "opened")
    // Verify the transition actually starts a smooth BBAPlayer timeline rather than throwing and snapping to -148deg.
    let initialCoverAngle = try XCTUnwrap(controller.currentPose.nodes["frontCoverPivot"]?.rotateY)
    XCTAssertGreaterThan(initialCoverAngle, -0.5, "Transition should animate smoothly from 0 instead of snapping to -148deg")
    controller.stop()

    let snapshotter = BBAScene3DSnapshotRenderer()
    let img = snapshotter.snapshot(
      document: doc,
      params: ["durationHours": 18],
      state: "front",
      colorSlots: ["clothColor": (0.2, 0.12, 0.08, 1.0)],
      pixelSize: CGSize(width: 96, height: 96)
    )
    XCTAssertNotNil(img)

    // Verify component-backed offscreen texture rendering (spec/scene3d.md §4 `component:<name>`).
    let compURL = Self.root.appendingPathComponent("components/depthButton.bba.json")
    let themeURL = Self.root.appendingPathComponent("theme/agimator.theme.json")
    let theme = try BBATheme(json: String(contentsOf: themeURL, encoding: .utf8))
    let compDoc = try BBADocument(json: String(contentsOf: compURL, encoding: .utf8)).themed(theme)
    let compTexture = BBAComponentTextureRenderer.render(
      BBAComponentTexture(
        document: compDoc,
        props: ["title": .text("TEST")],
        size: CGSize(width: 200, height: 64),
        scale: 1.0
      )
    )
    XCTAssertNotNil(compTexture)
  }
  #endif

  func testStatefulCurvedPeelingSheetMatchesSpec() throws {
    let json = """
    {
      "agim": 0,
      "name": "curvedBook",
      "fps": 60,
      "targets": { "transition": {} },
      "timelines": {
        "open": { "duration": 20, "tracks": [{ "target": "transition", "prop": "x-pose", "keys": [[0, 0, "linear"], [20, 1]] }] }
      },
      "scene3d": {
        "materials": { "paper": { "color": "#f5ede0", "roughness": 0.9 } },
        "nodes": [
          { "name": "rightPage", "type": "peelingSheet", "width": 1.4, "height": 2.0, "cols": 20, "rows": 10, "materials": ["paper", "paper"], "visible": false }
        ],
        "initialState": "closed",
        "states": {
          "closed": { "nodes": { "rightPage": { "visible": false, "arch": 0, "curl": 0 } } },
          "opened": { "nodes": { "rightPage": { "visible": true, "arch": 0.14, "curl": "25deg", "cornerCurl": "20deg" } } }
        },
        "transitions": [{ "from": "*", "to": "*", "timeline": "open" }]
      }
    }
    """
    let doc = try BBADocument(json: json)
    let scene = try BBAScene3DEvaluator.prepare(doc)
    let closed = BBAScene3DEvaluator.evaluateState(scene, state: "closed")
    let opened = BBAScene3DEvaluator.evaluateState(scene, state: "opened")
    XCTAssertEqual(closed.nodes["rightPage"]?.visible, false)
    XCTAssertEqual(opened.nodes["rightPage"]?.visible, true)
    XCTAssertEqual(try XCTUnwrap(opened.nodes["rightPage"]?.arch), 0.14, accuracy: Self.tolerance)

    let mid = BBAScene3DEvaluator.evaluateTransition(scene, startPose: closed, toState: "opened", timeline: try doc.timeline("open"), frame: 10)
    XCTAssertEqual(try XCTUnwrap(mid.nodes["rightPage"]?.arch), 0.07, accuracy: Self.tolerance)

    let mesh = BBAScene3DEvaluator.evaluatePeelingSheetMesh(
      width: 1.4, height: 2.0, outerRadius: 0.04, cols: 20, rows: 10,
      progress: 0, isForward: true, arch: 0.14, curl: 0.4, cornerCurl: 0.45
    )
    let stride = 21
    let midZ = mesh.positions[(5 * stride + 10) * 3 + 2]
    XCTAssertGreaterThan(midZ, 0.12)
    let botRightZ = mesh.positions[(0 * stride + 20) * 3 + 2]
    let topRightZ = mesh.positions[(10 * stride + 20) * 3 + 2]
    XCTAssertGreaterThan(botRightZ, topRightZ + 0.04)
  }

  func testOpticalDispersiveGlassAndCompoundSvgHoleExtrude() throws {
    let markSvg = "M466.344 0C536.588 0 593.528 56.9427 593.528 127.185C593.528 197.427 536.588 254.369 466.344 254.369L592.498 380.525C608.523 396.549 597.174 423.949 574.514 423.949H211.974C94.9043 423.949 0 329.044 0 211.974C0 94.9043 94.9043 0 211.974 0H466.344ZM211.974 84.7898C141.732 84.7898 84.7897 141.732 84.7897 211.974C84.7897 282.216 141.732 339.159 211.974 339.159C282.216 339.159 339.159 282.216 339.159 211.974C339.159 141.732 282.216 84.7898 211.974 84.7898Z"
    let contours = BBAScene3DEvaluator.parseSvgPathContours(markSvg, curveSteps: 20)
    XCTAssertEqual(contours.count, 2)
    let shapes = BBAScene3DEvaluator.classifyExtrudeContours(contours)
    XCTAssertEqual(shapes.count, 1)
    XCTAssertEqual(shapes[0].holes.count, 1)
    let meshes = BBAScene3DEvaluator.evaluateExtrudeShapes(
      shapes: shapes, depth: 127, chamferRadius: 25, flatShading: false,
      bevelSegments: 8, center: true, flipY: true
    )
    XCTAssertEqual(meshes.count, 3)
    XCTAssertGreaterThan(meshes[0].indices.count, 60)
    XCTAssertGreaterThan(meshes[2].indices.count, 1000)

    let json = """
    {
      "agim": 0,
      "name": "prismGlassMark",
      "fps": 60,
      "timelines": { "idle": { "duration": 60, "tracks": [] } },
      "scene3d": {
        "environment": "dramaticDark",
        "backdrop": "procedural:starfield",
        "materials": {
          "prismGlass": {
            "color": "#ffffff",
            "roughness": 0.02,
            "clearcoat": 1.0,
            "iridescence": 0.2,
            "transmission": 1.0,
            "ior": 2.0,
            "thickness": 1.4,
            "dispersion": 24.0,
            "attenuationColor": "#f2f6ff",
            "attenuationDistance": 3.0,
            "opacity": 0.88
          }
        },
        "nodes": [
          {
            "name": "mark",
            "type": "extrude",
            "d": "\(markSvg)",
            "depth": 127,
            "chamferRadius": 25,
            "bevelSegments": 10,
            "curveSegments": 24,
            "center": true,
            "flipY": true,
            "materials": ["prismGlass", "prismGlass", "prismGlass"]
          }
        ],
        "initialState": "rest",
        "states": { "rest": { "nodes": {} } }
      }
    }
    """
    let doc = try BBADocument(json: json)
    let scene = try BBAScene3DEvaluator.prepare(doc)
    XCTAssertEqual(scene.backdropProcedural, "starfield")
    let mat = try XCTUnwrap(scene.materials["prismGlass"])
    XCTAssertEqual(mat.transmission, 1.0, accuracy: Self.tolerance)
    XCTAssertEqual(mat.ior, 2.0, accuracy: Self.tolerance)
    XCTAssertEqual(mat.thickness, 1.4, accuracy: Self.tolerance)
    XCTAssertEqual(mat.dispersion, 24.0, accuracy: Self.tolerance)
    XCTAssertEqual(mat.attenuationDistance, 3.0, accuracy: Self.tolerance)
    let node = try XCTUnwrap(scene.nodeMap["mark"])
    XCTAssertEqual(node.holes.count, 1)
    XCTAssertEqual(node.bevelSegments, 10)
    XCTAssertTrue(node.center)
    XCTAssertTrue(node.flipY)
  }

  private func assertPoseMatches(_ pose: BBAScene3DEvaluatedPose, _ expPose: [String: Any], label: String) throws {
    let expCam = try XCTUnwrap(expPose["cameraPosition"] as? [Double])
    XCTAssertEqual(pose.cameraPosition.x, expCam[0], accuracy: Self.tolerance, "\(label).cam.x")
    XCTAssertEqual(pose.cameraPosition.y, expCam[1], accuracy: Self.tolerance, "\(label).cam.y")
    XCTAssertEqual(pose.cameraPosition.z, expCam[2], accuracy: Self.tolerance, "\(label).cam.z")

    let expNodes = try XCTUnwrap(expPose["nodes"] as? [String: [String: Any]])
    for (nName, expNode) in expNodes {
      let actual = try XCTUnwrap(pose.nodes[nName], "\(label).\(nName) missing")
      for ch in BBAScene3DChannel.allCases {
        if let want = expNode[ch.rawValue] as? Double {
          XCTAssertEqual(actual[ch], want, accuracy: Self.tolerance, "\(label).\(nName).\(ch.rawValue)")
        }
      }
      if let wantVis = expNode["visible"] as? Bool {
        XCTAssertEqual(actual.visible, wantVis, "\(label).\(nName).visible")
      }
    }
  }
}
