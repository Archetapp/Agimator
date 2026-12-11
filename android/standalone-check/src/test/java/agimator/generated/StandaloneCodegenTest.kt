package agimator.generated

import com.brainblast.animator.AnimatorTheme
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/** `codegen-file` output loads its embedded file and takes the theme the host sets, with only the runtime on the classpath. */
class StandaloneCodegenTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")

    @Test
    fun theSampleLibraryIsNotOnTheClasspath() {
        val found = runCatching { Class.forName("com.brainblast.animator.library.AnimatorLibrary") }.isSuccess
        assertEquals("standalone-check must depend on the runtime alone", false, found)
    }

    @Test
    fun embeddedDocumentsLoad() {
        assertEquals("launchPulse", LaunchPulse.document.name)
        assertEquals("tabSelection", TabSelection.document.name)
        assertEquals("book", Book.document.name)
        assertSame(LaunchPulse.document, LaunchPulse.document)
    }

    @Test
    fun theHostSetsTheTheme() {
        val theme = AnimatorTheme.load(File(root, "theme/agimator.theme.json").readText())
        try {
            TabSelection.theme = theme
            assertSame(theme, TabSelection.document.theme)
            assertSame(TabSelection.document, TabSelection.document)
        } finally {
            TabSelection.theme = null
        }
        assertNull(TabSelection.document.theme)
    }
}
