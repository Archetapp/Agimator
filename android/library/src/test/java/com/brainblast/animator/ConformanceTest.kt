package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import kotlin.math.abs

/**
 * The cross-platform contract, ported from `web/test/conformance.test.ts`:
 * every fixture's listed frames match within 1e-4, cues fire in exactly the
 * listed order, and scene nodes, particles and sequence picks match.
 */
class ConformanceTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")
    private val tolerance = 1e-4

    private fun bad(message: String): Nothing = throw AssertionError(message)

    private fun close(actual: Any?, expected: Json, where: String) {
        when (expected) {
            is Json.Num -> {
                val number = when (actual) {
                    is Double -> actual
                    is Value.Scalar -> actual.value
                    else -> bad("$where: expected a number, got $actual")
                }
                assertTrue("$where: got $number, expected ${expected.value}", abs(number - expected.value) <= tolerance)
            }
            is Json.Arr -> {
                val parts: List<Any?> = when (actual) {
                    is Value.Vector -> actual.parts
                    is Value.Strokes -> actual.strokes
                    is List<*> -> actual
                    else -> bad("$where: expected a list, got $actual")
                }
                assertEquals("$where: part count", expected.items.size, parts.size)
                expected.items.forEachIndexed { index, part -> close(parts[index], part, "$where[$index]") }
            }
            else -> fail("$where: unexpected expected value $expected")
        }
    }

    private fun sameShape(actual: Shape, expected: Json.Obj, where: String) {
        assertEquals("$where: type", expected["type"]!!.str, actual.type)
        close(actual.width, expected["width"]!!, "$where: width")
        close(actual.height, expected["height"]!!, "$where: height")
        close(actual.cornerRadius, expected["cornerRadius"]!!, "$where: cornerRadius")
        close(actual.fill, expected["fill"]!!, "$where: fill")
        expected["widthScale"]?.let { close(actual.widthScale, it, "$where: widthScale") }
    }

    @Test
    fun everyFixtureMatches() {
        val files = File(root, "fixtures").listFiles { file -> file.name.endsWith(".bba.json") }!!.sortedBy { it.name }
        assertTrue("found no fixtures under $root", files.isNotEmpty())
        for (file in files) checkFixture(file)
    }

    private fun checkFixture(file: File) {
        val document = Document.load(file.readText())
        val expected = Json.parse(File(file.path.replace(".bba.json", ".expected.json")).readText()).obj!!
        val params = expected["params"]?.obj?.map?.mapValues { it.value.num!! } ?: emptyMap()
        val tokens = expected["tokens"]?.obj?.map ?: emptyMap()
        val timelines = expected["timelines"]!!.obj!!
        assertEquals("${file.name}: timeline names", timelines.keys.sorted(), document.timelines.keys.sorted())

        expected["sequences"]?.obj?.map?.forEach { (sequence, picks) ->
            val seed = Sampler.sequenceSeed(document, sequence, params)
            var previous: Int? = null
            val played = picks.arr!!.indices.map { index ->
                val pick = Sampler.sequenceTimeline(document, sequence, seed, index, previous)
                previous = pick
                document.sequences[sequence]!!.random[pick]
            }
            assertEquals("${file.name} $sequence: pick order", picks.arr!!.map { it.str }, played)
        }

        for ((name, wantJson) in timelines.map) {
            val want = wantJson.obj!!
            val where = "${file.name} $name"
            val timeline = Preparer.prepare(document, name, params) { token ->
                tokens[token]?.arr?.map { it.num!! } ?: bad("$where: no token $token")
            }
            for (sample in want["samples"]!!.arr!!) {
                val frameNumber = sample.obj!!["frame"]!!.num!!
                val frame = Sampler.timeline(timeline, frameNumber)
                for ((key, value) in sample.obj!!["values"]!!.obj!!.map) {
                    val dot = key.indexOf('.')
                    val actual = frame[key.substring(0, dot)]?.get(key.substring(dot + 1)) ?: bad("$where@$frameNumber: missing $key")
                    close(actual, value, "$where@$frameNumber $key")
                }
            }

            val cues = Sampler.cuesBetween(timeline, -1.0, timeline.duration)
            val wantCues = want["cues"]!!.arr!!.map { it.arr!! }
            assertEquals("$where: cue order", wantCues.map { it[0].num!! to it[1].str!! }, cues.map { it.frame to it.emit })
            cues.forEachIndexed { index, cue ->
                val value = wantCues[index].getOrNull(2)
                if (value == null) assertNull("$where cue $index value", cue.value) else close(cue.value, value, "$where cue $index")
            }

            val wantNodes = want["nodes"]?.arr ?: emptyList()
            assertEquals("$where: node count", wantNodes.size, timeline.nodes.size)
            wantNodes.forEachIndexed { index, nodeJson ->
                val node = nodeJson.obj!!
                val actual = timeline.nodes[index]
                assertEquals(node["name"]!!.str, actual.name)
                close(actual.x, node["x"]!!, "$where ${actual.name}.x")
                close(actual.y, node["y"]!!, "$where ${actual.name}.y")
                sameShape(actual.shape, node["shape"]!!.obj!!, "$where ${actual.name}")
            }

            val wantParticles = want["particles"]?.arr ?: emptyList()
            assertEquals("$where: particle count", wantParticles.size, timeline.particles.size)
            wantParticles.forEachIndexed { index, particleJson ->
                val expectedParticle = particleJson.obj!!
                val particle = timeline.particles[index]
                val at = "$where ${particle.emitter}[${particle.index}]"
                assertEquals(expectedParticle["emitter"]!!.str, particle.emitter)
                assertEquals(expectedParticle["i"]!!.num!!.toInt(), particle.index)
                close(particle.start, expectedParticle["start"]!!, "$at.start")
                close(particle.life, expectedParticle["life"]!!, "$at.life")
                sameShape(particle.shape, expectedParticle["shape"]!!.obj!!, at)
                for (sampleJson in expectedParticle["samples"]!!.arr!!) {
                    val sample = sampleJson.obj!!
                    val frameNumber = sample["frame"]!!.num!!
                    val values = Sampler.particle(particle, frameNumber / timeline.fps)
                    val wantValues = sample["values"]!!
                    if (wantValues is Json.Null) {
                        assertNull("$at@$frameNumber: should be hidden", values)
                        continue
                    }
                    assertNotNull("$at@$frameNumber: should be alive", values)
                    for ((prop, value) in wantValues.obj!!.map) close(values!![prop], value, "$at@$frameNumber.$prop")
                }
            }

            val stepped = mutableListOf<String>()
            var frame = -1.0
            while (frame < timeline.duration) {
                stepped += Sampler.cuesBetween(timeline, frame, minOf(frame + 1, timeline.duration)).map { it.emit }
                frame += 1
            }
            assertEquals("$where: stepping frame by frame fires the same cues", cues.map { it.emit }, stepped)
        }
    }

    @Test
    fun splitMixMatchesTheReferenceStream() {
        val generator = SplitMix64(0.0)
        assertEquals(0xE220A8397B1DCDAFuL, generator.nextBits())
        assertEquals(0x6E789E6AA1B965F4uL, generator.nextBits())
        assertEquals(0x06C45D188009454FuL, generator.nextBits())
    }

    @Test
    fun everyShippedAnimationLoadsAndPrepares() {
        val files = File(root, "animations").listFiles { file -> file.name.endsWith(".bba.json") }!!.sortedBy { it.name }
        assertTrue(files.isNotEmpty())
        for (file in files) {
            val document = Document.load(file.readText())
            for (name in document.timelines.keys) {
                val timeline = Preparer.prepare(document, name)
                var frame = 0.0
                while (frame <= timeline.duration) {
                    Sampler.timeline(timeline, frame)
                    for (particle in timeline.particles) Sampler.particle(particle, frame / timeline.fps)
                    frame += 1
                }
            }
        }
    }

    @Test
    fun badFilesReportPaths() {
        val error = runCatching { Document.load("""{"bba":0,"name":"x","fps":60,"targets":{"a":{}},"timelines":{"main":{"duration":10,"tracks":[{"target":"a","prop":"wobble","keys":[[0,1]]}]}}}""") }
            .exceptionOrNull() as LoadException
        assertEquals("timelines.main.tracks[0].prop", error.issues.single().path)
    }
}

class LayerValuesTest {
    @Test
    fun mapsSpecUnitsToLayerUnits() {
        val layer = LayerValues.from(
            mapOf(
                "rotate" to Value.Scalar(Math.PI / 2),
                "scale" to Value.Scalar(2.0),
                "scaleY" to Value.Scalar(0.5),
                "translateX" to Value.Scalar(12.0),
                "backgroundColor" to Value.Vector(listOf(1.0, 0.0, 0.0, 1.0)),
            ),
        )
        assertEquals(90.0, layer.rotateDegrees, 1e-9)
        assertEquals(2.0, layer.scaleX, 1e-9)
        assertEquals(1.0, layer.scaleY, 1e-9)
        assertEquals(12.0, layer.translateX, 1e-9)
        assertEquals(1.0, layer.opacity, 1e-9)
        assertTrue(layer.hasDecoration)
        assertEquals(LayerValues.rest, LayerValues.from(null))
    }
}

class GeneratedLibraryTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    @Test
    fun theEmbeddedBundleIsTheBuiltOne() {
        assertEquals(File(root, "dist/agimator.bundle.json").readText().trimEnd(), com.brainblast.animator.library.AnimatorLibrary.bundleText)
    }

    @Test
    fun everyBundledDocumentMatchesItsFileAndHasTheTheme() {
        val library = com.brainblast.animator.library.AnimatorLibrary
        assertEquals(
            File(root, "animations").list { _, name -> name.endsWith(".bba.json") || name.endsWith(".agim") }!!.size,
            library.names.size,
        )
        for (name in library.names + library.componentNames) {
            val document = library.document(name)!!
            assertEquals(name, document.name)
            assertTrue(document.theme === library.bundle.theme)
            val folder = if (name in library.componentNames) "components" else "animations"
            val file = listOf("$folder/$name.agim", "$folder/$name.bba.json")
                .map { File(root, it) }
                .first { it.exists() }
            val fromFile = Document.load(file.readText())
            assertEquals(fromFile.copy(component = null), document.copy(theme = null, component = null))
        }
    }

    @Test
    fun colorsResolvePerAppearance() {
        val theme = com.brainblast.animator.library.AnimatorLibrary.bundle.theme
        assertEquals(listOf(42 / 255.0, 107 / 255.0, 1.0, 1.0), theme.color("shared.button.primaryBackground", Appearance.Light))
        assertEquals(listOf(23 / 255.0, 23 / 255.0, 26 / 255.0, 1.0), theme.color("shared.surfaces.page", Appearance.Dark))
        assertEquals(0x2e / 255.0, theme.color("shared.border.default", Appearance.Dark)!![3], 1e-12)
        assertNull(theme.color("shared.nothing.here", Appearance.Light))
        assertEquals(AnimatorTheme.TextStyle("sans-serif", 17.0, 700, 22.0, "headline"), theme.textStyles["type.button"])
        assertEquals(2.0, theme.textStyles["type.stamp"]!!.tracking, 0.0)
    }

    @Test
    fun bundledTimelinesTakeThemeColors() {
        val lightning = com.brainblast.animator.library.CoinLightning.document
        AnimatorTheme.appearanceOverride = Appearance.Dark
        try {
            val fill = Preparer.prepare(lightning, "strike0").nodes[0].shape.fill
            assertEquals(listOf(0x6d / 255.0, 0xfc / 255.0, 0xf5 / 255.0, 1.0), fill)
        } finally {
            AnimatorTheme.appearanceOverride = null
        }
    }
}
