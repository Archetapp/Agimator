package com.brainblast.animator

import java.util.Locale
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/**
 * A path part's drawing (spec §3.1): SVG path data as absolute moves, lines,
 * cubic curves and closes, in view box units. Quadratic curves and arcs
 * become cubics, so every runtime draws the same outline. Matches the Swift
 * `BBAPathData`.
 */
class PathData(val commands: List<Command>) {
    sealed class Command {
        data class Move(val x: Double, val y: Double) : Command()
        data class Line(val x: Double, val y: Double) : Command()
        data class Cubic(val x1: Double, val y1: Double, val x2: Double, val y2: Double, val x: Double, val y: Double) : Command()
        data object Close : Command()
    }

    /** One absolute cubic Bézier segment from the previous point to `(x, y)` (spec §3.9). */
    data class CubicSegment(
        val x1: Double,
        val y1: Double,
        val x2: Double,
        val y2: Double,
        val x: Double,
        val y: Double,
    )

    /** One normalized subpath consisting solely of cubic Bézier segments (spec §3.9). */
    data class CubicSubpath(
        val startX: Double,
        val startY: Double,
        val segments: List<CubicSegment>,
        val closed: Boolean,
    )

    companion object {
        /** Parses SVG path data (`M L H V C S Q T A Z`, absolute and relative). Stops at the first malformed command, as SVG does. */
        fun parse(source: String): PathData {
            val reader = Reader(source)
            val commands = ArrayList<Command>()
            var x = 0.0
            var y = 0.0
            var startX = 0.0
            var startY = 0.0
            var lastControl: Pair<Double, Double>? = null
            var lastQuad: Pair<Double, Double>? = null
            var command = ' '
            while (true) {
                reader.skipSeparators()
                val next = reader.peek() ?: break
                if (next in COMMANDS) {
                    command = next
                    reader.index += 1
                } else if (command == ' ') {
                    break
                }
                val relative = command.isLowerCase()
                val baseX = if (relative) x else 0.0
                val baseY = if (relative) y else 0.0
                var control: Pair<Double, Double>? = null
                var quad: Pair<Double, Double>? = null
                when (command.uppercaseChar()) {
                    'Z' -> {
                        commands += Command.Close
                        x = startX
                        y = startY
                        command = ' '
                    }
                    'M', 'L' -> {
                        val values = reader.numbers(2) ?: break
                        x = baseX + values[0]
                        y = baseY + values[1]
                        if (command.uppercaseChar() == 'M') {
                            commands += Command.Move(x, y)
                            startX = x
                            startY = y
                            command = if (relative) 'l' else 'L'
                        } else {
                            commands += Command.Line(x, y)
                        }
                    }
                    'H' -> {
                        x = (if (relative) x else 0.0) + (reader.numbers(1) ?: break)[0]
                        commands += Command.Line(x, y)
                    }
                    'V' -> {
                        y = (if (relative) y else 0.0) + (reader.numbers(1) ?: break)[0]
                        commands += Command.Line(x, y)
                    }
                    'C', 'S' -> {
                        val smooth = command.uppercaseChar() == 'S'
                        val values = reader.numbers(if (smooth) 4 else 6) ?: break
                        val first = if (smooth) lastControl?.let { (2 * x - it.first) to (2 * y - it.second) } ?: (x to y) else (baseX + values[0]) to (baseY + values[1])
                        val offset = if (smooth) 0 else 2
                        val second = (baseX + values[offset]) to (baseY + values[offset + 1])
                        val endX = baseX + values[offset + 2]
                        val endY = baseY + values[offset + 3]
                        commands += Command.Cubic(first.first, first.second, second.first, second.second, endX, endY)
                        control = second
                        x = endX
                        y = endY
                    }
                    'Q', 'T' -> {
                        val smooth = command.uppercaseChar() == 'T'
                        val values = reader.numbers(if (smooth) 2 else 4) ?: break
                        val point = if (smooth) lastQuad?.let { (2 * x - it.first) to (2 * y - it.second) } ?: (x to y) else (baseX + values[0]) to (baseY + values[1])
                        val offset = if (smooth) 0 else 2
                        val endX = baseX + values[offset]
                        val endY = baseY + values[offset + 1]
                        commands += Command.Cubic(
                            x + 2.0 / 3 * (point.first - x), y + 2.0 / 3 * (point.second - y),
                            endX + 2.0 / 3 * (point.first - endX), endY + 2.0 / 3 * (point.second - endY), endX, endY,
                        )
                        quad = point
                        x = endX
                        y = endY
                    }
                    'A' -> {
                        val values = reader.arc() ?: break
                        val endX = baseX + values[5]
                        val endY = baseY + values[6]
                        commands += arc(x, y, endX, endY, values[0], values[1], values[2], values[3] != 0.0, values[4] != 0.0)
                        x = endX
                        y = endY
                    }
                    else -> break
                }
                lastControl = control
                lastQuad = quad
            }
            return PathData(commands)
        }

        /** Maps view box units into a [width] × [height] box, fitted inside and centered (`xMidYMid meet`): scale, tx, ty. */
        fun fit(viewBox: List<Double>, width: Double, height: Double): Triple<Double, Double, Double> {
            if (viewBox.size != 4 || viewBox[2] <= 0 || viewBox[3] <= 0) return Triple(1.0, 0.0, 0.0)
            val scale = min(width / viewBox[2], height / viewBox[3])
            return Triple(scale, (width - viewBox[2] * scale) / 2 - viewBox[0] * scale, (height - viewBox[3] * scale) / 2 - viewBox[1] * scale)
        }

        private const val COMMANDS = "MmLlHhVvCcSsQqTtAaZz"

        /** An SVG elliptical arc as cubic curves (SVG 1.1 appendix F.6). */
        private fun arc(fromX: Double, fromY: Double, toX: Double, toY: Double, radiusX: Double, radiusY: Double, rotation: Double, large: Boolean, sweep: Boolean): List<Command> {
            var rx = abs(radiusX)
            var ry = abs(radiusY)
            if (rx < 1e-9 || ry < 1e-9 || (fromX == toX && fromY == toY)) return listOf(Command.Line(toX, toY))
            val phi = rotation * PI / 180
            val cosPhi = cos(phi)
            val sinPhi = sin(phi)
            val dx = (fromX - toX) / 2
            val dy = (fromY - toY) / 2
            val x1 = cosPhi * dx + sinPhi * dy
            val y1 = -sinPhi * dx + cosPhi * dy
            val lambda = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry)
            if (lambda > 1) {
                rx *= sqrt(lambda)
                ry *= sqrt(lambda)
            }
            val numerator = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1
            val denominator = rx * rx * y1 * y1 + ry * ry * x1 * x1
            val root = sqrt(max(0.0, numerator) / denominator) * (if (large == sweep) -1 else 1)
            val cx1 = root * rx * y1 / ry
            val cy1 = -root * ry * x1 / rx
            val cx = cosPhi * cx1 - sinPhi * cy1 + (fromX + toX) / 2
            val cy = sinPhi * cx1 + cosPhi * cy1 + (fromY + toY) / 2
            fun angle(ux: Double, uy: Double, vx: Double, vy: Double) = atan2(ux * vy - uy * vx, ux * vx + uy * vy)
            val start = angle(1.0, 0.0, (x1 - cx1) / rx, (y1 - cy1) / ry)
            var delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry)
            if (!sweep && delta > 0) delta -= 2 * PI
            if (sweep && delta < 0) delta += 2 * PI
            val segments = max(1, ceil(abs(delta) / (PI / 2)).toInt())
            val step = delta / segments
            val handle = 4.0 / 3 * tan(step / 4)
            fun point(theta: Double) = (cx + rx * cos(theta) * cosPhi - ry * sin(theta) * sinPhi) to (cy + rx * cos(theta) * sinPhi + ry * sin(theta) * cosPhi)
            fun tangent(theta: Double) = (-rx * sin(theta) * cosPhi - ry * cos(theta) * sinPhi) to (-rx * sin(theta) * sinPhi + ry * cos(theta) * cosPhi)
            return List(segments) { index ->
                val a = start + index * step
                val b = a + step
                val p0 = point(a)
                val d0 = tangent(a)
                val p1 = point(b)
                val d1 = tangent(b)
                val end = if (index == segments - 1) toX to toY else p1
                Command.Cubic(p0.first + handle * d0.first, p0.second + handle * d0.second, p1.first - handle * d1.first, p1.second - handle * d1.second, end.first, end.second)
            }
        }

        // Animatable SVG path morphing (spec §3.9). Matches `web/src/component-path.ts`.

        private fun lineToCubic(x0: Double, y0: Double, x1: Double, y1: Double): CubicSegment = CubicSegment(
            x1 = x0 + (x1 - x0) / 3.0,
            y1 = y0 + (y1 - y0) / 3.0,
            x2 = x0 + 2.0 * (x1 - x0) / 3.0,
            y2 = y0 + 2.0 * (y1 - y0) / 3.0,
            x = x1,
            y = y1,
        )

        /** Parses an SVG path `d` string into normalized absolute cubic Bézier subpaths. */
        fun parseCubicSubpaths(source: String): List<CubicSubpath> {
            val parsed = parse(source)
            val subpaths = ArrayList<MutableSubpath>()
            var cx = 0.0
            var cy = 0.0
            var sx = 0.0
            var sy = 0.0

            fun ensureSubpath(): MutableSubpath {
                if (subpaths.isEmpty()) subpaths += MutableSubpath(cx, cy, ArrayList(), false)
                return subpaths.last()
            }

            for (command in parsed.commands) {
                when (command) {
                    is Command.Move -> {
                        subpaths += MutableSubpath(command.x, command.y, ArrayList(), false)
                        sx = command.x
                        sy = command.y
                        cx = command.x
                        cy = command.y
                    }
                    is Command.Line -> {
                        ensureSubpath().segments += lineToCubic(cx, cy, command.x, command.y)
                        cx = command.x
                        cy = command.y
                    }
                    is Command.Cubic -> {
                        ensureSubpath().segments += CubicSegment(command.x1, command.y1, command.x2, command.y2, command.x, command.y)
                        cx = command.x
                        cy = command.y
                    }
                    Command.Close -> {
                        if (subpaths.isNotEmpty()) {
                            val active = subpaths.last()
                            if (hypot(cx - sx, cy - sy) > 1e-6) {
                                active.segments += lineToCubic(cx, cy, sx, sy)
                            }
                            active.closed = true
                        }
                        cx = sx
                        cy = sy
                    }
                }
            }

            return subpaths.map { sub ->
                if (sub.segments.isEmpty()) {
                    sub.segments += CubicSegment(sub.startX, sub.startY, sub.startX, sub.startY, sub.startX, sub.startY)
                }
                CubicSubpath(sub.startX, sub.startY, sub.segments, sub.closed)
            }
        }

        private class MutableSubpath(
            val startX: Double,
            val startY: Double,
            val segments: ArrayList<CubicSegment>,
            var closed: Boolean,
        )

        private fun segmentStart(sub: CubicSubpath, index: Int): Pair<Double, Double> =
            if (index == 0) sub.startX to sub.startY else sub.segments[index - 1].let { it.x to it.y }

        private fun controlPolygonLength(x0: Double, y0: Double, seg: CubicSegment): Double =
            hypot(seg.x1 - x0, seg.y1 - y0) +
                hypot(seg.x2 - seg.x1, seg.y2 - seg.y1) +
                hypot(seg.x - seg.x2, seg.y - seg.y2)

        private fun splitCubicHalf(x0: Double, y0: Double, seg: CubicSegment): Pair<CubicSegment, CubicSegment> {
            val x01 = (x0 + seg.x1) * 0.5
            val y01 = (y0 + seg.y1) * 0.5
            val x12 = (seg.x1 + seg.x2) * 0.5
            val y12 = (seg.y1 + seg.y2) * 0.5
            val x23 = (seg.x2 + seg.x) * 0.5
            val y23 = (seg.y2 + seg.y) * 0.5
            val x012 = (x01 + x12) * 0.5
            val y012 = (y01 + y12) * 0.5
            val x123 = (x12 + x23) * 0.5
            val y123 = (y12 + y23) * 0.5
            val mx = (x012 + x123) * 0.5
            val my = (y012 + y123) * 0.5
            return CubicSegment(x01, y01, x012, y012, mx, my) to CubicSegment(x123, y123, x23, y23, seg.x, seg.y)
        }

        private fun subdivide(sub: CubicSubpath, targetCount: Int): CubicSubpath {
            if (sub.segments.size >= targetCount) return sub
            val segments = ArrayList(sub.segments)
            while (segments.size < targetCount) {
                var bestIdx = 0
                var bestLen = -1.0
                var px = sub.startX
                var py = sub.startY
                for (i in segments.indices) {
                    val seg = segments[i]
                    val len = controlPolygonLength(px, py, seg)
                    if (len > bestLen + 1e-9) {
                        bestLen = len
                        bestIdx = i
                    }
                    px = seg.x
                    py = seg.y
                }
                val (sx, sy) = if (bestIdx == 0) sub.startX to sub.startY else segments[bestIdx - 1].let { it.x to it.y }
                val (left, right) = splitCubicHalf(sx, sy, segments[bestIdx])
                segments[bestIdx] = left
                segments.add(bestIdx + 1, right)
            }
            return CubicSubpath(sub.startX, sub.startY, segments, sub.closed)
        }

        private fun reverseClosed(sub: CubicSubpath): CubicSubpath {
            val n = sub.segments.size
            val reversed = ArrayList<CubicSegment>(n)
            for (i in 0 until n) {
                val srcIdx = n - 1 - i
                val seg = sub.segments[srcIdx]
                val (prevX, prevY) = segmentStart(sub, srcIdx)
                reversed += CubicSegment(seg.x2, seg.y2, seg.x1, seg.y1, prevX, prevY)
            }
            val last = sub.segments[n - 1]
            return CubicSubpath(last.x, last.y, reversed, sub.closed)
        }

        private fun rotateClosed(sub: CubicSubpath, shift: Int): CubicSubpath {
            val n = sub.segments.size
            val r = ((shift % n) + n) % n
            if (r == 0) return sub
            val (sx, sy) = segmentStart(sub, r)
            val rotated = ArrayList<CubicSegment>(n)
            for (i in 0 until n) {
                rotated += sub.segments[(r + i) % n]
            }
            return CubicSubpath(sx, sy, rotated, sub.closed)
        }

        private fun alignmentCost(a: CubicSubpath, b: CubicSubpath): Double {
            var cost = 0.0
            for (i in a.segments.indices) {
                val sa = a.segments[i]
                val sb = b.segments[i]
                val dx1 = sa.x1 - sb.x1
                val dy1 = sa.y1 - sb.y1
                val dx2 = sa.x2 - sb.x2
                val dy2 = sa.y2 - sb.y2
                val dx = sa.x - sb.x
                val dy = sa.y - sb.y
                cost += dx1 * dx1 + dy1 * dy1 + dx2 * dx2 + dy2 * dy2 + dx * dx + dy * dy
            }
            return cost
        }

        private fun alignClosed(a: CubicSubpath, b: CubicSubpath): CubicSubpath {
            val n = a.segments.size
            var best = b
            var bestCost = alignmentCost(a, b)
            for (shift in 1 until n) {
                val candidate = rotateClosed(b, shift)
                val cost = alignmentCost(a, candidate)
                if (cost < bestCost - 1e-9) {
                    bestCost = cost
                    best = candidate
                }
            }
            val rev = reverseClosed(b)
            for (shift in 0 until n) {
                val candidate = rotateClosed(rev, shift)
                val cost = alignmentCost(a, candidate)
                if (cost < bestCost - 1e-9) {
                    bestCost = cost
                    best = candidate
                }
            }
            return best
        }

        private fun collapsedSubpathFor(reference: CubicSubpath): CubicSubpath {
            var minX = reference.startX
            var maxX = reference.startX
            var minY = reference.startY
            var maxY = reference.startY
            for (seg in reference.segments) {
                if (seg.x < minX) minX = seg.x
                if (seg.x > maxX) maxX = seg.x
                if (seg.y < minY) minY = seg.y
                if (seg.y > maxY) maxY = seg.y
            }
            val cx = (minX + maxX) * 0.5
            val cy = (minY + maxY) * 0.5
            return CubicSubpath(cx, cy, listOf(CubicSegment(cx, cy, cx, cy, cx, cy)), reference.closed)
        }

        private fun formatNumber(value: Double): String {
            val rounded = floor(value * 10000.0 + 0.5) / 10000.0
            val normalized = if (rounded == 0.0) 0.0 else rounded
            if (round(normalized) == normalized && abs(normalized) < 1e15) {
                return normalized.toLong().toString()
            }
            var s = String.format(Locale.US, "%.4f", normalized)
            while (s.endsWith("0")) s = s.dropLast(1)
            if (s.endsWith(".")) s = s.dropLast(1)
            return if (s == "-0") "0" else s
        }

        /** Serializes normalized cubic subpaths back to a canonical SVG path `d` string. */
        fun serialize(subpaths: List<CubicSubpath>): String = subpaths.joinToString(" ") { sub ->
            val out = StringBuilder()
            out.append("M").append(formatNumber(sub.startX)).append(' ').append(formatNumber(sub.startY))
            for (seg in sub.segments) {
                out.append(" C")
                    .append(formatNumber(seg.x1)).append(' ').append(formatNumber(seg.y1)).append(' ')
                    .append(formatNumber(seg.x2)).append(' ').append(formatNumber(seg.y2)).append(' ')
                    .append(formatNumber(seg.x)).append(' ').append(formatNumber(seg.y))
            }
            if (sub.closed) out.append(" Z")
            out.toString()
        }

        /** Smoothly morphs between two SVG path `d` strings at normalized [progress] (matching `web/src/component-path.ts`). */
        fun interpolate(fromD: String, toD: String, progress: Double): String {
            if (fromD == toD) return toD
            if (progress == 0.0) return fromD
            if (progress == 1.0) return toD
            if (fromD.isEmpty() || toD.isEmpty()) return if (progress < 0.5) fromD else toD

            val rawFrom = parseCubicSubpaths(fromD)
            val rawTo = parseCubicSubpaths(toD)
            if (rawFrom.isEmpty() || rawTo.isEmpty()) return if (progress < 0.5) fromD else toD

            val count = max(rawFrom.size, rawTo.size)
            val out = ArrayList<CubicSubpath>(count)
            for (i in 0 until count) {
                val aRaw = if (i < rawFrom.size) rawFrom[i] else collapsedSubpathFor(rawTo[i])
                val bRaw = if (i < rawTo.size) rawTo[i] else collapsedSubpathFor(rawFrom[i])
                val segCount = max(aRaw.segments.size, bRaw.segments.size)
                val a = subdivide(aRaw, segCount)
                var b = subdivide(bRaw, segCount)
                if (a.closed && b.closed) {
                    b = alignClosed(a, b)
                }
                val segments = ArrayList<CubicSegment>(segCount)
                for (j in 0 until segCount) {
                    val sa = a.segments[j]
                    val sb = b.segments[j]
                    segments += CubicSegment(
                        x1 = sa.x1 + (sb.x1 - sa.x1) * progress,
                        y1 = sa.y1 + (sb.y1 - sa.y1) * progress,
                        x2 = sa.x2 + (sb.x2 - sa.x2) * progress,
                        y2 = sa.y2 + (sb.y2 - sa.y2) * progress,
                        x = sa.x + (sb.x - sa.x) * progress,
                        y = sa.y + (sb.y - sa.y) * progress,
                    )
                }
                out += CubicSubpath(
                    startX = a.startX + (b.startX - a.startX) * progress,
                    startY = a.startY + (b.startY - a.startY) * progress,
                    segments = segments,
                    closed = a.closed || b.closed,
                )
            }
            return serialize(out)
        }
    }

    private class Reader(val text: String) {
        var index = 0

        fun peek(): Char? = text.getOrNull(index)

        fun skipSeparators() {
            while (peek()?.let { it == ' ' || it == '\t' || it == '\n' || it == '\r' || it == ',' } == true) index += 1
        }

        fun number(): Double? {
            skipSeparators()
            val begin = index
            if (peek() == '+' || peek() == '-') index += 1
            var digits = false
            var dot = false
            while (true) {
                val char = peek() ?: break
                if (char.isDigit()) digits = true else if (char == '.' && !dot) dot = true else break
                index += 1
            }
            if (digits && (peek() == 'e' || peek() == 'E')) {
                val mark = index
                index += 1
                if (peek() == '+' || peek() == '-') index += 1
                var exponent = false
                while (peek()?.isDigit() == true) {
                    exponent = true
                    index += 1
                }
                if (!exponent) index = mark
            }
            if (!digits) {
                index = begin
                return null
            }
            return text.substring(begin, index).toDoubleOrNull()
        }

        fun numbers(count: Int): List<Double>? {
            val values = ArrayList<Double>()
            repeat(count) { values += number() ?: return null }
            return values
        }

        /** An arc's seven numbers; its two flags may be written without separators, as in `a1 1 0 01 2 2`. */
        fun arc(): List<Double>? {
            val values = numbers(3)?.toMutableList() ?: return null
            repeat(2) {
                skipSeparators()
                val flag = peek()
                if (flag != '0' && flag != '1') return null
                values += if (flag == '1') 1.0 else 0.0
                index += 1
            }
            return values + (numbers(2) ?: return null)
        }
    }
}
