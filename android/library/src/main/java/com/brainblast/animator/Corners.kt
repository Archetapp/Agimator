package com.brainblast.animator

import kotlin.math.max
import kotlin.math.min

/**
 * Rounded-rect outlines for every `cornerStyle` (spec components.md §3.7), ported number for number
 * from the reference `web/src/corners.ts`; `fixtures/corners/corners.expected.json` checks all
 * three runtimes draw the same outline.
 */
object Corners {
    /** One outline command in points: `M x y`, `L x y`, `C x1 y1 x2 y2 x y`, or `Z`. */
    data class Segment(val op: Char, val values: List<Double>)

    private data class P(val u: Double, val v: Double)

    /** A quarter circle's cubic handle as a fraction of the radius. */
    const val KAPPA = 0.5522847498

    /** How far Apple's continuous corner reaches along each edge, in radii. */
    const val REACH = 1.528665

    private val APPLE_SIDE = listOf(P(REACH, 0.0), P(1.08849296, 0.0), P(0.86840694, 0.0), P(0.63149379, 0.07491139))
    private val APPLE_MIDDLE = P(0.37282383, 0.16905956)
    private val PILL_LONG = listOf(P(1.06974281, 0.0), P(0.84965679, 0.0), P(0.61274364, 0.07491139))
    private val PILL_MIDDLE = listOf(P(0.2448578, 0.2088109), P(0.0, 0.5585041), P(0.0, 0.95))
    private const val PILL_END = 1.50991483
    private val LAYER_MIDDLE = mapOf(
        "11" to APPLE_MIDDLE, "10" to P(0.25273972, 0.22578691), "01" to P(0.59057, 0.0), "00" to P(1 - KAPPA, 0.0),
    )

    /** True for the styles drawn as an outline rather than circular rounding. */
    fun isContinuous(style: String?): Boolean = style == "continuous" || style == "continuousPath"

    private fun lerp(a: P, b: P, t: Double) = P(a.u + (b.u - a.u) * t, a.v + (b.v - a.v) * t)
    private fun List<P>.scaled(k: Double) = map { P(it.u * k, it.v * k) }
    private fun P.swapped() = P(v, u)

    private fun circular(r: Double) = listOf(P(r, 0.0), P(r * (1 - KAPPA), 0.0), P(0.0, r * (1 - KAPPA)), P(0.0, r))

    private fun apple(r: Double): List<P> {
        val side = APPLE_SIDE + APPLE_MIDDLE
        return (side + side.map { it.swapped() }.reversed()).scaled(r)
    }

    private fun layerTransition(q: Double) = max(0.0, min(1.0, (q - 1) / (REACH - 1)))

    private fun layerSide(t: Double, other: Double): List<P> {
        val side = APPLE_SIDE.map { lerp(P(1.0, 0.0), it, t) }
        val middle = lerp(lerp(LAYER_MIDDLE["00"]!!, LAYER_MIDDLE["10"]!!, t), lerp(LAYER_MIDDLE["01"]!!, LAYER_MIDDLE["11"]!!, t), other)
        return side + middle
    }

    private fun layerCorner(r: Double, arriving: Double, leaving: Double): List<P> {
        if (r <= 0) return circular(0.0)
        val tIn = layerTransition(arriving / r)
        val tOut = layerTransition(leaving / r)
        return (layerSide(tIn, tOut) + layerSide(tOut, tIn).map { it.swapped() }.reversed()).scaled(r)
    }

    private fun pathCorner(r: Double, arriving: Double, leaving: Double): List<P> {
        if (r <= 0) return circular(0.0)
        val far = REACH * r
        val shortIn = arriving < far
        val shortOut = leaving < far
        if (!shortIn && !shortOut) return apple(r)
        if (shortIn && shortOut) return circular(min(arriving, leaving))
        val h = min(arriving, leaving)
        val longFirst = listOf(P(far, 0.0)) + (PILL_LONG + PILL_MIDDLE).scaled(h) + listOf(P(0.0, 0.95 * h), P(0.0, h), P(0.0, h))
        if (!shortIn) return longFirst
        val mirrored = longFirst.map { it.swapped() }.reversed().toMutableList()
        mirrored[mirrored.size - 1] = P(0.0, PILL_END * h)
        return mirrored
    }

    /**
     * The outline of a [width] × [height] rect at ([x], [y]) with [corners] `[topLeft, topRight, bottomRight, bottomLeft]`,
     * each clamped to half the shorter side: from 12 o'clock clockwise (y down), closed.
     */
    fun outline(x: Double, y: Double, width: Double, height: Double, corners: List<Double>, style: String): List<Segment> {
        val w = max(0.0, width)
        val h = max(0.0, height)
        val limit = min(w, h) / 2
        fun radius(index: Int) = max(0.0, min(limit, corners.getOrElse(index) { 0.0 }))
        val halfW = w / 2
        val halfH = h / 2
        data class Frame(val ox: Double, val oy: Double, val ux: Double, val uy: Double, val vx: Double, val vy: Double, val r: Double, val arriving: Double, val leaving: Double)
        val frames = listOf(
            Frame(x + w, y, -1.0, 0.0, 0.0, 1.0, radius(1), halfW, halfH),
            Frame(x + w, y + h, 0.0, -1.0, -1.0, 0.0, radius(2), halfH, halfW),
            Frame(x, y + h, 1.0, 0.0, 0.0, -1.0, radius(3), halfW, halfH),
            Frame(x, y, 0.0, 1.0, 1.0, 0.0, radius(0), halfH, halfW),
        )
        val out = mutableListOf(Segment('M', listOf(x + halfW, y)))
        for (frame in frames) {
            val local = when (style) {
                "continuous" -> layerCorner(frame.r, frame.arriving, frame.leaving)
                "continuousPath" -> pathCorner(frame.r, frame.arriving, frame.leaving)
                else -> circular(frame.r)
            }
            val points = local.map { listOf(frame.ox + frame.ux * it.u + frame.vx * it.v, frame.oy + frame.uy * it.u + frame.vy * it.v) }
            out += Segment('L', points[0])
            var index = 1
            while (index + 2 < points.size) {
                out += Segment('C', points[index] + points[index + 1] + points[index + 2])
                index += 3
            }
        }
        out += Segment('L', listOf(x + halfW, y))
        out += Segment('Z', emptyList())
        return out
    }

    /** The outline sampled into points (each cubic at [steps] points), for solids' walls and shadows. */
    fun sample(outline: List<Segment>, steps: Int = 6): List<Pair<Double, Double>> {
        val points = mutableListOf<Pair<Double, Double>>()
        var cx = 0.0
        var cy = 0.0
        for (segment in outline) {
            val v = segment.values
            when (segment.op) {
                'M', 'L' -> {
                    cx = v[0]; cy = v[1]
                    points += cx to cy
                }
                'C' -> {
                    for (step in 1..steps) {
                        val t = step.toDouble() / steps
                        val s = 1 - t
                        points += (s * s * s * cx + 3 * s * s * t * v[0] + 3 * s * t * t * v[2] + t * t * t * v[4]) to
                            (s * s * s * cy + 3 * s * s * t * v[1] + 3 * s * t * t * v[3] + t * t * t * v[5])
                    }
                    cx = v[4]; cy = v[5]
                }
            }
        }
        return points
    }
}
