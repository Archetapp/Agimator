package com.brainblast.animator

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Liquid goo (spec components §3.10): a container with `blendRadius` > 0 draws its childless rect and
 * ellipse children as one silhouette, their signed distance fields merged with a polynomial smooth minimum.
 * The merged field's zero contour is traced on the same marching-squares grid as `web/src/component-goo.ts`,
 * so `fixtures/goo/goo.expected.json` holds the loops every runtime must trace.
 */
object ComponentGoo {
    /** One blended shape: its laid-out frame in the container, its corner radius and its look's transform. */
    data class Shape(
        val oval: Boolean,
        /** `[x, y, width, height]` in the container's coordinates. */
        val frame: List<Double>,
        val cornerRadius: Double = 0.0,
        val translateX: Double = 0.0,
        val translateY: Double = 0.0,
        val rotate: Double = 0.0,
        /** `scale × scaleX`. */
        val scaleX: Double = 1.0,
        /** `scale × scaleY`. */
        val scaleY: Double = 1.0,
        val anchorX: Double = 0.5,
        val anchorY: Double = 0.5,
    )

    const val MIN_CELL = 1.0
    const val MAX_CELLS = 128.0
    private const val FAR = 1e9

    /** `sqrt(x² + y²)`, not `hypot`: correctly rounded in every language, so fields agree bit for bit. */
    private fun length(x: Double, y: Double): Double = sqrt(x * x + y * y)

    /** A goo shape from a part's kind, laid-out frame and look. */
    fun shape(kind: Component.Part.Kind, frame: List<Double>, look: Look): Shape {
        fun n(field: String, fallback: Double) = (look[field] as? LookValue.Num)?.value ?: fallback
        val corners = (look["cornerRadius"] as? LookValue.Vec)?.parts ?: listOf(0.0, 0.0, 0.0, 0.0)
        val scale = n("scale", 1.0)
        val oval = kind == Component.Part.Kind.Ellipse
        return Shape(
            oval = oval,
            frame = frame,
            cornerRadius = if (oval) 0.0 else max(0.0, corners.maxOrNull() ?: 0.0),
            translateX = n("translateX", 0.0),
            translateY = n("translateY", 0.0),
            rotate = n("rotate", 0.0),
            scaleX = scale * n("scaleX", 1.0),
            scaleY = scale * n("scaleY", 1.0),
            anchorX = n("anchorX", 0.5),
            anchorY = n("anchorY", 0.5),
        )
    }

    /** Polynomial smooth minimum (Quilez). */
    fun smoothMin(a: Double, b: Double, k: Double): Double {
        if (k <= 0.0) return min(a, b)
        val h = max(k - abs(a - b), 0.0) / k
        return min(a, b) - h * h * k * 0.25
    }

    /** Signed distance from `(x, y)` (container coordinates) to one shape: negative inside. */
    fun shapeDistance(shape: Shape, x: Double, y: Double): Double {
        val fx = shape.frame[0]
        val fy = shape.frame[1]
        val fw = shape.frame[2]
        val fh = shape.frame[3]
        if (fw <= 0.0 || fh <= 0.0) return FAR
        val sx = shape.scaleX
        val sy = shape.scaleY
        if (abs(sx) < 1e-6 || abs(sy) < 1e-6) return FAR
        val ox = fx + shape.anchorX * fw
        val oy = fy + shape.anchorY * fh
        val qx = x - ox - shape.translateX
        val qy = y - oy - shape.translateY
        val c = cos(shape.rotate)
        val s = sin(shape.rotate)
        val rx = (c * qx + s * qy) / sx
        val ry = (-s * qx + c * qy) / sy
        val px = rx + ox - (fx + fw / 2)
        val py = ry + oy - (fy + fh / 2)
        val hx = fw / 2
        val hy = fh / 2
        val d: Double = if (shape.oval) {
            if (abs(hx - hy) < 1e-9) {
                length(px, py) - hx
            } else {
                val k0 = length(px / hx, py / hy)
                val k1 = length(px / (hx * hx), py / (hy * hy))
                if (k1 > 1e-12) (k0 * (k0 - 1)) / k1 else -min(hx, hy)
            }
        } else {
            val r = min(shape.cornerRadius, min(hx, hy))
            val ax = abs(px) - hx + r
            val ay = abs(py) - hy + r
            length(max(ax, 0.0), max(ay, 0.0)) + min(max(ax, ay), 0.0) - r
        }
        return d * min(abs(sx), abs(sy))
    }

    /** The merged field at `(x, y)`: every shape's distance, folded left to right with `smoothMin`. */
    fun field(shapes: List<Shape>, blendRadius: Double, x: Double, y: Double): Double {
        var value = FAR
        for ((index, shape) in shapes.withIndex()) {
            val d = shapeDistance(shape, x, y)
            value = if (index == 0) d else smoothMin(value, d, blendRadius)
        }
        return value
    }

    private fun bounds(shapes: List<Shape>): DoubleArray? {
        var minX = Double.POSITIVE_INFINITY
        var minY = Double.POSITIVE_INFINITY
        var maxX = Double.NEGATIVE_INFINITY
        var maxY = Double.NEGATIVE_INFINITY
        for (shape in shapes) {
            val fx = shape.frame[0]
            val fy = shape.frame[1]
            val fw = shape.frame[2]
            val fh = shape.frame[3]
            if (fw <= 0.0 || fh <= 0.0 || abs(shape.scaleX) < 1e-6 || abs(shape.scaleY) < 1e-6) continue
            val ox = fx + shape.anchorX * fw
            val oy = fy + shape.anchorY * fh
            val c = cos(shape.rotate)
            val s = sin(shape.rotate)
            for ((cx, cy) in listOf(fx to fy, fx + fw to fy, fx + fw to fy + fh, fx to fy + fh)) {
                val lx = (cx - ox) * shape.scaleX
                val ly = (cy - oy) * shape.scaleY
                val wx = ox + shape.translateX + c * lx - s * ly
                val wy = oy + shape.translateY + s * lx + c * ly
                minX = min(minX, wx)
                minY = min(minY, wy)
                maxX = max(maxX, wx)
                maxY = max(maxY, wy)
            }
        }
        return if (minX <= maxX && minY <= maxY) doubleArrayOf(minX, minY, maxX, maxY) else null
    }

    // Edges of a cell: 0 top, 1 right, 2 bottom, 3 left. Corners: a top-left (8), b top-right (4), c bottom-right (2), d bottom-left (1).
    private val SEGMENTS: Map<Int, List<IntArray>> = mapOf(
        1 to listOf(intArrayOf(2, 3)), 2 to listOf(intArrayOf(1, 2)), 3 to listOf(intArrayOf(1, 3)), 4 to listOf(intArrayOf(0, 1)),
        6 to listOf(intArrayOf(0, 2)), 7 to listOf(intArrayOf(0, 3)), 8 to listOf(intArrayOf(0, 3)), 9 to listOf(intArrayOf(0, 2)),
        11 to listOf(intArrayOf(0, 1)), 12 to listOf(intArrayOf(1, 3)), 13 to listOf(intArrayOf(1, 2)), 14 to listOf(intArrayOf(2, 3)),
    )

    /** The merged silhouette's outline as closed loops `[x0, y0, x1, y1, …]`, traced exactly as the web reference traces them. */
    fun contours(shapes: List<Shape>, blendRadius: Double): List<DoubleArray> {
        val b = bounds(shapes) ?: return emptyList()
        val k = max(0.0, blendRadius)
        val longer = max(b[2] - b[0], b[3] - b[1])
        val cell = max(MIN_CELL, longer / MAX_CELLS)
        val pad = k / 4 + cell * 2
        val x0 = b[0] - pad
        val y0 = b[1] - pad
        val nx = ceil((b[2] + pad - x0) / cell).toInt() + 1
        val ny = ceil((b[3] + pad - y0) / cell).toInt() + 1
        val values = DoubleArray(nx * ny)
        for (j in 0 until ny) for (i in 0 until nx) values[j * nx + i] = field(shapes, k, x0 + i * cell, y0 + j * cell)
        fun value(i: Int, j: Int) = values[j * nx + i]
        fun edgeId(i: Int, j: Int, edge: Int): Int = when (edge) {
            0 -> 2 * (j * nx + i)
            2 -> 2 * ((j + 1) * nx + i)
            3 -> 2 * (j * nx + i) + 1
            else -> 2 * (j * nx + i + 1) + 1
        }
        val points = HashMap<Int, DoubleArray>()
        fun point(id: Int): DoubleArray = points.getOrPut(id) {
            val node = id shr 1
            val i = node % nx
            val j = (node - i) / nx
            val vertical = (id and 1) == 1
            val v0 = value(i, j)
            val v1 = if (vertical) value(i, j + 1) else value(i + 1, j)
            val t = if (v0 == v1) 0.5 else v0 / (v0 - v1)
            if (vertical) doubleArrayOf(x0 + i * cell, y0 + (j + t) * cell) else doubleArrayOf(x0 + (i + t) * cell, y0 + j * cell)
        }
        val segments = ArrayList<IntArray>()
        for (j in 0 until ny - 1) {
            for (i in 0 until nx - 1) {
                val a = value(i, j)
                val bb = value(i + 1, j)
                val c = value(i + 1, j + 1)
                val d = value(i, j + 1)
                val index = (if (a < 0) 8 else 0) or (if (bb < 0) 4 else 0) or (if (c < 0) 2 else 0) or (if (d < 0) 1 else 0)
                val pairs: List<IntArray> = if (index == 5 || index == 10) {
                    val centerInside = (a + bb + c + d) / 4 < 0
                    val joinsAC = if (index == 10) centerInside else !centerInside
                    if (joinsAC) listOf(intArrayOf(0, 1), intArrayOf(2, 3)) else listOf(intArrayOf(0, 3), intArrayOf(1, 2))
                } else {
                    SEGMENTS[index] ?: emptyList()
                }
                for (pair in pairs) segments.add(intArrayOf(edgeId(i, j, pair[0]), edgeId(i, j, pair[1])))
            }
        }
        val byEdge = HashMap<Int, MutableList<Int>>()
        for ((index, segment) in segments.withIndex()) {
            for (edge in segment) byEdge.getOrPut(edge) { ArrayList(2) }.add(index)
        }
        val visited = BooleanArray(segments.size)
        val loops = ArrayList<DoubleArray>()
        for (start in segments.indices) {
            if (visited[start]) continue
            val loop = ArrayList<Double>()
            val first = segments[start][0]
            var current = start
            var edge = segments[start][1]
            val p0 = point(first)
            loop.add(p0[0]); loop.add(p0[1])
            visited[current] = true
            while (edge != first) {
                val p = point(edge)
                loop.add(p[0]); loop.add(p[1])
                val next = byEdge[edge]?.firstOrNull { it != current && !visited[it] } ?: break
                visited[next] = true
                val seg = segments[next]
                edge = if (seg[0] == edge) seg[1] else seg[0]
                current = next
            }
            if (loop.size >= 6) loops.add(loop.toDoubleArray())
        }
        return loops
    }
}
