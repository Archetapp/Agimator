package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.ceil

/**
 * The component contract, ported from `web/test/components.test.ts`: each
 * case's state, frames and looks within 1e-4 with the stub text engine, and
 * each transition's sampled looks.
 */
class ComponentConformanceTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")
    private val tolerance = 1e-4

    private fun bad(message: String): Nothing = throw AssertionError(message)

    private fun stub(perChar: Double, lineHeight: Double) = ComponentTextMeasurer { text, _, maxWidth, hugLines ->
        val width = text.length * perChar
        val lineWidth = if (hugLines && perChar > 0) kotlin.math.floor(maxWidth / perChar) * perChar else maxWidth
        if (width <= maxWidth || maxWidth <= 0) width to lineHeight else lineWidth to ceil(width / maxWidth) * lineHeight
    }

    private fun propValue(json: Json): PropValue? = when (json) {
        is Json.Bool -> PropValue.Bool(json.value)
        is Json.Num -> PropValue.Number(json.value)
        is Json.Str -> PropValue.Text(json.value)
        is Json.Arr -> PropValue.ListValue(json.items.mapNotNull { it.str })
        else -> null
    }

    private fun split(settings: Map<String, Json>): Pair<Map<String, PropValue>, Map<String, Boolean>> {
        val props = LinkedHashMap<String, PropValue>()
        val inputs = LinkedHashMap<String, Boolean>()
        for ((name, value) in settings) {
            if (name in Component.inputs) inputs[name] = (value as? Json.Bool)?.value ?: false
            else propValue(value)?.let { props[name] = it }
        }
        return props to inputs
    }

    private fun close(actual: Double, expected: Double, where: String) =
        assertTrue("$where: got $actual, expected $expected", abs(actual - expected) <= tolerance)

    private fun closeLooks(actual: Map<String, Look>, expected: Json?, where: String) {
        for ((part, look) in expected?.obj?.map ?: emptyMap()) {
            for ((field, want) in look.obj?.map ?: emptyMap()) {
                val got = actual[part]?.get(field)
                val at = "$where $part.$field"
                when (want) {
                    is Json.Str -> assertEquals(at, want.value, (got as? LookValue.Txt)?.value)
                    is Json.Num -> close((got as? LookValue.Num)?.value ?: bad("$at: expected a number, got $got"), want.value, at)
                    is Json.Arr -> {
                        val parts = (got as? LookValue.Vec)?.parts ?: bad("$at: expected a list, got $got")
                        assertEquals("$at: part count", want.items.size, parts.size)
                        want.items.forEachIndexed { index, item -> close(parts[index], item.num!!, "$at[$index]") }
                    }
                    else -> bad("$at: unexpected expected value $want")
                }
            }
        }
    }

    @Test
    fun everyComponentFixtureMatches() {
        val files = File(root, "fixtures/components").listFiles { file -> file.name.endsWith(".bba.json") }!!.sortedBy { it.name }
        assertTrue("found no component fixtures", files.size >= 2)
        for (file in files) checkFixture(file)
    }

    @Test
    fun everyAppComponentMatches() {
        val files = File(root, "fixtures/app-components").listFiles { file -> file.name.endsWith(".expected.json") }!!.sortedBy { it.name }
        assertTrue("found no app component fixtures", files.isNotEmpty())
        for (file in files) checkFixture(File(root, "components/${file.name.replace(".expected.json", ".bba.json")}"), file)
    }

    private fun checkFixture(file: File, expectedFile: File = File(file.path.replace(".bba.json", ".expected.json"))) {
        val document = Document.load(file.readText())
        val component = document.component ?: bad("${file.name} has no component")
        val expected = Json.parse(expectedFile.readText()).obj!!
        val tokens = expected["tokens"]?.obj?.map ?: emptyMap()
        val resolveColor: ColorResolver = { token -> tokens[token]?.arr?.map { it.num!! } ?: bad("no token $token") }
        val fixtureTheme: AnimatorTheme? = run {
            val radii = expected["radii"]?.obj?.map?.mapValues { it.value.num!! } ?: emptyMap()
            val spacing = expected["spacing"]?.obj?.map?.mapValues { it.value.num!! } ?: emptyMap()
            val shadows = expected["shadows"]?.obj?.map?.mapValues { (_, v) ->
                val obj = v.obj!!
                AnimatorTheme.ShadowToken(
                    color = obj["color"]!!.str!!,
                    opacity = obj["opacity"]!!.num!!,
                    radius = obj["radius"]!!.num!!,
                    offsetX = obj["offsetX"]!!.num!!,
                    offsetY = obj["offsetY"]!!.num!!,
                )
            } ?: emptyMap()
            val motion = expected["motion"]?.obj?.map?.mapValues { (_, v) ->
                val obj = v.obj!!
                AnimatorTheme.MotionToken(duration = obj["duration"]!!.num!!, easing = obj["easing"]!!.str!!)
            } ?: emptyMap()
            if (radii.isEmpty() && spacing.isEmpty() && shadows.isEmpty() && motion.isEmpty()) null
            else AnimatorTheme("fixture", listOf(Appearance.Light), emptyMap(), emptyMap(), radii, spacing, shadows, motion)
        }
        val measure = expected["measure"]!!.obj!!.let { stub(it["perChar"]!!.num!!, it["lineHeight"]!!.num!!) }

        expected["cases"]!!.arr!!.forEachIndexed { index, entryJson ->
            val entry = entryJson.obj!!
            val where = "${file.name} case $index"
            val props = ComponentResolver.resolveProps(component, split(entry["props"]?.obj?.map ?: emptyMap()).first)
            val inputs = (entry["inputs"]?.obj?.map ?: emptyMap()).mapValues { (it.value as? Json.Bool)?.value ?: false }
            val state = ComponentResolver.state(component, props, inputs)
            assertEquals("$where: state", entry["state"]!!.str, state)
            val size = entry["size"]!!.arr!!.map { it.num!! }
            val direction = if (entry["direction"]?.str == "rtl") androidx.compose.ui.unit.LayoutDirection.Rtl else androidx.compose.ui.unit.LayoutDirection.Ltr
            val layout = ComponentLayoutEngine.layout(component, props, size[0], size[1], fixtureTheme, direction, measure)
            val measured = entry["measured"]!!.arr!!.map { it.num!! }
            close(layout.width, measured[0], "$where: width")
            close(layout.height, measured[1], "$where: height")
            for ((part, frameJson) in entry["frames"]?.obj?.map ?: emptyMap()) {
                val frame = frameJson.arr!!.map { it.num!! }
                val got = layout.frames[part] ?: bad("$where: no frame for $part")
                listOf(got.x, got.y, got.width, got.height).zip(frame).forEach { (value, want) -> close(value, want, "$where: $part frame") }
            }
            val looks = ComponentResolver.looks(component, props, state, resolveColor, fixtureTheme)
            closeLooks(if (direction == androidx.compose.ui.unit.LayoutDirection.Rtl) ComponentMirror.looks(looks, component) else looks, entry["looks"], where)
        }

        expected["transitions"]?.arr?.forEachIndexed { index, entryJson ->
            val entry = entryJson.obj!!
            val where = "${file.name} transition $index"
            val base = entry["props"]?.obj?.map ?: emptyMap()
            val before = split(base + (entry["from"]?.obj?.map ?: emptyMap()))
            val after = split(base + (entry["to"]?.obj?.map ?: emptyMap()))
            val fromProps = ComponentResolver.resolveProps(component, before.first)
            val toProps = ComponentResolver.resolveProps(component, after.first)
            val fromState = ComponentResolver.state(component, fromProps, before.second)
            val toState = ComponentResolver.state(component, toProps, after.second)
            assertEquals("$where: states", entry["states"]!!.arr!!.map { it.str }, listOf(fromState, toState))
            val transition = ComponentResolver.transition(component, fromState, toState, document.fps, fixtureTheme)
            close(transition?.frames ?: 0.0, entry["frames"]?.num ?: 0.0, "$where: frames")
            val fromLooks = ComponentResolver.looks(component, fromProps, fromState, resolveColor, fixtureTheme)
            val toLooks = ComponentResolver.looks(component, toProps, toState, resolveColor, fixtureTheme)
            for (sampleJson in entry["samples"]!!.arr!!) {
                val sample = sampleJson.obj!!
                val frame = sample["frame"]!!.num!!
                val looks = transition?.let { ComponentResolver.sample(it, fromLooks, toLooks, frame, document.fps) } ?: toLooks
                closeLooks(looks, sample["looks"], "$where @$frame")
            }
        }
        expected["timelines"]?.arr?.forEachIndexed { index, entryJson ->
            val entry = entryJson.obj!!
            val where = "${file.name} timeline $index"
            val props = ComponentResolver.resolveProps(component, split(entry["props"]?.obj?.map ?: emptyMap()).first)
            val params = entry["params"]?.obj?.map?.mapValues { it.value.num!! } ?: emptyMap()
            val size = entry["size"]?.arr?.map { it.num!! } ?: listOf(0.0, 0.0)
            val timeline = ComponentTimeline.prepare(component, props, entry["timeline"]!!.str!!, document.fps, params, size[0] to size[1])
            close(timeline.duration, entry["duration"]?.num ?: 0.0, "$where: duration")
            for (sampleJson in entry["samples"]?.arr ?: emptyList()) {
                val sample = sampleJson.obj!!
                val frame = sample["frame"]!!.num!!
                val values = timeline.sample(frame)
                for ((part, fields) in sample["values"]?.obj?.map ?: emptyMap()) {
                    for ((field, want) in fields.obj?.map ?: emptyMap()) {
                        close(values[part]?.get(field) ?: bad("$where @$frame: no $part.$field"), want.num!!, "$where @$frame $part.$field")
                    }
                }
            }
            val cues = timeline.cues(-1.0, timeline.duration)
            val wanted = entry["cues"]?.arr ?: emptyList()
            assertEquals("$where: cues", wanted.map { it.obj!!["emit"]!!.str }, cues.map { it.emit })
            cues.zip(wanted).forEach { (cue, want) ->
                close(cue.frame, want.obj!!["frame"]!!.num!!, "$where: cue frame")
                assertEquals("$where: cue value", want.obj!!["value"]?.num, cue.value)
            }
        }
    }

    @Test
    fun theDepthButtonLoadsAndPresses() {
        val theme = AnimatorTheme.load(File(root, "theme/agimator.theme.json").readText())
        val component = Document.load(File(root, "components/depthButton.bba.json").readText()).component!!
        val props = ComponentResolver.resolveProps(component, mapOf("title" to PropValue.Text("UNLOCK NOW")))
        val layout = ComponentLayoutEngine.layout(component, props, 343.0, 800.0, theme) { text, _, _, _ -> text.length * 10.0 to 22.0 }
        assertEquals(343.0, layout.width, 0.0)
        assertEquals(54.0, layout.height, 0.0)
        assertEquals(PartFrame(0.0, 0.0, 343.0, 48.0), layout.frames["face"])
        assertEquals("pressed", ComponentResolver.state(component, props, mapOf("pressed" to true)))
        val pressed = ComponentResolver.looks(component, props, "pressed", { listOf(0.5, 0.5, 0.5, 1.0) }, theme)
        assertEquals(LookValue.Num(0.0), pressed["face"]!!["extrude"])
        assertEquals(LookValue.Num(6.0), pressed["face"]!!["extrudeRest"])
        assertEquals(6.0, ComponentResolver.transition(component, "idle", "pressed", 60.0, theme)!!.frames, 1e-9)
        assertNull(ComponentResolver.transition(component, "idle", "disabled", 60.0, theme))
        assertTrue(ComponentResolver.isDisabled(component, ComponentResolver.resolveProps(component, mapOf("enabled" to PropValue.Bool(false)))))
        assertEquals("face", component.accessibility.focusRing?.part)
    }

    @Test
    fun anExtrudedRectIsASolidThatTilts() {
        fun solid(extrude: Double, tiltX: Double, tiltY: Double) =
            SolidGeometry.of(343.0, 48.0, listOf(14.0, 14.0, 14.0, 14.0), 0.5, 0.5, extrude, 6.0, tiltX, tiltY)
        fun bounds(geometry: SolidGeometry) = listOf(
            geometry.outline.minOf { it.first }, geometry.outline.minOf { it.second },
            geometry.outline.maxOf { it.first }, geometry.outline.maxOf { it.second },
        )
        val rest = solid(6.0, 0.0, 0.0)
        listOf(rest.a, rest.b, rest.c, rest.d, rest.tx, rest.ty).zip(listOf(1.0, 0.0, 0.0, 1.0, 0.0, 0.0)).forEach { (value, expected) -> assertEquals(expected, value, 1e-9) }
        bounds(rest).zip(listOf(-171.5, -24.0, 171.5, 30.0)).forEach { (value, expected) -> assertEquals(expected, value, 1e-9) }
        assertEquals(6.0, solid(0.0, 0.0, 0.0).ty, 1e-9)
        assertEquals(24 / kotlin.math.cos(Math.PI / 6), bounds(solid(6.0, -Math.PI / 6, 0.0))[3], 1e-9)
        val turned = solid(6.0, 0.0, Math.PI / 6)
        assertEquals(kotlin.math.cos(Math.PI / 6), turned.a, 1e-9)
        assertEquals(0.25, turned.b, 1e-9)
        assertTrue(bounds(turned)[0] < -171.5 * kotlin.math.cos(Math.PI / 6) - 1)
        assertTrue(rest.facing && turned.facing)
        assertTrue(!solid(6.0, 0.0, Math.PI).facing)
        val spun = solid(6.0, 0.0, 2 * Math.PI)
        listOf(spun.a, spun.b, spun.c, spun.d, spun.tx, spun.ty).zip(listOf(rest.a, rest.b, rest.c, rest.d, rest.tx, rest.ty)).forEach { (value, expected) -> assertEquals(expected, value, 1e-9) }
    }
}
