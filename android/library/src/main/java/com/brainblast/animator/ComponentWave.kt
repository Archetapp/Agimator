package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.roundToLong
import kotlin.math.sin

/**
 * Procedural harmonic radial wave contour on a `path` part (spec §3.8).
 * Matches `web/src/component-wave.ts`.
 */
object ComponentWave {
    val animatableFields: Set<String> = setOf(
        "wave.lobes",
        "wave.baseRadius",
        "wave.amplitude",
        "wave.phase",
        "wave.secondaryLobes",
        "wave.secondaryAmplitude",
        "wave.secondaryPhase",
    )

    val staticFields: Set<String> = setOf(
        "wave.centerX",
        "wave.centerY",
        "wave.samples",
    )

    /** Default `[x, y, width, height]` viewBox when `viewBox` is omitted on a wave path. */
    fun defaultViewBox(
        baseRadius: Double,
        amplitude: Double = 0.0,
        secondaryAmplitude: Double = 0.0,
        centerX: Double? = null,
        centerY: Double? = null,
    ): List<Double> {
        val extent = max(0.001, abs(baseRadius) + abs(amplitude) + abs(secondaryAmplitude))
        val cx = centerX ?: extent
        val cy = centerY ?: extent
        return listOf(cx - extent, cy - extent, extent * 2.0, extent * 2.0)
    }

    /** Default closed-contour segment count for a wave's lobe frequencies. */
    fun defaultSamples(lobes: Double, secondaryLobes: Double): Int {
        val maxLobes = max(abs(lobes), max(abs(secondaryLobes), 3.0))
        return max(24, min(128, (maxLobes * 8.0).roundToInt()))
    }

    private fun fmt(value: Double): String {
        val rounded = (value * 1000.0).roundToLong() / 1000.0
        val clean = if (rounded == 0.0) 0.0 else rounded
        if (clean == Math.rint(clean) && abs(clean) < 1e12) return clean.toLong().toString()
        var s = "%.3f".format(java.util.Locale.US, clean)
        while (s.contains('.') && (s.endsWith('0') || s.endsWith('.'))) {
            s = s.dropLast(1)
        }
        return s
    }

    /** Synthesizes a closed C1-continuous Hermite cubic Bézier SVG path string (spec §3.8). */
    fun pathData(
        lobes: Double,
        baseRadius: Double,
        amplitude: Double,
        phase: Double,
        secondaryLobes: Double = 0.0,
        secondaryAmplitude: Double = 0.0,
        secondaryPhase: Double = 0.0,
        centerX: Double,
        centerY: Double,
        samples: Int,
    ): String {
        val n = max(8, min(256, if (samples > 0) samples else defaultSamples(lobes, secondaryLobes)))
        val dt = (2.0 * PI) / n
        val scale = dt / 3.0

        val px = DoubleArray(n)
        val py = DoubleArray(n)
        val dx = DoubleArray(n)
        val dy = DoubleArray(n)

        for (i in 0 until n) {
            val theta = i * dt
            val rawR = baseRadius + amplitude * cos(lobes * theta + phase) +
                secondaryAmplitude * cos(secondaryLobes * theta + secondaryPhase)
            val r = max(0.001, rawR)
            val dr = if (rawR > 0.001) {
                -amplitude * lobes * sin(lobes * theta + phase) -
                    secondaryAmplitude * secondaryLobes * sin(secondaryLobes * theta + secondaryPhase)
            } else {
                0.0
            }
            val c = cos(theta)
            val s = sin(theta)
            px[i] = centerX + r * c
            py[i] = centerY + r * s
            dx[i] = dr * c - r * s
            dy[i] = dr * s + r * c
        }

        val sb = StringBuilder(n * 48)
        sb.append('M').append(fmt(px[0])).append(' ').append(fmt(py[0]))
        for (i in 0 until n) {
            val j = (i + 1) % n
            val c1x = px[i] + dx[i] * scale
            val c1y = py[i] + dy[i] * scale
            val c2x = px[j] - dx[j] * scale
            val c2y = py[j] - dy[j] * scale
            sb.append(" C")
                .append(fmt(c1x)).append(' ').append(fmt(c1y)).append(' ')
                .append(fmt(c2x)).append(' ').append(fmt(c2y)).append(' ')
                .append(fmt(px[j])).append(' ').append(fmt(py[j]))
        }
        sb.append(" Z")
        return sb.toString()
    }

    /** True when [look] carries a procedural wave contour. */
    fun isWaveLook(look: Look): Boolean = ((look["wave.baseRadius"] as? LookValue.Num)?.value ?: 0.0) > 0.0

    /** Resolves the SVG path `d` string for a `path` part look: synthesizes the wave contour if active, else returns `look["d"]`. */
    fun resolvedPathData(look: Look): String {
        val baseRadius = (look["wave.baseRadius"] as? LookValue.Num)?.value
        if (baseRadius == null || baseRadius <= 0.0) {
            return (look["d"] as? LookValue.Txt)?.value ?: ""
        }
        val viewBox = (look["viewBox"] as? LookValue.Vec)?.parts ?: listOf(0.0, 0.0, 0.0, 0.0)
        val vx = viewBox.getOrElse(0) { 0.0 }
        val vy = viewBox.getOrElse(1) { 0.0 }
        val vw = viewBox.getOrElse(2) { 0.0 }
        val vh = viewBox.getOrElse(3) { 0.0 }
        val lobes = (look["wave.lobes"] as? LookValue.Num)?.value ?: 6.0
        val amplitude = (look["wave.amplitude"] as? LookValue.Num)?.value ?: 0.0
        val phase = (look["wave.phase"] as? LookValue.Num)?.value ?: 0.0
        val secondaryLobes = (look["wave.secondaryLobes"] as? LookValue.Num)?.value ?: 0.0
        val secondaryAmplitude = (look["wave.secondaryAmplitude"] as? LookValue.Num)?.value ?: 0.0
        val secondaryPhase = (look["wave.secondaryPhase"] as? LookValue.Num)?.value ?: 0.0
        val centerX = (look["wave.centerX"] as? LookValue.Num)?.value ?: (vx + vw / 2.0)
        val centerY = (look["wave.centerY"] as? LookValue.Num)?.value ?: (vy + vh / 2.0)
        val samples = (look["wave.samples"] as? LookValue.Num)?.value?.roundToInt()
            ?: defaultSamples(lobes, secondaryLobes)
        return pathData(
            lobes = lobes,
            baseRadius = baseRadius,
            amplitude = amplitude,
            phase = phase,
            secondaryLobes = secondaryLobes,
            secondaryAmplitude = secondaryAmplitude,
            secondaryPhase = secondaryPhase,
            centerX = centerX,
            centerY = centerY,
            samples = samples,
        )
    }
}
