package com.brainblast.animator

/**
 * Right-to-left mirroring of a component's looks (spec components §4.1), a port of `web/src/component-direction.ts`.
 *
 * Under RTL the layout mirrors every frame in its parent, and a part's look is read along the same flipped axis:
 * `translateX` runs toward the left and `anchorX` counts from the right edge. Drawings stay as authored unless the
 * part sets `mirrorInRTL`: then its own art is reflected too (path data, gradient, corner radii, a solid's trim
 * window, and the sense of `rotate` and `tiltY`). Runtimes mirror the look they are about to draw, after state,
 * transition, timeline and binding looks are combined.
 */
object ComponentMirror {
    private fun negate(value: Double) = if (value == 0.0) 0.0 else -value

    private val pathCache = object : LinkedHashMap<String, String>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?) = size > 512
    }

    /** SVG path data reflected across the vertical center line of [viewBox], in the canonical cubic form of spec §3.9. */
    fun pathData(d: String, viewBox: List<Double>): String {
        if (d.isBlank()) return d
        val axis = 2 * (viewBox.getOrNull(0) ?: 0.0) + (viewBox.getOrNull(2) ?: 0.0)
        val key = "$axis|$d"
        synchronized(pathCache) { pathCache[key]?.let { return it } }
        fun flip(x: Double) = axis - x
        val mirrored = PathData.serialize(
            PathData.parseCubicSubpaths(d).map { sub ->
                PathData.CubicSubpath(
                    startX = flip(sub.startX),
                    startY = sub.startY,
                    segments = sub.segments.map { seg ->
                        PathData.CubicSegment(flip(seg.x1), seg.y1, flip(seg.x2), seg.y2, flip(seg.x), seg.y)
                    },
                    closed = sub.closed,
                )
            },
        )
        synchronized(pathCache) { pathCache[key] = mirrored }
        return mirrored
    }

    private fun num(look: Look, field: String): Double? = (look[field] as? LookValue.Num)?.value

    /** One part's look as drawn under RTL: positions read from the right, and its art reflected when it sets `mirrorInRTL`. */
    fun look(look: Look, kind: Component.Part.Kind): Look {
        val out = LinkedHashMap(look)
        num(look, "translateX")?.let { out["translateX"] = LookValue.Num(negate(it)) }
        num(look, "anchorX")?.let { out["anchorX"] = LookValue.Num(1 - it) }
        if (num(look, "mirrorInRTL") != 1.0) return out
        num(look, "rotate")?.let { out["rotate"] = LookValue.Num(negate(it)) }
        num(look, "tiltY")?.let { out["tiltY"] = LookValue.Num(negate(it)) }
        (look["gradient"] as? LookValue.Vec)?.parts?.takeIf { it.size >= 5 }?.let { g ->
            out["gradient"] = LookValue.Vec(g.toMutableList().also { it[1] = 1 - g[1]; it[3] = 1 - g[3] })
        }
        (look["cornerRadius"] as? LookValue.Vec)?.parts?.takeIf { it.size == 4 }?.let { c ->
            out["cornerRadius"] = LookValue.Vec(listOf(c[1], c[0], c[3], c[2]))
        }
        if (kind.isSolid) {
            // The outline is symmetric about its vertical axis, so the point `s` of the way round clockwise from
            // 12 o'clock reflects to `1 − s`: the window [start, end] becomes [1 − end, 1 − start], sliding the other way.
            val start = num(look, "trimStart") ?: 0.0
            val end = (num(look, "trim") ?: 1.0) + (num(look, "trimEnd") ?: 1.0) - 1
            out["trimStart"] = LookValue.Num(1 - end)
            out["trim"] = LookValue.Num(1 - start)
            out["trimEnd"] = LookValue.Num(1.0)
            out["trimOffset"] = LookValue.Num(negate(num(look, "trimOffset") ?: 0.0))
        }
        if (kind == Component.Part.Kind.Path) {
            val d = (look["d"] as? LookValue.Txt)?.value
            val viewBox = (look["viewBox"] as? LookValue.Vec)?.parts
            if (d != null && viewBox != null) out["d"] = LookValue.Txt(pathData(d, viewBox))
        }
        return out
    }

    /** Every part's look as drawn under RTL (see [look]). */
    fun looks(looks: Map<String, Look>, component: Component): Map<String, Look> =
        looks.mapValues { (name, look) -> look(look, component.part(name)?.kind ?: Component.Part.Kind.Group) }
}
