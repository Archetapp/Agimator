package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.cosh
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sinh
import kotlin.math.sqrt

/** An easing string that could not be read. */
class EasingException(message: String) : Exception(message)

/** An easing curve for one keyframe segment. Matches `web/src/easing.ts`. */
sealed class Easing {
    data object Linear : Easing()
    data object Hold : Easing()
    data class Cubic(val x1: Double, val y1: Double, val x2: Double, val y2: Double) : Easing()
    data class Spring(val damping: Double, val velocity: Double) : Easing()
    data class SpringResponse(val response: Double, val dampingFraction: Double) : Easing()
    data class SpringBounce(val duration: Double, val bounce: Double, val velocity: Double = 0.0) : Easing()
    data class Steps(val count: Int, val jumpStart: Boolean = false) : Easing()

    val isHold: Boolean get() = this == Hold

    /** Maps linear progress [p] (0 to 1) to eased progress, given the segment's length in seconds. */
    fun progress(p: Double, segmentSeconds: Double): Double = when (this) {
        Linear -> p
        Hold -> 0.0
        is Cubic -> if (p <= 0) 0.0 else if (p >= 1) 1.0 else solveCubic(p, x1, y1, x2, y2)
        is Spring -> {
            if (p <= 0) 0.0
            else if (p >= 1 || segmentSeconds <= 0) 1.0
            else {
                val zeta = min(max(damping, 0.001), 0.999)
                val omega = 4.6 / (zeta * segmentSeconds)
                val omegaD = omega * sqrt(1 - zeta * zeta)
                val t = p * segmentSeconds
                1 - exp(-zeta * omega * t) * (cos(omegaD * t) + ((zeta * omega - velocity) / omegaD) * sin(omegaD * t))
            }
        }
        is SpringResponse -> if (p <= 0) 0.0 else if (p >= 1) 1.0 else solveSpring(response, dampingFraction, 0.0, p * segmentSeconds)
        is SpringBounce -> if (p <= 0) 0.0 else if (p >= 1) 1.0 else solveSpring(duration, 1.0 - bounce, velocity, p * segmentSeconds)
        is Steps -> {
            if (p <= 0) 0.0
            else if (p >= 1) 1.0
            else {
                val bucket = floor(p * count)
                if (jumpStart) min(1.0, (bucket + 1.0) / count) else bucket / count
            }
        }
    }

    companion object {
        private val named = mapOf(
            "ease" to Cubic(0.25, 0.1, 0.25, 1.0),
            "easeIn" to Cubic(0.42, 0.0, 1.0, 1.0),
            "easeOut" to Cubic(0.0, 0.0, 0.58, 1.0),
            "easeInOut" to Cubic(0.42, 0.0, 0.58, 1.0),
            "quadIn" to Cubic(1.0 / 3, 0.0, 2.0 / 3, 1.0 / 3),
            "quadOut" to Cubic(1.0 / 3, 2.0 / 3, 2.0 / 3, 1.0),
        )

        /** Reads an easing string such as `easeOut`, `cubic(.55,0,.9,.6)` or `spring(0.68, 0.4)`. */
        fun parse(source: String?): Easing {
            if (source == null || source == "linear") return Linear
            if (source == "hold") return Hold
            named[source]?.let { return it }
            val compact = source.filterNot { it.isWhitespace() }
            val open = compact.indexOf('(')
            if (open < 0 || !compact.endsWith(")")) throw EasingException("Unknown easing \"$source\"")
            val name = compact.substring(0, open)
            val body = compact.substring(open + 1, compact.length - 1)
            if (name == "steps") {
                val rawParts = if (body.isEmpty()) emptyList() else body.split(",")
                if (rawParts.size !in 1..2) throw EasingException("\"$source\" needs 1 or 2 argument(s), got ${rawParts.size}")
                val countDouble = rawParts[0].toDoubleOrNull()
                if (countDouble == null || !countDouble.isFinite() || countDouble < 1.0 || floor(countDouble) != countDouble) {
                    throw EasingException("\"$source\": step count must be a positive integer")
                }
                var jumpStart = false
                if (rawParts.size == 2) {
                    val pos = rawParts[1].trim('"', '\'')
                    jumpStart = when (pos) {
                        "start" -> true
                        "end" -> false
                        else -> throw EasingException("\"$source\": step position must be \"start\" or \"end\"")
                    }
                }
                return Steps(countDouble.toInt(), jumpStart)
            }
            val args = if (body.isEmpty()) emptyList() else body.split(",").map { part ->
                part.toDoubleOrNull()?.takeIf { it.isFinite() } ?: throw EasingException("\"$source\" has a bad argument \"$part\"")
            }
            return when (name) {
                "cubic" -> {
                    if (args.size != 4) throw EasingException("\"$source\" needs 4 argument(s), got ${args.size}")
                    if (args[0] !in 0.0..1.0 || args[2] !in 0.0..1.0) throw EasingException("\"$source\": x1 and x2 must be between 0 and 1")
                    Cubic(args[0], args[1], args[2], args[3])
                }
                "spring" -> {
                    if (args.size !in 1..2) throw EasingException("\"$source\" needs 1 or 2 argument(s), got ${args.size}")
                    if (args[0] <= 0) throw EasingException("\"$source\": damping must be above 0")
                    Spring(args[0], args.getOrElse(1) { 0.0 })
                }
                "springResponse" -> {
                    if (args.size != 2) throw EasingException("\"$source\" needs 2 argument(s), got ${args.size}")
                    if (args[0] <= 0 || args[1] <= 0) throw EasingException("\"$source\": response and dampingFraction must be above 0")
                    SpringResponse(args[0], args[1])
                }
                "springBounce" -> {
                    if (args.size !in 2..3) throw EasingException("\"$source\" needs 2 or 3 argument(s), got ${args.size}")
                    if (args[0] <= 0) throw EasingException("\"$source\": duration must be above 0")
                    if (args[1] < -1.0 || args[1] >= 1.0) throw EasingException("\"$source\": bounce must be in [-1, 1)")
                    SpringBounce(args[0], args[1], args.getOrElse(2) { 0.0 })
                }
                else -> throw EasingException("Unknown easing \"$name\"")
            }
        }

        private fun solveSpring(response: Double, zeta: Double, velocity: Double, t: Double): Double {
            val omega = 2 * PI / response
            if (zeta < 1) {
                val omegaD = omega * sqrt(1 - zeta * zeta)
                return 1 - exp(-zeta * omega * t) * (cos(omegaD * t) + ((zeta * omega - velocity) / omegaD) * sin(omegaD * t))
            }
            if (zeta == 1.0) return 1 - exp(-omega * t) * (1 + (omega - velocity) * t)
            val omegaD = omega * sqrt(zeta * zeta - 1)
            val r1 = -zeta * omega + omegaD
            val r2 = -zeta * omega - omegaD
            val c1 = (r2 + velocity) / (r2 - r1)
            val c2 = 1.0 - c1
            return 1.0 - (c1 * exp(r1 * t) + c2 * exp(r2 * t))
        }

        private fun solveCubic(x: Double, x1: Double, y1: Double, x2: Double, y2: Double): Double {
            val cx = 3 * x1
            val bx = 3 * (x2 - x1) - cx
            val ax = 1 - cx - bx
            val cy = 3 * y1
            val by = 3 * (y2 - y1) - cy
            val ay = 1 - cy - by
            fun curveX(t: Double) = ((ax * t + bx) * t + cx) * t
            fun curveY(t: Double) = ((ay * t + by) * t + cy) * t
            fun slopeX(t: Double) = (3 * ax * t + 2 * bx) * t + cx
            var t = x
            repeat(8) {
                val error = curveX(t) - x
                if (abs(error) < 1e-7) return curveY(t)
                val slope = slopeX(t)
                if (abs(slope) < 1e-6) return@repeat
                t -= error / slope
            }
            var low = 0.0
            var high = 1.0
            t = x
            while (low < high) {
                val value = curveX(t)
                if (abs(value - x) < 1e-7) return curveY(t)
                if (x > value) low = t else high = t
                t = (high - low) / 2 + low
                if (high - low < 1e-12) break
            }
            return curveY(t)
        }
    }
}

/** A strokes string that could not be read. */
class StrokesException(message: String) : Exception(message)

/** A piece of a strokes outline: a disc, or a quadrilateral band between two discs. */
sealed class StrokePiece {
    data class Disc(val x: Double, val y: Double, val radius: Double) : StrokePiece()
    data class Band(val corners: List<Pair<Double, Double>>) : StrokePiece()
}

/** The stroke encoding, its outline, and random sequences. Matches `web/src/strokes.ts`. */
object Strokes {
    /** Reads `x,y,width` triples in thousandths of the box, spaces between points, `|` between strokes. */
    fun parse(text: String): List<List<Double>> {
        if (text.isBlank()) return emptyList()
        return text.split("|").mapIndexed { index, strokeText ->
            val triples = strokeText.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
            if (triples.isEmpty()) throw StrokesException("Stroke $index has no points")
            triples.flatMap { triple ->
                val parts = triple.split(",").map { it.toDoubleOrNull() }
                if (parts.size != 3 || parts.any { it == null || !it.isFinite() }) throw StrokesException("\"$triple\" is not an x,y,width triple")
                parts.map { it!! / 1000 }
            }
        }
    }

    /**
     * The outline of [strokes] in a [width] × [height] box: a disc at every
     * point joined by a band along every segment, all wound the same way so a
     * nonzero fill unions them. Matches iOS `LightningBolt.PathBuilder`.
     */
    fun outline(strokes: List<List<Double>>, width: Double, height: Double, widthScale: Double = 1.0): List<StrokePiece> {
        val pieces = mutableListOf<StrokePiece>()
        for (stroke in strokes) {
            val discs = (0 until stroke.size - 2 step 3).map { index ->
                StrokePiece.Disc(stroke[index] * width, stroke[index + 1] * height, max(0.25, stroke[index + 2] * width * widthScale / 2))
            }
            pieces += discs
            for ((start, end) in discs.zipWithNext()) {
                val dx = end.x - start.x
                val dy = end.y - start.y
                val length = hypot(dx, dy)
                if (length <= 0) continue
                val nx = -dy / length
                val ny = dx / length
                var corners = listOf(
                    start.x + nx * start.radius to start.y + ny * start.radius,
                    end.x + nx * end.radius to end.y + ny * end.radius,
                    end.x - nx * end.radius to end.y - ny * end.radius,
                    start.x - nx * start.radius to start.y - ny * start.radius,
                )
                val area = corners.indices.sumOf { at ->
                    val (x, y) = corners[at]
                    val (nextX, nextY) = corners[(at + 1) % corners.size]
                    x * nextY - nextX * y
                }
                if (area < 0) corners = corners.reversed()
                pieces += StrokePiece.Band(corners)
            }
        }
        return pieces
    }

    /** The [index]-th pick of a random sequence over [count] timelines, never repeating [previous]. */
    fun sequencePick(seed: Double, index: Int, count: Int, previous: Int?): Int {
        if (count <= 0) return 0
        var pick = min(floor(SplitMix64.valueAt(seed, index.toDouble()) * count).toInt(), count - 1)
        if (count > 1 && pick == previous) pick = (pick + 1) % count
        return pick
    }
}
