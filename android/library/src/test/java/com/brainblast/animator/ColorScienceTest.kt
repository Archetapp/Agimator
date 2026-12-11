package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** RFC-11: every entry of `fixtures/color/color.expected.json` (1e-4; dither 1e-6). */
class ColorScienceTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")
    private val fixture: Json.Obj by lazy { Json.parse(File(root, "fixtures/color/color.expected.json").readText()).obj!! }

    private fun nums(json: Json?): List<Double> = json!!.arr!!.map { it.num!! }

    private fun close(actual: List<Double>, expected: List<Double>, where: String, tolerance: Double = 1e-4) {
        assertEquals("$where: count", expected.size, actual.size)
        expected.indices.forEach { assertTrue("$where[$it]: got ${actual[it]}, expected ${expected[it]}", abs(actual[it] - expected[it]) <= tolerance) }
    }

    @Test
    fun conversions() {
        val entries = fixture["conversions"]!!.arr!!
        assertTrue(entries.isNotEmpty())
        entries.forEachIndexed { index, entry ->
            val e = entry.obj!!
            val srgb = nums(e["srgb"])
            close(srgb.map { ColorSpaces.srgbToLinear(it) }, nums(e["linear"]), "conversions[$index].linear")
            val lab = ColorSpaces.srgbToOklab(srgb[0], srgb[1], srgb[2])
            close(lab.toList(), nums(e["oklab"]), "conversions[$index].oklab")
            close(ColorSpaces.oklabToOklch(lab[0], lab[1], lab[2]).toList(), nums(e["oklch"]), "conversions[$index].oklch")
            close(ColorSpaces.oklabToSrgb(lab[0], lab[1], lab[2]).toList(), srgb, "conversions[$index].roundTrip")
        }
    }

    @Test
    fun mixes() {
        val entries = fixture["mixes"]!!.arr!!
        assertTrue(entries.isNotEmpty())
        entries.forEachIndexed { index, entry ->
            val e = entry.obj!!
            val result = ColorSpaces.mixColor(nums(e["from"]), nums(e["to"]), e["t"]!!.num!!, e["space"]!!.str!!, e["hueMode"]?.str ?: "shorter")
            close(result, nums(e["result"]), "mixes[$index] ${e["space"]!!.str}")
        }
    }

    @Test
    fun toneMappers() {
        val entries = fixture["toneMapping"]!!.arr!!
        assertTrue(entries.isNotEmpty())
        entries.forEachIndexed { index, entry ->
            val e = entry.obj!!
            val rgb = nums(e["rgb"])
            val headroom = e["headroom"]?.num ?: 1.0
            for (mapping in ToneMapping.TONE_MAPPINGS) {
                val expected = e[mapping] ?: continue
                close(ToneMapping.toneMap(mapping, rgb[0], rgb[1], rgb[2], headroom).toList(), nums(expected), "toneMapping[$index].$mapping")
            }
        }
    }

    @Test
    fun tonescale() {
        fixture["tonescale"]!!.arr!!.forEachIndexed { index, entry ->
            val e = entry.obj!!
            close(listOf(ToneMapping.aces2Tonescale(e["x"]!!.num!!, e["headroom"]?.num ?: 1.0)), listOf(e["value"]!!.num!!), "tonescale[$index]")
        }
    }

    @Test
    fun dither() {
        fixture["dither"]!!.arr!!.forEachIndexed { index, entry ->
            val e = entry.obj!!
            close(listOf(ToneMapping.ditherOffset(e["x"]!!.num!!, e["y"]!!.num!!)), listOf(e["value"]!!.num!!), "dither[$index]", 1e-6)
        }
    }

    @Test
    fun validators() {
        assertTrue(ColorSpaces.isColorSpace("oklch") && !ColorSpaces.isColorSpace("lab"))
        assertTrue(ColorSpaces.isHueMode("longer") && !ColorSpaces.isHueMode("increasing"))
        assertTrue(ToneMapping.isToneMapping("aces2") && !ToneMapping.isToneMapping("filmic"))
        // srgb is the pre-RFC-11 per-component mix, alpha included.
        assertEquals(listOf(0.5, 0.5, 0.5, 0.75), ColorSpaces.mixColor(listOf(0.0, 0.0, 0.0, 0.5), listOf(1.0, 1.0, 1.0, 1.0), 0.5))
    }
}
