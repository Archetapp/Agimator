package com.brainblast.animator

import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Face rig helpers (spec/scene3d.md §5.4, §5.6) against `fixtures/scene3d/faceRig.expected.json`, which the web
 * reference writes: tube `morphTargets` driven by `morph.*` channels, tubes conformed to a sphere and a waving
 * waveSphere, and `attachTo` validation. Mirrors web/test/scene3d-face-rig.test.ts.
 */
class Scene3DFaceRigConformanceTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")
    private val tolerance = 1e-4

    private fun approx(actual: Double, expected: Double, label: String) {
        assertTrue("$label: expected $expected, got $actual (diff ${abs(actual - expected)})", abs(actual - expected) <= tolerance)
    }

    private fun approxVec(actual: List<Double>, expected: List<Double>, label: String) {
        assertEquals("$label length", expected.size, actual.size)
        for (i in expected.indices) approx(actual[i], expected[i], "$label[$i]")
    }

    private fun Json.nums(): List<Double> = arr!!.map { it.num!! }

    private fun faceText() = File(root, "fixtures/scene3d/faceRig.bba.json").readText()

    private fun sceneDoc(scene3d: String): String =
        """{"bba":0,"name":"faceTest","fps":60,"params":{},"targets":{"transition":{}},"timelines":{},"scene3d":$scene3d}"""

    private fun issuesOf(scene3d: String): List<String> =
        DocumentChecker.check(Json.parse(sceneDoc(scene3d))).second.map { "${it.path}: ${it.message}" }

    private fun checkSamples(mesh: Scene3DMeshData, samples: Json, label: String) {
        for (sample in samples.arr!!) {
            val s = sample.obj!!
            val v = s["vertex"]!!.num!!.toInt()
            approxVec(mesh.positions.slice(v * 3 until v * 3 + 3), s["position"]!!.nums(), "$label[$v].position")
            approxVec(mesh.normals.slice(v * 3 until v * 3 + 3), s["normal"]!!.nums(), "$label[$v].normal")
        }
    }

    @Test
    fun faceRigFixtureIsValid() {
        val issues = DocumentChecker.check(Json.parse(faceText())).second
        assertTrue("unexpected issues: $issues", issues.isEmpty())
    }

    @Test
    fun faceRigMatchesItsExpectedMorphedPathsAndConformedMeshes() {
        val scene = Scene3DEvaluator.prepare(Document.load(faceText()))
        val expected = Json.parse(File(root, "fixtures/scene3d/faceRig.expected.json").readText()).obj!!
        val stride = expected["stride"]!!.num!!.toInt()
        val states = expected["states"]!!.obj!!.map
        assertEquals(setOf("closed", "half", "open"), states.keys)
        var checkedConformed = 0
        for ((stateName, stateJson) in states) {
            val pose = Scene3DEvaluator.evaluateState(scene, stateName)
            val tubes = stateJson.obj!!["tubes"]!!.obj!!.map
            assertEquals(setOf("lipLine", "lowerLip", "stitch"), tubes.keys)
            for ((name, tubeJson) in tubes) {
                val e = tubeJson.obj!!
                val label = "$stateName.$name"
                val node = scene.nodeMap[name]!!
                val t = pose.nodes[name] ?: node.base

                val expWeights = e["morphWeights"]!!.obj!!.map.mapValues { it.value.num!! }
                for ((k, w) in expWeights) approx(t.morphWeights[k] ?: 0.0, w, "$label.morphWeights.$k")
                for ((k, w) in t.morphWeights) if (k !in expWeights) approx(w, 0.0, "$label.morphWeights.$k (unexpected)")

                val path = Scene3DEvaluator.morphTubePath(node.path, node.morphTargets, t.morphWeights)
                val expPath = e["path"]!!.arr!!
                assertEquals("$label.path length", expPath.size, path.size)
                for (i in path.indices) approxVec(listOf(path[i].x, path[i].y, path[i].z), expPath[i].nums(), "$label.path[$i]")

                val local = Scene3DEvaluator.evaluateUnconformedNodeMeshes(scene, pose, name)
                assertEquals("$label mesh count", 1, local.size)
                val mesh = local[0]
                assertEquals("$label.vertexCount", e["vertexCount"]!!.num!!.toInt(), mesh.positions.size / 3)
                assertEquals("$label.indexCount", e["indexCount"]!!.num!!.toInt(), mesh.indices.size)
                val localSamples = e["local"]!!.arr!!
                assertEquals("$label.local sample count", (mesh.positions.size / 3 + stride - 1) / stride, localSamples.size)
                checkSamples(mesh, e["local"]!!, "$label.local")

                val conformed = e["conformed"]
                if (node.conformTo != null) {
                    assertTrue("$label: expected conformed samples", conformed != null)
                    val cm = Scene3DEvaluator.evaluateNodeMeshes(scene, pose, name)
                    assertEquals("$label conformed mesh count", 1, cm.size)
                    checkSamples(cm[0], conformed!!, "$label.conformed")
                    checkedConformed++
                } else {
                    assertTrue("$label: unexpected conformed samples", conformed == null)
                }
            }
        }
        assertEquals("conformed tube checks", 6, checkedConformed)
    }

    @Test
    fun attachToRoundTripsIntoThePreparedScene() {
        val scene = Scene3DEvaluator.prepare(Document.load(faceText()))
        assertEquals("muzzle", scene.nodeMap["lipLine"]!!.attachTo)
        assertEquals("lipLine", scene.nodeMap["mouthHole"]!!.attachTo)
        assertEquals(null, scene.nodeMap["chin"]!!.attachTo)
    }

    @Test
    fun aTubeMorphTargetMustMatchItsPath() {
        val issues = issuesOf(
            """{"nodes":[{"name":"lip","type":"tube","path":[[0,0,0],[1,0,0],[2,0,0]],
              "morphTargets":{"open":[[0,1,0],[1,1,0]],"BadName":[[0,0,0],[1,0,0],[2,0,0]],"wide":[[0,0,0],[1,0,0],[2,0,0]]}}]}""",
        )
        fun has(fragment: String) = assertTrue("expected an issue containing \"$fragment\" in:\n${issues.joinToString("\n")}", issues.any { it.contains(fragment) })
        has("nodes[0].morphTargets.open: Must have 3 [x, y, z] points matching path")
        has("nodes[0].morphTargets.BadName: \"BadName\" must be camelCase")
        assertFalse(issues.joinToString("\n"), issues.any { it.contains("morphTargets.wide") })
    }

    @Test
    fun attachToMustNameAnotherNodeOutsideItsOwnSubtree() {
        val issues = issuesOf(
            """{"nodes":[
              {"name":"head","type":"sphere","children":[
                {"name":"lip","type":"tube","path":[[0,0,0],[1,0,0]],"attachTo":"head","children":[{"name":"inner","type":"sphere"}]},
                {"name":"ghostly","type":"sphere","attachTo":"ghost"},
                {"name":"selfish","type":"sphere","attachTo":"selfish"},
                {"name":"outer","type":"group","attachTo":"core","children":[{"name":"core","type":"sphere"}]},
                {"name":"badRef","type":"sphere","attachTo":"Not A Name"}
              ]},
              {"name":"wrapper","type":"sphere","attachTo":"inner"}
            ]}""",
        )
        fun has(fragment: String) = assertTrue("expected an issue containing \"$fragment\" in:\n${issues.joinToString("\n")}", issues.any { it.contains(fragment) })
        has(".attachTo: No node named \"ghost\"")
        has("\"selfish\" can't attach to \"selfish\", which it contains")
        has("\"outer\" can't attach to \"core\", which it contains")
        has(".attachTo: Must be a node name")
        // Attaching to an ancestor (lip -> head) or an unrelated node (wrapper -> inner) is fine.
        assertFalse(issues.joinToString("\n"), issues.any { it.contains("\"lip\" can't attach") || it.contains("\"wrapper\"") })
        assertEquals(issues.joinToString("\n"), 4, issues.count { it.contains("attachTo") })
    }
}
