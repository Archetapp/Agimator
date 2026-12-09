package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** Every corner outline in `fixtures/corners/corners.expected.json` (spec components.md §3.7), ported from `web/test/corners.test.ts`. */
class CornersTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    @Test
    fun everyCornerOutlineMatches() {
        val fixture = Json.parse(File(root, "fixtures/corners/corners.expected.json").readText()).obj!!
        val cases = fixture["cases"]!!.arr!!
        assertTrue("found no corner cases", cases.size >= 10)
        for (case in cases.map { it.obj!! }) {
            val style = case["style"]!!.str!!
            val size = case["size"]!!.arr!!.map { it.num!! }
            val corners = case["corners"]!!.arr!!.map { it.num!! }
            val expected = case["outline"]!!.arr!!.map { it.arr!! }
            val outline = Corners.outline(0.0, 0.0, size[0], size[1], corners, style)
            val at = "$style $size $corners"
            assertEquals("$at: segment count", expected.size, outline.size)
            outline.zip(expected).forEachIndexed { index, (segment, want) ->
                assertEquals("$at[$index]", want[0].str!!, segment.op.toString())
                segment.values.zip(want.drop(1)).forEach { (value, wanted) ->
                    assertTrue("$at[$index]: $value vs ${wanted.num}", abs(value - wanted.num!!) < 1e-4)
                }
            }
        }
    }
}
