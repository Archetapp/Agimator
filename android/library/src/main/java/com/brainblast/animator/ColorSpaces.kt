package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Perceptual color interpolation (RFC-11, spec format §5.1); a line-for-line port of web/src/color-space.ts.
 * Colors are straight-alpha sRGB `[r, g, b, a]` in 0…1. A fade mixes in `srgb` (default, per component as stored),
 * `linearSrgb`, `oklab` or `oklch` (hue the `shorter` or `longer` way). `oklab`/`oklch` results are gamut mapped.
 * `fixtures/color/color.expected.json` holds conversions and mixes every runtime must match within 1e-4.
 */
object ColorSpaces {
    val COLOR_SPACES = listOf("srgb", "linearSrgb", "oklab", "oklch")
    val HUE_MODES = listOf("shorter", "longer")

    /** Chroma under which an OKLCH color has no meaningful hue. */
    const val ACHROMATIC = 1e-4

    /** Steps `gamutMapOklch` halves the chroma interval in. */
    const val GAMUT_STEPS = 20
    private const val GAMUT_EPSILON = 1e-6

    fun isColorSpace(space: Any?): Boolean = space is String && space in COLOR_SPACES
    fun isHueMode(mode: Any?): Boolean = mode is String && mode in HUE_MODES

    /** True when `colorSpace` changes anything from the plain sRGB mix. */
    fun isPerceptual(colorSpace: String?): Boolean = colorSpace != null && colorSpace != "srgb"

    /** One sRGB-encoded component to linear light; extended to negatives by symmetry. */
    fun srgbToLinear(value: Double): Double {
        val magnitude = abs(value)
        val linear = if (magnitude <= 0.04045) magnitude / 12.92 else ((magnitude + 0.055) / 1.055).pow(2.4)
        return if (value < 0) -linear else linear
    }

    /** One linear-light component to sRGB encoding (the inverse of `srgbToLinear`). */
    fun linearToSrgb(value: Double): Double {
        val magnitude = abs(value)
        val encoded = if (magnitude <= 0.0031308) magnitude * 12.92 else 1.055 * magnitude.pow(1 / 2.4) - 0.055
        return if (value < 0) -encoded else encoded
    }

    /** Linear sRGB to OKLab `[L, a, b]` (Ottosson 2020, the matrices CSS Color 4 uses). */
    fun linearSrgbToOklab(r: Double, g: Double, b: Double): DoubleArray {
        val l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        val m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        val s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return doubleArrayOf(
            0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
        )
    }

    /** OKLab `[L, a, b]` to linear sRGB. */
    fun oklabToLinearSrgb(L: Double, a: Double, b: Double): DoubleArray {
        val l = L + 0.3963377774 * a + 0.2158037573 * b
        val m = L - 0.1055613458 * a - 0.0638541728 * b
        val s = L - 0.0894841775 * a - 1.291485548 * b
        val l3 = l * l * l
        val m3 = m * m * m
        val s3 = s * s * s
        return doubleArrayOf(
            4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
            -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
            -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
        )
    }

    /** sRGB `[r, g, b]` to OKLab. */
    fun srgbToOklab(r: Double, g: Double, b: Double): DoubleArray =
        linearSrgbToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b))

    /** OKLab to sRGB `[r, g, b]`. */
    fun oklabToSrgb(L: Double, a: Double, b: Double): DoubleArray {
        val rgb = oklabToLinearSrgb(L, a, b)
        return doubleArrayOf(linearToSrgb(rgb[0]), linearToSrgb(rgb[1]), linearToSrgb(rgb[2]))
    }

    /** OKLab to OKLCH `[L, C, h]`, h in degrees 0…360 (0 when achromatic). */
    fun oklabToOklch(L: Double, a: Double, b: Double): DoubleArray {
        val C = sqrt(a * a + b * b)
        if (C < ACHROMATIC) return doubleArrayOf(L, C, 0.0)
        var h = (atan2(b, a) * 180) / PI
        if (h < 0) h += 360
        return doubleArrayOf(L, C, h)
    }

    /** OKLCH (h in degrees) to OKLab. */
    fun oklchToOklab(L: Double, C: Double, h: Double): DoubleArray {
        val radians = (h * PI) / 180
        return doubleArrayOf(L, C * cos(radians), C * sin(radians))
    }

    /** A hue mix from `h0` to `h1` at `t` the `shorter` or `longer` way round, in degrees 0…360. */
    fun mixHue(h0: Double, h1: Double, t: Double, mode: String): Double {
        var delta = h1 - h0
        if (mode == "shorter") {
            if (delta > 180) delta -= 360
            else if (delta < -180) delta += 360
        } else if (delta > 0 && delta < 180) delta -= 360
        else if (delta > -180 && delta <= 0) delta += 360
        val h = h0 + delta * t
        return ((h % 360) + 360) % 360
    }

    /**
     * Mixes two straight-alpha sRGB colors at `t` (which may run past 0…1) in `space`. `srgb` is the plain
     * per-component mix every file used before RFC-11, so leaving it out changes nothing.
     */
    fun mixColor(from: List<Double>, to: List<Double>, t: Double, space: String = "srgb", hueMode: String = "shorter"): List<Double> {
        fun at(c: List<Double>, index: Int): Double = c.getOrNull(index) ?: if (index == 3) 1.0 else 0.0
        val a0 = at(from, 3)
        val a1 = at(to, 3)
        // A color fading to itself stays put, even the `longer` way.
        if (space != "srgb" && (0..2).all { at(from, it) == at(to, it) } && a0 == a1) return listOf(at(from, 0), at(from, 1), at(from, 2), a0)
        // The ends are the keys themselves, not a round trip through another space.
        if (space != "srgb" && t == 0.0) return listOf(at(from, 0), at(from, 1), at(from, 2), a0)
        if (space != "srgb" && t == 1.0) return listOf(at(to, 0), at(to, 1), at(to, 2), a1)
        if (space == "srgb") return (0..3).map { at(from, it) + (at(to, it) - at(from, it)) * t }
        val alpha = a0 + (a1 - a0) * t
        fun unpremultiply(value: Double): Double = if (abs(alpha) < 1e-9) value else value / alpha
        if (space == "linearSrgb") {
            val out = (0..2).map {
                val p = srgbToLinear(at(from, it)) * a0
                val q = srgbToLinear(at(to, it)) * a1
                linearToSrgb(unpremultiply(p + (q - p) * t))
            }
            return out + alpha
        }
        val lab0 = srgbToOklab(at(from, 0), at(from, 1), at(from, 2))
        val lab1 = srgbToOklab(at(to, 0), at(to, 1), at(to, 2))
        if (space == "oklab") {
            val mixed = (0..2).map { unpremultiply(lab0[it] * a0 + (lab1[it] * a1 - lab0[it] * a0) * t) }
            val lch = oklabToOklch(mixed[0], mixed[1], mixed[2])
            return gamutMapOklch(lch[0], lch[1], lch[2]).toList() + alpha
        }
        val lch0 = oklabToOklch(lab0[0], lab0[1], lab0[2])
        val lch1 = oklabToOklch(lab1[0], lab1[1], lab1[2])
        var h0 = lch0[2]
        var h1 = lch1[2]
        if (lch0[1] < ACHROMATIC) h0 = h1
        if (lch1[1] < ACHROMATIC) h1 = h0
        val L = unpremultiply(lch0[0] * a0 + (lch1[0] * a1 - lch0[0] * a0) * t)
        val C = unpremultiply(lch0[1] * a0 + (lch1[1] * a1 - lch0[1] * a0) * t)
        val h = mixHue(h0, h1, t, hueMode)
        return gamutMapOklch(L, max(0.0, C), h).toList() + alpha
    }

    private fun inSrgbGamut(rgb: DoubleArray): Boolean = rgb.all { it >= -GAMUT_EPSILON && it <= 1 + GAMUT_EPSILON }

    /**
     * An OKLCH color as sRGB, brought into the sRGB gamut the CSS Color 4 way: keep lightness and hue, and find the
     * largest chroma that fits by halving `[0, C]` `GAMUT_STEPS` times; then clip what is left.
     */
    fun gamutMapOklch(L: Double, C: Double, h: Double): DoubleArray {
        fun toSrgb(chroma: Double): DoubleArray {
            val lab = oklchToOklab(L, chroma, h)
            return oklabToSrgb(lab[0], lab[1], lab[2])
        }
        var rgb = toSrgb(C)
        if (!inSrgbGamut(rgb)) {
            var low = 0.0
            var high = C
            for (step in 0 until GAMUT_STEPS) {
                val middle = (low + high) / 2
                if (inSrgbGamut(toSrgb(middle))) low = middle else high = middle
            }
            rgb = toSrgb(low)
        }
        return DoubleArray(3) { min(1.0, max(0.0, rgb[it])) }
    }
}
