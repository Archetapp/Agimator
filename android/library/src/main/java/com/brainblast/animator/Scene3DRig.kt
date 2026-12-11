package com.brainblast.animator

import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

// Scene3D character rigging (spec/scene3d.md §5.5, §6.3.1): pivots, joint world matrices, linear-blend skinning,
// two-bone IK, world pins and damped-spring secondary motion.
//
// A line-for-line port of web/src/scene3d-rig.ts (the reference), keeping its plain arithmetic in the same order:
// column-major 4×4 matrices in DoubleArray, quaternions as [x, y, z, w], Euler angles composed as
// R = Rz · Ry · Rx (the same as every renderer's TRS).

/** Per-vertex joint influences: [k] slots per vertex, joint indices into `skin.joints` and weights summing to 1. */
class Scene3DSkinWeights(val k: Int, val joints: IntArray, val weights: DoubleArray)

/** Spring particle of one `springFollow` constraint, in world space. */
class Scene3DSpringParticle(var p: Vec3, var v: Vec3)

/**
 * Persistent state of a rig across frames: spring particles and the fixed-step time accumulator. A renderer keeps
 * one; a stateless solve (inspection, raycasts) leaves every spring at rest on its goal.
 */
class Scene3DRigState {
    val springs = HashMap<Int, Scene3DSpringParticle>()
    var accumulator = 0.0
    var settled = true
    private var lastTimeSec: Double? = null

    /** Seconds since the previous call (0 on the first), clamped to `[0, 0.05]`. */
    fun advance(timeSec: Double): Double {
        val last = lastTimeSec
        val dt = if (last == null) 0.0 else min(0.05, max(0.0, timeSec - last))
        lastTimeSec = timeSec
        return dt
    }

    fun reset() {
        springs.clear()
        accumulator = 0.0
        settled = true
        lastTimeSec = null
    }
}

object Scene3DRig {
    /** Normalized influences under this share are dropped from auto-weights, so far joints don't drag a surface. */
    const val SKIN_WEIGHT_CUTOFF = 0.01

    /** Fixed simulation step for `springFollow` (s): every runtime steps the same, so springs match across platforms. */
    const val SPRING_STEP = 1.0 / 240.0

    /** Most substeps one solve runs (0.2 s of simulation); a longer gap drops the rest. */
    const val SPRING_MAX_STEPS = 48

    // MARK: - Matrix and quaternion helpers

    private fun mat4Identity(): DoubleArray {
        val m = DoubleArray(16)
        m[0] = 1.0; m[5] = 1.0; m[10] = 1.0; m[15] = 1.0
        return m
    }

    private fun mat4Mul(a: DoubleArray, b: DoubleArray): DoubleArray {
        val out = DoubleArray(16)
        for (c in 0 until 4) {
            for (r in 0 until 4) {
                out[c * 4 + r] =
                    a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
            }
        }
        return out
    }

    /** General 4×4 inverse (cofactor expansion); returns identity for a singular matrix. */
    private fun mat4Invert(m: DoubleArray): DoubleArray {
        val a00 = m[0]; val a01 = m[1]; val a02 = m[2]; val a03 = m[3]
        val a10 = m[4]; val a11 = m[5]; val a12 = m[6]; val a13 = m[7]
        val a20 = m[8]; val a21 = m[9]; val a22 = m[10]; val a23 = m[11]
        val a30 = m[12]; val a31 = m[13]; val a32 = m[14]; val a33 = m[15]
        val b00 = a00 * a11 - a01 * a10; val b01 = a00 * a12 - a02 * a10; val b02 = a00 * a13 - a03 * a10
        val b03 = a01 * a12 - a02 * a11; val b04 = a01 * a13 - a03 * a11; val b05 = a02 * a13 - a03 * a12
        val b06 = a20 * a31 - a21 * a30; val b07 = a20 * a32 - a22 * a30; val b08 = a20 * a33 - a23 * a30
        val b09 = a21 * a32 - a22 * a31; val b10 = a21 * a33 - a23 * a31; val b11 = a22 * a33 - a23 * a32
        val det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
        if (abs(det) < 1e-12) return mat4Identity()
        val inv = 1.0 / det
        val out = DoubleArray(16)
        out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * inv
        out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * inv
        out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * inv
        out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * inv
        out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * inv
        out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * inv
        out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * inv
        out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * inv
        out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * inv
        out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * inv
        out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * inv
        out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * inv
        out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * inv
        out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * inv
        out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * inv
        out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * inv
        return out
    }

    private fun xformPoint(m: DoubleArray, p: Vec3): Vec3 = Vec3(
        m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
        m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
        m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14],
    )

    private fun xformDir(m: DoubleArray, v: Vec3): Vec3 = Vec3(
        m[0] * v.x + m[4] * v.y + m[8] * v.z,
        m[1] * v.x + m[5] * v.y + m[9] * v.z,
        m[2] * v.x + m[6] * v.y + m[10] * v.z,
    )

    private fun sub(a: Vec3, b: Vec3) = Vec3(a.x - b.x, a.y - b.y, a.z - b.z)
    private fun add(a: Vec3, b: Vec3) = Vec3(a.x + b.x, a.y + b.y, a.z + b.z)
    private fun scale(a: Vec3, s: Double) = Vec3(a.x * s, a.y * s, a.z * s)
    private fun dot(a: Vec3, b: Vec3) = a.x * b.x + a.y * b.y + a.z * b.z
    private fun cross(a: Vec3, b: Vec3) = Vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
    private fun len(a: Vec3) = sqrt(dot(a, a))
    private fun normalize(a: Vec3): Vec3 {
        val l = len(a)
        return if (l > 1e-12) Vec3(a.x / l, a.y / l, a.z / l) else Vec3(0.0, 0.0, 0.0)
    }

    private fun quatMul(a: DoubleArray, b: DoubleArray): DoubleArray = doubleArrayOf(
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    )

    private fun quatConj(q: DoubleArray) = doubleArrayOf(-q[0], -q[1], -q[2], q[3])

    private fun quatNormalize(q: DoubleArray): DoubleArray {
        val l = sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3])
        return if (l > 1e-12) doubleArrayOf(q[0] / l, q[1] / l, q[2] / l, q[3] / l) else doubleArrayOf(0.0, 0.0, 0.0, 1.0)
    }

    /** Quaternion for R = Rz(rz) · Ry(ry) · Rx(rx). */
    private fun quatFromEuler(rx: Double, ry: Double, rz: Double): DoubleArray {
        val qx = doubleArrayOf(sin(rx / 2), 0.0, 0.0, cos(rx / 2))
        val qy = doubleArrayOf(0.0, sin(ry / 2), 0.0, cos(ry / 2))
        val qz = doubleArrayOf(0.0, 0.0, sin(rz / 2), cos(rz / 2))
        return quatMul(quatMul(qz, qy), qx)
    }

    /** Row-major 3×3 rotation matrix of a unit quaternion. */
    private fun quatToMat3(q: DoubleArray): DoubleArray {
        val x = q[0]; val y = q[1]; val z = q[2]; val w = q[3]
        return doubleArrayOf(
            1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
            2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
            2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
        )
    }

    /** Quaternion of a row-major orthonormal 3×3 rotation matrix (Shepperd's method). */
    private fun quatFromMat3(r: DoubleArray): DoubleArray {
        val m00 = r[0]; val m01 = r[1]; val m02 = r[2]
        val m10 = r[3]; val m11 = r[4]; val m12 = r[5]
        val m20 = r[6]; val m21 = r[7]; val m22 = r[8]
        val tr = m00 + m11 + m22
        val q: DoubleArray
        if (tr > 0) {
            val s = sqrt(tr + 1) * 2
            q = doubleArrayOf((m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s)
        } else if (m00 > m11 && m00 > m22) {
            val s = sqrt(1 + m00 - m11 - m22) * 2
            q = doubleArrayOf(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s)
        } else if (m11 > m22) {
            val s = sqrt(1 + m11 - m00 - m22) * 2
            q = doubleArrayOf((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s)
        } else {
            val s = sqrt(1 + m22 - m00 - m11) * 2
            q = doubleArrayOf((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s)
        }
        return quatNormalize(q)
    }

    /** JavaScript `Math.round`: halves round toward +∞. */
    private fun jsRound(x: Double): Double = floor(x + 0.5)

    /** Euler angles (R = Rz · Ry · Rx) of a unit quaternion, each wrapped to the value nearest [near]. */
    private fun eulerFromQuat(q: DoubleArray, near: Vec3): Vec3 {
        val r = quatToMat3(q)
        val r20 = max(-1.0, min(1.0, r[6]))
        val rx: Double
        val rz: Double
        val ry = -asin(r20)
        if (abs(r20) < 0.999999) {
            rx = atan2(r[7], r[8])
            rz = atan2(r[3], r[0])
        } else {
            // Gimbal lock: fold all roll into X.
            rx = atan2(-r[5], r[4])
            rz = 0.0
        }
        val tau = Math.PI * 2
        fun wrapNear(a: Double, ref: Double) = a + jsRound((ref - a) / tau) * tau
        return Vec3(wrapNear(rx, near.x), wrapNear(ry, near.y), wrapNear(rz, near.z))
    }

    /** Shortest-arc rotation taking direction [from] onto direction [to]. */
    private fun quatBetween(from: Vec3, to: Vec3): DoubleArray {
        val a = normalize(from)
        val b = normalize(to)
        val d = dot(a, b)
        if (d > 0.999999) return doubleArrayOf(0.0, 0.0, 0.0, 1.0)
        if (d < -0.999999) {
            var axis = cross(Vec3(1.0, 0.0, 0.0), a)
            if (len(axis) < 1e-6) axis = cross(Vec3(0.0, 1.0, 0.0), a)
            axis = normalize(axis)
            return doubleArrayOf(axis.x, axis.y, axis.z, 0.0)
        }
        val c = cross(a, b)
        return quatNormalize(doubleArrayOf(c.x, c.y, c.z, 1 + d))
    }

    private fun quatAngle(q: DoubleArray): Double = 2 * acos(min(1.0, abs(q[3])))

    /** Scales a rotation's angle by [t] (slerp from identity). */
    private fun quatScaleAngle(q: DoubleArray, t: Double): DoubleArray {
        if (t >= 1) return q
        val half = acos(max(-1.0, min(1.0, q[3])))
        val s = sin(half)
        if (s < 1e-9) return doubleArrayOf(0.0, 0.0, 0.0, 1.0)
        val nh = half * max(0.0, t)
        val k = sin(nh) / s
        return doubleArrayOf(q[0] * k, q[1] * k, q[2] * k, cos(nh))
    }

    /** Rotation part of a matrix's linear 3×3 with per-column scale removed (row-major). */
    private fun mat4RotationRows(m: DoubleArray): DoubleArray {
        val c0 = normalize(Vec3(m[0], m[1], m[2]))
        val c1 = normalize(Vec3(m[4], m[5], m[6]))
        val c2 = normalize(Vec3(m[8], m[9], m[10]))
        return doubleArrayOf(c0.x, c1.x, c2.x, c0.y, c1.y, c2.y, c0.z, c1.z, c2.z)
    }

    // MARK: - Local and world matrices (pivot-aware)

    /**
     * A node's local matrix: `T(position) · T(pivot) · Rz · Ry · Rx · S · T(-pivot)`. Rotation and scale turn about
     * `pivot`, which a renderer with a plain TRS gets by using [pivotTranslation] as the translation.
     */
    fun localMatrix(node: Scene3DNode?, t: Scene3DNodeTransform): DoubleArray {
        val cx = cos(t.rotateX); val sx = sin(t.rotateX)
        val cy = cos(t.rotateY); val sy = sin(t.rotateY)
        val cz = cos(t.rotateZ); val sz = sin(t.rotateZ)
        val r00 = cz * cy; val r01 = cz * sy * sx - sz * cx; val r02 = cz * sy * cx + sz * sx
        val r10 = sz * cy; val r11 = sz * sy * sx + cz * cx; val r12 = sz * sy * cx - cz * sx
        val r20 = -sy; val r21 = cy * sx; val r22 = cy * cx
        val m = DoubleArray(16)
        m[0] = r00 * t.scaleX; m[1] = r10 * t.scaleX; m[2] = r20 * t.scaleX
        m[4] = r01 * t.scaleY; m[5] = r11 * t.scaleY; m[6] = r21 * t.scaleY
        m[8] = r02 * t.scaleZ; m[9] = r12 * t.scaleZ; m[10] = r22 * t.scaleZ
        val p = node?.pivot
        if (p == null || (p.x == 0.0 && p.y == 0.0 && p.z == 0.0)) {
            m[12] = t.translateX; m[13] = t.translateY; m[14] = t.translateZ
        } else {
            m[12] = t.translateX + p.x - (m[0] * p.x + m[4] * p.y + m[8] * p.z)
            m[13] = t.translateY + p.y - (m[1] * p.x + m[5] * p.y + m[9] * p.z)
            m[14] = t.translateZ + p.z - (m[2] * p.x + m[6] * p.y + m[10] * p.z)
        }
        m[15] = 1.0
        return m
    }

    /** The translation a plain `T · Rz·Ry·Rx · S` must use so the node turns about its `pivot`: `t + p − R·S·p`. */
    fun pivotTranslation(node: Scene3DNode?, t: Scene3DNodeTransform): Vec3 {
        if (node == null || (node.pivot.x == 0.0 && node.pivot.y == 0.0 && node.pivot.z == 0.0)) {
            return Vec3(t.translateX, t.translateY, t.translateZ)
        }
        val m = localMatrix(node, t)
        return Vec3(m[12], m[13], m[14])
    }

    /** World matrices of every node at [nodes] (missing node transforms fall back to the node's bind `base`). */
    fun worldMatrices(scene: Scene3D, nodes: Map<String, Scene3DNodeTransform>?): Map<String, DoubleArray> {
        val out = LinkedHashMap<String, DoubleArray>()
        fun walk(list: List<Scene3DNode>, parent: DoubleArray) {
            for (n in list) {
                val t = nodes?.get(n.name) ?: n.base
                val w = mat4Mul(parent, localMatrix(n, t))
                out[n.name] = w
                walk(n.children, w)
            }
        }
        walk(scene.nodes, mat4Identity())
        return out
    }

    /** Bind-pose (rest) world matrices: every node at its declared `base` transform. */
    fun bindMatrices(scene: Scene3D): Map<String, DoubleArray> {
        scene.rigBindCache?.let { return it }
        val m = worldMatrices(scene, null)
        scene.rigBindCache = m
        return m
    }

    /** World position of a node's pivot (a joint's head). */
    fun nodeHead(node: Scene3DNode, world: DoubleArray): Vec3 = xformPoint(world, node.pivot)

    /**
     * World position of a joint's tail: the head of its first child `joint`, else `length` along local `+Y` from the
     * pivot, else the head itself (a zero-length bone).
     */
    fun nodeTail(scene: Scene3D, node: Scene3DNode, worlds: Map<String, DoubleArray>): Vec3 {
        val world = worlds[node.name]!!
        val childJoint = node.children.firstOrNull { it.type == Scene3DNodeType.Joint }
        if (childJoint != null) return nodeHead(childJoint, worlds[childJoint.name]!!)
        if (node.length > 0) return xformPoint(world, Vec3(node.pivot.x, node.pivot.y + node.length, node.pivot.z))
        return nodeHead(node, world)
    }

    // MARK: - Linear-blend skinning

    private fun distanceToSegment(p: Vec3, a: Vec3, b: Vec3): Double {
        val ab = sub(b, a)
        val l2 = dot(ab, ab)
        if (l2 < 1e-12) return len(sub(p, a))
        val t = max(0.0, min(1.0, dot(sub(p, a), ab) / l2))
        return len(sub(p, add(a, scale(ab, t))))
    }

    /**
     * Keeps the [k] largest weights (earlier joint wins a tie) and renormalizes them to sum to 1; with [cutoff], then
     * zeroes any share under it and renormalizes again.
     */
    private fun topInfluences(
        raw: DoubleArray,
        k: Int,
        outJoints: IntArray,
        outWeights: DoubleArray,
        offset: Int,
        cutoff: Double = 0.0,
    ) {
        val order = raw.indices.sortedWith { a, b ->
            val d = raw[b] - raw[a]
            if (d > 0) 1 else if (d < 0) -1 else a - b
        }
        var sum = 0.0
        for (s in 0 until k) {
            val j = order.getOrNull(s)
            val w = if (j != null) max(0.0, raw[j]) else 0.0
            outJoints[offset + s] = j ?: 0
            outWeights[offset + s] = w
            sum += w
        }
        if (sum <= 1e-12) {
            for (s in 0 until k) outWeights[offset + s] = if (s == 0) 1.0 else 0.0
            outJoints[offset] = 0
            return
        }
        for (s in 0 until k) outWeights[offset + s] = outWeights[offset + s] / sum
        if (cutoff <= 0) return
        var kept = 0.0
        for (s in 0 until k) {
            if (outWeights[offset + s] < cutoff) outWeights[offset + s] = 0.0
            kept += outWeights[offset + s]
        }
        for (s in 0 until k) outWeights[offset + s] = outWeights[offset + s] / kept
    }

    /**
     * Automatic weights from bone proximity (spec/scene3d.md §5.5): each vertex, in bind-pose world space, weighs joint
     * `j` by `1 / max(d_j, 1e-4)^falloff`, where `d_j` is its distance to the joint's bone segment (head → tail), then
     * keeps the `influences` largest, normalizes them, drops any share under [SKIN_WEIGHT_CUTOFF] and normalizes again.
     */
    fun computeAutoWeights(scene: Scene3D, node: Scene3DNode, positions: DoubleArray): Scene3DSkinWeights {
        val skin = node.skin!!
        val bind = bindMatrices(scene)
        val nodeBind = bind[node.name] ?: mat4Identity()
        val zero = Vec3(0.0, 0.0, 0.0)
        val segments = skin.joints.map { jn ->
            val j = scene.nodeMap[jn] ?: return@map zero to zero
            nodeHead(j, bind[jn]!!) to nodeTail(scene, j, bind)
        }
        val k = min(skin.influences, skin.joints.size)
        val count = positions.size / 3
        val joints = IntArray(count * k)
        val weights = DoubleArray(count * k)
        val raw = DoubleArray(skin.joints.size)
        for (v in 0 until count) {
            val p = xformPoint(nodeBind, Vec3(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]))
            for (j in segments.indices) {
                val d = max(distanceToSegment(p, segments[j].first, segments[j].second), 1e-4)
                raw[j] = 1 / d.pow(skin.falloff)
            }
            topInfluences(raw, k, joints, weights, v * k, SKIN_WEIGHT_CUTOFF)
        }
        return Scene3DSkinWeights(k, joints, weights)
    }

    /**
     * Explicit `mesh` weights: output vertex `i` takes the row of the first source vertex at exactly the same position
     * (flat shading splits one source vertex into several output vertices), else of the nearest source vertex.
     */
    private fun explicitWeights(node: Scene3DNode, positions: DoubleArray): Scene3DSkinWeights {
        val skin = node.skin!!
        val rows = skin.weights!!
        val k = min(skin.influences, skin.joints.size)
        val count = positions.size / 3
        val joints = IntArray(count * k)
        val weights = DoubleArray(count * k)
        // Keyed on exact coordinates (+ 0.0 folds -0.0 into 0.0, as the web's string keys do); the first vertex wins.
        val exact = HashMap<Triple<Double, Double, Double>, Int>()
        for (s in node.vertices.indices.reversed()) {
            val q = node.vertices[s]
            exact[Triple(q.x + 0.0, q.y + 0.0, q.z + 0.0)] = s
        }
        for (v in 0 until count) {
            val p = Vec3(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])
            var best = exact[Triple(p.x + 0.0, p.y + 0.0, p.z + 0.0)] ?: -1
            if (best < 0) {
                var bestD = Double.POSITIVE_INFINITY
                best = 0
                for (s in node.vertices.indices) {
                    val d = len(sub(p, node.vertices[s]))
                    if (d < bestD) {
                        bestD = d
                        best = s
                    }
                }
            }
            topInfluences((rows.getOrNull(best) ?: listOf(1.0)).toDoubleArray(), k, joints, weights, v * k)
        }
        return Scene3DSkinWeights(k, joints, weights)
    }

    /** Skin weights for one submesh, cached per node, material slot and vertex count. */
    fun skinWeights(scene: Scene3D, node: Scene3DNode, slot: Int, positions: DoubleArray): Scene3DSkinWeights {
        val key = "$slot:${positions.size}"
        node.skinWeightCache[key]?.let { return it }
        val w = if (node.skin?.weights != null && node.type == Scene3DNodeType.Mesh) {
            explicitWeights(node, positions)
        } else {
            computeAutoWeights(scene, node, positions)
        }
        node.skinWeightCache[key] = w
        return w
    }

    /**
     * Skin matrices, one per joint: `S_j = M⁻¹ · W_j · B_j⁻¹ · M_bind`, where `M` is the skinned node's world matrix,
     * `W_j` the joint's world matrix at the pose and `B_j` at bind. A vertex `v` of the node lands at `Σ w_j S_j v` in
     * the node's own space, so the surface follows the joints whatever the node's own transform (as in glTF).
     */
    fun skinMatrices(scene: Scene3D, node: Scene3DNode, worlds: Map<String, DoubleArray>): List<DoubleArray> {
        val bind = bindMatrices(scene)
        val m = worlds[node.name] ?: mat4Identity()
        val mInv = mat4Invert(m)
        val mBind = bind[node.name] ?: mat4Identity()
        return node.skin!!.joints.map { jn ->
            val w = worlds[jn]
            val b = bind[jn]
            if (w == null || b == null) mat4Identity() else mat4Mul(mat4Mul(mat4Mul(mInv, w), mat4Invert(b)), mBind)
        }
    }

    /**
     * Deforms a skinned node's meshes to [pose] (which should already be rig-solved): positions by `Σ w_j S_j v`,
     * normals by the weighted cofactor (inverse-transpose) of each `S_j`'s linear part, renormalized.
     * [restMeshes] supplies bind-pose vertex positions for weights when the topology matches.
     */
    fun skinMeshes(
        scene: Scene3D,
        node: Scene3DNode,
        pose: Scene3DEvaluatedPose,
        meshes: List<Scene3DMeshData>,
        restMeshes: (() -> List<Scene3DMeshData>)? = null,
    ): List<Scene3DMeshData> {
        val skin = node.skin
        if (skin == null || skin.joints.isEmpty()) return meshes
        val worlds = worldMatrices(scene, pose.nodes)
        val mats = skinMatrices(scene, node, worlds)
        val cof = mats.map { s ->
            // Cofactor matrix of the linear part (det · inverse-transpose), sign-corrected for mirrored joints.
            val a = s[0]; val b = s[4]; val c = s[8]; val d = s[1]; val e = s[5]; val f = s[9]; val g = s[2]; val h = s[6]; val i = s[10]
            val det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
            val sg = if (det < 0) -1.0 else 1.0
            doubleArrayOf(
                sg * (e * i - f * h), sg * (f * g - d * i), sg * (d * h - e * g),
                sg * (c * h - b * i), sg * (a * i - c * g), sg * (b * g - a * h),
                sg * (b * f - c * e), sg * (c * d - a * f), sg * (a * e - b * d),
            )
        }
        var rest: List<Scene3DMeshData>? = null
        return meshes.mapIndexed { mi, mesh ->
            var source = mesh.positions
            if (restMeshes != null) {
                val r = (rest ?: restMeshes().also { rest = it }).getOrNull(mi)
                if (r != null && r.positions.size == mesh.positions.size) source = r.positions
            }
            val sw = skinWeights(scene, node, mesh.materialSlot * 1000 + mi, source)
            val n = mesh.positions.size / 3
            val positions = DoubleArray(mesh.positions.size)
            val normals = DoubleArray(mesh.normals.size)
            for (v in 0 until n) {
                val px = mesh.positions[v * 3]; val py = mesh.positions[v * 3 + 1]; val pz = mesh.positions[v * 3 + 2]
                val nx = mesh.normals.getOrElse(v * 3) { 0.0 }
                val ny = mesh.normals.getOrElse(v * 3 + 1) { 0.0 }
                val nz = mesh.normals.getOrElse(v * 3 + 2) { 0.0 }
                var ox = 0.0; var oy = 0.0; var oz = 0.0; var qx = 0.0; var qy = 0.0; var qz = 0.0
                for (s in 0 until sw.k) {
                    val w = sw.weights[v * sw.k + s]
                    if (w == 0.0) continue
                    val j = sw.joints[v * sw.k + s]
                    val m = mats[j]
                    ox += w * (m[0] * px + m[4] * py + m[8] * pz + m[12])
                    oy += w * (m[1] * px + m[5] * py + m[9] * pz + m[13])
                    oz += w * (m[2] * px + m[6] * py + m[10] * pz + m[14])
                    val c = cof[j]
                    qx += w * (c[0] * nx + c[1] * ny + c[2] * nz)
                    qy += w * (c[3] * nx + c[4] * ny + c[5] * nz)
                    qz += w * (c[6] * nx + c[7] * ny + c[8] * nz)
                }
                positions[v * 3] = ox; positions[v * 3 + 1] = oy; positions[v * 3 + 2] = oz
                if (v * 3 + 2 < normals.size) {
                    val nl = sqrt(qx * qx + qy * qy + qz * qz).let { if (it == 0.0) 1.0 else it }
                    normals[v * 3] = qx / nl; normals[v * 3 + 1] = qy / nl; normals[v * 3 + 2] = qz / nl
                }
            }
            mesh.copy(positions = positions, normals = normals)
        }
    }

    // MARK: - Rig constraints (ik, pin, springFollow)

    private fun cloneTransforms(nodes: Map<String, Scene3DNodeTransform>): LinkedHashMap<String, Scene3DNodeTransform> {
        val out = LinkedHashMap<String, Scene3DNodeTransform>()
        for ((k, v) in nodes) out[k] = v.deepCopy()
        return out
    }

    /** Rotates node [name] by world-space rotation [q] about its pivot, by rewriting its local Euler angles. */
    private fun rotateNodeWorld(
        scene: Scene3D,
        nodes: MutableMap<String, Scene3DNodeTransform>,
        worlds: Map<String, DoubleArray>,
        name: String,
        q: DoubleArray,
    ) {
        val node = scene.nodeMap[name] ?: return
        val t = nodes.getOrPut(name) { node.base.deepCopy() }
        val pw = node.parentName?.let { worlds[it] }
        val rp = if (pw != null) quatFromMat3(mat4RotationRows(pw)) else doubleArrayOf(0.0, 0.0, 0.0, 1.0)
        val ql = quatFromEuler(t.rotateX, t.rotateY, t.rotateZ)
        val next = quatNormalize(quatMul(quatMul(quatMul(quatConj(rp), q), rp), ql))
        val e = eulerFromQuat(next, Vec3(t.rotateX, t.rotateY, t.rotateZ))
        t.rotateX = e.x; t.rotateY = e.y; t.rotateZ = e.z
    }

    /** Two-bone analytic IK (spec/scene3d.md §6.3.1). */
    private fun solveTwoBoneIK(scene: Scene3D, nodes: MutableMap<String, Scene3DNodeTransform>, c: Scene3DRigConstraint.IK) {
        val upperName = c.upper
        val lowerName = c.lower
        val upper = scene.nodeMap[upperName]
        val lower = scene.nodeMap[lowerName]
        val target = scene.nodeMap[c.target]
        if (upper == null || lower == null || target == null) return
        var worlds = worldMatrices(scene, nodes)
        val a = nodeHead(upper, worlds[upperName]!!)
        val b = nodeHead(lower, worlds[lowerName]!!)
        val endNode = c.end?.let { scene.nodeMap[it] }
        val cEnd = if (endNode != null) nodeHead(endNode, worlds[endNode.name]!!) else nodeTail(scene, lower, worlds)
        val tgt = nodeHead(target, worlds[target.name]!!)
        val la = len(sub(b, a))
        val lb = len(sub(cEnd, b))
        if (la < 1e-6 || lb < 1e-6) return
        val toT = sub(tgt, a)
        val rawDist = len(toT)
        if (rawDist < 1e-6) return
        val dir = scale(toT, 1 / rawDist)
        val dist = max(abs(la - lb) + 1e-5, min(la + lb - 1e-5, rawDist))
        // The bend direction: toward the pole if any, else toward the current elbow/knee; degenerate falls back to the
        // current chain plane's normal crossed with the reach direction.
        val poleNode = c.pole?.let { scene.nodeMap[it] }
        var bend = if (poleNode != null) sub(nodeHead(poleNode, worlds[poleNode.name]!!), a) else sub(b, a)
        bend = sub(bend, scale(dir, dot(bend, dir)))
        if (len(bend) < 1e-6) {
            val planeN = cross(sub(b, a), sub(cEnd, b))
            bend = if (len(planeN) > 1e-6) cross(planeN, dir) else sub(b, a)
            bend = sub(bend, scale(dir, dot(bend, dir)))
            if (len(bend) < 1e-6) return
        }
        val perp = normalize(bend)
        val cosA = max(-1.0, min(1.0, (la * la + dist * dist - lb * lb) / (2 * la * dist)))
        val sinA = sqrt(max(0.0, 1 - cosA * cosA))
        val bTarget = add(a, add(scale(dir, la * cosA), scale(perp, la * sinA)))
        val cTarget = add(a, scale(dir, dist))
        val w = c.weight

        val q1 = quatScaleAngle(quatBetween(sub(b, a), sub(bTarget, a)), w)
        rotateNodeWorld(scene, nodes, worlds, upperName, q1)
        worlds = worldMatrices(scene, nodes)
        val b2 = nodeHead(lower, worlds[lowerName]!!)
        val c2 = if (endNode != null) nodeHead(endNode, worlds[endNode.name]!!) else nodeTail(scene, lower, worlds)
        val q2 = quatScaleAngle(quatBetween(sub(c2, b2), sub(cTarget, b2)), w)
        rotateNodeWorld(scene, nodes, worlds, lowerName, q2)
    }

    /** Holds a node's pivot at a world position (plus its own animated offset) while its parents move. */
    private fun solvePin(scene: Scene3D, nodes: MutableMap<String, Scene3DNodeTransform>, c: Scene3DRigConstraint.Pin) {
        val node = scene.nodeMap[c.node] ?: return
        val t = nodes.getOrPut(c.node) { node.base.deepCopy() }
        val worlds = worldMatrices(scene, nodes)
        val bind = bindMatrices(scene)
        val anchor = c.position ?: nodeHead(node, bind[c.node]!!)
        val own = Vec3(t.translateX - node.base.translateX, t.translateY - node.base.translateY, t.translateZ - node.base.translateZ)
        val desired = add(anchor, own)
        val current = nodeHead(node, worlds[c.node]!!)
        val axes = c.axes
        val goal = Vec3(
            if ('x' in axes) desired.x else current.x,
            if ('y' in axes) desired.y else current.y,
            if ('z' in axes) desired.z else current.z,
        )
        val parent = node.parentName
        val pInv = if (parent != null) mat4Invert(worlds[parent]!!) else mat4Identity()
        val local = sub(xformPoint(pInv, goal), node.pivot)
        val w = c.weight
        t.translateX += (local.x - t.translateX) * w
        t.translateY += (local.y - t.translateY) * w
        t.translateZ += (local.z - t.translateZ) * w
    }

    /** Local tip a `springFollow` tracks: `tip`, else the first child joint's head, else `length` (or 0.25) along `+Y`. */
    private fun springTipLocal(node: Scene3DNode, c: Scene3DRigConstraint.SpringFollow): Vec3 {
        c.tip?.let { return it }
        val childJoint = node.children.firstOrNull { it.type == Scene3DNodeType.Joint }
        if (childJoint != null) {
            return Vec3(
                childJoint.base.translateX + childJoint.pivot.x,
                childJoint.base.translateY + childJoint.pivot.y,
                childJoint.base.translateZ + childJoint.pivot.z,
            )
        }
        return Vec3(node.pivot.x, node.pivot.y + (if (node.length > 0) node.length else 0.25), node.pivot.z)
    }

    private fun solveSpringFollow(
        scene: Scene3D,
        nodes: MutableMap<String, Scene3DNodeTransform>,
        c: Scene3DRigConstraint.SpringFollow,
        index: Int,
        state: Scene3DRigState?,
        steps: Int,
    ): Boolean {
        val node = scene.nodeMap[c.node]
        if (node == null || state == null) return true
        val worlds = worldMatrices(scene, nodes)
        val world = worlds[c.node]!!
        val goal = xformPoint(world, springTipLocal(node, c))
        val sp = state.springs.getOrPut(index) { Scene3DSpringParticle(goal, Vec3(0.0, 0.0, 0.0)) }
        val k = c.stiffness
        val damping = c.damping
        val mass = max(1e-3, c.mass)
        for (s in 0 until steps) {
            val ax = (k * (goal.x - sp.p.x) - damping * sp.v.x) / mass
            val ay = (k * (goal.y - sp.p.y) - damping * sp.v.y) / mass
            val az = (k * (goal.z - sp.p.z) - damping * sp.v.z) / mass
            sp.v = Vec3(sp.v.x + ax * SPRING_STEP, sp.v.y + ay * SPRING_STEP, sp.v.z + az * SPRING_STEP)
            sp.p = Vec3(sp.p.x + sp.v.x * SPRING_STEP, sp.p.y + sp.v.y * SPRING_STEP, sp.p.z + sp.v.z * SPRING_STEP)
        }
        val settled = len(sp.v) < 1e-3 && len(sub(sp.p, goal)) < 1e-4
        val w = c.weight
        if (c.mode == "translate") {
            var off = sub(sp.p, goal)
            val maxD = c.maxDistance
            val ol = len(off)
            if (ol > maxD) off = scale(off, maxD / ol)
            off = scale(off, w)
            val t = nodes.getOrPut(c.node) { node.base.deepCopy() }
            val parent = node.parentName
            val local = if (parent != null) xformDir(mat4Invert(worlds[parent]!!), off) else off
            t.translateX += local.x; t.translateY += local.y; t.translateZ += local.z
        } else {
            val origin = nodeHead(node, world)
            var q = quatBetween(sub(goal, origin), sub(sp.p, origin))
            val maxA = c.maxAngle
            val ang = quatAngle(q)
            if (ang > maxA) q = quatScaleAngle(q, maxA / ang)
            rotateNodeWorld(scene, nodes, worlds, c.node, quatScaleAngle(q, w))
        }
        return settled
    }

    /**
     * Solves the scene's rig constraints (`ik`, `pin`, `springFollow`) in document order on a copy of [pose]. Run it
     * once per rendered frame, after layers, bindings and channel constraints. With [state] and [dt], springs advance
     * by whole fixed steps of [SPRING_STEP]; without [state] they rest on their goals.
     */
    fun solve(scene: Scene3D, pose: Scene3DEvaluatedPose, state: Scene3DRigState? = null, dt: Double = 0.0): Scene3DEvaluatedPose {
        if (scene.rigConstraints.isEmpty() || pose.rigSolved) return pose
        val nodes = cloneTransforms(pose.nodes)
        var steps = 0
        if (state != null) {
            state.accumulator += max(0.0, dt)
            steps = floor(state.accumulator / SPRING_STEP + 1e-9).toInt()
            state.accumulator -= steps * SPRING_STEP
            if (steps > SPRING_MAX_STEPS) {
                steps = SPRING_MAX_STEPS
                state.accumulator = 0.0
            }
        }
        var settled = true
        scene.rigConstraints.forEachIndexed { i, c ->
            when (c) {
                is Scene3DRigConstraint.IK -> solveTwoBoneIK(scene, nodes, c)
                is Scene3DRigConstraint.Pin -> solvePin(scene, nodes, c)
                is Scene3DRigConstraint.SpringFollow -> settled = solveSpringFollow(scene, nodes, c, i, state, steps) && settled
            }
        }
        if (state != null) state.settled = settled
        return pose.copy(nodes = nodes, rigSolved = true)
    }

    /** True when the scene has anything that deforms at render time (rig constraints or skins). */
    fun hasRig(scene: Scene3D): Boolean = scene.rigConstraints.isNotEmpty() || scene.nodeMap.values.any { it.skin != null }

    /** Changes whenever a skinned node's joints (or the node) move relative to bind; used to skip re-skinning. */
    fun skinKey(scene: Scene3D, node: Scene3DNode, pose: Scene3DEvaluatedPose): String {
        val worlds = worldMatrices(scene, pose.nodes)
        val mats = skinMatrices(scene, node, worlds)
        val key = StringBuilder()
        for (m in mats) {
            for (i in 0 until 16) {
                if (i % 4 == 3) continue
                key.append(Math.round(m[i] * 1e5)).append(',')
            }
        }
        return key.toString()
    }
}
