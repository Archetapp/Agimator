package com.brainblast.animator

import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.log2
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sqrt

/**
 * Scene3D view transforms (RFC-11, spec scene3d §toneMapping); a line-for-line port of web/src/tone-mapping.ts.
 * `pbrNeutral` (Khronos PBR Neutral), `agx` (three.js AgX base look), `aces2` (ACES 2.0 tonescale on luminance, hue
 * kept) and `none` (clip). `headroom` ≥ 1 is how far above SDR white the display can go; Android passes 1 (no EDR).
 * The GLSL in [ToneMappingGlsl] implements the same functions; `fixtures/color/color.expected.json` checks this file.
 */
object ToneMapping {
    val TONE_MAPPINGS = listOf("pbrNeutral", "agx", "aces2", "none")

    fun isToneMapping(value: Any?): Boolean = value is String && value in TONE_MAPPINGS

    /** Khronos PBR Neutral, with its white point at `headroom`. */
    fun pbrNeutral(r: Double, g: Double, b: Double, headroom: Double = 1.0): DoubleArray {
        val startCompression = 0.8 - 0.04
        val desaturation = 0.15
        val x = min(r, min(g, b))
        val offset = if (x < 0.08) x - 6.25 * x * x else 0.04
        var cr = r - offset
        var cg = g - offset
        var cb = b - offset
        val peak = max(cr, max(cg, cb))
        val white = max(1.0, headroom)
        val start = startCompression * white
        if (peak < start) return doubleArrayOf(cr, cg, cb)
        val d = white - start
        val newPeak = white - (d * d) / (peak + d - start)
        val scale = newPeak / peak
        cr *= scale
        cg *= scale
        cb *= scale
        val blend = 1 - 1 / (desaturation * (peak - newPeak) + 1)
        return doubleArrayOf(cr * (1 - blend) + newPeak * blend, cg * (1 - blend) + newPeak * blend, cb * (1 - blend) + newPeak * blend)
    }

    // three.js r162+ AgX: matrices are GLSL `mat3(col0, col1, col2)` columns.
    private val SRGB_TO_REC2020 = arrayOf(doubleArrayOf(0.6274, 0.0691, 0.0164), doubleArrayOf(0.3293, 0.9195, 0.088), doubleArrayOf(0.0433, 0.0113, 0.8956))
    private val REC2020_TO_SRGB = arrayOf(doubleArrayOf(1.6605, -0.1246, -0.0182), doubleArrayOf(-0.5876, 1.1329, -0.1006), doubleArrayOf(-0.0728, -0.0083, 1.1187))
    private val AGX_INSET = arrayOf(
        doubleArrayOf(0.856627153315983, 0.137318972929847, 0.11189821299995),
        doubleArrayOf(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
        doubleArrayOf(0.0482516061458583, 0.101439036467562, 0.811302368396859),
    )
    private val AGX_OUTSET = arrayOf(
        doubleArrayOf(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
        doubleArrayOf(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
        doubleArrayOf(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405),
    )
    private const val AGX_MIN_EV = -12.47393
    private const val AGX_MAX_EV = 4.026069

    /** Column-major mat3 × vec3, as GLSL multiplies a `mat3(…)` built from these columns. */
    private fun mulColumns(m: Array<DoubleArray>, r: Double, g: Double, b: Double): DoubleArray = doubleArrayOf(
        m[0][0] * r + m[1][0] * g + m[2][0] * b,
        m[0][1] * r + m[1][1] * g + m[2][1] * b,
        m[0][2] * r + m[1][2] * g + m[2][2] * b,
    )

    private fun agxContrast(x: Double): Double {
        val x2 = x * x
        val x4 = x2 * x2
        return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232
    }

    /** AgX base look; returns display-referred linear sRGB in 0…1. */
    fun agx(r: Double, g: Double, b: Double): DoubleArray {
        val wide = mulColumns(SRGB_TO_REC2020, r, g, b)
        val inset = mulColumns(AGX_INSET, wide[0], wide[1], wide[2])
        val curved = DoubleArray(3) {
            val ev = log2(max(inset[it], 1e-10))
            agxContrast(min(1.0, max(0.0, (ev - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV))))
        }
        val outset = mulColumns(AGX_OUTSET, curved[0], curved[1], curved[2]).map { max(0.0, it).pow(2.2) }
        val out = mulColumns(REC2020_TO_SRGB, outset[0], outset[1], outset[2])
        return DoubleArray(3) { min(1.0, max(0.0, out[it])) }
    }

    /** The ACES 2.0 tonescale (Daniele curve) for a display whose peak is `headroom` × SDR white (100 nits). */
    fun aces2Tonescale(x: Double, headroom: Double = 1.0): Double {
        val peak = 100 * max(1.0, headroom)
        val nr = 100.0
        val g = 1.15
        val c = 0.18
        val cd = 10.013
        val wg = 0.14
        val t1 = 0.04
        val rHit = 128 + (896 - 128) * (ln(peak / nr) / ln(10000.0 / 100))
        val m0 = peak / nr
        val m1 = 0.5 * (m0 + sqrt(m0 * (m0 + 4 * t1)))
        val u = (rHit / m1 / (rHit / m1 + 1)).pow(g)
        val m = m1 / u
        val wi = log2(peak / 100)
        val ct = (cd / nr) * (1 + wi * wg)
        val gip = 0.5 * (ct + sqrt(ct * (ct + 4 * t1)))
        val ratio = (gip / m).pow(1 / g)
        val gipp2 = -(m1 * ratio) / (ratio - 1)
        val w2 = c / gipp2
        val s2 = w2 * m1
        val u2 = (rHit / m1 / (rHit / m1 + w2)).pow(g)
        val m2 = m1 / u2
        val xs = max(0.0, x)
        val f = m2 * (xs / (xs + s2)).pow(g)
        return max(0.0, (f * f) / (f + t1))
    }

    /** `aces2`: the tonescale on luminance with hue kept; colors past the peak trade chroma for lightness. */
    fun aces2(r: Double, g: Double, b: Double, headroom: Double = 1.0): DoubleArray {
        val peak = max(1.0, headroom)
        val cr = max(0.0, r)
        val cg = max(0.0, g)
        val cb = max(0.0, b)
        val y = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb
        if (y <= 0) return doubleArrayOf(0.0, 0.0, 0.0)
        val yt = min(peak, aces2Tonescale(y, headroom))
        val scale = yt / y
        var out = doubleArrayOf(cr * scale, cg * scale, cb * scale)
        val top = max(out[0], max(out[1], out[2]))
        if (top > peak && top > yt) {
            val t = (top - peak) / (top - yt)
            out = DoubleArray(3) { out[it] + (yt - out[it]) * t }
        }
        return DoubleArray(3) { min(peak, max(0.0, out[it])) }
    }

    /** Applies `mapping` to linear radiance; the result is linear display light in 0…headroom. */
    fun toneMap(mapping: String, r: Double, g: Double, b: Double, headroom: Double = 1.0): DoubleArray {
        val white = max(1.0, headroom)
        if (mapping == "pbrNeutral") {
            val out = pbrNeutral(max(0.0, r), max(0.0, g), max(0.0, b), white)
            return DoubleArray(3) { min(white, max(0.0, out[it])) }
        }
        if (mapping == "agx") return agx(r, g, b)
        if (mapping == "aces2") return aces2(r, g, b, white)
        val rgb = doubleArrayOf(r, g, b)
        return DoubleArray(3) { min(white, max(0.0, rgb[it])) }
    }

    /** Triangular-PDF dither for one 8-bit channel at pixel `(x, y)` (two interleaved-gradient-noise samples − 1, ÷ 255). */
    fun ditherOffset(x: Double, y: Double): Double {
        fun ign(px: Double, py: Double): Double {
            val v = 52.9829189 * ((0.06711056 * px + 0.00583715 * py) % 1)
            return v - floor(v)
        }
        return (ign(x, y) + ign(x + 5.588238, y + 5.588238) - 1) / 255
    }
}
