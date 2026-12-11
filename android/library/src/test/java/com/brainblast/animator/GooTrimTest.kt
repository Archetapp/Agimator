package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** Trim windows and liquid goo contours (#20), against `fixtures/trim` and `fixtures/goo` from `web/test/goo-trim.test.ts`. */
class GooTrimTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    private fun lookOf(raw: Json.Obj): Look = raw.entries.associate { it.first to LookValue.Num(it.second.num!!) }

    @Test
    fun trimFixturesMatch() {
        val cases = Json.parse(File(root, "fixtures/trim/trim.expected.json").readText()).obj!!["cases"]!!.arr!!
        assertTrue(cases.size >= 12)
        for (case in cases.map { it.obj!! }) {
            val look = lookOf(case["look"]!!.obj!!)
            val solid = ComponentTrim.solidTrim(look)
            val want = case["solid"]!!.obj!!
            assertTrue("$look start", abs(solid.start - want["start"]!!.num!!) < 1e-9)
            assertTrue("$look length", abs(solid.length - want["length"]!!.num!!) < 1e-9)
            val pieces = ComponentTrim.pathTrimSegments(look)
            val expected = case["path"]!!.arr!!.map { it.arr!!.map { v -> v.num!! } }
            assertEquals("$look pieces", expected.size, pieces.size)
            pieces.zip(expected).forEach { (piece, w) ->
                assertTrue("$look piece", abs(piece.first - w[0]) < 1e-9 && abs(piece.second - w[1]) < 1e-9)
            }
        }
    }

    @Test
    fun trimKeepsOldFilesExact() {
        val old = mapOf("trimStart" to LookValue.Num(0.9), "trim" to LookValue.Num(1.15))
        assertEquals(1.15 - 0.9, ComponentTrim.solidTrim(old).length, 0.0)
        assertEquals(listOf(0.0 to 0.5), ComponentTrim.pathTrimSegments(mapOf("trimStart" to LookValue.Num(-0.25), "trim" to LookValue.Num(0.5))))
        assertEquals(0.75, ComponentTrim.wrapUnit(-0.25), 0.0)
    }

    @Test
    fun gooFixturesMatchPointForPoint() {
        val cases = Json.parse(File(root, "fixtures/goo/goo.expected.json").readText()).obj!!["cases"]!!.arr!!
        assertTrue(cases.size >= 10)
        for (case in cases.map { it.obj!! }) {
            val name = case["name"]!!.str!!
            val shapes = case["shapes"]!!.arr!!.map { it.obj!! }.map { s ->
                ComponentGoo.Shape(
                    oval = (s["oval"] as Json.Bool).value,
                    frame = s["frame"]!!.arr!!.map { it.num!! },
                    cornerRadius = s["cornerRadius"]!!.num!!,
                    translateX = s["translateX"]!!.num!!,
                    translateY = s["translateY"]!!.num!!,
                    rotate = s["rotate"]!!.num!!,
                    scaleX = s["scaleX"]!!.num!!,
                    scaleY = s["scaleY"]!!.num!!,
                    anchorX = s["anchorX"]!!.num!!,
                    anchorY = s["anchorY"]!!.num!!,
                )
            }
            val loops = ComponentGoo.contours(shapes, case["blendRadius"]!!.num!!)
            val expected = case["loops"]!!.arr!!.map { loop -> loop.arr!!.map { it.num!! } }
            assertEquals("$name loop count", expected.size, loops.size)
            loops.zip(expected).forEachIndexed { index, (loop, want) ->
                assertEquals("$name[$index] point count", want.size, loop.size)
                loop.forEachIndexed { at, value -> assertTrue("$name[$index][$at] $value vs ${want[at]}", abs(value - want[at]) < 1e-4) }
            }
        }
    }

    @Test
    fun smoothMinAndVanishingShapes() {
        assertEquals(3.0, ComponentGoo.smoothMin(3.0, 9.0, 4.0), 0.0)
        assertTrue(ComponentGoo.smoothMin(2.0, 2.0, 4.0) < 2.0)
        val gone = ComponentGoo.Shape(oval = true, frame = listOf(0.0, 0.0, 20.0, 20.0), scaleX = 0.0, scaleY = 0.0)
        assertTrue(ComponentGoo.contours(listOf(gone), 8.0).isEmpty())
    }

    @Test
    fun newFieldsResolveAnimateAndDefault() {
        val json = """
            {"bba": 0, "name": "gooProbe", "fps": 60, "component": {"width": 120, "height": 40,
              "parts": {
                "track": {"type": "group", "blendRadius": 12, "children": {
                  "drop": {"type": "ellipse", "width": 24, "height": 24, "alignX": "start", "fill": "token:shared.accent"},
                  "pill": {"type": "rect", "width": 50, "height": 20, "alignX": "end", "cornerRadius": 10, "fill": "token:shared.accent"}}},
                "line": {"type": "path", "d": "M0 0 L100 0", "viewBox": [0, 0, 100, 1], "stroke": "token:shared.accent", "strokeWidth": 2, "trimStart": 0.1, "trimEnd": 0.6, "trimOffset": 0.2}},
              "states": {"default": {}, "merged": {"track.blendRadius": 30, "pill.translateX": -40, "line.trimOffset": 0.7}},
              "machine": [{"state": "default"}],
              "timelines": {"squish": {"duration": 30, "tracks": [
                {"part": "track", "field": "blendRadius", "keys": [[0, 12], [30, 40]]},
                {"part": "line", "field": "trimEnd", "keys": [[0, 0.2], [30, 1]]},
                {"part": "line", "field": "trimOffset", "keys": [[0, 0], [30, 1]]}]}}}}
        """.trimIndent()
        val doc = Document.load(json)
        val component = doc.component!!
        val props = ComponentResolver.resolveProps(component)
        val color: ColorResolver = { listOf(0.2, 0.4, 0.9, 1.0) }
        val rest = ComponentResolver.looks(component, props, "default", color)
        fun n(look: Look?, field: String) = (look?.get(field) as? LookValue.Num)?.value
        assertEquals(12.0, n(rest["track"], "blendRadius"))
        assertEquals(1.0, n(rest["pill"], "trimEnd"))
        assertEquals(0.0, n(rest["pill"], "trimOffset"))
        assertEquals(0.0, n(rest["pill"], "blendRadius"))
        assertEquals(null, n(rest["drop"], "blendRadius"))
        assertEquals(0.6, n(rest["line"], "trimEnd"))
        val merged = ComponentResolver.looks(component, props, "merged", color)
        assertEquals(30.0, n(merged["track"], "blendRadius"))
        assertEquals(0.7, n(merged["line"], "trimOffset"))
        val timeline = ComponentTimeline.prepare(component, props, "squish", doc.fps, emptyMap(), 120.0 to 40.0)
        val mid = timeline.apply(15.0, rest)
        assertEquals(26.0, n(mid["track"], "blendRadius")!!, 1e-9)
        assertEquals(0.6, n(mid["line"], "trimEnd")!!, 1e-9)
        assertEquals(0.5, n(mid["line"], "trimOffset")!!, 1e-9)
    }
}
