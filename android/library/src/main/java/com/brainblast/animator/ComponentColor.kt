package com.brainblast.animator

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * A color reference (spec/components.md §3.1): a theme token, optionally
 * adjusted in HSB, like `token:shared.progress.fill brightness(-0.18)`.
 * Matches `web/src/component-color.ts`.
 */
data class ColorRef(val token: String, val brightness: Double = 0.0, val saturation: Double = 0.0, val alpha: Double = 1.0) {
    /** The reference's RGBA (0 to 1) through [resolveColor]. */
    fun resolve(resolveColor: ColorResolver): List<Double> {
        val base = resolveColor(token)
        val baseAlpha = base.getOrElse(3) { 1.0 }
        if (brightness == 0.0 && saturation == 0.0) return listOf(base[0], base[1], base[2], minOf(1.0, baseAlpha * alpha))
        val (h, s, v) = hsb(base[0], base[1], base[2])
        val clamp = { value: Double -> min(1.0, max(0.0, value)) }
        val (r, g, b) = rgb(h, clamp(s + saturation), clamp(v + brightness))
        return listOf(r, g, b, minOf(1.0, baseAlpha * alpha))
    }

    companion object {
        private val identifier = Regex("^[a-z][A-Za-z0-9]*$")
        private val adjustment = Regex("^(brightness|saturation|alpha)\\((.*)\\)$")

        /** Parses a reference, or returns null when it isn't one. */
        fun parse(raw: String): ColorRef? {
            val words = raw.trim().split(Regex("\\s+"))
            val head = words.firstOrNull()?.takeIf { it.startsWith("token:") } ?: return null
            val path = head.removePrefix("token:")
            val segments = path.split(".")
            if (segments.size < 2 || !segments.all { identifier.matches(it) }) return null
            var ref = ColorRef(path)
            for (word in words.drop(1)) {
                val match = adjustment.matchEntire(word) ?: return null
                val amount = match.groupValues[2].toDoubleOrNull() ?: return null
                ref = when (match.groupValues[1]) {
                    "brightness" -> ref.copy(brightness = ref.brightness + amount)
                    "saturation" -> ref.copy(saturation = ref.saturation + amount)
                    else -> ref.copy(alpha = ref.alpha * amount)
                }
            }
            return ref
        }

        /** RGB (0 to 1) to hue, saturation and brightness (0 to 1), as iOS `UIColor.getHue` does. */
        internal fun hsb(r: Double, g: Double, b: Double): Triple<Double, Double, Double> {
            val maxValue = maxOf(r, g, b)
            val delta = maxValue - minOf(r, g, b)
            var hue = 0.0
            if (delta > 0) {
                hue = when (maxValue) {
                    r -> ((g - b) / delta) % 6
                    g -> (b - r) / delta + 2
                    else -> (r - g) / delta + 4
                } / 6
                if (hue < 0) hue += 1
            }
            return Triple(hue, if (maxValue == 0.0) 0.0 else delta / maxValue, maxValue)
        }

        internal fun rgb(h: Double, s: Double, v: Double): Triple<Double, Double, Double> {
            val sector = (h * 6) % 6
            val chroma = v * s
            val x = chroma * (1 - abs(sector % 2 - 1))
            val m = v - chroma
            val (r, g, b) = when {
                sector < 1 -> Triple(chroma, x, 0.0)
                sector < 2 -> Triple(x, chroma, 0.0)
                sector < 3 -> Triple(0.0, chroma, x)
                sector < 4 -> Triple(0.0, x, chroma)
                sector < 5 -> Triple(x, 0.0, chroma)
                else -> Triple(chroma, 0.0, x)
            }
            return Triple(r + m, g + m, b + m)
        }
    }
}
