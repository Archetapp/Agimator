package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/** A visible surface of a solid: its outline on screen (anchor origin) and how lit it is against its rest look (spec §3.5). */
data class SolidSurface(val points: List<Pair<Double, Double>>, val shade: Double)

/**
 * How a rect's or ellipse's solid lands on screen (spec §3.4, §3.5), in its
 * own box with the origin at its anchor. Matches `web/src/component-solid.ts`.
 *
 * The face maps by x' = a·x + c·y + tx, y' = b·x + d·y + ty; [outline] is the
 * whole solid (face plus walls), for the walls and the shadow.
 */
data class SolidGeometry(
    val a: Double,
    val b: Double,
    val c: Double,
    val d: Double,
    val tx: Double,
    val ty: Double,
    val outline: List<Pair<Double, Double>>,
    /** False when the face is turned away from the viewer: the face and its children hide and the back of the slab shows. */
    val facing: Boolean,
    /** How the light falls on the face now against at rest (1 at rest); shades the face and its children. */
    val faceShade: Double = 1.0,
    /** The visible strips of the walls, each lit by its own direction; shade 1 is the wall color as designed. */
    val walls: List<SolidSurface> = emptyList(),
    /** The back of the slab when it faces the viewer, in the face's fill, lit; otherwise null. */
    val back: SolidSurface? = null,
    /** Perspective: a face point lands at its mapped spot divided by `1 + px·x + py·y` (both 0 without perspective). */
    val px: Double = 0.0,
    val py: Double = 0.0,
) {
    companion object {
        /** The viewer looks down on every component from 30° above by default, so an extruded face's walls show below it. */
        const val VIEW_ELEVATION = PI / 6
        private const val CORNER_STEPS = 6
        private const val OVAL_STEPS = 128

        /** The light every solid is shaded by, in screen space (x right, y down, z toward the viewer): from above and in front. */
        val LIGHT = Triple(0.0, -0.8, 0.6)
        private const val AMBIENT = 0.6
        private const val DIFFUSE = 0.4

        private fun lit(normal: Triple<Double, Double, Double>): Double =
            AMBIENT + DIFFUSE * max(0.0, normal.first * LIGHT.first + normal.second * LIGHT.second + normal.third * LIGHT.third)

        /**
         * A rect or ellipse seen as a solid: a slab `extrudeRest / sin(viewAngle)`
         * deep standing on the ground, seen from [viewAngle] above, turned by
         * [tiltY] about its own upright axis, then tipped by [tiltX]. Any angle
         * works; past 90° the back shows.
         */
        fun of(
            width: Double, height: Double, corners: List<Double>, anchorX: Double, anchorY: Double,
            extrude: Double, extrudeRest: Double, tiltX: Double, tiltY: Double,
            viewAngle: Double = VIEW_ELEVATION, oval: Boolean = false, perspective: Double = 0.0,
            lighting: Boolean = true, cornerStyle: String = "circular",
        ): SolidGeometry {
            val elevation = viewAngle + tiltX
            val sinE = sin(elevation)
            val cosE = cos(elevation)
            val sinT = sin(tiltY)
            val cosT = cos(tiltY)
            val stretch = 1 / cos(viewAngle)
            val depthScale = 1 / sin(viewAngle)
            fun at(depth: Double) = Pair(-depth * depthScale * sinT, depth * depthScale * cosT * sinE)
            val a = cosT
            val b = sinT * sinE
            val c = 0.0
            val d = cosE * stretch
            val front = at(max(0.0, extrudeRest - extrude))
            val backOffset = at(max(0.0, extrudeRest))
            val shape = if (oval) ovalOutline(width, height, anchorX * width, anchorY * height) else if (Corners.isContinuous(cornerStyle)) Corners.sample(Corners.outline(0.0, 0.0, width, height, corners, cornerStyle)).map { (x, y) -> Pair(x - anchorX * width, y - anchorY * height) }
                else roundedOutline(width, height, corners, anchorX * width, anchorY * height)
            val px = if (perspective > 0) sinT * cosE / perspective else 0.0
            val py = if (perspective > 0) -sinE * stretch / perspective else 0.0
            fun project(point: Pair<Double, Double>, offset: Pair<Double, Double>): Pair<Double, Double> {
                val w = max(1e-3, 1 + px * point.first + py * point.second)
                return Pair((a * point.first + c * point.second) / w + offset.first, (b * point.first + d * point.second) / w + offset.second)
            }
            val facing = cosT * cosE > 1e-9
            fun toScreen(u: Double, v: Double, z: Double) = Triple(
                cosT * u + sinT * z,
                sinT * sinE * u + cosE * v - cosT * sinE * z,
                -sinT * cosE * u + sinE * v + cosT * cosE * z,
            )
            val frontRest = lit(Triple(0.0, -sin(viewAngle), cos(viewAngle)))
            val wallRest = lit(Triple(0.0, cos(viewAngle), sin(viewAngle)))
            val normal = toScreen(0.0, 0.0, 1.0)
            val walls = ArrayList<SolidSurface>()
            if (max(0.0, extrude) > 1e-9) {
                for (index in shape.indices) {
                    val p = shape[index]
                    val q = shape[(index + 1) % shape.size]
                    val dx = q.first - p.first
                    val dy = (q.second - p.second) * stretch
                    val length = sqrt(dx * dx + dy * dy)
                    if (length < 1e-9) continue
                    val wallNormal = toScreen(dy / length, -dx / length, 0.0)
                    if (wallNormal.third <= 1e-6) continue
                    walls += SolidSurface(listOf(project(p, front), project(q, front), project(q, backOffset), project(p, backOffset)), lit(wallNormal) / wallRest)
                }
            }
            val back = if (facing) null else SolidSurface(shape.map { project(it, backOffset) }, lit(Triple(-normal.first, -normal.second, -normal.third)) / frontRest)
            return SolidGeometry(
                a, b, c, d, front.first, front.second, hull(shape.map { project(it, front) } + shape.map { project(it, backOffset) }), facing,
                if (lighting) lit(normal) / frontRest else 1.0,
                if (lighting) walls else walls.map { it.copy(shade = 1.0) },
                if (lighting) back else back?.copy(shade = 1.0), px, py,
            )
        }

        private fun ovalOutline(width: Double, height: Double, ox: Double, oy: Double): List<Pair<Double, Double>> = List(OVAL_STEPS) { step ->
            val angle = step.toDouble() / OVAL_STEPS * 2 * PI
            Pair(width / 2 + width / 2 * cos(angle) - ox, height / 2 + height / 2 * sin(angle) - oy)
        }
        private fun roundedOutline(width: Double, height: Double, corners: List<Double>, ox: Double, oy: Double): List<Pair<Double, Double>> {
            val limit = min(width, height) / 2
            val r = List(4) { min(limit, max(0.0, corners.getOrElse(it) { 0.0 })) }
            val arcs = listOf(
                listOf(r[0], r[0], r[0], PI), listOf(width - r[1], r[1], r[1], 1.5 * PI),
                listOf(width - r[2], height - r[2], r[2], 0.0), listOf(r[3], height - r[3], r[3], 0.5 * PI),
            )
            val points = ArrayList<Pair<Double, Double>>()
            for ((cx, cy, radius, start) in arcs) {
                for (step in 0..CORNER_STEPS) {
                    val angle = start + step.toDouble() / CORNER_STEPS * (PI / 2)
                    points.add(Pair(cx + radius * cos(angle) - ox, cy + radius * sin(angle) - oy))
                }
            }
            return points
        }

        private fun hull(points: List<Pair<Double, Double>>): List<Pair<Double, Double>> {
            val sorted = points.sortedWith(compareBy({ it.first }, { it.second }))
            if (sorted.size < 3) return sorted
            fun cross(o: Pair<Double, Double>, p: Pair<Double, Double>, q: Pair<Double, Double>) =
                (p.first - o.first) * (q.second - o.second) - (p.second - o.second) * (q.first - o.first)
            fun chain(list: List<Pair<Double, Double>>): List<Pair<Double, Double>> {
                val out = ArrayList<Pair<Double, Double>>()
                for (point in list) {
                    while (out.size >= 2 && cross(out[out.size - 2], out[out.size - 1], point) <= 1e-9) out.removeAt(out.size - 1)
                    out.add(point)
                }
                out.removeAt(out.size - 1)
                return out
            }
            return chain(sorted) + chain(sorted.reversed())
        }
    }
}
