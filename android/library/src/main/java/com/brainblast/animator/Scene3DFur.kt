package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.acos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

// Fur motion (spec/scene3d.md §4.1, Fur motion): the Kotlin port of web/src/scene3d-fur.ts, the per-node simulation
// behind the vertex stage's bent fur shells and fins (spec/shaders/scene3d-fur.glsl). Each furry node carries two
// damped springs, stepped with the exact closed-form oscillator [ComponentBindings.stepSpring], so the coat moves
// the same at any frame rate:
//   - a linear one, the bend every strand shares: gravity, the mean wind, and drag from the node's own velocity;
//   - an angular one, the swirl a spinning node gives its strands (a strand rooted at p bends by swirl × p).
// Velocities are measured from the node's world transform between frames. fixtures/scene3d/furMotion.expected.json
// holds the reference trajectory this port must reproduce (Scene3DFurTest).

/** A scene's wind (`scene3d.wind`): it bends fur and sends gust ripples across it. */
data class Scene3DWind(
    /** World direction the wind blows toward (normalized on use; zero means no wind). */
    val direction: Vec3 = Vec3(1.0, 0.0, 0.0),
    /** Mean bend, in pile lengths, the wind gives the softest fur (0 = no wind). */
    val strength: Double = 0.0,
    /** In [0, 1]: how much the wind gusts above and below its mean, and how strong the ripples are. */
    val gust: Double = 0.5,
)

/** The fur fields of a material that shape its motion. */
data class Scene3DFurMotionMaterial(
    val furStiffness: Double,
    val furDamping: Double,
    val furFlow: Double,
    val furFlowRotation: Double,
)

internal fun Scene3DMaterial.furMotionMaterial(): Scene3DFurMotionMaterial =
    Scene3DFurMotionMaterial(furStiffness, furDamping, furFlow, furFlowRotation)

/**
 * The vertex stage's motion uniforms (scene3d-fur.glsl BbaFurMotion), in the node's local space:
 * [bend] = (bend, flowRotation), [swirl] = (swirl, flow), [wind] = (gust, phase).
 */
class Scene3DFurMotionUniforms {
    val bend = FloatArray(4)
    val swirl = FloatArray(4)
    val wind = FloatArray(4)
    // Double copies for the reference fixture (the GPU gets the floats above).
    internal val bendD = DoubleArray(4)
    internal val swirlD = DoubleArray(4)
    internal val windD = DoubleArray(4)

    internal fun set(b: DoubleArray, s: DoubleArray, w: DoubleArray) {
        for (i in 0 until 4) {
            bendD[i] = b[i]; swirlD[i] = s[i]; windD[i] = w[i]
            bend[i] = b[i].toFloat(); swirl[i] = s[i].toFloat(); wind[i] = w[i].toFloat()
        }
    }
}

/** Fur motion constants, shared by every runtime (web SCENE3D_FUR_MOTION). */
object Scene3DFurMotionConstants {
    /** Bend gravity gives the softest fur (stiffness 0); it falls with (1 − stiffness)². */
    const val GRAVITY = 0.9
    /** Bend per scene unit per second of the strand roots' speed, for the softest fur; falls to 0.2× when stiff. */
    const val DRAG = 0.45
    /** Spring response (seconds per oscillation) of the softest and the stiffest fur. */
    const val RESPONSE_SOFT = 0.45
    const val RESPONSE_STIFF = 0.15
    /** Gust ripples: their share of the wind's strength, and how fast their crests travel (radians per second). */
    const val RIPPLE = 0.5
    const val RIPPLE_SPEED = 2.0 * PI * 0.9
    /** A gap between frames longer than this (seconds) restarts the motion at rest instead of measuring a velocity. */
    const val MAX_GAP = 0.25
}

/** Smooth, deterministic gusting in [−1, 1]: three incommensurate sines of the time in seconds. */
fun scene3dWindGust(timeSec: Double): Double =
    (sin(1.3 * timeSec) + 0.6 * sin(2.9 * timeSec + 1.7) + 0.3 * sin(6.1 * timeSec + 0.4)) / 1.9

/** Whether a wind moves anything. */
fun scene3dWindActive(wind: Scene3DWind?): Boolean =
    wind != null && wind.strength > 0.0 && len3(wind.direction.x, wind.direction.y, wind.direction.z) > 1e-9

/** The spring every furry node's motion follows, from its stiffness and damping. */
fun scene3dFurSpring(mat: Scene3DFurMotionMaterial): SpringParams {
    val k = clamp01(mat.furStiffness)
    val response = Scene3DFurMotionConstants.RESPONSE_SOFT +
        (Scene3DFurMotionConstants.RESPONSE_STIFF - Scene3DFurMotionConstants.RESPONSE_SOFT) * k
    return SpringParams((2.0 * PI) / response, min(max(mat.furDamping, 0.05), 1.5))
}

/** Bend (world, pile lengths) gravity and the mean wind give fur at rest at [timeSec]. */
fun scene3dFurRestBend(mat: Scene3DFurMotionMaterial, wind: Scene3DWind?, timeSec: Double): DoubleArray {
    val k = clamp01(mat.furStiffness)
    val g = Scene3DFurMotionConstants.GRAVITY * (1.0 - k) * (1.0 - k)
    val out = doubleArrayOf(0.0, -g, 0.0)
    if (wind != null && scene3dWindActive(wind)) {
        val dir = normalize3(doubleArrayOf(wind.direction.x, wind.direction.y, wind.direction.z))
        val mean = wind.strength * (1.0 + clamp01(wind.gust) * scene3dWindGust(timeSec)) * (1.0 - 0.6 * k)
        out[0] += dir[0] * mean
        out[1] += dir[1] * mean
        out[2] += dir[2] * mean
    }
    return out
}

/** Fur motion state of every furry node of one renderer (web `Scene3DFurDynamics`). */
class Scene3DFurDynamics {
    private class SpringVec(val x: DoubleArray = DoubleArray(3), val v: DoubleArray = DoubleArray(3))

    private class NodeState(
        var time: Double,
        val pos: DoubleArray,
        /** Rotation part of the world transform, column-major 3×3 (columns normalized). */
        val rot: DoubleArray,
        val lin: SpringVec,
        val ang: SpringVec,
        var settled: Boolean,
        val uniforms: Scene3DFurMotionUniforms,
    )

    private val states = HashMap<String, NodeState>()
    private var windActive = false

    /**
     * Steps node [key]'s fur to [timeSec] (once per time: later calls at the same time return the same uniforms)
     * given its column-major world transform, and returns the vertex stage's motion uniforms. With [reduceMotion]
     * the coat only hangs under gravity. The returned object belongs to the node and is overwritten by later steps.
     */
    fun motion(
        key: String,
        world: FloatArray,
        mat: Scene3DFurMotionMaterial,
        wind: Scene3DWind?,
        timeSec: Double,
        reduceMotion: Boolean = false,
    ): Scene3DFurMotionUniforms = motion(key, DoubleArray(16) { world[it].toDouble() }, mat, wind, timeSec, reduceMotion)

    fun motion(
        key: String,
        world: DoubleArray,
        mat: Scene3DFurMotionMaterial,
        wind: Scene3DWind?,
        timeSec: Double,
        reduceMotion: Boolean = false,
    ): Scene3DFurMotionUniforms {
        val activeWind = if (reduceMotion) null else wind
        if (scene3dWindActive(activeWind)) windActive = true
        val pos = doubleArrayOf(world[12], world[13], world[14])
        val c0 = doubleArrayOf(world[0], world[1], world[2])
        val c1 = doubleArrayOf(world[4], world[5], world[6])
        val c2 = doubleArrayOf(world[8], world[9], world[10])
        val scaleRaw = (len3(c0[0], c0[1], c0[2]) + len3(c1[0], c1[1], c1[2]) + len3(c2[0], c2[1], c2[2])) / 3.0
        val scale = if (scaleRaw == 0.0 || scaleRaw.isNaN()) 1.0 else scaleRaw
        val rot = normalize3(c0) + normalize3(c1) + normalize3(c2)
        val rest = scene3dFurRestBend(mat, activeWind, timeSec)

        var state = states[key]
        val dt = if (state != null) timeSec - state.time else 0.0
        if (state == null || dt < 0.0 || dt > Scene3DFurMotionConstants.MAX_GAP || reduceMotion) {
            // Start (or restart) at rest: gravity and the mean wind, no inertia.
            state = NodeState(
                time = timeSec,
                pos = pos,
                rot = rot,
                lin = SpringVec(rest.copyOf()),
                ang = SpringVec(),
                settled = true,
                uniforms = Scene3DFurMotionUniforms(),
            )
            states[key] = state
        } else if (dt > 0.0) {
            val k = clamp01(mat.furStiffness)
            val drag = Scene3DFurMotionConstants.DRAG * (1.0 - 0.8 * k)
            val vx = (pos[0] - state.pos[0]) / dt
            val vy = (pos[1] - state.pos[1]) / dt
            val vz = (pos[2] - state.pos[2]) / dt
            val spin = rotationVector(rot, state.rot)
            val linTarget = doubleArrayOf(rest[0] - drag * vx, rest[1] - drag * vy, rest[2] - drag * vz)
            val angTarget = doubleArrayOf(-drag * scale * spin[0] / dt, -drag * scale * spin[1] / dt, -drag * scale * spin[2] / dt)
            val spring = scene3dFurSpring(mat)
            val linSettled = stepSpringVec(state.lin, linTarget, spring, dt)
            val angSettled = stepSpringVec(state.ang, angTarget, spring, dt)
            state.settled = linSettled && angSettled && len3(vx, vy, vz) < 1e-6 && len3(spin[0], spin[1], spin[2]) < 1e-9
            state.time = timeSec
            pos.copyInto(state.pos)
            rot.copyInto(state.rot)
        } else {
            return state.uniforms
        }

        // World → local directions: the transpose of the rotation.
        fun toLocal(v: DoubleArray): DoubleArray = doubleArrayOf(
            rot[0] * v[0] + rot[1] * v[1] + rot[2] * v[2],
            rot[3] * v[0] + rot[4] * v[1] + rot[5] * v[2],
            rot[6] * v[0] + rot[7] * v[1] + rot[8] * v[2],
        )
        val bend = toLocal(state.lin.x)
        val swirl = toLocal(state.ang.x)
        var gust = doubleArrayOf(0.0, 0.0, 0.0)
        if (activeWind != null && scene3dWindActive(activeWind)) {
            val k = clamp01(mat.furStiffness)
            val amp = activeWind.strength * clamp01(activeWind.gust) * Scene3DFurMotionConstants.RIPPLE * (1.0 - 0.6 * k)
            val dir = normalize3(doubleArrayOf(activeWind.direction.x, activeWind.direction.y, activeWind.direction.z))
            gust = toLocal(doubleArrayOf(dir[0] * amp, dir[1] * amp, dir[2] * amp))
        }
        // JavaScript `%` keeps the dividend's sign, as Kotlin's `%` (rem) does.
        val phase = (timeSec * Scene3DFurMotionConstants.RIPPLE_SPEED) % (2.0 * PI)
        state.uniforms.set(
            doubleArrayOf(bend[0], bend[1], bend[2], mat.furFlowRotation),
            doubleArrayOf(swirl[0], swirl[1], swirl[2], max(0.0, mat.furFlow)),
            doubleArrayOf(gust[0], gust[1], gust[2], phase),
        )
        return state.uniforms
    }

    /** Whether the fur still moves: a spring hasn't settled or a wind blows. Hosts keep drawing frames while true. */
    val active: Boolean
        get() {
            if (windActive) return true
            for (s in states.values) if (!s.settled) return true
            return false
        }

    /** Forgets nodes not stepped since the last call (removed or no longer furry) and clears the wind flag. */
    fun endFrame(seen: Set<String>) {
        states.keys.retainAll(seen)
        windActive = false
    }

    fun reset() {
        states.clear()
        windActive = false
    }

    private fun stepSpringVec(s: SpringVec, target: DoubleArray, spring: SpringParams, dt: Double): Boolean {
        var settled = true
        for (i in 0 until 3) {
            val (value, velocity, done) = ComponentBindings.stepSpring(s.x[i], s.v[i], target[i], spring, dt)
            s.x[i] = value
            s.v[i] = velocity
            settled = settled && done
        }
        return settled
    }

    /** World rotation vector (axis × angle) taking orientation [prev] to [next] (column-major 3×3 rotations). */
    private fun rotationVector(next: DoubleArray, prev: DoubleArray): DoubleArray {
        // R = next · prevᵀ, element (row i, column j) = Σk next[k·3 + i] · prev[k·3 + j].
        fun r(i: Int, j: Int) = next[i] * prev[j] + next[3 + i] * prev[3 + j] + next[6 + i] * prev[6 + j]
        val sx = r(2, 1) - r(1, 2)
        val sy = r(0, 2) - r(2, 0)
        val sz = r(1, 0) - r(0, 1)
        val cos = min(1.0, max(-1.0, (r(0, 0) + r(1, 1) + r(2, 2) - 1.0) / 2.0))
        val angle = acos(cos)
        val sinLen = len3(sx, sy, sz)
        if (sinLen < 1e-12) return doubleArrayOf(0.0, 0.0, 0.0)
        val f = angle / sinLen
        return doubleArrayOf(sx * f, sy * f, sz * f)
    }
}

/** Fin geometry for a furry mesh (spec/scene3d.md §4.1, Fur fins): one quad standing on every edge of the mesh. */
class Scene3DFurFins(
    val positions: FloatArray,
    val normals: FloatArray,
    val uvs: FloatArray,
    val tangents: FloatArray,
    /** Per vertex: (unit local edge direction, height in the pile: 0 at the root, 1 at the tip). */
    val fin: FloatArray,
    val indices: IntArray,
)

/**
 * Builds silhouette fins for a triangle mesh (web `buildScene3DFurFins`): every edge (welded by position, so UV
 * seams get one fin) becomes a quad of four vertices, two at the root and two at the tip, each copying the position,
 * normal, UV and tangent of the edge's end it stands on. Edges are visited in triangle order, so every runtime
 * builds the same fins.
 */
fun buildScene3DFurFins(
    positions: FloatArray,
    normals: FloatArray,
    uvs: FloatArray,
    tangents: FloatArray,
    indices: IntArray,
): Scene3DFurFins {
    // Positions quantized to 1e-5 (JavaScript Math.round: half rounds up).
    fun q(x: Float): Long = Math.floor(x.toDouble() * 1e5 + 0.5).toLong()
    fun key(i: Int): Triple<Long, Long, Long> = Triple(q(positions[i * 3]), q(positions[i * 3 + 1]), q(positions[i * 3 + 2]))
    val cmp = compareBy<Triple<Long, Long, Long>>({ it.first }, { it.second }, { it.third })
    val seen = HashSet<Pair<Triple<Long, Long, Long>, Triple<Long, Long, Long>>>()
    val edgeA = ArrayList<Int>()
    val edgeB = ArrayList<Int>()
    var t = 0
    while (t + 2 < indices.size) {
        for (e in 0 until 3) {
            val a = indices[t + e]
            val b = indices[t + (e + 1) % 3]
            val ka = key(a)
            val kb = key(b)
            if (ka == kb) continue
            val id = if (cmp.compare(ka, kb) < 0) ka to kb else kb to ka
            if (!seen.add(id)) continue
            edgeA += a
            edgeB += b
        }
        t += 3
    }
    val edges = edgeA.size
    val n = edges * 4
    val outPos = FloatArray(n * 3)
    val outNorm = FloatArray(n * 3)
    val outUv = FloatArray(n * 2)
    val outTan = FloatArray(n * 3)
    val outFin = FloatArray(n * 4)
    val outIdx = IntArray(edges * 6)
    for (e in 0 until edges) {
        val a = edgeA[e]
        val b = edgeB[e]
        // Edge direction in the precision the web build uses (positions as given, math in doubles).
        val dx = positions[b * 3].toDouble() - positions[a * 3].toDouble()
        val dy = positions[b * 3 + 1].toDouble() - positions[a * 3 + 1].toDouble()
        val dz = positions[b * 3 + 2].toDouble() - positions[a * 3 + 2].toDouble()
        val l = len3(dx, dy, dz)
        val len = if (l == 0.0 || l.isNaN()) 1.0 else l
        // Root a, root b, tip b, tip a.
        for (c in 0 until 4) {
            val src = if (c == 0 || c == 3) a else b
            val h = if (c < 2) 0f else 1f
            val v = e * 4 + c
            for (k in 0 until 3) {
                outPos[v * 3 + k] = positions[src * 3 + k]
                outNorm[v * 3 + k] = normals[src * 3 + k]
                outTan[v * 3 + k] = tangents.getOrElse(src * 3 + k) { 0f }
            }
            outUv[v * 2] = uvs.getOrElse(src * 2) { 0f }
            outUv[v * 2 + 1] = uvs.getOrElse(src * 2 + 1) { 0f }
            outFin[v * 4] = (dx / len).toFloat()
            outFin[v * 4 + 1] = (dy / len).toFloat()
            outFin[v * 4 + 2] = (dz / len).toFloat()
            outFin[v * 4 + 3] = h
        }
        val base = e * 4
        val o = e * 6
        outIdx[o] = base; outIdx[o + 1] = base + 1; outIdx[o + 2] = base + 2
        outIdx[o + 3] = base; outIdx[o + 4] = base + 2; outIdx[o + 5] = base + 3
    }
    return Scene3DFurFins(outPos, outNorm, outUv, outTan, outFin, outIdx)
}

/** Shells drawn over a furry surface: one per ~1.25 px of projected pile, from 16 up to 32 (every runtime). */
const val SCENE3D_FUR_MIN_SHELLS = 16
const val SCENE3D_FUR_MAX_SHELLS = 32

/**
 * Number of fur shells for a pile [pileLength] world units long (the material's fur × the node's world scale), seen
 * from [distance] world units through a camera of vertical field of view [fovDeg] on a viewport [viewportHeight]
 * pixels tall: enough that neighboring shells sit about 1.25 px apart, between the minimum and the maximum.
 */
fun scene3dFurShellCount(pileLength: Double, distance: Double, fovDeg: Double, viewportHeight: Double): Int {
    val pixels = (pileLength * viewportHeight) / (2.0 * tan((fovDeg * PI) / 360.0) * max(distance, 1e-3))
    // JavaScript Math.round (half rounds up).
    val rounded = Math.floor(pixels / 1.25 + 0.5)
    return min(SCENE3D_FUR_MAX_SHELLS.toDouble(), max(SCENE3D_FUR_MIN_SHELLS.toDouble(), rounded)).toInt()
}

private fun clamp01(x: Double): Double = min(1.0, max(0.0, x))

/** Math.hypot without its overflow guards (the web port's values are small; this is what every call needs). */
private fun len3(x: Double, y: Double, z: Double): Double = sqrt(x * x + y * y + z * z)

private fun normalize3(v: DoubleArray): DoubleArray {
    val l = len3(v[0], v[1], v[2])
    return if (l > 1e-12) doubleArrayOf(v[0] / l, v[1] / l, v[2] / l) else doubleArrayOf(0.0, 0.0, 0.0)
}
