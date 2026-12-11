package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * RFC-11 scene3d view transforms on Android: the GLSL is web's text, both fragment shaders carry the uniforms and the
 * linear-light branch, and `toneMapping`/`dither`/`edrHeadroomMax` parse and validate like web.
 *
 * No render check: Robolectric's GLES20 is a no-op shadow with no GL context, so the toneLab cases in
 * fixtures/visual/scene3d.json can't be drawn in a unit test.
 */
class Scene3DToneMappingTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    @Test
    fun glslMatchesWebTemplateExactly() {
        val web = File(root, "web/src/scene3d-web.ts").readText()
        val marker = "export const TONE_MAPPING_GLSL = `"
        val start = web.indexOf(marker)
        assertTrue("TONE_MAPPING_GLSL not found in web/src/scene3d-web.ts", start >= 0)
        val body = web.substring(start + marker.length, web.indexOf('`', start + marker.length))
        assertEquals(body, ToneMappingGlsl.TEXT)
    }

    @Test
    fun fragmentShadersCarryUniformsAndLinearBranch() {
        for ((name, source) in listOf("fast" to Scene3DGLSurfaceView.FAST_FRAG_SRC, "glass" to Scene3DGLSurfaceView.GLASS_FRAG_SRC)) {
            for (uniform in listOf("uniform float uToneMap;", "uniform float uHeadroom;", "uniform float uDither;")) {
                assertTrue("$name: $uniform", source.contains(uniform))
            }
            assertTrue("$name includes the tone-mapping GLSL", source.contains(ToneMappingGlsl.TEXT))
            assertTrue("$name declares uniforms before the GLSL uses them", source.indexOf("uniform float uToneMap;") < source.indexOf(ToneMappingGlsl.TEXT))
            assertTrue("$name decodes the base color", Regex("uToneMap > -0\\.5[^;]*srgbToLinear3\\((uColor|base)\\.rgb\\)").containsMatchIn(source))
            assertTrue("$name tone maps then encodes", source.contains("linearToSrgb3(toneMap(lit, uToneMap, uHeadroom))"))
            assertTrue("$name keeps the legacy shoulder", source.contains(": lit / (vec3(1.0) + max(lit - vec3(0.84), vec3(0.0)) * 0.65);"))
            assertTrue("$name dithers", source.contains("if (uDither > 0.5) soft += vec3(ditherOffset(gl_FragCoord.xy));"))
            assertEquals("$name: one main", 1, Regex("void main\\(\\)").findAll(source).count())
        }
        // Transmission samples are display-encoded and decoded in a linear scene.
        assertTrue(Scene3DGLSurfaceView.GLASS_FRAG_SRC.contains("if (uToneMap > -0.5) bg.rgb = srgbToLinear3(bg.rgb);"))
        // The fast (mediump) shader evaluates the tone mappers at high precision where available, then goes back.
        val fast = Scene3DGLSurfaceView.FAST_FRAG_SRC
        assertTrue(fast.indexOf("precision highp float;") < fast.indexOf(ToneMappingGlsl.TEXT))
        assertTrue(fast.lastIndexOf("precision mediump float;") > fast.indexOf(ToneMappingGlsl.TEXT))
    }

    @Test
    fun toneMapCodesMatchWeb() {
        assertEquals(-1f, ToneMappingGlsl.toneMapCode(null))
        assertEquals(0f, ToneMappingGlsl.toneMapCode("none"))
        assertEquals(1f, ToneMappingGlsl.toneMapCode("pbrNeutral"))
        assertEquals(2f, ToneMappingGlsl.toneMapCode("agx"))
        assertEquals(3f, ToneMappingGlsl.toneMapCode("aces2"))
        assertEquals(1f, ToneMappingGlsl.HEADROOM)
    }

    private fun toneLab(edit: (String) -> String = { it }): String = edit(File(root, "fixtures/visual/docs/toneLab.bba.json").readText())

    private fun withScene(fields: String): String = toneLab { it.replace("\"scene3d\": {", "\"scene3d\": {$fields, ") }

    private fun issues(text: String): List<Issue> = try {
        Document.load(text)
        emptyList()
    } catch (error: LoadException) {
        error.issues
    }

    @Test
    fun parsesToneMappingFields() {
        val legacy = Scene3DEvaluator.prepare(Document.load(toneLab()))
        assertNull(legacy.toneMapping)
        assertFalse(legacy.dither)
        assertEquals(1.0, legacy.edrHeadroomMax, 0.0)
        for (mapping in ToneMapping.TONE_MAPPINGS) {
            val scene = Scene3DEvaluator.prepare(Document.load(withScene("\"toneMapping\": \"$mapping\", \"dither\": true, \"edrHeadroomMax\": 4")))
            assertEquals(mapping, scene.toneMapping)
            assertTrue(scene.dither)
            assertEquals(4.0, scene.edrHeadroomMax, 0.0)
        }
    }

    @Test
    fun validatesToneMappingFields() {
        assertEquals(listOf("scene3d.toneMapping"), issues(withScene("\"toneMapping\": \"filmic\"")).map { it.path })
        assertEquals(listOf("scene3d.dither"), issues(withScene("\"dither\": 1")).map { it.path })
        assertEquals(listOf("scene3d.edrHeadroomMax"), issues(withScene("\"edrHeadroomMax\": 0.5")).map { it.path })
        assertEquals(listOf("scene3d.edrHeadroomMax"), issues(withScene("\"edrHeadroomMax\": 17")).map { it.path })
        assertEquals(listOf("scene3d.edrHeadroomMax"), issues(withScene("\"edrHeadroomMax\": \"4\"")).map { it.path })
        assertTrue(issues(withScene("\"edrHeadroomMax\": 16")).isEmpty())
    }

    @Test
    fun lightsAndEmissiveAreLinearOnlyWhenToneMapped() {
        val legacy = Scene3DEvaluator.prepare(Document.load(toneLab()))
        val mapped = Scene3DEvaluator.prepare(Document.load(withScene("\"toneMapping\": \"pbrNeutral\"")))
        val glow = mapped.materials["glow"]!!.emissive
        assertEquals(glow, ToneMappingGlsl.lightColor(legacy, glow))
        val linear = ToneMappingGlsl.lightColor(mapped, glow)!!
        (0..2).forEach { assertEquals(ColorSpaces.srgbToLinear(glow[it]), linear[it], 1e-12) }
        if (glow.size > 3) assertEquals(glow[3], linear[3], 0.0)
        assertNull(ToneMappingGlsl.lightColor(mapped, null))
    }
}
