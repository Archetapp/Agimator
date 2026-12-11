import Agimator
import Foundation
import XCTest

final class Scene3DConformanceTests: XCTestCase {
  /// The repository root; `AGIMATOR_ROOT` overrides it (the iOS Simulator can't read ~/Documents, so tests run from a copy).
  static let root: URL = {
    if let override = ProcessInfo.processInfo.environment["AGIMATOR_ROOT"], !override.isEmpty {
      return URL(fileURLWithPath: override)
    }
    return URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
  }()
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

  func testInteractiveCharacterParityFeatures() throws {
    let smilePath = "M-0.25 0 Q0 -0.15 0.25 0 L0.22 -0.04 Q0 -0.18 -0.22 -0.04 Z"
    let grinPath = "M-0.30 0.04 Q0 -0.26 0.30 0.04 L0.26 -0.02 Q0 -0.30 -0.26 -0.02 Z"
    let json = """
    {
      "agim": 0,
      "name": "orbi3dParity",
      "fps": 60,
      "targets": { "transition": {} },
      "timelines": {
        "stateTransition": {
          "duration": 20,
          "tracks": [{ "target": "transition", "prop": "x-pose", "keys": [[0, 0, "linear"], [20, 1]] }]
        },
        "idleLoop": {
          "duration": 60,
          "tracks": [
            { "target": "blobBody", "prop": "wave.phase", "keys": [[0, 0, "linear"], [60, 6.283185307179586]] }
          ]
        },
        "pokeReact": {
          "duration": 20,
          "params": { "dir": { "default": 1 } },
          "tracks": [
            { "target": "characterRoot", "prop": "rotateY", "keys": [[0, 0, "linear"], [10, "dir * 0.45"], [20, 0]] },
            { "target": "mouth", "prop": "d", "keys": [[0, "\(smilePath)", "linear"], [10, "\(grinPath)"], [20, "\(smilePath)"]] },
            { "target": "earMesh", "prop": "morph.perk", "keys": [[0, 0, "linear"], [10, 1], [20, 0]] }
          ]
        }
      },
      "scene3d": {
        "camera": { "fov": 35, "near": 0.1, "far": 50, "position": [0, 0, 5], "lookAt": [0, 0, 0] },
        "props": {
          "body": { "type": "enum", "values": ["blob", "round"], "default": "blob" },
          "palette": { "type": "enum", "values": ["sky", "coral"], "default": "sky" }
        },
        "variants": {
          "body": {
            "blob": { "nodes": { "blobBody": { "wave.amplitude": 0.08, "wave.lobes": 6 } } },
            "round": { "nodes": { "blobBody": { "wave.amplitude": 0.0, "wave.lobes": 6 } } }
          },
          "palette": {
            "sky": { "materials": { "bodyMat": { "color": "#4da3ff" } } },
            "coral": { "materials": { "bodyMat": { "color": "#ff6b6b saturation(0.1) brightness(-0.05)" } } }
          }
        },
        "materials": {
          "bodyMat": { "color": "#4da3ff brightness(0.05)", "roughness": 0.35 },
          "eyeMat": { "color": "#1c2433", "roughness": 0.2 },
          "faceDecal": {
            "color": "#ffffff",
            "texture": "component:orbiFace",
            "componentSync": { "syncState": true, "syncPointer": true, "syncTimeline": true, "resolution": 256 }
          }
        },
        "nodes": [
          {
            "name": "characterRoot",
            "type": "group",
            "children": [
              {
                "name": "blobBody",
                "type": "waveSphere",
                "radiusXY": 0.9,
                "radiusZ": 0.72,
                "segments": 36,
                "wave": { "lobes": 6, "amplitude": 0.08, "phase": 0 },
                "materials": ["bodyMat"],
                "pressedState": "squish",
                "tap": "poke"
              },
              {
                "name": "leftEye",
                "type": "sphere",
                "radius": 0.14,
                "position": [-0.28, 0.18, 0.85],
                "materials": ["eyeMat"]
              },
              {
                "name": "mouth",
                "type": "extrude",
                "position": [0, -0.22, 0],
                "d": "\(smilePath)",
                "depth": 0.04,
                "conformTo": "blobBody",
                "conformOffset": 0.02,
                "materials": ["eyeMat"]
              },
              {
                "name": "facePatch",
                "type": "plane",
                "position": [0.32, -0.25, 0],
                "width": 0.2,
                "height": 0.16,
                "cols": 6,
                "rows": 4,
                "conformTo": "blobBody",
                "conformOffset": 0.01,
                "materials": ["faceDecal"]
              },
              {
                "name": "earMesh",
                "type": "mesh",
                "position": [0.6, 0.7, 0],
                "vertices": [[0, 0, 0], [0.2, 0, 0], [0.1, 0.3, 0]],
                "faces": [[0, 1, 2]],
                "morphTargets": { "perk": [[0, 0, 0], [0.2, 0, 0], [0.1, 0.6, 0.1]] },
                "morphWeights": { "perk": 0 },
                "materials": ["bodyMat"]
              }
            ]
          }
        ],
        "initialState": "idle",
        "states": {
          "idle": {
            "timeline": "idleLoop",
            "speed": 1.0,
            "blendIn": 160,
            "nodes": { "blobBody": { "wave.amplitude": 0.08 }, "mouth": { "d": "\(smilePath)" } }
          },
          "squish": {
            "nodes": {
              "characterRoot": { "scaleY": 0.85, "scaleX": 1.12 },
              "mouth": { "d": "\(grinPath)" },
              "earMesh": { "morph.perk": 0.5 }
            },
            "materials": { "bodyMat": { "color": "#6ec1ff" } }
          }
        },
        "transitions": [{ "from": "*", "to": "*", "timeline": "stateTransition" }],
        "actions": {
          "poke": {
            "timeline": "pokeReact",
            "params": { "dir": 1 },
            "blendIn": 80,
            "then": "resumeStateTimeline"
          }
        },
        "bindings": [
          {
            "target": "characterRoot",
            "prop": "rotateY",
            "expr": "(pointerX - 0.5) * 0.6",
            "additive": true,
            "spring": { "response": 0.22, "damping": 0.85 },
            "when": { "hovered": true }
          },
          {
            "target": "blobBody",
            "prop": "wave.phase",
            "expr": "pointerX * 0.5",
            "additive": true,
            "when": { "hovered": true }
          }
        ],
        "interaction": {
          "hover": { "state": "idle" },
          "press": [{ "node": "leftEye", "state": "squish" }],
          "tap": [
            { "node": "leftEye", "action": "poke", "params": { "dir": -1 }, "emit": "eye.left" },
            { "whenState": ["idle"], "minX": 0.0, "maxX": 0.5, "minY": 0.0, "maxY": 0.5, "emit": "quadrant.topLeft" }
          ]
        }
      }
    }
    """

    let doc = try BBADocument(json: json)
    let sceneBlob = try BBAScene3DEvaluator.prepare(doc)
    let sceneRound = try BBAScene3DEvaluator.prepare(doc, props: ["body": .text("round"), "palette": .text("coral")])
    XCTAssertEqual(try XCTUnwrap(sceneBlob.nodeMap["blobBody"]?.base.waveAmplitude), 0.08, accuracy: Self.tolerance)
    XCTAssertEqual(try XCTUnwrap(sceneRound.nodeMap["blobBody"]?.base.waveAmplitude), 0.0, accuracy: Self.tolerance)
    XCTAssertGreaterThan(try XCTUnwrap(sceneRound.materials["bodyMat"]?.color.0), 0.85)
    XCTAssertEqual(sceneBlob.materials["faceDecal"]?.componentSync?.syncStateBool, true)
    XCTAssertEqual(sceneBlob.materials["faceDecal"]?.componentSync?.syncPointer, true)
    XCTAssertEqual(sceneBlob.materials["faceDecal"]?.componentSync?.resolution, 256)

    // WaveSphere surface parity
    let frontPole = BBAScene3DEvaluator.sampleWaveSphereSurface(
      radiusXY: 0.9, radiusZ: 0.72,
      wave: BBAScene3DWave(lobes: 6, amplitude: 0.1, phase: 0, secondaryLobes: 0, secondaryAmplitude: 0, secondaryPhase: 0),
      x: 0, y: 0
    )
    XCTAssertEqual(frontPole.z, 0.72, accuracy: Self.tolerance)
    let waveMesh = BBAScene3DEvaluator.evaluateWaveSphereMesh(
      radiusXY: 0.9, radiusZ: 0.72,
      wave: BBAScene3DWave(lobes: 6, amplitude: 0.1, phase: 0, secondaryLobes: 0, secondaryAmplitude: 0, secondaryPhase: 0),
      segments: 24, latSegments: 16
    )
    XCTAssertEqual(waveMesh.positions[(8 * 25 + 0) * 3], 1.0, accuracy: Self.tolerance)

    // ConformTo decal curvature
    let idlePose = BBAScene3DEvaluator.evaluateState(sceneBlob, state: "idle")
    let decal = BBAScene3DEvaluator.evaluateConformedMesh(
      BBAScene3DEvaluator.evaluateSubdividedPlaneMesh(width: 0.6, height: 0.4, cols: 6, rows: 4),
      offsetXY: (0, 0),
      targetNode: try XCTUnwrap(sceneBlob.nodeMap["blobBody"]),
      targetTransform: try XCTUnwrap(idlePose.nodes["blobBody"]),
      conformOffset: 0.01
    )
    XCTAssertEqual(decal.positions[(2 * 7 + 3) * 3 + 2], 0.73, accuracy: Self.tolerance)
    XCTAssertLessThan(decal.positions[2], 0.71)

    // MorphTargets & extrude.d transition
    let earNode = try XCTUnwrap(sceneBlob.nodeMap["earMesh"])
    let morphedEar = BBAScene3DEvaluator.evaluateMorphedCustomMesh(
      vertices: earNode.vertices, faces: earNode.faces,
      morphTargets: earNode.morphTargetsVec3, morphWeights: ["perk": 0.5]
    )
    XCTAssertEqual(morphedEar.positions[2 * 3 + 1], 0.45, accuracy: Self.tolerance)
    XCTAssertEqual(morphedEar.positions[2 * 3 + 2], 0.05, accuracy: Self.tolerance)

    let transTl = try doc.timeline("stateTransition")
    let midTrans = BBAScene3DEvaluator.evaluateTransition(sceneBlob, startPose: idlePose, toState: "squish", timeline: transTl, frame: 10)
    XCTAssertEqual(try XCTUnwrap(midTrans.nodes["earMesh"]?.morphWeights["perk"]), 0.25, accuracy: Self.tolerance)
    XCTAssertNotEqual(midTrans.nodes["mouth"]?.d, smilePath)
    XCTAssertNotEqual(midTrans.nodes["mouth"]?.d, grinPath)

    // Raycast closest-hit exclusive + tap/press matching
    let centerHit = try XCTUnwrap(BBAScene3DEvaluator.raycast(sceneBlob, pose: idlePose, normalizedX: 0.5, normalizedY: 0.5, aspect: 1.0))
    XCTAssertEqual(centerHit.node, "blobBody")
    let tanHalf = tan((35.0 * .pi) / 360.0)
    let eyeNormX = 0.5 + (-0.28 / (5.0 - 0.99)) / (2.0 * tanHalf)
    let eyeNormY = 0.5 - (0.18 / (5.0 - 0.99)) / (2.0 * tanHalf)
    let eyeHit = try XCTUnwrap(BBAScene3DEvaluator.raycast(sceneBlob, pose: idlePose, normalizedX: eyeNormX, normalizedY: eyeNormY, aspect: 1.0))
    XCTAssertEqual(eyeHit.node, "leftEye")
    XCTAssertEqual(BBAScene3DEvaluator.matchTap(sceneBlob, currentState: "idle", normalizedX: eyeNormX, normalizedY: eyeNormY, hitChain: eyeHit.ancestors)?.emit, "eye.left")
    XCTAssertEqual(BBAScene3DEvaluator.matchPress(sceneBlob, currentState: "idle", normalizedX: eyeNormX, normalizedY: eyeNormY, hitChain: eyeHit.ancestors), "squish")
    XCTAssertEqual(BBAScene3DEvaluator.matchTap(sceneBlob, currentState: "idle", normalizedX: 0.5, normalizedY: 0.5, hitChain: centerHit.ancestors)?.action, "poke")
    XCTAssertEqual(BBAScene3DEvaluator.matchTap(sceneBlob, currentState: "idle", normalizedX: 0.1, normalizedY: 0.1, hitChain: [])?.emit, "quadrant.topLeft")

    // Reactive bindings with spring
    var springs: [Int: BBABindingSpringState] = [:]
    var bound = BBAScene3DEvaluator.evaluateBindings(
      sceneBlob, basePose: idlePose,
      hovered: true, pressed: false, pointerX: 1.0, pointerY: 0.5, state: "idle",
      dt: 1.0 / 60.0, springStates: &springs
    )
    XCTAssertGreaterThan(try XCTUnwrap(bound.pose.nodes["characterRoot"]?.rotateY), 0.005)
    XCTAssertEqual(try XCTUnwrap(bound.pose.nodes["blobBody"]?.wavePhase), 0.5, accuracy: Self.tolerance)
    for _ in 0..<60 {
      bound = BBAScene3DEvaluator.evaluateBindings(
        sceneBlob, basePose: idlePose,
        hovered: true, pressed: false, pointerX: 1.0, pointerY: 0.5, state: "idle",
        dt: 1.0 / 60.0, springStates: &springs
      )
    }
    XCTAssertEqual(try XCTUnwrap(bound.pose.nodes["characterRoot"]?.rotateY), 0.3, accuracy: 1e-2)

    // Parameterized actions & blendPoses
    let poke = try XCTUnwrap(sceneBlob.actions["poke"])
    let leftTl = try doc.timeline(poke.timeline, params: BBAScene3DEvaluator.resolveActionParams(sceneBlob, action: poke, tapParams: ["dir": .number(-1)]))
    let rightTl = try doc.timeline(poke.timeline, params: BBAScene3DEvaluator.resolveActionParams(sceneBlob, action: poke, tapParams: ["dir": .number(1)]))
    let leftPose = BBAScene3DEvaluator.evaluateActionFrame(sceneBlob, basePose: idlePose, action: poke, frame: leftTl.sample(atFrame: 10))
    let rightPose = BBAScene3DEvaluator.evaluateActionFrame(sceneBlob, basePose: idlePose, action: poke, frame: rightTl.sample(atFrame: 10))
    XCTAssertEqual(try XCTUnwrap(leftPose.nodes["characterRoot"]?.rotateY), -0.45, accuracy: Self.tolerance)
    XCTAssertEqual(try XCTUnwrap(rightPose.nodes["characterRoot"]?.rotateY), 0.45, accuracy: Self.tolerance)
    XCTAssertEqual(leftPose.nodes["mouth"]?.d, grinPath)
    let blended = BBAScene3DEvaluator.blendPoses(sceneBlob, from: idlePose, to: rightPose, weight: 0.5)
    XCTAssertEqual(try XCTUnwrap(blended.nodes["characterRoot"]?.rotateY), 0.225, accuracy: Self.tolerance)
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
