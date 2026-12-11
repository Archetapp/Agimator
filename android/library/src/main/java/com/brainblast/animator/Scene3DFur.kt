package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

// Fur motion (spec/scene3d.md §4.1, Fur motion): the Kotlin port of web/src/scene3d-fur.ts, the per-node simulation
// behind the vertex stage's bent fur shells and outline strands (spec/shaders/scene3d-fur.glsl). Each furry node carries two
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

/** Shells drawn over a furry surface: one per ~1.25 px of projected pile, from 16 up to 32 (every runtime). */
const val SCENE3D_FUR_MIN_SHELLS = 16
const val SCENE3D_FUR_MAX_SHELLS = 32

/**
 * Number of fur shells for a pile [pileLength] world units long (the material's fur × the node's world scale), seen
 * from [distance] world units through a camera of vertical field of view [fovDeg] on a viewport [viewportHeight]
 * pixels tall: enough that neighboring shells sit about 1.25 px apart, between the minimum and the maximum.
 */
fun scene3dFurShellCount(pileLength: Double, distance: Double, fovDeg: Double, viewportHeight: Double): Int {
    return scene3dFurShellCount(pileLength, distance, fovDeg, viewportHeight, SCENE3D_FUR_MIN_SHELLS)
}

internal fun scene3dFurShellCount(pileLength: Double, distance: Double, fovDeg: Double, viewportHeight: Double, minimum: Int): Int {
    val pixels = (pileLength * viewportHeight) / (2.0 * tan((fovDeg * PI) / 360.0) * max(distance, 1e-3))
    // JavaScript Math.round (half rounds up).
    val rounded = Math.floor(pixels / 1.25 + 0.5)
    return min(SCENE3D_FUR_MAX_SHELLS.toDouble(), max(minimum.toDouble(), rounded)).toInt()
}

// MARK: - Groom (spec/scene3d.md §4.1, Fur groom)

/** The shapes a [Scene3DFurCollider] measures. */
enum class Scene3DFurColliderKind(val wire: String) { Ellipsoid("ellipsoid"), Box("box"), Cylinder("cylinder"), Torus("torus") }

/**
 * A solid the fur of other nodes stops at ([scene3dFurColliders]): an ellipsoid (sphere, waveSphere), a box (box,
 * roundedBoard), a y-axis cylinder or a torus around y, in its node's world placement (web `Scene3DFurCollider`).
 */
class Scene3DFurCollider(
    val node: String,
    val kind: Scene3DFurColliderKind,
    /** World → the node's local space (the inverse of its world matrix), column-major. */
    val inverse: DoubleArray,
    /** World length of the node's local x, y and z axes. */
    val scale: DoubleArray,
    /** Local size: ellipsoid radii, box half extents, cylinder (radius, half height, 0), torus (radius, tube radius, 0). */
    val size: DoubleArray,
)

/**
 * Every node's world matrix (column-major 4×4) in [pose], keyed by node name: each node's translate, rotate and
 * scale composed under its parent's (web `scene3dNodeWorldMatrices`). Invisible nodes are included.
 */
fun scene3dNodeWorldMatrices(scene: Scene3D, pose: Scene3DEvaluatedPose): Map<String, DoubleArray> {
    val out = LinkedHashMap<String, DoubleArray>()
    val identity = DoubleArray(16).also { it[0] = 1.0; it[5] = 1.0; it[10] = 1.0; it[15] = 1.0 }
    fun walk(node: Scene3DNode, parent: DoubleArray) {
        val world = furMulMat4(parent, furTrsMat4(pose.nodes[node.name] ?: node.base))
        out[node.name] = world
        for (child in node.children) walk(child, world)
    }
    for (node in scene.nodes) walk(node, identity)
    return out
}

/**
 * The solids fur stops at: every sphere, waveSphere, box, roundedBoard, cylinder and torus node, placed by its world
 * matrix (from [scene3dNodeWorldMatrices]) in the scene's starting pose. Other shapes are ignored.
 */
fun scene3dFurColliders(nodes: List<Scene3DNode>, worlds: Map<String, DoubleArray>): List<Scene3DFurCollider> {
    val out = ArrayList<Scene3DFurCollider>()
    fun walk(node: Scene3DNode) {
        val world = worlds[node.name]
        var kind: Scene3DFurColliderKind? = null
        var size = doubleArrayOf(0.0, 0.0, 0.0)
        when (node.type) {
            Scene3DNodeType.Sphere -> { kind = Scene3DFurColliderKind.Ellipsoid; size = doubleArrayOf(node.radius, node.radius, node.radius) }
            Scene3DNodeType.WaveSphere -> { kind = Scene3DFurColliderKind.Ellipsoid; size = doubleArrayOf(node.radiusXY, node.radiusXY, node.radiusZ) }
            Scene3DNodeType.Box, Scene3DNodeType.RoundedBoard -> {
                kind = Scene3DFurColliderKind.Box
                size = doubleArrayOf(node.width * 0.5, node.height * 0.5, node.depth * 0.5)
            }
            Scene3DNodeType.Cylinder -> { kind = Scene3DFurColliderKind.Cylinder; size = doubleArrayOf(node.radius, node.height * 0.5, 0.0) }
            Scene3DNodeType.Torus -> { kind = Scene3DFurColliderKind.Torus; size = doubleArrayOf(node.radius, node.tubeRadius, 0.0) }
            else -> {}
        }
        if (kind != null && world != null) {
            val inverse = furInvertMat4(world)
            if (inverse != null) {
                out += Scene3DFurCollider(
                    node = node.name,
                    kind = kind,
                    inverse = inverse,
                    scale = doubleArrayOf(
                        len3(world[0], world[1], world[2]),
                        len3(world[4], world[5], world[6]),
                        len3(world[8], world[9], world[10]),
                    ),
                    size = size,
                )
            }
        }
        for (child in node.children) walk(child)
    }
    for (node in nodes) walk(node)
    return out
}

/**
 * Approximate signed world distance from (x, y, z) to a collider's surface (negative inside): the point is taken
 * into the node's local space, its axes are stretched back to world lengths, and the shape's distance is measured
 * there (exact for boxes, cylinders and tori under uniform scale; Quilez's bound for ellipsoids).
 */
fun scene3dFurColliderDistance(c: Scene3DFurCollider, x: Double, y: Double, z: Double): Double {
    val m = c.inverse
    val lx = (m[0] * x + m[4] * y + m[8] * z + m[12]) * c.scale[0]
    val ly = (m[1] * x + m[5] * y + m[9] * z + m[13]) * c.scale[1]
    val lz = (m[2] * x + m[6] * y + m[10] * z + m[14]) * c.scale[2]
    return when (c.kind) {
        Scene3DFurColliderKind.Ellipsoid -> {
            val rx = max(c.size[0] * c.scale[0], 1e-9)
            val ry = max(c.size[1] * c.scale[1], 1e-9)
            val rz = max(c.size[2] * c.scale[2], 1e-9)
            val k0 = len3(lx / rx, ly / ry, lz / rz)
            val k1 = len3(lx / (rx * rx), ly / (ry * ry), lz / (rz * rz))
            if (k1 > 1e-12) (k0 * (k0 - 1.0)) / k1 else -min(rx, min(ry, rz))
        }
        Scene3DFurColliderKind.Box -> {
            val qx = abs(lx) - c.size[0] * c.scale[0]
            val qy = abs(ly) - c.size[1] * c.scale[1]
            val qz = abs(lz) - c.size[2] * c.scale[2]
            len3(max(qx, 0.0), max(qy, 0.0), max(qz, 0.0)) + min(max(qx, max(qy, qz)), 0.0)
        }
        Scene3DFurColliderKind.Cylinder -> {
            val r = c.size[0] * (c.scale[0] + c.scale[2]) * 0.5
            val dx = sqrt(lx * lx + lz * lz) - r
            val dy = abs(ly) - c.size[1] * c.scale[1]
            sqrt(max(dx, 0.0) * max(dx, 0.0) + max(dy, 0.0) * max(dy, 0.0)) + min(max(dx, dy), 0.0)
        }
        Scene3DFurColliderKind.Torus -> {
            val s = (c.scale[0] + c.scale[1] + c.scale[2]) / 3.0
            val q = sqrt(lx * lx + lz * lz) - c.size[0] * s
            sqrt(q * q + ly * ly) - c.size[1] * s
        }
    }
}

/**
 * A world sphere (center x, y, z, radius) holding a collider's shape, for the groom's broad phase (web
 * `scene3dFurColliderBound`): centered on the node's origin, where every shape is centered, with the radius of its
 * farthest point in world lengths.
 */
fun scene3dFurColliderBound(c: Scene3DFurCollider): DoubleArray {
    val sx = c.scale[0]; val sy = c.scale[1]; val sz = c.scale[2]
    val r = when (c.kind) {
        Scene3DFurColliderKind.Ellipsoid -> max(c.size[0] * sx, max(c.size[1] * sy, c.size[2] * sz))
        Scene3DFurColliderKind.Box -> len3(c.size[0] * sx, c.size[1] * sy, c.size[2] * sz)
        Scene3DFurColliderKind.Cylinder -> len3(c.size[0] * max(sx, sz), c.size[1] * sy, 0.0)
        Scene3DFurColliderKind.Torus -> (c.size[0] + c.size[1]) * max(sx, max(sy, sz))
    }
    // A singular world (no inverse to undo) never culls.
    val w = furInvertMat4(c.inverse) ?: return doubleArrayOf(0.0, 0.0, 0.0, Double.POSITIVE_INFINITY)
    return doubleArrayOf(w[12], w[13], w[14], r)
}

/** Smoothstep on [e0, e1], as GLSL's. */
private fun smoothstep(e0: Double, e1: Double, x: Double): Double {
    val t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)
}

/**
 * Bakes a furry mesh's groom (web `buildScene3DFurGroom`): per vertex (local comb direction, length scale), from the
 * node's world matrix [world] in the scene's starting pose.
 *   - Comb: world down (0, −1, 0) laid onto the skin's tangent plane, in the node's local space, as long as the slope
 *     is steep (1 on a vertical side, 0 on a top or bottom). The material's furComb sets how strongly it bends strands.
 *   - Length: the share of a [seam]-long strand along its groomed world direction (the normal leaning down the
 *     slope by [comb], as the vertex stage bends it) that stays outside every other collider ([scene3dFurFreeLength]),
 *     so fur shortens where another piece lies over the surface instead of poking through it, and keeps its length at
 *     a crease where it grows away from the other piece. 0 turns seams off.
 */
fun buildScene3DFurGroom(
    positions: DoubleArray,
    normals: DoubleArray,
    world: DoubleArray,
    colliders: List<Scene3DFurCollider>,
    self: String,
    seam: Double,
    comb: Double = 0.0,
): FloatArray {
    val n = positions.size / 3
    val out = FloatArray(n * 4)
    val inv = furInvertMat4(world)
    val others = if (seam > 0.0) colliders.filter { it.node != self } else emptyList()
    // Broad phase (web buildScene3DFurGroom): a collider whose bounding sphere stays more than 2 × seam from a root can
    // neither hold the strand's root, nor be entered within its seam, nor be the nearest piece where the strand crosses
    // into another, so leaving it out changes no length; it only skips its distances.
    val bounds = others.map { scene3dFurColliderBound(it) }
    val near = ArrayList<Scene3DFurCollider>(others.size)
    for (i in 0 until n) {
        val px = positions[i * 3]; val py = positions[i * 3 + 1]; val pz = positions[i * 3 + 2]
        val nx = normals[i * 3]; val ny = normals[i * 3 + 1]; val nz = normals[i * 3 + 2]
        // World normal: the inverse transpose of the world matrix applied to the local normal.
        var wx = 0.0; var wy = 0.0; var wz = 0.0
        if (inv != null) {
            wx = inv[0] * nx + inv[1] * ny + inv[2] * nz
            wy = inv[4] * nx + inv[5] * ny + inv[6] * nz
            wz = inv[8] * nx + inv[9] * ny + inv[10] * nz
        }
        val wl = len3(wx, wy, wz)
        var cx = 0.0; var cy = 0.0; var cz = 0.0
        if (wl > 1e-12 && inv != null) {
            wx /= wl; wy /= wl; wz /= wl
            // Down minus its normal part: the steepest-descent direction on the skin, |c| = sin of the slope.
            val dn = -wy
            val gx = -wx * dn; val gy = -1.0 - wy * dn; val gz = -wz * dn
            val gl = len3(gx, gy, gz)
            if (gl > 1e-6) {
                // Into local space, then rescaled to the slope's strength.
                var lx = inv[0] * gx + inv[4] * gy + inv[8] * gz
                var ly = inv[1] * gx + inv[5] * gy + inv[9] * gz
                var lz = inv[2] * gx + inv[6] * gy + inv[10] * gz
                val ll = len3(lx, ly, lz)
                if (ll > 1e-12) {
                    lx /= ll; ly /= ll; lz /= ll
                    cx = lx * gl; cy = ly * gl; cz = lz * gl
                }
            }
        }
        var length = 1.0
        if (others.isNotEmpty()) {
            val x = world[0] * px + world[4] * py + world[8] * pz + world[12]
            val y = world[1] * px + world[5] * py + world[9] * pz + world[13]
            val z = world[2] * px + world[6] * py + world[10] * pz + world[14]
            // The strand's groomed direction: the normal leaning down the slope by furComb, as the vertex stage bends it.
            var sx = wx; var sy = wy; var sz = wz
            if (comb > 0.0 && wl > 1e-12 && inv != null) {
                val dn = -wy
                sx += -wx * dn * comb; sy += (-1.0 - wy * dn) * comb; sz += -wz * dn * comb
                val sl = len3(sx, sy, sz)
                sx /= sl; sy /= sl; sz /= sl
            }
            if (wl > 1e-12 && inv != null) {
                near.clear()
                for (k in others.indices) {
                    val b = bounds[k]
                    val r = b[3] + 2.0 * seam
                    val dx = x - b[0]; val dy = y - b[1]; val dz = z - b[2]
                    if (dx * dx + dy * dy + dz * dz <= r * r) near += others[k]
                }
                length = if (near.isEmpty()) 1.0 else scene3dFurFreeLength(near, x, y, z, sx, sy, sz, seam)
            }
        }
        out[i * 4] = cx.toFloat()
        out[i * 4 + 1] = cy.toFloat()
        out[i * 4 + 2] = cz.toFloat()
        out[i * 4 + 3] = length.toFloat()
    }
    return out
}

/** Samples along a strand in [scene3dFurFreeLength]. */
const val SCENE3D_FUR_SEAM_STEPS = 8

/**
 * How much of a strand rooted at world point (x, y, z), growing along unit world normal (nx, ny, nz), stays outside
 * every collider, as a share of [reach] (the seam width) (web `scene3dFurFreeLength`): the strand is walked in
 * [SCENE3D_FUR_SEAM_STEPS] steps and stops where it first enters another piece (the crossing interpolated linearly),
 * then eased with a smoothstep. A root inside another piece gives 0. Where two pieces meet at a crease (a head on a
 * body) the strands grow away from the other piece and keep their length; where a piece lies over the skin (a patch,
 * a muzzle) they would run into it, and shorten.
 */
fun scene3dFurFreeLength(
    colliders: List<Scene3DFurCollider>,
    x: Double, y: Double, z: Double,
    nx: Double, ny: Double, nz: Double,
    reach: Double,
): Double {
    fun dist(px: Double, py: Double, pz: Double): Double {
        var d = Double.POSITIVE_INFINITY
        for (k in colliders.indices) {
            val dk = scene3dFurColliderDistance(colliders[k], px, py, pz)
            if (dk < d) d = dk
        }
        return d
    }
    var prev = dist(x, y, z)
    if (prev <= 0.0) return 0.0
    for (i in 1..SCENE3D_FUR_SEAM_STEPS) {
        val s = (i.toDouble() / SCENE3D_FUR_SEAM_STEPS) * reach
        val d = dist(x + nx * s, y + ny * s, z + nz * s)
        if (d <= 0.0) {
            val free = (i - 1 + prev / (prev - d)) / SCENE3D_FUR_SEAM_STEPS
            return smoothstep(0.0, 1.0, free)
        }
        prev = d
    }
    return 1.0
}

// MARK: - Outline strands (spec/scene3d.md §4.1, Fur strands)

/** Ribbon segments per outline strand. */
const val SCENE3D_FUR_STRAND_SEGMENTS = 4
/** Most outline strands one mesh grows. */
const val SCENE3D_FUR_MAX_STRANDS = 16000

/** Outline strand geometry: ribbons the vertex stage bends, curls and turns toward the camera. */
class Scene3DFurStrands(
    /** Per vertex: the root's local position, normal, UV and tangent (every vertex of a strand shares them). */
    val positions: FloatArray,
    val normals: FloatArray,
    val uvs: FloatArray,
    val tangents: FloatArray,
    /** Per vertex: (side −1 or 1, height along the strand 0..1, seed 0..1, length scale). */
    val strand: FloatArray,
    /** Per vertex: the root's groom, interpolated like its normal. */
    val groom: FloatArray,
    val indices: IntArray,
    val count: Int,
    /** Per strand: the corner vertices (a, b, c) of the triangle its root sits on. */
    val rootCorners: IntArray = IntArray(0),
    /** Per strand: the root's barycentric weights (u, v, w) on those corners. */
    val rootWeights: DoubleArray = DoubleArray(0),
)

/**
 * A uniform hash of two integers into [0, 1) (murmur3's finalizer over a mix of both), in exact 32-bit integer
 * arithmetic (Kotlin Int multiplication wraps as JavaScript Math.imul does), so every runtime draws the same strands.
 */
fun scene3dFurHash(a: Int, b: Int): Double {
    var h = (a * 0x9e3779b1.toInt()) xor ((b + 0x632be5ab) * 0x85ebca77.toInt())
    h = h xor (h ushr 15)
    h *= 0x2c1b3c6d
    h = h xor (h ushr 12)
    h *= 0x297a2d39
    h = h xor (h ushr 15)
    return (h.toLong() and 0xffffffffL).toDouble() / 4294967296.0
}

/**
 * Seeds outline strands over a furry mesh (web `buildScene3DFurStrands`): (density / 3)² strands per local unit²,
 * carried from triangle to triangle in index order so small triangles still get their share, at hashed points
 * ([scene3dFurHash] of the triangle and the strand's index in it). Each strand is a ribbon of
 * [SCENE3D_FUR_STRAND_SEGMENTS] segments whose vertices all sit at the root; the vertex stage lifts them along the
 * bent strand. Its seed sets its curl phase, and its length scale (0.55 to 1) varies the outline.
 */
fun buildScene3DFurStrands(
    positions: DoubleArray,
    normals: DoubleArray,
    uvs: DoubleArray,
    tangents: DoubleArray,
    indices: IntArray,
    density: Double,
    groom: FloatArray? = null,
): Scene3DFurStrands {
    val rate = (density / 3.0) * (density / 3.0)
    // Per root: a, b, c (vertex indices) and u, v, w (barycentrics), seed, length.
    val rootIdx = ArrayList<Int>()
    val rootVal = ArrayList<Double>()
    var count = 0
    var carry = 0.0
    var t = 0
    var tri = 0
    while (t + 2 < indices.size && count < SCENE3D_FUR_MAX_STRANDS) {
        val a = indices[t]; val b = indices[t + 1]; val c = indices[t + 2]
        val ex = positions[b * 3] - positions[a * 3]; val ey = positions[b * 3 + 1] - positions[a * 3 + 1]; val ez = positions[b * 3 + 2] - positions[a * 3 + 2]
        val fx = positions[c * 3] - positions[a * 3]; val fy = positions[c * 3 + 1] - positions[a * 3 + 1]; val fz = positions[c * 3 + 2] - positions[a * 3 + 2]
        val area = 0.5 * len3(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx)
        carry += area * rate
        val n = Math.floor(carry)
        carry -= n
        var k = 0
        while (k < n && count < SCENE3D_FUR_MAX_STRANDS) {
            val r1 = sqrt(scene3dFurHash(tri, k * 4))
            val r2 = scene3dFurHash(tri, k * 4 + 1)
            rootIdx += a; rootIdx += b; rootIdx += c
            rootVal += 1.0 - r1; rootVal += r1 * (1.0 - r2); rootVal += r1 * r2
            rootVal += scene3dFurHash(tri, k * 4 + 2)
            rootVal += 0.55 + 0.45 * scene3dFurHash(tri, k * 4 + 3)
            count++
            k++
        }
        t += 3
        tri++
    }
    val rows = SCENE3D_FUR_STRAND_SEGMENTS + 1
    val perStrand = rows * 2
    val nv = count * perStrand
    val outPos = FloatArray(nv * 3)
    val outNorm = FloatArray(nv * 3)
    val outUv = FloatArray(nv * 2)
    val outTan = FloatArray(nv * 3)
    val outStrand = FloatArray(nv * 4)
    val outGroom = FloatArray(nv * 4)
    val outIdx = IntArray(count * SCENE3D_FUR_STRAND_SEGMENTS * 6)
    val outCorners = IntArray(count * 3)
    val outWeights = DoubleArray(count * 3)
    val g = DoubleArray(4)
    for (s in 0 until count) {
        val a = rootIdx[s * 3]; val b = rootIdx[s * 3 + 1]; val c = rootIdx[s * 3 + 2]
        val u = rootVal[s * 5]; val v = rootVal[s * 5 + 1]; val w = rootVal[s * 5 + 2]
        outCorners[s * 3] = a; outCorners[s * 3 + 1] = b; outCorners[s * 3 + 2] = c
        outWeights[s * 3] = u; outWeights[s * 3 + 1] = v; outWeights[s * 3 + 2] = w
        val seed = rootVal[s * 5 + 3]; val length = rootVal[s * 5 + 4]
        fun lerp3(src: DoubleArray, k: Int): Double =
            src.getOrElse(a * 3 + k) { 0.0 } * u + src.getOrElse(b * 3 + k) { 0.0 } * v + src.getOrElse(c * 3 + k) { 0.0 } * w
        val p = doubleArrayOf(lerp3(positions, 0), lerp3(positions, 1), lerp3(positions, 2))
        val nn = normalize3(doubleArrayOf(lerp3(normals, 0), lerp3(normals, 1), lerp3(normals, 2)))
        val tg = doubleArrayOf(lerp3(tangents, 0), lerp3(tangents, 1), lerp3(tangents, 2))
        val uv0 = uvs.getOrElse(a * 2) { 0.0 } * u + uvs.getOrElse(b * 2) { 0.0 } * v + uvs.getOrElse(c * 2) { 0.0 } * w
        val uv1 = uvs.getOrElse(a * 2 + 1) { 0.0 } * u + uvs.getOrElse(b * 2 + 1) { 0.0 } * v + uvs.getOrElse(c * 2 + 1) { 0.0 } * w
        g[0] = 0.0; g[1] = 0.0; g[2] = 0.0; g[3] = 1.0
        if (groom != null) {
            for (k in 0 until 4) g[k] = groom[a * 4 + k] * u + groom[b * 4 + k] * v + groom[c * 4 + k] * w
        }
        for (row in 0 until rows) {
            for (side in 0 until 2) {
                val vi = s * perStrand + row * 2 + side
                for (k in 0 until 3) {
                    outPos[vi * 3 + k] = p[k].toFloat()
                    outNorm[vi * 3 + k] = nn[k].toFloat()
                    outTan[vi * 3 + k] = tg[k].toFloat()
                }
                outUv[vi * 2] = uv0.toFloat()
                outUv[vi * 2 + 1] = uv1.toFloat()
                outStrand[vi * 4] = if (side == 0) -1f else 1f
                outStrand[vi * 4 + 1] = (row.toDouble() / SCENE3D_FUR_STRAND_SEGMENTS).toFloat()
                outStrand[vi * 4 + 2] = seed.toFloat()
                outStrand[vi * 4 + 3] = length.toFloat()
                for (k in 0 until 4) outGroom[vi * 4 + k] = g[k].toFloat()
            }
        }
        for (seg in 0 until SCENE3D_FUR_STRAND_SEGMENTS) {
            val v0 = s * perStrand + seg * 2
            val o = (s * SCENE3D_FUR_STRAND_SEGMENTS + seg) * 6
            outIdx[o] = v0; outIdx[o + 1] = v0 + 1; outIdx[o + 2] = v0 + 3
            outIdx[o + 3] = v0; outIdx[o + 4] = v0 + 3; outIdx[o + 5] = v0 + 2
        }
    }
    return Scene3DFurStrands(outPos, outNorm, outUv, outTan, outStrand, outGroom, outIdx, count, outCorners, outWeights)
}

/**
 * Moves grown outline strands onto a deformed copy of the surface they grew on (web `updateScene3DFurStrandSurface`;
 * same vertices and triangles, such as a skinned mesh in a new pose): each root keeps its triangle and barycentric
 * weights, and takes that triangle's new interpolated position, normal and tangent, and with [groom] its interpolated
 * groom. Writes [Scene3DFurStrands.positions], `normals`, `tangents` (and `groom`) in place.
 */
fun updateScene3DFurStrandSurface(
    strands: Scene3DFurStrands,
    positions: FloatArray,
    normals: FloatArray,
    tangents: FloatArray,
    groom: FloatArray? = null,
) {
    val perStrand = (SCENE3D_FUR_STRAND_SEGMENTS + 1) * 2
    val rc = strands.rootCorners; val rw = strands.rootWeights
    for (s in 0 until strands.count) {
        val a = rc[s * 3]; val b = rc[s * 3 + 1]; val c = rc[s * 3 + 2]
        val u = rw[s * 3]; val v = rw[s * 3 + 1]; val w = rw[s * 3 + 2]
        fun lerp(src: FloatArray, k: Int): Double =
            src.getOrElse(a * 3 + k) { 0f } * u + src.getOrElse(b * 3 + k) { 0f } * v + src.getOrElse(c * 3 + k) { 0f } * w
        val px = lerp(positions, 0).toFloat(); val py = lerp(positions, 1).toFloat(); val pz = lerp(positions, 2).toFloat()
        var nx = lerp(normals, 0); var ny = lerp(normals, 1); var nz = lerp(normals, 2)
        val nl = len3(nx, ny, nz)
        if (nl > 1e-12) { nx /= nl; ny /= nl; nz /= nl }
        val tx = lerp(tangents, 0).toFloat(); val ty = lerp(tangents, 1).toFloat(); val tz = lerp(tangents, 2).toFloat()
        var o = s * perStrand * 3
        for (k in 0 until perStrand) {
            strands.positions[o] = px; strands.positions[o + 1] = py; strands.positions[o + 2] = pz
            strands.normals[o] = nx.toFloat(); strands.normals[o + 1] = ny.toFloat(); strands.normals[o + 2] = nz.toFloat()
            strands.tangents[o] = tx; strands.tangents[o + 1] = ty; strands.tangents[o + 2] = tz
            o += 3
        }
        if (groom != null) {
            for (ch in 0 until 4) {
                val g = (groom[a * 4 + ch] * u + groom[b * 4 + ch] * v + groom[c * 4 + ch] * w).toFloat()
                var o4 = s * perStrand * 4 + ch
                for (k in 0 until perStrand) { strands.groom[o4] = g; o4 += 4 }
            }
        }
    }
}

/** Column-major TRS matrix of a node transform (web `trsMat4`: rotation Z · Y · X). */
private fun furTrsMat4(t: Scene3DNodeTransform): DoubleArray {
    val cx = cos(t.rotateX); val sx = sin(t.rotateX)
    val cy = cos(t.rotateY); val sy = sin(t.rotateY)
    val cz = cos(t.rotateZ); val sz = sin(t.rotateZ)
    val r00 = cz * cy; val r01 = cz * sy * sx - sz * cx; val r02 = cz * sy * cx + sz * sx
    val r10 = sz * cy; val r11 = sz * sy * sx + cz * cx; val r12 = sz * sy * cx - cz * sx
    val r20 = -sy; val r21 = cy * sx; val r22 = cy * cx
    return doubleArrayOf(
        r00 * t.scaleX, r10 * t.scaleX, r20 * t.scaleX, 0.0,
        r01 * t.scaleY, r11 * t.scaleY, r21 * t.scaleY, 0.0,
        r02 * t.scaleZ, r12 * t.scaleZ, r22 * t.scaleZ, 0.0,
        t.translateX, t.translateY, t.translateZ, 1.0,
    )
}

private fun furMulMat4(a: DoubleArray, b: DoubleArray): DoubleArray {
    val out = DoubleArray(16)
    for (c in 0..3) {
        for (r in 0..3) {
            out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
        }
    }
    return out
}

/** Inverse of a column-major 4×4 matrix, or null when it is singular (web `invertMat4`). */
internal fun furInvertMat4(m: DoubleArray): DoubleArray? {
    val a00 = m[0]; val a01 = m[1]; val a02 = m[2]; val a03 = m[3]
    val a10 = m[4]; val a11 = m[5]; val a12 = m[6]; val a13 = m[7]
    val a20 = m[8]; val a21 = m[9]; val a22 = m[10]; val a23 = m[11]
    val a30 = m[12]; val a31 = m[13]; val a32 = m[14]; val a33 = m[15]
    val b00 = a00 * a11 - a01 * a10; val b01 = a00 * a12 - a02 * a10; val b02 = a00 * a13 - a03 * a10
    val b03 = a01 * a12 - a02 * a11; val b04 = a01 * a13 - a03 * a11; val b05 = a02 * a13 - a03 * a12
    val b06 = a20 * a31 - a21 * a30; val b07 = a20 * a32 - a22 * a30; val b08 = a20 * a33 - a23 * a30
    val b09 = a21 * a32 - a22 * a31; val b10 = a21 * a33 - a23 * a31; val b11 = a22 * a33 - a23 * a32
    val det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
    if (abs(det) < 1e-18) return null
    val id = 1.0 / det
    return doubleArrayOf(
        (a11 * b11 - a12 * b10 + a13 * b09) * id,
        (a02 * b10 - a01 * b11 - a03 * b09) * id,
        (a31 * b05 - a32 * b04 + a33 * b03) * id,
        (a22 * b04 - a21 * b05 - a23 * b03) * id,
        (a12 * b08 - a10 * b11 - a13 * b07) * id,
        (a00 * b11 - a02 * b08 + a03 * b07) * id,
        (a32 * b02 - a30 * b05 - a33 * b01) * id,
        (a20 * b05 - a22 * b02 + a23 * b01) * id,
        (a10 * b10 - a11 * b08 + a13 * b06) * id,
        (a01 * b08 - a00 * b10 - a03 * b06) * id,
        (a30 * b04 - a31 * b02 + a33 * b00) * id,
        (a21 * b02 - a20 * b04 - a23 * b00) * id,
        (a11 * b07 - a10 * b09 - a12 * b06) * id,
        (a00 * b09 - a01 * b07 + a02 * b06) * id,
        (a31 * b01 - a30 * b03 - a32 * b00) * id,
        (a20 * b03 - a21 * b01 + a22 * b00) * id,
    )
}

private fun clamp01(x: Double): Double = min(1.0, max(0.0, x))

/** Math.hypot without its overflow guards (the web port's values are small; this is what every call needs). */
private fun len3(x: Double, y: Double, z: Double): Double = sqrt(x * x + y * y + z * z)

private fun normalize3(v: DoubleArray): DoubleArray {
    val l = len3(v[0], v[1], v[2])
    return if (l > 1e-12) doubleArrayOf(v[0] / l, v[1] / l, v[2] / l) else doubleArrayOf(0.0, 0.0, 0.0)
}
