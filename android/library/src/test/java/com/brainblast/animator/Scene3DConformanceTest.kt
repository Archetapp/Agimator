package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** Verifies Kotlin's `scene3d` evaluator and peeling-sheet mesh against `fixtures/scene3d/hardcoverBook.expected.json`. */
class Scene3DConformanceTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")
    private val tolerance = 1e-4

    private fun approx(actual: Double, expected: Double, where: String) {
        assertTrue("$where: expected $expected, got $actual", abs(actual - expected) <= tolerance)
    }

    private fun assertPoseMatches(pose: Scene3DEvaluatedPose, expPose: Json.Obj, label: String) {
        val expCam = expPose["cameraPosition"]!!.arr!!
        approx(pose.cameraPosition.x, expCam[0].num!!, "$label.cam.x")
        approx(pose.cameraPosition.y, expCam[1].num!!, "$label.cam.y")
        approx(pose.cameraPosition.z, expCam[2].num!!, "$label.cam.z")

        val expNodes = expPose["nodes"]!!.obj!!.map
        for ((nName, nVal) in expNodes) {
            val actual = pose.nodes[nName]
            assertNotNull("$label.$nName missing", actual)
            val expObj = nVal.obj!!
            for (ch in Scene3DChannel.entries) {
                expObj[ch.wire]?.num?.let { want ->
                    approx(actual!![ch], want, "$label.$nName.${ch.wire}")
                }
            }
            (expObj["visible"] as? Json.Bool)?.value?.let { wantVis ->
                assertEquals("$label.$nName.visible", wantVis, actual!!.visible)
            }
        }
    }

    @Test
    fun hardcoverBookScene3DMatchesReferenceFixture() {
        val bbaFile = File(root, "fixtures/scene3d/hardcoverBook.bba.json")
        val expFile = File(root, "fixtures/scene3d/hardcoverBook.expected.json")

        val doc = Document.load(bbaFile.readText())
        val expected = Json.parse(expFile.readText()).obj!!

        val params14 = expected["params"]!!.obj!!.map.mapValues { it.value.num!! }
        val params28 = expected["thickParams"]!!.obj!!.map.mapValues { it.value.num!! }

        val scene14 = Scene3DEvaluator.prepare(doc, params14)
        val scene28 = Scene3DEvaluator.prepare(doc, params28)

        approx(scene28.nodeMap["pageBlock"]!!.base.scaleZ, expected["thickPageBlockScaleZ"]!!.num!!, "thickPageBlockScaleZ")
        approx(scene28.nodeMap["spine"]!!.base.scaleZ, expected["thickSpineScaleZ"]!!.num!!, "thickSpineScaleZ")

        for ((stateName, stateVal) in expected["states"]!!.obj!!.map) {
            val pose = Scene3DEvaluator.evaluateState(scene14, stateName)
            assertPoseMatches(pose, stateVal.obj!!, stateName)
        }

        val orbitStart = expected["orbitStart"]!!.obj!!
        val startPose = Scene3DEvaluator.evaluateState(
            scene14,
            "front",
            orbitYaw = orbitStart["yaw"]!!.num!!,
            orbitPitch = orbitStart["pitch"]!!.num!!,
        )
        val openTl = Preparer.prepare(doc, "openBook")
        for (sample in expected["openTransition"]!!.arr!!) {
            val obj = sample.obj!!
            val frame = obj["frame"]!!.num!!
            val pose = Scene3DEvaluator.evaluateTransition(scene14, startPose, "opened", openTl, frame)
            assertPoseMatches(pose, obj["pose"]!!.obj!!, "open@$frame")
        }

        val turnMidExp = expected["turnPageMid"]!!.obj!!
        val openPose = Scene3DEvaluator.evaluateState(scene14, "opened")
        val turnTl = Preparer.prepare(doc, "turnPage")
        val turnFrame = Sampler.timeline(turnTl, turnMidExp["frame"]!!.num!!)
        val turnPose = Scene3DEvaluator.evaluateActionFrame(scene14, openPose, scene14.actions["turnPage"]!!, turnFrame)
        approx(turnPose.peel!!.progress, turnMidExp["peelProgress"]!!.num!!, "turnPageMid.progress")
        approx(turnPose.nodes["bookRoot"]!!.rotateX, turnMidExp["bookRootRotateX"]!!.num!!, "turnPageMid.rotateX")
        approx(turnPose.nodes["bookRoot"]!!.rotateY, turnMidExp["bookRootRotateY"]!!.num!!, "turnPageMid.rotateY")
        assertEquals((turnMidExp["peelVisible"] as Json.Bool).value, turnPose.nodes["peelPage"]!!.visible)

        val peelNode = scene14.nodeMap["peelPage"]!!
        for (sample in expected["peelMesh"]!!.arr!!) {
            val obj = sample.obj!!
            val progress = obj["progress"]!!.num!!
            val forward = (obj["forward"] as Json.Bool).value
            val mesh = Scene3DEvaluator.evaluatePeelingSheetMesh(
                peelNode.width, peelNode.height, peelNode.outerRadius,
                peelNode.cols, peelNode.rows, peelNode.maxAngle, peelNode.curlBoost,
                progress, forward,
            )
            val stride = peelNode.cols + 1
            for (v in obj["vertices"]!!.arr!!) {
                val vo = v.obj!!
                val i = vo["i"]!!.num!!.toInt()
                val j = vo["j"]!!.num!!.toInt()
                val idx = j * stride + i
                val expPos = vo["pos"]!!.arr!!
                val expNorm = vo["norm"]!!.arr!!
                for (k in 0..2) {
                    approx(mesh.positions[idx * 3 + k], expPos[k].num!!, "peel($progress,$forward)[$i,$j].pos[$k]")
                    approx(mesh.normals[idx * 3 + k], expNorm[k].num!!, "peel($progress,$forward)[$i,$j].norm[$k]")
                }
            }
        }
    }

    @Test
    fun interactiveCharacterParityFeatures() {
        val smilePath = "M-0.25 0 Q0 -0.15 0.25 0 L0.22 -0.04 Q0 -0.18 -0.22 -0.04 Z"
        val grinPath = "M-0.30 0.04 Q0 -0.26 0.30 0.04 L0.26 -0.02 Q0 -0.30 -0.26 -0.02 Z"
        val json = """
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
                { "target": "mouth", "prop": "d", "keys": [[0, "$smilePath", "linear"], [10, "$grinPath"], [20, "$smilePath"]] },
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
                    "d": "$smilePath",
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
                "nodes": { "blobBody": { "wave.amplitude": 0.08 }, "mouth": { "d": "$smilePath" } }
              },
              "squish": {
                "nodes": {
                  "characterRoot": { "scaleY": 0.85, "scaleX": 1.12 },
                  "mouth": { "d": "$grinPath" },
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
        """.trimIndent()

        val doc = Document.load(json)
        val sceneBlob = Scene3DEvaluator.prepare(doc)
        val sceneRound = Scene3DEvaluator.prepare(doc, props = mapOf("body" to Json.Str("round"), "palette" to Json.Str("coral")))
        approx(sceneBlob.nodeMap["blobBody"]!!.base.waveAmplitude, 0.08, "blob waveAmplitude")
        approx(sceneRound.nodeMap["blobBody"]!!.base.waveAmplitude, 0.0, "round waveAmplitude")
        assertTrue("coral variant overrides bodyMat", sceneRound.materials["bodyMat"]!!.color[0] > 0.85)
        assertEquals(Json.Bool(true), sceneBlob.materials["faceDecal"]!!.componentSync?.syncState)
        assertEquals(true, sceneBlob.materials["faceDecal"]!!.componentSync?.syncPointer)
        assertEquals(256, sceneBlob.materials["faceDecal"]!!.componentSync?.resolution)

        val frontPole = Scene3DEvaluator.sampleWaveSphereSurface(0.9, 0.72, Scene3DWave(lobes = 6.0, amplitude = 0.1), 0.0, 0.0)
        approx(frontPole.first.z, 0.72, "frontPole z")
        val equator = Scene3DEvaluator.sampleWaveSphereSurface(0.9, 0.72, Scene3DWave(lobes = 6.0, amplitude = 0.1), kotlin.math.PI / 2.0, 0.0)
        approx(equator.first.x, 1.0, "equator x")

        val idlePose = Scene3DEvaluator.evaluateState(sceneBlob, "idle")
        val decal = Scene3DEvaluator.evaluateConformedMesh(
            Scene3DEvaluator.evaluateSubdividedPlaneMesh(0.6, 0.4, 6, 4),
            sceneBlob.nodeMap["blobBody"]!!,
            idlePose.nodes["blobBody"]!!,
            0.01,
        )
        approx(decal.positions[(2 * 7 + 3) * 3 + 2], 0.73, "decal center z")
        assertTrue("decal corner wraps", decal.positions[2] < 0.71)

        val earNode = sceneBlob.nodeMap["earMesh"]!!
        val morphedEar = Scene3DEvaluator.evaluateMorphedCustomMesh(earNode.vertices, earNode.faces, earNode.morphTargets, mapOf("perk" to 0.5))
        approx(morphedEar.positions[2 * 3 + 1], 0.45, "morphed ear y")
        approx(morphedEar.positions[2 * 3 + 2], 0.05, "morphed ear z")

        val transTl = Preparer.prepare(doc, "stateTransition")
        val midTrans = Scene3DEvaluator.evaluateTransition(sceneBlob, idlePose, "squish", transTl, 10.0)
        approx(midTrans.nodes["earMesh"]!!.morphWeights["perk"]!!, 0.25, "midTrans morph.perk")
        assertTrue("mouth.d morphs", midTrans.nodes["mouth"]!!.d != smilePath && midTrans.nodes["mouth"]!!.d != grinPath)

        val centerHit = Scene3DEvaluator.raycast(sceneBlob, idlePose, 0.5, 0.5, 1.0)
        assertEquals("blobBody", centerHit?.node)
        val tanHalf = kotlin.math.tan((35.0 * kotlin.math.PI) / 360.0)
        val eyeNormX = 0.5 + (-0.28 / (5.0 - 0.99)) / (2.0 * tanHalf)
        val eyeNormY = 0.5 - (0.18 / (5.0 - 0.99)) / (2.0 * tanHalf)
        val eyeHit = Scene3DEvaluator.raycast(sceneBlob, idlePose, eyeNormX, eyeNormY, 1.0)
        assertEquals("leftEye", eyeHit?.node)
        assertEquals("eye.left", Scene3DEvaluator.matchTap(sceneBlob, "idle", eyeNormX, eyeNormY, eyeHit!!.chain)?.emit)
        assertEquals("squish", Scene3DEvaluator.matchPress(sceneBlob, "idle", eyeNormX, eyeNormY, eyeHit.chain)?.pressedState)
        assertEquals("poke", Scene3DEvaluator.matchTap(sceneBlob, "idle", 0.5, 0.5, centerHit!!.chain)?.action)
        assertEquals("quadrant.topLeft", Scene3DEvaluator.matchTap(sceneBlob, "idle", 0.1, 0.1, emptyList())?.emit)

        val springs = HashMap<Int, BindingSpringState>()
        var (boundPose, _) = Scene3DEvaluator.evaluateBindings(
            sceneBlob, idlePose, "idle", PointerLocation(1.0, 0.5),
            hovered = true, pressed = false, dtSeconds = 1.0 / 60.0, springStates = springs,
        )
        assertTrue("spring rotates toward pointer", boundPose.nodes["characterRoot"]!!.rotateY > 0.005)
        approx(boundPose.nodes["blobBody"]!!.wavePhase, 0.5, "additive wave.phase binding")
        repeat(60) {
            boundPose = Scene3DEvaluator.evaluateBindings(
                sceneBlob, idlePose, "idle", PointerLocation(1.0, 0.5),
                hovered = true, pressed = false, dtSeconds = 1.0 / 60.0, springStates = springs,
            ).first
        }
        assertTrue("spring converges near 0.3", abs(boundPose.nodes["characterRoot"]!!.rotateY - 0.3) < 1e-2)

        val poke = sceneBlob.actions["poke"]!!
        val leftTl = Preparer.prepare(doc, poke.timeline, Scene3DEvaluator.resolveActionParams(sceneBlob, poke, mapOf("dir" to -1.0)))
        val rightTl = Preparer.prepare(doc, poke.timeline, Scene3DEvaluator.resolveActionParams(sceneBlob, poke, mapOf("dir" to 1.0)))
        val leftPose = Scene3DEvaluator.evaluateActionFrame(sceneBlob, idlePose, poke, Sampler.timeline(leftTl, 10.0))
        val rightPose = Scene3DEvaluator.evaluateActionFrame(sceneBlob, idlePose, poke, Sampler.timeline(rightTl, 10.0))
        approx(leftPose.nodes["characterRoot"]!!.rotateY, -0.45, "poke left")
        approx(rightPose.nodes["characterRoot"]!!.rotateY, 0.45, "poke right")
        assertEquals(grinPath, leftPose.nodes["mouth"]!!.d)
        val blended = Scene3DEvaluator.blendPoses(sceneBlob, idlePose, rightPose, 0.5)
        approx(blended.nodes["characterRoot"]!!.rotateY, 0.225, "blendPoses 50%")
    }
}
