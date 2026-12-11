package com.brainblast.animator.library

import com.brainblast.animator.AnimatorTheme
import com.brainblast.animator.Appearance
import com.brainblast.animator.Document
import com.brainblast.animator.Preparer
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The generated sample library (`dist/agimator.bundle.json` and a typed wrapper per file) matches the files it was built from. */
class GeneratedLibraryTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    @Test
    fun theEmbeddedBundleIsTheBuiltOne() {
        assertEquals(File(root, "dist/agimator.bundle.json").readText().trimEnd(), AnimatorLibrary.bundleText)
    }

    @Test
    fun everyBundledDocumentMatchesItsFileAndHasTheTheme() {
        val library = AnimatorLibrary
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
        val theme = AnimatorLibrary.bundle.theme
        assertEquals(listOf(42 / 255.0, 107 / 255.0, 1.0, 1.0), theme.color("shared.button.primaryBackground", Appearance.Light))
        assertEquals(listOf(23 / 255.0, 23 / 255.0, 26 / 255.0, 1.0), theme.color("shared.surfaces.page", Appearance.Dark))
        assertEquals(0x2e / 255.0, theme.color("shared.border.default", Appearance.Dark)!![3], 1e-12)
        assertNull(theme.color("shared.nothing.here", Appearance.Light))
        assertEquals(AnimatorTheme.TextStyle("sans-serif", 17.0, 700, 22.0, "headline"), theme.textStyles["type.button"])
        assertEquals(2.0, theme.textStyles["type.stamp"]!!.tracking, 0.0)
    }

    @Test
    fun bundledTimelinesTakeThemeColors() {
        val lightning = CoinLightning.document
        AnimatorTheme.appearanceOverride = Appearance.Dark
        try {
            val fill = Preparer.prepare(lightning, "strike0").nodes[0].shape.fill
            assertEquals(listOf(0x6d / 255.0, 0xfc / 255.0, 0xf5 / 255.0, 1.0), fill)
        } finally {
            AnimatorTheme.appearanceOverride = null
        }
    }
}
