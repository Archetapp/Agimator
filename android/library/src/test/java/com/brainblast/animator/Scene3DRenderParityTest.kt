package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/**
 * Cross-platform render parity checks.
 *
 * `scene3dLightUniforms` must match the canonical packing in `fixtures/scene3d/lightPacking.expected.json`
 * (generated from web `scene3dLightUniforms`; Swift checks the same file).
 */
class Scene3DRenderParityTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    private fun assertPacked(u: Scene3DLightUniforms, want: Json.Obj, label: String) {
        for ((key, actual) in listOf("ambient" to u.ambient, "directions" to u.dirs, "colors" to u.colors)) {
            val w = want[key]!!.arr!!
            assertEquals("$label.$key length", w.size, actual.size)
            w.forEachIndexed { i, v ->
                val e = v.num!!
                assertTrue("$label.$key[$i]: expected $e, got ${actual[i]}", abs(actual[i] - e) <= 1e-4)
            }
        }
    }

    @Test
    fun lightPackingMatchesSharedFixture() {
        val expected = Json.parse(File(root, "fixtures/scene3d/lightPacking.expected.json").readText()).obj!!
        for ((name, want) in expected["fixtures"]!!.obj!!.map) {
            val doc = Document.load(File(root, "fixtures/scene3d/$name.bba.json").readText())
            val scene = Scene3DEvaluator.prepare(doc)
            assertPacked(scene3dLightUniforms(scene.lights), want.obj!!, name)
        }
        assertPacked(scene3dLightUniforms(emptyList()), expected["noLights"]!!.obj!!, "noLights")
    }

    /** Triangles whose geometric normal points against their vertex normals (clockwise around the outward side). */
    private fun clockwiseTriangles(m: Scene3DMeshData): Int {
        val p = m.positions; val n = m.normals; val idx = m.indices
        var bad = 0
        var k = 0
        while (k + 2 < idx.size) {
            val a = idx[k] * 3; val b = idx[k + 1] * 3; val c = idx[k + 2] * 3
            k += 3
            val e1x = p[b] - p[a]; val e1y = p[b + 1] - p[a + 1]; val e1z = p[b + 2] - p[a + 2]
            val e2x = p[c] - p[a]; val e2y = p[c + 1] - p[a + 1]; val e2z = p[c + 2] - p[a + 2]
            val gx = e1y * e2z - e1z * e2y; val gy = e1z * e2x - e1x * e2z; val gz = e1x * e2y - e1y * e2x
            if (kotlin.math.sqrt(gx * gx + gy * gy + gz * gz) < 1e-12) continue
            val d = gx * (n[a] + n[b] + n[c]) + gy * (n[a + 1] + n[b + 1] + n[c + 1]) + gz * (n[a + 2] + n[b + 2] + n[c + 2])
            if (d <= 0) bad++
        }
        return bad
    }

    /** The shared shader flips N on back faces (gl_FrontFacing), so every mesh must wind counter-clockwise. */
    @Test
    fun meshBuildersWindCounterClockwise() {
        val wave = Scene3DWave(lobes = 6.0, amplitude = 0.05, phase = 0.3, secondaryLobes = 3.0, secondaryAmplitude = 0.02)
        val square = listOf(Scene3DExtrudeShape(listOf(Vec2(0.0, 0.0), Vec2(1.0, 0.0), Vec2(1.0, 1.0), Vec2(0.0, 1.0)), emptyList()))
        val hw = 0.5
        val boxVerts = listOf(
            Vec3(-hw, -hw, hw), Vec3(hw, -hw, hw), Vec3(hw, hw, hw), Vec3(-hw, hw, hw),
            Vec3(-hw, -hw, -hw), Vec3(hw, -hw, -hw), Vec3(hw, hw, -hw), Vec3(-hw, hw, -hw),
        )
        val boxFaces = listOf(
            listOf(0, 1, 2, 3), listOf(5, 4, 7, 6), listOf(1, 5, 6, 2),
            listOf(4, 0, 3, 7), listOf(3, 2, 6, 7), listOf(4, 5, 1, 0),
        )
        val meshes: List<Pair<String, List<Scene3DMeshData>>> = listOf(
            "waveSphere" to listOf(Scene3DEvaluator.evaluateWaveSphereMesh(1.0, 0.9, wave, 32, 16)),
            "sphere" to listOf(Scene3DEvaluator.evaluateWaveSphereMesh(1.0, 1.0, Scene3DWave(), 24, 16)),
            "cylinder" to listOf(
                Scene3DEvaluator.evaluateMorphedLatheMesh(listOf(Vec2(0.0, -0.5), Vec2(0.5, -0.5), Vec2(0.5, 0.5), Vec2(0.0, 0.5)), segments = 24),
            ),
            "lathe" to listOf(
                Scene3DEvaluator.evaluateMorphedLatheMesh(
                    listOf(Vec2(0.0, -0.5), Vec2(0.4, -0.4), Vec2(0.5, 0.0), Vec2(0.3, 0.5), Vec2(0.0, 0.6)), segments = 24,
                ),
            ),
            "torus" to listOf(Scene3DEvaluator.evaluateTorusMesh(1.0, 0.3, 24, 12)),
            "box" to listOf(Scene3DEvaluator.evaluateMorphedCustomMesh(boxVerts, boxFaces)),
            "box smooth" to listOf(Scene3DEvaluator.evaluateMorphedCustomMesh(boxVerts, boxFaces, flatShading = false)),
            "extrude" to Scene3DEvaluator.evaluateExtrudeShapes(square, 0.3, 0.03),
            "extrude flipY" to Scene3DEvaluator.evaluateExtrudeShapes(square, 0.3, 0.03, flipY = true),
            "subdividedPlane" to listOf(Scene3DEvaluator.evaluateSubdividedPlaneMesh(1.0, 1.0, 4, 4)),
        )
        for ((label, subs) in meshes) {
            subs.forEachIndexed { i, m ->
                assertTrue("$label[$i] is empty", m.indices.isNotEmpty())
                assertEquals("$label[$i] has clockwise triangles", 0, clockwiseTriangles(m))
            }
        }
    }
}
