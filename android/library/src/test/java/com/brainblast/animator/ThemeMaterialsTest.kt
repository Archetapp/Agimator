package com.brainblast.animator

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** Checks Kotlin's theme `materials` and scene3d `use` against `fixtures/scene3d/themeMaterials.expected.json`. */
class ThemeMaterialsTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    private fun close(actual: Double, expected: Json?, where: String) {
        val value = expected?.num ?: throw AssertionError("$where: expected a number")
        assertTrue("$where: expected $value, got $actual", abs(actual - value) <= 1e-5)
    }

    private fun closeRgba(actual: List<Double>, expected: Json?, where: String) {
        val parts = expected?.arr ?: throw AssertionError("$where: expected RGBA")
        for (i in 0 until 4) close(actual[i], parts[i], "$where[$i]")
    }

    @Test
    fun themeMaterialsFixtureMatchesReference() {
        val theme = AnimatorTheme.load(File(root, "fixtures/scene3d/themeMaterials.theme.json").readText())
        val (loaded, issues) = DocumentChecker.check(Json.parse(File(root, "fixtures/scene3d/themeMaterials.bba.json").readText()))
        assertEquals(emptyList<Issue>(), issues)
        val document = loaded!!.copy(theme = theme)
        val expected = Json.parse(File(root, "fixtures/scene3d/themeMaterials.expected.json").readText()).obj!!["materials"]!!.obj!!.map
        val scene = Scene3DEvaluator.prepare(document, resolveColor = theme.colorResolver(Appearance.Light))
        assertEquals(expected.keys, scene.materials.keys)
        for ((name, value) in expected) {
            val fields = value.obj!!
            val m = scene.materials[name]!!
            closeRgba(m.color, fields["color"], "$name.color")
            closeRgba(m.emissive, fields["emissive"], "$name.emissive")
            closeRgba(m.attenuationColor, fields["attenuationColor"], "$name.attenuationColor")
            close(m.roughness, fields["roughness"], "$name.roughness")
            close(m.metalness, fields["metalness"], "$name.metalness")
            close(m.emissiveIntensity, fields["emissiveIntensity"], "$name.emissiveIntensity")
            close(m.opacity, fields["opacity"], "$name.opacity")
            close(m.clearcoat, fields["clearcoat"], "$name.clearcoat")
            close(m.iridescence, fields["iridescence"], "$name.iridescence")
            close(m.sheen, fields["sheen"], "$name.sheen")
            closeRgba(m.sheenColor, fields["sheenColor"], "$name.sheenColor")
            close(m.sheenRoughness, fields["sheenRoughness"], "$name.sheenRoughness")
            close(m.anisotropy, fields["anisotropy"], "$name.anisotropy")
            close(m.anisotropyRotation, fields["anisotropyRotation"], "$name.anisotropyRotation")
            // Fur fields, where the reference lists them (spec/scene3d.md §4.1, Fur and Fur motion).
            for ((field, actual) in listOf(
                "fur" to m.fur, "furDensity" to m.furDensity, "furClump" to m.furClump, "furStiffness" to m.furStiffness,
                "furDamping" to m.furDamping, "furFlow" to m.furFlow, "furFlowRotation" to m.furFlowRotation,
            )) {
                if (fields[field] != null) close(actual, fields[field], "$name.$field")
            }
            close(m.transmission, fields["transmission"], "$name.transmission")
            close(m.ior, fields["ior"], "$name.ior")
            close(m.thickness, fields["thickness"], "$name.thickness")
            close(m.dispersion, fields["dispersion"], "$name.dispersion")
            close(m.attenuationDistance, fields["attenuationDistance"], "$name.attenuationDistance")
            assertEquals("$name.wrap", fields["wrap"]?.str, m.wrap)
            assertEquals("$name.doubleSided", (fields["doubleSided"] as? Json.Bool)?.value, m.doubleSided)
            assertEquals("$name.proceduralTexture", fields["proceduralTexture"]?.str, m.proceduralTexture)
        }
    }

    @Test
    fun workspaceThemeLoadsItsMaterialLibrary() {
        val theme = AnimatorTheme.load(File(root, "theme/agimator.theme.json").readText())
        assertTrue(theme.materials.size >= 25)
        val frosted = theme.materials["material.glass.frosted"]!!
        assertNull(frosted.use)
        assertEquals(1.0, frosted.transmission?.num)
    }
}
