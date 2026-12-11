package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/**
 * Fur motion (spec/scene3d.md §4.1, Fur motion): [Scene3DFurDynamics], the groom ([scene3dNodeWorldMatrices],
 * [scene3dFurColliders], [buildScene3DFurGroom]), outline strands ([buildScene3DFurStrands], [scene3dFurHash]) and
 * [scene3dFurShellCount] must reproduce the web reference in `fixtures/scene3d/furMotion.expected.json`
 * (web/test/scene3d-fur.test.ts writes it).
 */
class Scene3DFurTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    private fun nums(j: Json?): List<Double> = j!!.arr!!.map { it.num!! }

    private fun windOf(o: Json.Obj): Scene3DWind {
        val d = nums(o["direction"])
        return Scene3DWind(Vec3(d[0], d[1], d[2]), o["strength"]!!.num!!, o["gust"]!!.num!!)
    }

    @Test
    fun furMotionMatchesWebReference() {
        val fx = Json.parse(File(root, "fixtures/scene3d/furMotion.expected.json").readText()).obj!!
        val m = fx["material"]!!.obj!!
        val mat = Scene3DFurMotionMaterial(
            furStiffness = m["furStiffness"]!!.num!!,
            furDamping = m["furDamping"]!!.num!!,
            furFlow = m["furFlow"]!!.num!!,
            furFlowRotation = m["furFlowRotation"]!!.num!!,
        )
        val wind = windOf(fx["wind"]!!.obj!!)
        val cases = fx["cases"]!!.arr!!
        assertTrue("fixture has cases", cases.isNotEmpty())
        var frameCount = 0
        var maxErr = 0.0
        for (cj in cases) {
            val c = cj.obj!!
            val name = c["name"]!!.str!!
            val caseWind = if ((c["wind"] as? Json.Bool)?.value == true) wind else null
            val reduceMotion = (c["reduceMotion"] as? Json.Bool)?.value == true
            val frames = c["frames"]!!.arr!!
            val expected = c["expected"]!!.arr!!
            assertEquals("$name frame count", expected.size, frames.size)
            val dyn = Scene3DFurDynamics()
            for (i in frames.indices) {
                val f = frames[i].obj!!
                val world = nums(f["world"]).toDoubleArray()
                val u = dyn.motion("node", world, mat, caseWind, f["time"]!!.num!!, reduceMotion)
                val want = expected[i].obj!!
                for ((key, got) in listOf("bend" to u.bendD, "swirl" to u.swirlD, "wind" to u.windD)) {
                    val w = nums(want[key])
                    for (k in 0 until 4) {
                        val err = abs(got[k] - w[k])
                        maxErr = maxOf(maxErr, err)
                        assertTrue("$name[$i].$key[$k]: ${got[k]} vs ${w[k]}", err <= 1e-4)
                    }
                }
                assertEquals("$name[$i].active", (want["active"] as Json.Bool).value, dyn.active)
                frameCount++
            }
        }
        println("Scene3DFurTest: ${cases.size} cases, $frameCount frames, max |Δ| = $maxErr")

        // Groom (spec/scene3d.md §4.1, Fur groom) and outline strands (§4.1, Fur strands) of the reference scene.
        val gx = fx["groom"]!!.obj!!
        val (loaded, issues) = DocumentChecker.check(gx["document"]!!)
        assertEquals(emptyList<Issue>(), issues)
        val scene = Scene3DEvaluator.prepare(loaded!!)
        val pose = Scene3DEvaluator.evaluateState(scene, scene.initialState)
        val worlds = scene3dNodeWorldMatrices(scene, pose)
        val colliders = scene3dFurColliders(scene.nodes, worlds)
        val nodeName = gx["node"]!!.str!!
        // The body is a sphere, meshed as the web fixture does (evaluateScene3DNodeMeshes): the evaluator's sphere,
        // poles on z, lon segments × max(6, round(lon · 0.67)) rings.
        val body = scene.nodeMap[nodeName]!!
        assertEquals(Scene3DNodeType.Sphere, body.type)
        val lon = maxOf(8, body.segments)
        val mesh = Scene3DEvaluator.evaluateWaveSphereMesh(
            body.radius, body.radius, Scene3DWave(lobes = 0.0, amplitude = 0.0), lon, maxOf(6, Math.round(lon * 0.67).toInt()),
        )
        val groom = buildScene3DFurGroom(mesh.positions, mesh.normals, worlds[nodeName]!!, colliders, nodeName, gx["seam"]!!.num!!, gx["comb"]!!.num!!)
        val strands = buildScene3DFurStrands(
            mesh.positions, mesh.normals, mesh.uvs, DoubleArray(0), mesh.indices, gx["strandDensity"]!!.num!!, groom,
        )
        val want = gx["expected"]!!.obj!!
        var groomErr = 0.0
        fun near(got: List<Double>, w: List<Double>, what: String) {
            assertEquals("$what length", w.size, got.size)
            for (k in w.indices) {
                val err = abs(got[k] - w[k])
                groomErr = maxOf(groomErr, err)
                assertTrue("$what[$k]: ${got[k]} vs ${w[k]}", err <= 1e-4)
            }
        }
        val wantColliders = want["colliders"]!!.arr!!.map { it.obj!! }
        assertEquals(
            wantColliders.map { it["node"]!!.str!! to it["kind"]!!.str!! },
            colliders.map { it.node to it.kind.wire },
        )
        colliders.forEachIndexed { i, c ->
            val w = wantColliders[i]
            near(c.scale.toList(), nums(w["scale"]), "colliders[$i].scale")
            near(c.size.toList(), nums(w["size"]), "colliders[$i].size")
            near(c.inverse.toList(), nums(w["inverse"]), "colliders[$i].inverse")
        }
        near(groom.map { it.toDouble() }, nums(want["groom"]), "groom")
        val ws = want["strands"]!!.obj!!
        assertEquals("strands.count", ws["count"]!!.num!!.toInt(), strands.count)
        assertEquals(nums(ws["indices"]).map { it.toInt() }, strands.indices.toList())
        for ((key, got) in listOf(
            "positions" to strands.positions, "normals" to strands.normals, "strand" to strands.strand, "groom" to strands.groom,
        )) {
            near(got.map { it.toDouble() }, nums(ws[key]), "strands.$key")
        }
        println("Scene3DFurTest: ${colliders.size} colliders, ${groom.size / 4} groom vertices, ${strands.count} strands, max |Δ| = $groomErr")

        val hashes = fx["hashes"]!!.arr!!
        assertTrue("fixture has hashes", hashes.isNotEmpty())
        for (hj in hashes) {
            val h = hj.obj!!
            val a = h["a"]!!.num!!.toInt()
            val b = h["b"]!!.num!!.toInt()
            assertEquals("hash($a, $b)", h["value"]!!.num!!, scene3dFurHash(a, b), 0.0)
        }

        for (sj in fx["shellCounts"]!!.arr!!) {
            val s = sj.obj!!
            assertEquals(
                "shellCount $s",
                s["shells"]!!.num!!.toInt(),
                scene3dFurShellCount(s["pileLength"]!!.num!!, s["distance"]!!.num!!, s["fovDeg"]!!.num!!, s["viewportHeight"]!!.num!!),
            )
        }
    }

    @Test
    fun furSettlesAfterTheNodeStops() {
        val mat = Scene3DFurMotionMaterial(0.3, 0.25, 0.2, 0.5)
        val dyn = Scene3DFurDynamics()
        val world = DoubleArray(16).also { it[0] = 1.0; it[5] = 1.0; it[10] = 1.0; it[15] = 1.0 }
        // A dash along +x for 0.3 s at 60 Hz, then 4 s standing still.
        var u: Scene3DFurMotionUniforms? = null
        for (i in 0..18) {
            world[12] = -1.0 + 2.0 * i / 18.0
            u = dyn.motion("n", world, mat, null, i / 60.0)
        }
        assertTrue("trails while moving: ${u!!.bendD[0]}", u.bendD[0] < -0.3)
        assertTrue(dyn.active)
        for (i in 1..240) u = dyn.motion("n", world, mat, null, 0.3 + i / 60.0)
        assertTrue("settled", !dyn.active)
        val g = 0.9 * 0.7 * 0.7
        val down = kotlin.math.sqrt(u!!.bendD[0] * u.bendD[0] + u.bendD[1] * u.bendD[1] + u.bendD[2] * u.bendD[2])
        assertTrue("rest bend $down vs gravity $g", abs(down - g) < 1e-3)
        // Wind keeps the coat moving.
        dyn.endFrame(setOf("n"))
        dyn.motion("n", world, mat, Scene3DWind(Vec3(0.0, 0.0, 1.0), 0.4, 0.5), 4.5)
        assertTrue(dyn.active)
        dyn.endFrame(emptySet())
        assertTrue(!dyn.active)
    }

    @Test
    fun windAndFurFieldsParseAndValidate() {
        fun doc(scene3d: String) = """{"bba":0,"name":"furWind","fps":60,"params":{},"timelines":{},"scene3d":$scene3d}"""
        val (loaded, issues) = DocumentChecker.check(
            Json.parse(
                doc(
                    """{"wind":{"direction":[0,0,1],"strength":0.4},"camera":{"fov":30,"position":[0,0,5],"lookAt":[0,0,0]},"lights":[],
                    "materials":{"m":{"fur":0.05,"furStiffness":0.2,"furDamping":0.6,"furFlow":0.5,"furFlowRotation":1,"furClump":0.8,
                    "furComb":0.7,"furSeam":2,"furCurl":0.9,"furStrands":0},
                    "d":{"fur":0.05}},
                    "nodes":[{"name":"ball","type":"sphere","radius":1,"materials":["m"]}]}""",
                ),
            ),
        )
        assertEquals(emptyList<Issue>(), issues)
        val scene = Scene3DEvaluator.prepare(loaded!!)
        assertEquals(Scene3DWind(Vec3(0.0, 0.0, 1.0), 0.4, 0.5), scene.wind)
        val m = scene.materials["m"]!!
        assertEquals(listOf(0.2, 0.6, 0.5, 1.0, 0.8), listOf(m.furStiffness, m.furDamping, m.furFlow, m.furFlowRotation, m.furClump))
        assertEquals(listOf(0.7, 2.0, 0.9, 0.0), listOf(m.furComb, m.furSeam, m.furCurl, m.furStrands))
        val d = scene.materials["d"]!!
        assertEquals(listOf(0.5, 0.35, 0.0, 0.0, 0.4), listOf(d.furStiffness, d.furDamping, d.furFlow, d.furFlowRotation, d.furClump))
        assertEquals(listOf(0.0, 1.0, 0.25, 0.5), listOf(d.furComb, d.furSeam, d.furCurl, d.furStrands))

        val (_, bad) = DocumentChecker.check(Json.parse(doc("""{"wind":{"strength":-1,"gust":2,"direction":[1,0],"speed":1},"nodes":[]}""")))
        for (path in listOf("scene3d.wind.strength", "scene3d.wind.gust", "scene3d.wind.direction", "scene3d.wind.speed")) {
            assertNotNull("issue at $path in $bad", bad.firstOrNull { it.path == path })
        }
    }
}
