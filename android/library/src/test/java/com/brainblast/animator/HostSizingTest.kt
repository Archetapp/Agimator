package com.brainblast.animator

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** A hugging component keeps its whole label when its container offers no width yet, and a host-sized slot sizes the chat bubble; ported from `web/test/dom-mount.test.ts` (the layout half: Compose hit-tests host slot content itself, as its part boxes take no pointer input). */
class HostSizingTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")
    private val theme by lazy { AnimatorTheme.load(File(root, "theme/brainblast.theme.json").readText()) }
    private fun component(name: String) = Document.load(File(root, "components/$name.bba.json").readText()).component!!
    private val measure = ComponentTextMeasurer { text, _, maxWidth, _ ->
        val width = text.length * 8.0
        if (width <= maxWidth || maxWidth <= 0) width to 18.0 else maxWidth to Math.ceil(width / maxWidth) * 18.0
    }

    @Test
    fun aHuggingChipOfferedNoWidthTakesItsNaturalWidth() {
        val chip = component("depthButton")
        val props = ComponentResolver.resolveProps(chip, mapOf("size" to PropValue.Text("chip"), "title" to PropValue.Text("Why not therefore?")))
        val natural = ComponentLayoutEngine.layout(chip, props, ComponentLayoutEngine.UNBOUNDED_WIDTH, 100_000.0, theme, measure).width
        assertEquals(18 * 8.0 + 28, natural, 1e-9)
        for (offered in listOf(0.0, -1.0)) {
            val width = ComponentLayoutEngine.proposedWidth(chip, props, bounded = true, maxWidth = offered)
            assertEquals("offered $offered", natural, ComponentLayoutEngine.layout(chip, props, width, 100_000.0, theme, measure).width, 1e-9)
        }
        assertEquals(ComponentLayoutEngine.UNBOUNDED_WIDTH, ComponentLayoutEngine.proposedWidth(chip, props, bounded = false, maxWidth = 0.0), 0.0)
        assertEquals(90.0, ComponentLayoutEngine.proposedWidth(chip, props, bounded = true, maxWidth = 90.0), 0.0)
        assertEquals("truncates only past the width offered", 90.0, ComponentLayoutEngine.layout(chip, props, 90.0, 100_000.0, theme, measure).width, 1e-9)
        val full = ComponentResolver.resolveProps(chip, mapOf("title" to PropValue.Text("GO")))
        assertEquals("a filling root keeps the width it is offered", 0.0, ComponentLayoutEngine.proposedWidth(chip, full, bounded = true, maxWidth = 0.0), 0.0)
    }

    @Test
    fun theHostsContentSizesTheChatBubble() {
        val bubble = component("chatBubble")
        val props = ComponentResolver.resolveProps(
            bubble,
            mapOf("hostContent" to PropValue.Bool(true), "contentWidth" to PropValue.Number(150.0), "contentHeight" to PropValue.Number(44.0)),
        )
        val layout = ComponentLayoutEngine.layout(bubble, props, 343.0, 100_000.0, theme, measure)
        assertEquals(183.0, layout.width, 1e-9)
        assertEquals(64.0, layout.height, 1e-9)
        val content = layout.frames["content"]!!
        assertEquals(listOf(14.0, 10.0, 150.0, 44.0), listOf(content.x, content.y, content.width, content.height))
    }
}
