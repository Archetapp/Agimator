package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import kotlin.math.abs

/** RFC-11 color tracks and component transitions: validation, perceptual mixing, and continuing transitions. */
class Rfc11ColorMixTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    private fun issues(text: String): List<Issue> = try {
        Document.load(text)
        emptyList()
    } catch (error: LoadException) {
        error.issues
    }

    private val brand: ColorResolver = { token -> if (token.contains("blue")) listOf(0.1, 0.25, 0.95, 1.0) else listOf(0.98, 0.85, 0.1, 1.0) }

    private fun trackDoc(prop: String, extra: String, keys: String = "[[0, \"token:brand.blue\"], [20, \"token:brand.yellow\"]]") = """
        {"bba": 0, "name": "t", "fps": 60, "targets": {"box": {}},
         "timelines": {"main": {"duration": 20, "tracks": [{"target": "box", "prop": "$prop", $extra "keys": $keys}]}}}
    """.trimIndent()

    @Test
    fun tracksValidateColorSpaceAndHueMode() {
        assertTrue(issues(trackDoc("backgroundColor", "\"colorSpace\": \"oklch\", \"hueMode\": \"longer\",")).isEmpty())
        assertEquals("timelines.main.tracks[0].colorSpace", issues(trackDoc("backgroundColor", "\"colorSpace\": \"lab\",")).single().path)
        assertEquals("timelines.main.tracks[0].hueMode", issues(trackDoc("backgroundColor", "\"colorSpace\": \"oklch\", \"hueMode\": \"increasing\",")).single().path)
        val noOklch = issues(trackDoc("backgroundColor", "\"colorSpace\": \"oklab\", \"hueMode\": \"longer\","))
        assertEquals(listOf("timelines.main.tracks[0].hueMode"), noOklch.map { it.path })
        assertTrue(noOklch.single().message.contains("oklch"))
        val notColor = issues(trackDoc("opacity", "\"colorSpace\": \"oklch\",", "[[0, 0], [20, 1]]"))
        assertEquals(listOf("timelines.main.tracks[0].colorSpace"), notColor.map { it.path })
        assertTrue(notColor.single().message.contains("isn't a color"))
    }

    @Test
    fun colorTracksSampleWithMixColor() {
        val document = Document.load(trackDoc("backgroundColor", "\"colorSpace\": \"oklch\","))
        val track = Preparer.prepare(document, "main", resolveColor = brand).tracks.single()
        assertEquals("oklch", track.colorSpace)
        val from = (track.keys[0].value as Value.Vector).parts
        val to = (track.keys[1].value as Value.Vector).parts
        val mid = (Sampler.track(track, 10.0, 60.0) as Value.Vector).parts
        val want = ColorSpaces.mixColor(from, to, 0.5, "oklch")
        want.indices.forEach { assertEquals(want[it], mid[it], 1e-12) }
        // Not the plain sRGB average.
        assertTrue((0..2).any { abs(mid[it] - (from[it] + to[it]) / 2) > 0.02 })
        // Plain tracks are unchanged: the per-component lerp.
        val plain = Preparer.prepare(Document.load(trackDoc("backgroundColor", "")), "main", resolveColor = brand).tracks.single()
        assertNull(plain.colorSpace)
        val plainMid = (Sampler.track(plain, 10.0, 60.0) as Value.Vector).parts
        (0..3).forEach { assertEquals((from[it] + to[it]) / 2, plainMid[it], 1e-12) }
    }

    private val colorFade by lazy { Document.load(File(root, "fixtures/components/colorFade.bba.json").readText()).component!! }
    private val palette: Map<String, List<Double>> = mapOf(
        "a" to listOf(0.1, 0.4, 0.95, 1.0), "b" to listOf(0.15, 0.75, 0.35, 1.0), "c" to listOf(0.95, 0.7, 0.1, 1.0),
    )

    private fun look(fill: List<Double>, stroke: List<Double>, bar: List<Double>): Map<String, Look> =
        mapOf("card" to mapOf("fill" to LookValue.Vec(fill), "stroke" to LookValue.Vec(stroke), "width" to LookValue.Num(10.0)), "bar" to mapOf("fill" to LookValue.Vec(bar)))

    @Test
    fun transitionsCarryAndValidateTheirColorMix() {
        val idleToDone = ComponentResolver.transition(colorFade, "idle", "done", 60.0)!!
        assertEquals("oklch", idleToDone.colorSpace)
        assertNull(idleToDone.hueMode)
        val toLoud = ComponentResolver.transition(colorFade, "idle", "loud", 60.0)!!
        assertEquals("longer", toLoud.hueMode)
        assertEquals("oklab", ComponentResolver.transition(colorFade, "done", "idle", 60.0)!!.colorSpace)

        val base = File(root, "fixtures/components/colorFade.bba.json").readText()
        fun bad(replace: String, with: String): List<String> = issues(base.replace(replace, with)).map { it.path }
        assertEquals(listOf("component.transitions[0].colorSpace"), bad("\"easing\": \"easeInOut\", \"colorSpace\": \"oklch\"", "\"easing\": \"easeInOut\", \"colorSpace\": \"hsl\""))
        assertEquals(listOf("component.transitions[2].hueMode"), bad("\"colorSpace\": \"oklab\"", "\"colorSpace\": \"oklab\", \"hueMode\": \"longer\""))
        assertEquals(listOf("component.transitions[1].hueMode"), bad("\"hueMode\": \"longer\"", "\"hueMode\": \"sideways\""))
    }

    @Test
    fun blendMixesColorsAndGradientStopsPerceptually() {
        val a = palette["a"]!!; val b = palette["b"]!!; val c = palette["c"]!!
        val from = look(a, b, c)
        val to = look(c, b, a)
        val mid = ComponentResolver.blend(from, to, 0.5, "oklch", "longer")
        assertEquals(ColorSpaces.mixColor(a, c, 0.5, "oklch", "longer"), (mid["card"]!!["fill"] as LookValue.Vec).parts)
        // An unchanged color stays put, even the longer way.
        assertEquals(b, (mid["card"]!!["stroke"] as LookValue.Vec).parts)
        assertEquals(10.0, (mid["card"]!!["width"] as LookValue.Num).value, 0.0)
        // Without a color space the blend is the old per-component lerp.
        val plain = ComponentResolver.blend(from, to, 0.5)
        assertEquals(a.zip(c) { x, y -> x + (y - x) * 0.5 }, (plain["card"]!!["fill"] as LookValue.Vec).parts)

        // Gradient stops: geometry lerps, stop colors mix in the color space.
        val g0 = listOf(0.0, 0.5, 0.0, 0.5, 1.0) + listOf(0.0) + a + listOf(1.0) + b
        val g1 = listOf(0.0, 0.0, 0.5, 1.0, 0.5) + listOf(0.2) + c + listOf(1.0) + b
        val blended = (ComponentResolver.blend(mapOf("p" to mapOf("gradient" to LookValue.Vec(g0))), mapOf("p" to mapOf("gradient" to LookValue.Vec(g1))), 0.5, "oklab")["p"]!!["gradient"] as LookValue.Vec).parts
        assertEquals(listOf(0.0, 0.25, 0.25, 0.75, 0.75, 0.1), blended.subList(0, 6))
        assertEquals(ColorSpaces.mixColor(a, c, 0.5, "oklab"), blended.subList(6, 10))
        assertEquals(b, blended.subList(11, 15))
    }

    @Test
    fun aContinuingTransitionKeepsItsColorMix() {
        val running = RunningTransition()
        assertNull("nothing running", running.continuing())
        running.transition = ComponentTransition(20.0, Easing.parse("easeInOut"), "oklch", "longer")
        running.frame = 8.0
        val rest = running.continuing()!!
        assertEquals(12.0, rest.frames, 1e-12)
        assertEquals("oklch", rest.colorSpace)
        assertEquals("longer", rest.hueMode)
        running.frame = 19.5
        assertNull("under a frame left", running.continuing())
        // Sampling the rest from the look on screen keeps mixing in oklch.
        val a = palette["a"]!!; val c = palette["c"]!!
        val half = ComponentResolver.sample(rest, look(a, a, a), look(c, c, c), 6.0, 60.0)
        val p = rest.easing.progress(0.5, rest.frames / 60.0)
        assertEquals(ColorSpaces.mixColor(a, c, p, "oklch", "longer"), (half["card"]!!["fill"] as LookValue.Vec).parts)
    }

    @Test
    fun badTrackFieldsFailBeforePrepare() {
        try {
            Document.load(trackDoc("backgroundColor", "\"colorSpace\": 3,"))
            fail("a non-text colorSpace should not load")
        } catch (error: LoadException) {
            assertEquals("timelines.main.tracks[0].colorSpace", error.issues.first().path)
        }
    }
}
