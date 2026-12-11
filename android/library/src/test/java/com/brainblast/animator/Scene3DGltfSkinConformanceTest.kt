package com.brainblast.animator

import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * glTF-imported skins (spec/scene3d.md §5.5, §5.7) against `fixtures/scene3d/gltfSkin.expected.json`, which the web
 * reference writes from the document the glTF importer produced (sparse `[jointIndex, weight]` skin weights).
 * Mirrors web/test/scene3d-gltf.test.ts and tools/bba/scene3d-gltf-fixture.ts `buildGltfSkinExpected`.
 */
class Scene3DGltfSkinConformanceTest {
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

    private fun xform(m: DoubleArray, p: List<Double>): List<Double> = listOf(
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    )

    private fun gltfText() = File(root, "fixtures/scene3d/gltfSkin.bba.json").readText()

    private fun sceneDoc(scene3d: String): String =
        """{"bba":0,"name":"gltfTest","fps":60,"params":{},"targets":{"transition":{}},"timelines":{},"scene3d":$scene3d}"""

    private fun issuesOf(scene3d: String): List<String> =
        DocumentChecker.check(Json.parse(sceneDoc(scene3d))).second.map { "${it.path}: ${it.message}" }

    @Test
    fun gltfSkinFixtureIsValid() {
        val issues = DocumentChecker.check(Json.parse(gltfText())).second
        assertTrue("unexpected issues: $issues", issues.isEmpty())
    }

    @Test
    fun gltfSkinMatchesItsExpectedSkinnedVerticesMorphWeightsAndRigidHat() {
        val doc = Document.load(gltfText())
        val scene = Scene3DEvaluator.prepare(doc)
        val expected = Json.parse(File(root, "fixtures/scene3d/gltfSkin.expected.json").readText()).obj!!
        val skinned = expected["skinned"]!!.str!!
        val samples = expected["samples"]!!.arr!!
        assertTrue("expected samples", samples.isNotEmpty())
        var checkedVertices = 0
        for (sampleJson in samples) {
            val s = sampleJson.obj!!
            val stateName = s["state"]!!.str!!
            val frame = s["frame"]!!.num!!
            val label = "$stateName@$frame"
            val state = scene.states[stateName]!!
            val statePose = Scene3DEvaluator.evaluateState(scene, stateName)
            val tl = state.timeline?.let { Preparer.prepare(doc, it) }
            val pose = Scene3DRig.solve(scene, if (tl != null) Scene3DEvaluator.evaluateIdleFrame(scene, statePose, Sampler.timeline(tl, frame)) else statePose)
            val worlds = Scene3DRig.worldMatrices(scene, pose.nodes)

            val expWeights = s["morphWeights"]!!.obj!!.map.mapValues { it.value.num!! }
            val t = pose.nodes[skinned] ?: scene.nodeMap[skinned]!!.base
            for ((k, w) in expWeights) approx(t.morphWeights[k] ?: 0.0, w, "$label.morphWeights.$k")
            for ((k, w) in t.morphWeights) if (k !in expWeights) approx(w, 0.0, "$label.morphWeights.$k (unexpected)")

            val mesh = Scene3DEvaluator.evaluateNodeMeshes(scene, pose, skinned)[0]
            val m = worlds[skinned]!!
            for (vJson in s["vertices"]!!.arr!!) {
                val v = vJson.obj!!
                val i = v["vertex"]!!.num!!.toInt()
                approxVec(xform(m, mesh.positions.slice(i * 3 until i * 3 + 3)), v["position"]!!.nums(), "$label.$skinned[$i]")
                checkedVertices++
            }

            // The rigid hat is a smooth `mesh`: the render path keeps its shared vertices in source order, as web does.
            val hat = Scene3DEvaluator.evaluateNodeMeshes(scene, pose, "hat")[0]
            approxVec(xform(worlds["hat"]!!, hat.positions.slice(12 until 15)), s["hatApex"]!!.nums(), "$label.hatApex")
        }
        assertTrue("checked vertices", checkedVertices > 0)
    }

    @Test
    fun sparseSkinWeightRowsAreValidatedAndExpanded() {
        fun mesh(rows: String) =
            """{"nodes":[{"name":"a","type":"joint"},{"name":"b","type":"joint"},{"name":"tri","type":"mesh",
              "vertices":[[0,0,0],[1,0,0],[0,1,0]],"faces":[[0,1,2]],"skin":{"joints":["a","b"],"weights":$rows}}]}"""
        val message = "nodes[2].skin.weights: Must have 3 rows (one per vertex), each 2 non-negative numbers (one per joint) " +
            "or [jointIndex, weight] pairs with distinct indices from 0 to 1"
        for (bad in listOf(
            """[[[0,0.5],[0,0.5]],[1,0],[0,1]]""", // duplicate index
            """[[[2,1]],[1,0],[0,1]]""", // out-of-range index
            """[[[0.5,1]],[1,0],[0,1]]""", // fractional index
            """[[[0,1],1],[1,0],[0,1]]""", // mixed row
            """[[[0,-1]],[1,0],[0,1]]""", // negative weight
            """[[[0]],[1,0],[0,1]]""", // not a pair
        )) {
            val issues = issuesOf(mesh(bad))
            assertTrue("$bad: expected \"$message\" in:\n${issues.joinToString("\n")}", issues.any { it.endsWith(message) })
        }
        val okRows = """[[],[[1,0.25],[0,0.75]],[0,1]]"""
        val issues = issuesOf(mesh(okRows))
        assertFalse(issues.joinToString("\n"), issues.any { it.contains("skin.weights") })

        val scene = Scene3DEvaluator.prepare(Document.load(sceneDoc(mesh(okRows))))
        assertEquals(listOf(listOf(0.0, 0.0), listOf(0.75, 0.25), listOf(0.0, 1.0)), scene.nodeMap["tri"]!!.skin!!.weights)
    }
}
