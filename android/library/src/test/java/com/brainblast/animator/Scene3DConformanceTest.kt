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
}
