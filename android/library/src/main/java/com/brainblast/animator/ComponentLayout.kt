package com.brainblast.animator

import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.max

/**
 * The platform's text engine: the size of [text] in the style token [style], wrapped to [maxWidth].
 * A wrapped string is [maxWidth] wide, or as wide as its widest line when [hugLines] is true (spec components.md §3.1).
 */
fun interface ComponentTextMeasurer {
    fun measure(text: String, style: String, maxWidth: Double, hugLines: Boolean): Pair<Double, Double>
}

/** A laid-out frame relative to the parent part. */
data class PartFrame(val x: Double, val y: Double, val width: Double, val height: Double)

/** A component's size and every part's frame. */
data class ComponentLayout(val width: Double, val height: Double, val frames: Map<String, PartFrame>)

/** The layout of spec §4. Matches `web/src/component.ts`. */
object ComponentLayoutEngine {
    private sealed class Sizing {
        data class Fixed(val value: Double) : Sizing()
        data object Fill : Sizing()
        data object Hug : Sizing()
    }

    private class Node(
        val name: String,
        val isText: Boolean,
        val width: Sizing,
        val height: Sizing,
        val minWidth: Double,
        val minHeight: Double,
        val alignX: String,
        val alignY: String,
        val padding: List<Double>,
        val stack: String,
        val gap: Double,
        val extrude: Double,
        /** Points a childless rect or ellipse draws past its laid-out frame on every side. */
        val outset: Double,
        /** A path's view box size, its hug size. */
        val box: Pair<Double, Double>?,
        val text: String,
        val style: String,
        /** A text's most lines before it ends in an ellipsis; 0 for no limit. */
        val maxLines: Double,
        val children: List<Node>,
        /** A wrapped text is as wide as its widest line rather than the width it is offered. */
        val hugLines: Boolean = false,
        /** The most width the part takes: points, [Sizing.Fill] for the width it is offered; null for no limit. */
        val maxWidth: Sizing? = null,
        /** Below 1, the text stays on one line and its font shrinks to fit, to this share of its size at most. */
        val minScale: Double = 1.0,
        /** False when `present <= 0`: excluded from layout, takes 0 space and adds no gap. */
        val present: Boolean = true,
    )

    /** The width a hugging root is laid out at when nothing bounds it: wide enough for any one-line label. */
    const val UNBOUNDED_WIDTH = 100_000.0

    /**
     * The width to propose for [component] when its container offers [maxWidth] ([bounded] false for no limit).
     * A hugging root (the chip preset) offered no width or none at all takes its natural width rather than a
     * truncated one, as UIKit reads a zero width and the web runtime reads a container not laid out yet.
     */
    fun proposedWidth(component: Component, props: Map<String, PropValue>, bounded: Boolean, maxWidth: Double): Double {
        if (!bounded) return UNBOUNDED_WIDTH
        val hugs = (ComponentResolver.rootSize(component, props).first as? Json.Str)?.value == "hug"
        return if (hugs && maxWidth <= 0.0) UNBOUNDED_WIDTH else maxWidth
    }

    /** Lays [component] out left to right: [layout] with [LayoutDirection.Ltr]. */
    fun layout(
        component: Component,
        props: Map<String, PropValue>,
        proposedWidth: Double,
        proposedHeight: Double,
        theme: AnimatorTheme? = null,
        measure: ComponentTextMeasurer,
    ): ComponentLayout = layout(component, props, proposedWidth, proposedHeight, theme, LayoutDirection.Ltr, measure)

    /**
     * Lays [component] out in a proposed size: its own size and every part's parent-relative frame.
     * Under [LayoutDirection.Rtl] every frame is mirrored in its parent (spec §4.1); sizes don't change.
     */
    fun layout(
        component: Component,
        props: Map<String, PropValue>,
        proposedWidth: Double,
        proposedHeight: Double,
        theme: AnimatorTheme?,
        direction: LayoutDirection,
        measure: ComponentTextMeasurer,
    ): ComponentLayout {
        val root = tree(component, props, theme)
        val engine = Engine(measure, direction == LayoutDirection.Rtl)
        val (width, height) = engine.size(root, proposedWidth, proposedHeight)
        engine.place(root, width, height)
        return ComponentLayout(width, height, engine.frames)
    }

    private fun tree(component: Component, props: Map<String, PropValue>, theme: AnimatorTheme? = null): Node {
        val scope = ComponentResolver.scope(props)
        val fields = ComponentResolver.fields(component, props, null)
        fun sizing(raw: Json?, fallback: Sizing, path: String): Sizing = when {
            raw == null -> fallback
            raw.str == "fill" -> Sizing.Fill
            raw.str == "hug" -> Sizing.Hug
            else -> Sizing.Fixed(ComponentResolver.number(raw, scope, path, theme))
        }
        fun optional(raw: Json?, path: String) = raw?.let { ComponentResolver.number(it, scope, path, theme) } ?: 0.0
        fun build(name: String): Node {
            val part = component.part(name)!!
            val own = fields[name] ?: emptyMap()
            val fallback = if (part.kind == Component.Part.Kind.Text || part.kind == Component.Part.Kind.Path) Sizing.Hug else Sizing.Fill
            val viewBox = if (part.kind == Component.Part.Kind.Path) ComponentResolver.resolvePathViewBox(own, scope, name, theme) else listOf(0.0, 0.0, 0.0, 0.0)
            val padding = own["padding"]?.let { raw ->
                raw.arr?.mapIndexed { index, side -> ComponentResolver.number(side, scope, "$name.padding[$index]", theme) }
                    ?: List(4) { ComponentResolver.number(raw, scope, "$name.padding", theme) }
            } ?: List(4) { 0.0 }
            return Node(
                name, part.kind == Component.Part.Kind.Text,
                sizing(own["width"], fallback, "$name.width"), sizing(own["height"], fallback, "$name.height"),
                optional(own["minWidth"], "$name.minWidth"), optional(own["minHeight"], "$name.minHeight"),
                own["alignX"]?.str ?: "center", own["alignY"]?.str ?: "center", padding, own["stack"]?.str ?: "overlay",
                optional(own["gap"], "$name.gap"),
                if (part.kind.isSolid) ComponentResolver.restingDepth(own, scope, name, theme) else 0.0,
                if (part.kind.isSolid) optional(own["outset"], "$name.outset") else 0.0,
                if (part.kind == Component.Part.Kind.Path) viewBox[2] to viewBox[3] else null,
                ComponentResolver.text(own["text"], props),
                own["style"]?.str?.removePrefix("token:") ?: "", optional(own["maxLines"], "$name.maxLines"), part.children.map(::build),
                (own["hugLines"] as? Json.Bool)?.value == true,
                own["maxWidth"]?.let { sizing(it, Sizing.Fill, "$name.maxWidth") },
                own["minScale"]?.let { ComponentResolver.number(it, scope, "$name.minScale", theme) } ?: 1.0,
                own["present"]?.let { ComponentResolver.number(it, scope, "$name.present", theme) > 0.0 } ?: true,
            )
        }
        val (rootWidth, rootHeight) = ComponentResolver.rootSize(component, props)
        return Node(
            "", false, sizing(rootWidth, Sizing.Fill, "component.width"), sizing(rootHeight, Sizing.Hug, "component.height"),
            0.0, 0.0, "center", "center", List(4) { 0.0 }, "overlay", 0.0, 0.0, 0.0, null, "", "", 0.0, component.rootParts.map(::build),
        )
    }

    /** [rightToLeft] mirrors every frame in its parent (spec §4.1): rows run right to left, start is the right edge, padding's left is the trailing side. */
    private class Engine(val measure: ComponentTextMeasurer, val rightToLeft: Boolean = false) {
        val frames = LinkedHashMap<String, PartFrame>()

        private fun align(mode: String, space: Double, size: Double) = when (mode) {
            "start" -> 0.0
            "end" -> space - size
            else -> (space - size) / 2
        }

        private fun fixed(sizing: Sizing, offer: Double): Double? = when (sizing) {
            is Sizing.Fixed -> sizing.value
            Sizing.Fill -> offer
            Sizing.Hug -> null
        }

        /** A part's size when offered `offerW` × `offerH`, raised to its minimums, plus the room its extrusion stands on. */
        fun size(node: Node, offerW: Double, offerH: Double): Pair<Double, Double> {
            if (!node.present) return 0.0 to 0.0
            val (width, height) = natural(node, offerW, max(0.0, offerH - node.extrude))
            val limit = when (val most = node.maxWidth) {
                is Sizing.Fixed -> most.value
                Sizing.Fill -> offerW
                else -> Double.POSITIVE_INFINITY
            }
            return max(minOf(width, limit), node.minWidth) to (max(height, node.minHeight) + node.extrude)
        }

        private fun zeroTree(node: Node) {
            frames[node.name] = PartFrame(0.0, 0.0, 0.0, 0.0)
            for (child in node.children) zeroTree(child)
        }

        private fun natural(node: Node, offerW: Double, offerH: Double): Pair<Double, Double> {
            val fixedW = fixed(node.width, offerW)
            val fixedH = fixed(node.height, offerH)
            if (fixedW != null && fixedH != null) return fixedW to fixedH
            val (top, right, bottom, left) = node.padding
            val (contentW, contentH) = content(node, max(0.0, (fixedW ?: offerW) - left - right), max(0.0, (fixedH ?: offerH) - top - bottom))
            return (fixedW ?: (contentW + left + right)) to (fixedH ?: (contentH + top + bottom))
        }

        /** Children's sizes as a stack measures them: in a row or column, a child that fills the main axis is measured at its share of what the others leave, as it is placed. */
        private fun stackSizes(node: Node, active: List<Node>, innerW: Double, innerH: Double, gaps: Double): List<Pair<Double, Double>> {
            val row = node.stack == "row"
            val stacked = node.stack == "row" || node.stack == "column"
            fun fills(child: Node) = stacked && (if (row) child.width else child.height) == Sizing.Fill
            val fixed = nonFillSizes(node, active, innerW, innerH, ::fills)
            val count = active.count(::fills)
            if (count == 0) return fixed.map { it!! }
            val used = fixed.sumOf { size -> size?.let { if (row) it.first else it.second } ?: 0.0 }
            val share = maxOf(0.0, (if (row) innerW else innerH) - used - gaps) / count
            return active.mapIndexed { index, child -> fixed[index] ?: if (row) size(child, share, innerH) else size(child, innerW, share) }
        }

        /** The sizes of the children that don't fill the main axis (null for those that do). In a row each is offered the width the earlier ones and the gaps before it leave, as UIKit lays a caption and then its value; elsewhere the whole content box. */
        private fun nonFillSizes(node: Node, active: List<Node>, innerW: Double, innerH: Double, fills: (Node) -> Boolean): List<Pair<Double, Double>?> {
            val row = node.stack == "row"
            var used = 0.0
            return active.mapIndexed { index, child ->
                if (fills(child)) null
                else {
                    val offer = if (row) maxOf(0.0, innerW - used - node.gap * index) else innerW
                    size(child, offer, innerH).also { used += it.first }
                }
            }
        }

        private fun content(node: Node, innerW: Double, innerH: Double): Pair<Double, Double> {
            if (node.isText) {
                if (node.minScale < 1.0) {
                    val (w, h) = measure.measure(node.text, node.style, 100_000.0, false)
                    return minOf(w, innerW) to h
                }
                val measured = measure.measure(node.text, node.style, innerW, node.hugLines)
                if (node.maxLines <= 0.0) return measured
                val line = measure.measure(node.text, node.style, 100_000.0, false).second
                return measured.first to minOf(measured.second, node.maxLines * line)
            }
            node.box?.let { return it }
            val active = node.children.filter { it.present }
            if (active.isEmpty()) return 0.0 to 0.0
            val gaps = node.gap * (active.size - 1)
            val sizes = stackSizes(node, active, innerW, innerH, gaps)
            fun sum(width: Boolean) = active.indices.sumOf { index ->
                val child = active[index]
                if ((if (width) child.width else child.height) == Sizing.Fill) 0.0 else if (width) sizes[index].first else sizes[index].second
            }
            fun most(width: Boolean) = active.indices.maxOf { index ->
                val child = active[index]
                if ((if (width) child.width else child.height) == Sizing.Fill) 0.0 else if (width) sizes[index].first else sizes[index].second
            }
            return when (node.stack) {
                "row" -> (sum(true) + gaps) to most(false)
                "column" -> most(true) to (sum(false) + gaps)
                else -> most(true) to most(false)
            }
        }

        fun place(node: Node, width: Double, height: Double) {
            for (child in node.children) if (!child.present) zeroTree(child)
            val active = node.children.filter { it.present }
            val (top, right, bottom, left) = node.padding
            val innerW = max(0.0, width - left - right)
            val innerH = max(0.0, height - top - bottom)
            fun put(child: Node, ltrX: Double, y: Double, size: Pair<Double, Double>) {
                val faceHeight = max(0.0, size.second - child.extrude)
                val o = child.outset
                val x = if (rightToLeft) width - ltrX - size.first else ltrX
                frames[child.name] = PartFrame(x - o, y - o, size.first + 2 * o, faceHeight + 2 * o)
                place(child, size.first, faceHeight)
            }
            if (node.stack == "row" || node.stack == "column") {
                val row = node.stack == "row"
                val main = if (row) innerW else innerH
                val gaps = node.gap * max(0, active.size - 1)
                fun isFill(child: Node) = (if (row) child.width else child.height) == Sizing.Fill
                val sizes = nonFillSizes(node, active, innerW, innerH, ::isFill)
                val fixedTotal = sizes.sumOf { size -> size?.let { if (row) it.first else it.second } ?: 0.0 }
                val fills = active.count(::isFill)
                val share = if (fills > 0) max(0.0, main - fixedTotal - gaps) / fills else 0.0
                var cursor = 0.0
                for ((index, child) in active.withIndex()) {
                    val size = sizes[index] ?: if (row) size(child, share, innerH) else size(child, innerW, share)
                    if (row) put(child, left + cursor, top + align(child.alignY, innerH, size.second), size)
                    else put(child, left + align(child.alignX, innerW, size.first), top + cursor, size)
                    cursor += (if (row) size.first else size.second) + node.gap
                }
                return
            }
            for (child in active) {
                val size = size(child, innerW, innerH)
                put(child, left + align(child.alignX, innerW, size.first), top + align(child.alignY, innerH, size.second), size)
            }
        }
    }
}
