package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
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
