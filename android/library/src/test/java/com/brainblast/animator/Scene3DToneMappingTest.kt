package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * RFC-11 scene3d view transforms on Android: the generated shader (Scene3DShaders, from spec/shaders) takes the
 * scene's view transform and dither switch as uniforms, the codes match web `toneMapCode`, and
 * `toneMapping`/`dither`/`edrHeadroomMax` parse and validate like web.
 *
 * The pixels are checked by the toneLab scenes in fixtures/scene3d/goldens (Scene3DGoldenRenderTest on a device and
 * web/test/scene3d-goldens.test.ts): Robolectric's GLES20 is a no-op shadow with no GL context.
 */
class Scene3DToneMappingTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    @Test
    fun generatedShaderTakesTheViewTransformAndDither() {
        val frag = Scene3DShaders.FRAG
        for (text in listOf(
            "uniform float uToneMap;",
            "uniform float uDither;",
            "bbaToneMap(shaded.color, uToneMap)",
            "bbaDither8(gl_FragCoord.xy) * uDither",
            "vec3 bbaToneMapAgx(vec3 c)",
            "vec3 bbaToneMapAces2(vec3 c, float headroom)",
        )) {
            assertTrue("Scene3DShaders.FRAG has $text", frag.contains(text))
        }
    }

    @Test
    fun toneMapCodesMatchWeb() {
        assertEquals(1f, scene3dToneMapCode(null))
        assertEquals(0f, scene3dToneMapCode("none"))
        assertEquals(1f, scene3dToneMapCode("pbrNeutral"))
        assertEquals(2f, scene3dToneMapCode("agx"))
        assertEquals(3f, scene3dToneMapCode("aces2"))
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
        val plain = Scene3DEvaluator.prepare(Document.load(toneLab()))
        assertNull(plain.toneMapping)
        assertTrue("dither is on unless the scene turns it off", plain.dither)
        assertEquals(1.0, plain.edrHeadroomMax, 0.0)
        for (mapping in ToneMapping.TONE_MAPPINGS) {
            val scene = Scene3DEvaluator.prepare(Document.load(withScene("\"toneMapping\": \"$mapping\", \"dither\": false, \"edrHeadroomMax\": 4")))
            assertEquals(mapping, scene.toneMapping)
            assertFalse(scene.dither)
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
}
