package com.brainblast.animator

import kotlin.math.floor

/**
 * Stroke trim windows (spec components §3.1). `trim` and `trimEnd` both end a stroke: the end is
 * `trim + (trimEnd − 1)`. `trimStart` starts it, and `trimOffset` slides the whole window along,
 * wrapping past the outline's start. Matches `web/src/component-trim.ts`.
 */
object ComponentTrim {
    /** A solid stroke's window: where it starts in `[0, 1)` and how much of the way round it runs. */
    data class Window(val start: Double, val length: Double)

    private fun num(look: Look, field: String, fallback: Double): Double = (look[field] as? LookValue.Num)?.value ?: fallback

    /** `value` wrapped into `[0, 1)`. */
    fun wrapUnit(value: Double): Double {
        val wrapped = value - floor(value)
        return if (wrapped >= 1.0) 0.0 else wrapped
    }

    /** The stroke's end before any offset: `trim + (trimEnd − 1)`, so a file with only `trim` keeps its exact value. */
    fun trimEndValue(look: Look): Double = num(look, "trim", 1.0) + (num(look, "trimEnd", 1.0) - 1.0)

    /** A solid's stroke window, measured clockwise from 12 o'clock; `trimOffset` adds to both ends. */
    fun solidTrim(look: Look): Window {
        val from = num(look, "trimStart", 0.0)
        val length = (trimEndValue(look) - from).coerceIn(0.0, 1.0)
        return Window(wrapUnit(from + num(look, "trimOffset", 0.0)), length)
    }

    /**
     * A path's stroke pieces as `[start, end]` fractions of its length: start and end clamped to `[0, 1]`, then
     * `trimOffset` slides the window, wrapping round as a second piece. Empty when nothing draws.
     */
    fun pathTrimSegments(look: Look): List<Pair<Double, Double>> {
        val start = num(look, "trimStart", 0.0).coerceIn(0.0, 1.0)
        val end = trimEndValue(look).coerceIn(0.0, 1.0)
        if (end <= start) return emptyList()
        val offset = num(look, "trimOffset", 0.0)
        if (offset == 0.0) return listOf(start to end)
        val length = end - start
        if (length >= 1.0) return listOf(0.0 to 1.0)
        val from = wrapUnit(start + offset)
        val to = from + length
        if (to <= 1.0 + 1e-12) return listOf(from to minOf(1.0, to))
        return listOf(from to 1.0, 0.0 to to - 1.0)
    }
}
