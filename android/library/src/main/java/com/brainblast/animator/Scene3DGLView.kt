package com.brainblast.animator

import android.content.Context
import android.graphics.PixelFormat
import android.opengl.GLES20
import android.opengl.GLES30
import android.opengl.GLSurfaceView
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.nio.IntBuffer
import java.nio.ShortBuffer
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.tan

/**
 * Hardware-accelerated OpenGL ES 2.0/3.0 GLSurfaceView renderer for `scene3d` documents.
 * Uses direct SurfaceFlinger compositing (bypassing TextureView's Skia copy & RenderThread stall),
 * a fast opaque/translucent shader, an aspect-matched offscreen transmission FBO, and a smooth
 * 5-band chromatic dispersion glass shader with zero per-frame heap allocations.
 */
internal class Scene3DGLSurfaceView(
    context: Context,
    private val scene: Scene3D,
    private val controller: Scene3DController,
) : GLSurfaceView(context) {

    @Volatile private var pendingPose: Scene3DEvaluatedPose = controller.currentPose
    private val glRenderer = GLSceneRenderer(scene, controller) { pendingPose }
    private val poseListener: (Scene3DEvaluatedPose) -> Unit = { pose ->
        pendingPose = pose
        requestRender()
    }

    init {
        setEGLContextClientVersion(3)
        setEGLConfigChooser(8, 8, 8, 8, 16, 0)
        holder.setFormat(PixelFormat.TRANSLUCENT)
        setZOrderOnTop(true)
        preserveEGLContextOnPause = true
        setRenderer(glRenderer)
        renderMode = if (controller.hasActiveAnimation()) RENDERMODE_CONTINUOUSLY else RENDERMODE_WHEN_DIRTY
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        controller.addPoseListener(poseListener)
        pendingPose = controller.currentPose
        renderMode = if (controller.hasActiveAnimation()) RENDERMODE_CONTINUOUSLY else RENDERMODE_WHEN_DIRTY
        requestRender()
    }

    override fun onDetachedFromWindow() {
        controller.removePoseListener(poseListener)
        queueEvent { glRenderer.dispose() }
        super.onDetachedFromWindow()
    }

    private class GLSubMesh(
        val posBuf: Int,
        val normBuf: Int,
        val uvBuf: Int,
        val idxBuf: Int,
        val count: Int,
        val indexType: Int,
        val materialSlot: Int,
    )

    private class PendingDraw(
        var node: Scene3DNode? = null,
        var sub: GLSubMesh? = null,
        val world: FloatArray = FloatArray(16),
        var distSq: Float = 0f,
    )

    private class GLSceneRenderer(
        private val scene: Scene3D,
        private val controller: Scene3DController,
        private val poseProvider: () -> Scene3DEvaluatedPose,
    ) : Renderer {

        private var viewWidth = 1
        private var viewHeight = 1
        private var transW = 256
        private var transH = 512

        // Fast opaque/translucent shader program
        private var fastProg = 0
        private var fAPos = -1; private var fANorm = -1
        private var fUModel = -1; private var fUNormalMat = -1; private var fUViewProj = -1
        private var fUColor = -1; private var fUEmissive = -1; private var fUOpacity = -1
        private var fUPremultiply = -1; private var fUAmbient = -1
        private var fULightDir0 = -1; private var fULightCol0 = -1

        // Full optical glass + 5-band smooth chromatic dispersion shader
        private var glassProg = 0
        private var gAPos = -1; private var gANorm = -1
        private var gUModel = -1; private var gUNormalMat = -1; private var gUViewProj = -1
        private var gUCamPos = -1; private var gUColor = -1
        private var gURoughness = -1; private var gUMetalness = -1; private var gUEmissive = -1
        private var gUOpacity = -1; private var gUClearcoat = -1; private var gUIridescence = -1
        private var gUTransmission = -1; private var gUIor = -1; private var gUThickness = -1
        private var gUDispersion = -1; private var gUAttenColor = -1; private var gUAttenDist = -1
        private var gUTransTex = -1; private var gUHasTransTex = -1; private var gUResolution = -1
        private var gUEnvMode = -1; private var gUPremultiply = -1
        private var gUAmbient = -1; private var gULightDir0 = -1; private var gULightCol0 = -1
        private var gULightDir1 = -1; private var gULightCol1 = -1

        private var transmissionFbo = 0
        private var transmissionTex = 0
        private var transmissionDepth = 0
        private val meshes = HashMap<String, List<GLSubMesh>>()
        private var hasUint32Indices = true

        // Pre-computed static light arrays
        private val ambientArr = floatArrayOf(0.35f, 0.35f, 0.35f)
        private val lightDir0Arr = floatArrayOf(0f, 0f, -1f)
        private val lightCol0Arr = floatArrayOf(0.8f, 0.8f, 0.8f)
        private val lightDir1Arr = floatArrayOf(0f, 0f, 1f)
        private val lightCol1Arr = floatArrayOf(0.4f, 0.4f, 0.45f)
        private val envIdx: Float = when (scene.environment) {
            "warmJewelry" -> 1f
            "dramaticDark" -> 2f
            "softPastel" -> 3f
            else -> 0f
        }

        // Pre-allocated scratch buffers (zero GC per frame)
        private val camArr = FloatArray(3)
        private val lookArr = FloatArray(3)
        private val upArr = floatArrayOf(0f, 1f, 0f)
        private val projMat = FloatArray(16)
        private val viewMat = FloatArray(16)
        private val viewProjMat = FloatArray(16)
        private val identMat = floatArrayOf(
            1f, 0f, 0f, 0f,
            0f, 1f, 0f, 0f,
            0f, 0f, 1f, 0f,
            0f, 0f, 0f, 1f,
        )
        private val scratchLocal = FloatArray(16)
        private val scratchNormalMat = FloatArray(9)
        private val drawPool = ArrayList<PendingDraw>(96)
        private var poolUsed = 0
        private val opaqueQueue = ArrayList<PendingDraw>(64)
        private val translucentQueue = ArrayList<PendingDraw>(32)
        private val glassQueue = ArrayList<PendingDraw>(8)
        private val depthDescComparator = Comparator<PendingDraw> { a, b -> b.distSq.compareTo(a.distSq) }

        override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
            val exts = GLES20.glGetString(GLES20.GL_EXTENSIONS) ?: ""
            val ver = GLES20.glGetString(GLES20.GL_VERSION) ?: ""
            hasUint32Indices = ver.contains("ES 3.") || exts.contains("GL_OES_element_index_uint")

            fastProg = linkProgram(VERT_SRC, FAST_FRAG_SRC)
            fAPos = GLES20.glGetAttribLocation(fastProg, "aPos")
            fANorm = GLES20.glGetAttribLocation(fastProg, "aNorm")
            fUModel = GLES20.glGetUniformLocation(fastProg, "uModel")
            fUNormalMat = GLES20.glGetUniformLocation(fastProg, "uNormalMat")
            fUViewProj = GLES20.glGetUniformLocation(fastProg, "uViewProj")
            fUColor = GLES20.glGetUniformLocation(fastProg, "uColor")
            fUEmissive = GLES20.glGetUniformLocation(fastProg, "uEmissive")
            fUOpacity = GLES20.glGetUniformLocation(fastProg, "uOpacity")
            fUPremultiply = GLES20.glGetUniformLocation(fastProg, "uPremultiply")
            fUAmbient = GLES20.glGetUniformLocation(fastProg, "uAmbient")
            fULightDir0 = GLES20.glGetUniformLocation(fastProg, "uLightDir0")
            fULightCol0 = GLES20.glGetUniformLocation(fastProg, "uLightCol0")

            glassProg = linkProgram(VERT_SRC, GLASS_FRAG_SRC)
            gAPos = GLES20.glGetAttribLocation(glassProg, "aPos")
            gANorm = GLES20.glGetAttribLocation(glassProg, "aNorm")
            gUModel = GLES20.glGetUniformLocation(glassProg, "uModel")
            gUNormalMat = GLES20.glGetUniformLocation(glassProg, "uNormalMat")
            gUViewProj = GLES20.glGetUniformLocation(glassProg, "uViewProj")
            gUCamPos = GLES20.glGetUniformLocation(glassProg, "uCamPos")
            gUColor = GLES20.glGetUniformLocation(glassProg, "uColor")
            gURoughness = GLES20.glGetUniformLocation(glassProg, "uRoughness")
            gUMetalness = GLES20.glGetUniformLocation(glassProg, "uMetalness")
            gUEmissive = GLES20.glGetUniformLocation(glassProg, "uEmissive")
            gUOpacity = GLES20.glGetUniformLocation(glassProg, "uOpacity")
            gUClearcoat = GLES20.glGetUniformLocation(glassProg, "uClearcoat")
            gUIridescence = GLES20.glGetUniformLocation(glassProg, "uIridescence")
            gUTransmission = GLES20.glGetUniformLocation(glassProg, "uTransmission")
            gUIor = GLES20.glGetUniformLocation(glassProg, "uIor")
            gUThickness = GLES20.glGetUniformLocation(glassProg, "uThickness")
            gUDispersion = GLES20.glGetUniformLocation(glassProg, "uDispersion")
            gUAttenColor = GLES20.glGetUniformLocation(glassProg, "uAttenuationColor")
            gUAttenDist = GLES20.glGetUniformLocation(glassProg, "uAttenuationDistance")
            gUTransTex = GLES20.glGetUniformLocation(glassProg, "uTransmissionTex")
            gUHasTransTex = GLES20.glGetUniformLocation(glassProg, "uHasTransmissionTex")
            gUResolution = GLES20.glGetUniformLocation(glassProg, "uResolution")
            gUEnvMode = GLES20.glGetUniformLocation(glassProg, "uEnvMode")
            gUPremultiply = GLES20.glGetUniformLocation(glassProg, "uPremultiply")
            gUAmbient = GLES20.glGetUniformLocation(glassProg, "uAmbient")
            gULightDir0 = GLES20.glGetUniformLocation(glassProg, "uLightDir0")
            gULightCol0 = GLES20.glGetUniformLocation(glassProg, "uLightCol0")
            gULightDir1 = GLES20.glGetUniformLocation(glassProg, "uLightDir1")
            gULightCol1 = GLES20.glGetUniformLocation(glassProg, "uLightCol1")

            precomputeLights()
            meshes.clear()
            buildMeshes(scene.nodes, controller.currentPose)
        }

        override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
            viewWidth = max(1, width)
            viewHeight = max(1, height)
            // Aspect-matched half-res transmission FBO (max 384px on short side) — silky optical bokeh without glGenerateMipmap stalls
            val scale = min(0.35f, 360f / max(min(viewWidth, viewHeight), 1).toFloat())
            transW = max(128, (viewWidth * scale).toInt())
            transH = max(128, (viewHeight * scale).toInt())
            setupTransmissionFbo(transW, transH)
        }

        override fun onDrawFrame(gl: GL10?) {
            render(poseProvider(), viewWidth, viewHeight)
        }

        private fun linkProgram(vSrc: String, fSrc: String): Int {
            val vs = GLES20.glCreateShader(GLES20.GL_VERTEX_SHADER).also {
                GLES20.glShaderSource(it, vSrc)
                GLES20.glCompileShader(it)
            }
            val fs = GLES20.glCreateShader(GLES20.GL_FRAGMENT_SHADER).also {
                GLES20.glShaderSource(it, fSrc)
                GLES20.glCompileShader(it)
            }
            val prog = GLES20.glCreateProgram()
            GLES20.glAttachShader(prog, vs)
            GLES20.glAttachShader(prog, fs)
            GLES20.glLinkProgram(prog)
            GLES20.glDeleteShader(vs)
            GLES20.glDeleteShader(fs)
            return prog
        }

        private fun precomputeLights() {
            var dirIdx = 0
            val rot = FloatArray(16)
            for (light in scene.lights) {
                val scale = (light.intensity / 1000.0).toFloat()
                val r = (light.color.getOrElse(0) { 1.0 } * scale).toFloat()
                val g = (light.color.getOrElse(1) { 1.0 } * scale).toFloat()
                val b = (light.color.getOrElse(2) { 1.0 } * scale).toFloat()
                if (light.type == "ambient") {
                    ambientArr[0] = r; ambientArr[1] = g; ambientArr[2] = b
                } else if (dirIdx == 0) {
                    writeMat4TRS(rot, 0f, 0f, 0f, light.rotation.x.toFloat(), light.rotation.y.toFloat(), light.rotation.z.toFloat(), 1f, 1f, 1f)
                    lightDir0Arr[0] = -rot[8]; lightDir0Arr[1] = -rot[9]; lightDir0Arr[2] = -rot[10]
                    lightCol0Arr[0] = r; lightCol0Arr[1] = g; lightCol0Arr[2] = b
                    dirIdx++
                } else if (dirIdx == 1) {
                    writeMat4TRS(rot, 0f, 0f, 0f, light.rotation.x.toFloat(), light.rotation.y.toFloat(), light.rotation.z.toFloat(), 1f, 1f, 1f)
                    lightDir1Arr[0] = -rot[8]; lightDir1Arr[1] = -rot[9]; lightDir1Arr[2] = -rot[10]
                    lightCol1Arr[0] = r; lightCol1Arr[1] = g; lightCol1Arr[2] = b
                    dirIdx++
                }
            }
        }

        private fun buildMeshes(nodes: List<Scene3DNode>, pose: Scene3DEvaluatedPose) {
            for (node in nodes) {
                if (node.type != Scene3DNodeType.Group && node.type != Scene3DNodeType.Sparkle) {
                    val dataList = when (node.type) {
                        Scene3DNodeType.Sphere -> {
                            val lon = if (node.radius < 0.05) 8 else min(node.segments, 24)
                            val lat = if (node.radius < 0.05) 6 else max(8, lon * 2 / 3)
                            listOf(Scene3DEvaluator.evaluateWaveSphereMesh(node.radius, node.radius, Scene3DWave(), lon, lat))
                        }
                        Scene3DNodeType.Torus -> {
                            listOf(Scene3DEvaluator.evaluateTorusMesh(node.radius, node.tubeRadius, min(node.segments, 64), min(node.tubeSegments, 6)))
                        }
                        Scene3DNodeType.Cylinder -> {
                            val hh = node.height * 0.5
                            val prof = listOf(Vec2(0.0, -hh), Vec2(node.radius, -hh), Vec2(node.radius, hh), Vec2(0.0, hh))
                            listOf(Scene3DEvaluator.evaluateMorphedLatheMesh(prof, segments = min(node.segments, 12)))
                        }
                        else -> Scene3DEvaluator.evaluateNodeMeshes(scene, pose, node.name)
                    }
                    if (dataList.isNotEmpty()) {
                        meshes[node.name] = dataList.filter { it.indices.isNotEmpty() }.map { uploadSubMesh(it) }
                    }
                }
                buildMeshes(node.children, pose)
            }
        }

        private fun uploadSubMesh(mesh: Scene3DMeshData): GLSubMesh {
            val bufs = IntArray(4)
            GLES20.glGenBuffers(4, bufs, 0)

            val posF = FloatArray(mesh.positions.size) { mesh.positions[it].toFloat() }
            val normF = FloatArray(mesh.normals.size) { mesh.normals[it].toFloat() }
            val uvF = FloatArray(mesh.uvs.size) { mesh.uvs[it].toFloat() }

            uploadFloatBuf(bufs[0], posF)
            uploadFloatBuf(bufs[1], normF)
            uploadFloatBuf(bufs[2], uvF)

            val maxIdx = mesh.indices.maxOrNull() ?: 0
            val useInt = maxIdx > 65535 && hasUint32Indices
            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, bufs[3])
            if (useInt) {
                val ib: IntBuffer = ByteBuffer.allocateDirect(mesh.indices.size * 4)
                    .order(ByteOrder.nativeOrder()).asIntBuffer()
                ib.put(mesh.indices)
                ib.position(0)
                GLES20.glBufferData(GLES20.GL_ELEMENT_ARRAY_BUFFER, mesh.indices.size * 4, ib, GLES20.GL_STATIC_DRAW)
            } else {
                val sb: ShortBuffer = ByteBuffer.allocateDirect(mesh.indices.size * 2)
                    .order(ByteOrder.nativeOrder()).asShortBuffer()
                for (v in mesh.indices) sb.put(v.toShort())
                sb.position(0)
                GLES20.glBufferData(GLES20.GL_ELEMENT_ARRAY_BUFFER, mesh.indices.size * 2, sb, GLES20.GL_STATIC_DRAW)
            }
            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, 0)

            return GLSubMesh(
                posBuf = bufs[0],
                normBuf = bufs[1],
                uvBuf = bufs[2],
                idxBuf = bufs[3],
                count = mesh.indices.size,
                indexType = if (useInt) GLES30.GL_UNSIGNED_INT else GLES20.GL_UNSIGNED_SHORT,
                materialSlot = mesh.materialSlot,
            )
        }

        private fun uploadFloatBuf(bufId: Int, data: FloatArray) {
            val fb: FloatBuffer = ByteBuffer.allocateDirect(data.size * 4)
                .order(ByteOrder.nativeOrder()).asFloatBuffer()
            fb.put(data)
            fb.position(0)
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, bufId)
            GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, data.size * 4, fb, GLES20.GL_STATIC_DRAW)
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, 0)
        }

        private fun setupTransmissionFbo(w: Int, h: Int) {
            if (transmissionTex != 0) GLES20.glDeleteTextures(1, intArrayOf(transmissionTex), 0)
            if (transmissionDepth != 0) GLES20.glDeleteRenderbuffers(1, intArrayOf(transmissionDepth), 0)
            if (transmissionFbo != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(transmissionFbo), 0)

            val fboArr = IntArray(1)
            val texArr = IntArray(1)
            val rbArr = IntArray(1)
            GLES20.glGenFramebuffers(1, fboArr, 0)
            GLES20.glGenTextures(1, texArr, 0)
            GLES20.glGenRenderbuffers(1, rbArr, 0)
            transmissionFbo = fboArr[0]
            transmissionTex = texArr[0]
            transmissionDepth = rbArr[0]

            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, transmissionTex)
            GLES20.glTexImage2D(
                GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA,
                w, h, 0,
                GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null,
            )
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)

            GLES20.glBindRenderbuffer(GLES20.GL_RENDERBUFFER, transmissionDepth)
            GLES20.glRenderbufferStorage(GLES20.GL_RENDERBUFFER, GLES20.GL_DEPTH_COMPONENT16, w, h)

            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, transmissionFbo)
            GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, transmissionTex, 0)
            GLES20.glFramebufferRenderbuffer(GLES20.GL_FRAMEBUFFER, GLES20.GL_DEPTH_ATTACHMENT, GLES20.GL_RENDERBUFFER, transmissionDepth)
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, 0)
        }

        private fun resolveNodeMaterial(node: Scene3DNode, slot: Int, pose: Scene3DEvaluatedPose): Scene3DMaterial? {
            val t = pose.nodes[node.name] ?: node.base
            val mats = if (!t.materials.isNullOrEmpty()) t.materials!! else node.materials
            if (mats.isEmpty()) return null
            val name = mats[min(slot, mats.lastIndex)]
            return pose.materials?.get(name) ?: scene.materials[name]
        }

        private fun borrowDraw(): PendingDraw {
            if (poolUsed >= drawPool.size) drawPool += PendingDraw()
            return drawPool[poolUsed++]
        }

        private fun render(pose: Scene3DEvaluatedPose, width: Int, height: Int) {
            if (fastProg == 0 || glassProg == 0 || width <= 0 || height <= 0) return

            val aspect = width.toFloat() / max(height, 1).toFloat()
            camArr[0] = pose.cameraPosition.x.toFloat()
            camArr[1] = pose.cameraPosition.y.toFloat()
            camArr[2] = pose.cameraPosition.z.toFloat()
            lookArr[0] = pose.cameraLookAt.x.toFloat()
            lookArr[1] = pose.cameraLookAt.y.toFloat()
            lookArr[2] = pose.cameraLookAt.z.toFloat()

            writeMat4Perspective(projMat, (pose.cameraFov * PI / 180.0).toFloat(), aspect, scene.camera.near.toFloat(), scene.camera.far.toFloat())
            writeMat4LookAt(viewMat, camArr, lookArr, upArr)
            writeMat4Mul(viewProjMat, projMat, viewMat)

            poolUsed = 0
            opaqueQueue.clear()
            translucentQueue.clear()
            glassQueue.clear()
            for (i in scene.nodes.indices) {
                collectNode(scene.nodes[i], identMat, pose)
            }

            val hasTransmissive = glassQueue.isNotEmpty() && transmissionFbo != 0 && transmissionTex != 0
            if (hasTransmissive) {
                // Pass 0: Render background into aspect-matched 1/3-res FBO (fast bilinear bokeh, zero glGenerateMipmap stall)
                GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
                GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, 0)
                GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, transmissionFbo)
                GLES20.glViewport(0, 0, transW, transH)
                GLES20.glClearColor(0f, 0f, 0f, 0f)
                GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
                GLES20.glEnable(GLES20.GL_DEPTH_TEST)
                GLES20.glDepthMask(true)
                GLES20.glDisable(GLES20.GL_BLEND)

                useFastProgram(premultiply = false)
                for (i in opaqueQueue.indices) drawFastSubMesh(opaqueQueue[i], pose)
                if (translucentQueue.isNotEmpty()) {
                    translucentQueue.sortWith(depthDescComparator)
                    GLES20.glEnable(GLES20.GL_BLEND)
                    GLES20.glBlendFunc(GLES20.GL_SRC_ALPHA, GLES20.GL_ONE_MINUS_SRC_ALPHA)
                    GLES20.glDepthMask(false)
                    for (i in translucentQueue.indices) drawFastSubMesh(translucentQueue[i], pose)
                    GLES20.glDepthMask(true)
                    GLES20.glDisable(GLES20.GL_BLEND)
                }
                GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
            }

            // Main Pass: Direct SurfaceFlinger transparent surface
            GLES20.glViewport(0, 0, width, height)
            GLES20.glClearColor(0f, 0f, 0f, 0f)
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
            GLES20.glEnable(GLES20.GL_DEPTH_TEST)
            GLES20.glDepthMask(true)
            GLES20.glDisable(GLES20.GL_BLEND)

            useFastProgram(premultiply = true)
            for (i in opaqueQueue.indices) drawFastSubMesh(opaqueQueue[i], pose)

            if (translucentQueue.isNotEmpty()) {
                translucentQueue.sortWith(depthDescComparator)
                GLES20.glEnable(GLES20.GL_BLEND)
                GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
                GLES20.glDepthMask(false)
                for (i in translucentQueue.indices) drawFastSubMesh(translucentQueue[i], pose)
                GLES20.glDepthMask(true)
                GLES20.glDisable(GLES20.GL_BLEND)
            }

            if (glassQueue.isNotEmpty()) {
                glassQueue.sortWith(depthDescComparator)
                GLES20.glUseProgram(glassProg)
                GLES20.glUniformMatrix4fv(gUViewProj, 1, false, viewProjMat, 0)
                GLES20.glUniform3fv(gUCamPos, 1, camArr, 0)
                GLES20.glUniform1f(gUEnvMode, envIdx)
                GLES20.glUniform2f(gUResolution, width.toFloat(), height.toFloat())
                GLES20.glUniform1f(gUHasTransTex, if (hasTransmissive) 1f else 0f)
                GLES20.glUniform1f(gUPremultiply, 1f)
                GLES20.glUniform3fv(gUAmbient, 1, ambientArr, 0)
                GLES20.glUniform3fv(gULightDir0, 1, lightDir0Arr, 0)
                GLES20.glUniform3fv(gULightCol0, 1, lightCol0Arr, 0)
                GLES20.glUniform3fv(gULightDir1, 1, lightDir1Arr, 0)
                GLES20.glUniform3fv(gULightCol1, 1, lightCol1Arr, 0)
                if (hasTransmissive) {
                    GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
                    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, transmissionTex)
                    GLES20.glUniform1i(gUTransTex, 1)
                }

                GLES20.glEnable(GLES20.GL_BLEND)
                GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
                GLES20.glDepthMask(true)
                GLES20.glEnable(GLES20.GL_CULL_FACE)
                GLES20.glCullFace(GLES20.GL_BACK)
                for (i in glassQueue.indices) drawGlassSubMesh(glassQueue[i], pose)
                GLES20.glDisable(GLES20.GL_CULL_FACE)
                GLES20.glDisable(GLES20.GL_BLEND)
            }
        }

        private fun useFastProgram(premultiply: Boolean) {
            GLES20.glUseProgram(fastProg)
            GLES20.glUniformMatrix4fv(fUViewProj, 1, false, viewProjMat, 0)
            GLES20.glUniform1f(fUPremultiply, if (premultiply) 1f else 0f)
            GLES20.glUniform3fv(fUAmbient, 1, ambientArr, 0)
            GLES20.glUniform3fv(fULightDir0, 1, lightDir0Arr, 0)
            GLES20.glUniform3fv(fULightCol0, 1, lightCol0Arr, 0)
        }

        private fun collectNode(node: Scene3DNode, parentMat: FloatArray, pose: Scene3DEvaluatedPose) {
            val t = pose.nodes[node.name] ?: node.base
            if (!t.visible) return
            writeMat4TRS(
                scratchLocal,
                t.translateX.toFloat(), t.translateY.toFloat(), t.translateZ.toFloat(),
                t.rotateX.toFloat(), t.rotateY.toFloat(), t.rotateZ.toFloat(),
                t.scaleX.toFloat(), t.scaleY.toFloat(), t.scaleZ.toFloat(),
            )
            val worldMat = if (node.children.isNotEmpty()) {
                FloatArray(16).also { writeMat4Mul(it, parentMat, scratchLocal) }
            } else {
                null
            }

            val subs = meshes[node.name]
            if (subs != null) {
                for (i in subs.indices) {
                    val sub = subs[i]
                    val draw = borrowDraw()
                    draw.node = node
                    draw.sub = sub
                    if (worldMat != null) {
                        System.arraycopy(worldMat, 0, draw.world, 0, 16)
                    } else {
                        writeMat4Mul(draw.world, parentMat, scratchLocal)
                    }
                    val dx = draw.world[12] - camArr[0]
                    val dy = draw.world[13] - camArr[1]
                    val dz = draw.world[14] - camArr[2]
                    draw.distSq = dx * dx + dy * dy + dz * dz

                    val mat = resolveNodeMaterial(node, sub.materialSlot, pose)
                    when {
                        (mat?.transmission ?: 0.0) > 0.001 -> glassQueue += draw
                        (mat?.opacity ?: 1.0) < 0.99 || (mat?.color?.getOrElse(3) { 1.0 } ?: 1.0) < 0.99 -> translucentQueue += draw
                        else -> opaqueQueue += draw
                    }
                }
            }
            if (worldMat != null) {
                for (i in node.children.indices) {
                    collectNode(node.children[i], worldMat, pose)
                }
            }
        }

        private fun drawFastSubMesh(item: PendingDraw, pose: Scene3DEvaluatedPose) {
            val node = item.node ?: return
            val sub = item.sub ?: return
            val mat = resolveNodeMaterial(node, sub.materialSlot, pose)
            val col = mat?.color
            val em = mat?.emissive
            val emInt = (mat?.emissiveIntensity ?: 0.0).toFloat()

            writeMat3NormalFromMat4(scratchNormalMat, item.world)
            GLES20.glUniformMatrix4fv(fUModel, 1, false, item.world, 0)
            GLES20.glUniformMatrix3fv(fUNormalMat, 1, false, scratchNormalMat, 0)
            GLES20.glUniform4f(
                fUColor,
                col?.getOrElse(0) { 0.95 }?.toFloat() ?: 0.95f,
                col?.getOrElse(1) { 0.93 }?.toFloat() ?: 0.93f,
                col?.getOrElse(2) { 0.88 }?.toFloat() ?: 0.88f,
                col?.getOrElse(3) { 1.0 }?.toFloat() ?: 1f,
            )
            GLES20.glUniform3f(
                fUEmissive,
                (em?.getOrElse(0) { 0.0 }?.toFloat() ?: 0f) * emInt,
                (em?.getOrElse(1) { 0.0 }?.toFloat() ?: 0f) * emInt,
                (em?.getOrElse(2) { 0.0 }?.toFloat() ?: 0f) * emInt,
            )
            GLES20.glUniform1f(fUOpacity, (mat?.opacity ?: 1.0).toFloat())

            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, sub.posBuf)
            GLES20.glEnableVertexAttribArray(fAPos)
            GLES20.glVertexAttribPointer(fAPos, 3, GLES20.GL_FLOAT, false, 0, 0)

            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, sub.normBuf)
            GLES20.glEnableVertexAttribArray(fANorm)
            GLES20.glVertexAttribPointer(fANorm, 3, GLES20.GL_FLOAT, false, 0, 0)

            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, sub.idxBuf)
            GLES20.glDrawElements(GLES20.GL_TRIANGLES, sub.count, sub.indexType, 0)
        }

        private fun drawGlassSubMesh(item: PendingDraw, pose: Scene3DEvaluatedPose) {
            val node = item.node ?: return
            val sub = item.sub ?: return
            val mat = resolveNodeMaterial(node, sub.materialSlot, pose)
            val col = mat?.color
            val em = mat?.emissive
            val emInt = (mat?.emissiveIntensity ?: 0.0).toFloat()
            val atten = mat?.attenuationColor

            writeMat3NormalFromMat4(scratchNormalMat, item.world)
            GLES20.glUniformMatrix4fv(gUModel, 1, false, item.world, 0)
            GLES20.glUniformMatrix3fv(gUNormalMat, 1, false, scratchNormalMat, 0)
            GLES20.glUniform4f(
                gUColor,
                col?.getOrElse(0) { 1.0 }?.toFloat() ?: 1f,
                col?.getOrElse(1) { 1.0 }?.toFloat() ?: 1f,
                col?.getOrElse(2) { 1.0 }?.toFloat() ?: 1f,
                col?.getOrElse(3) { 1.0 }?.toFloat() ?: 1f,
            )
            GLES20.glUniform1f(gURoughness, (mat?.roughness ?: 0.02).toFloat())
            GLES20.glUniform1f(gUMetalness, (mat?.metalness ?: 0.0).toFloat())
            GLES20.glUniform3f(
                gUEmissive,
                (em?.getOrElse(0) { 0.0 }?.toFloat() ?: 0f) * emInt,
                (em?.getOrElse(1) { 0.0 }?.toFloat() ?: 0f) * emInt,
                (em?.getOrElse(2) { 0.0 }?.toFloat() ?: 0f) * emInt,
            )
            GLES20.glUniform1f(gUOpacity, (mat?.opacity ?: 1.0).toFloat())
            GLES20.glUniform1f(gUClearcoat, (mat?.clearcoat ?: 0.0).toFloat())
            GLES20.glUniform1f(gUIridescence, (mat?.iridescence ?: 0.0).toFloat())
            GLES20.glUniform1f(gUTransmission, (mat?.transmission ?: 1.0).toFloat())
            GLES20.glUniform1f(gUIor, (mat?.ior ?: 1.5).toFloat())
            GLES20.glUniform1f(gUThickness, (mat?.thickness ?: 0.5).toFloat())
            GLES20.glUniform1f(gUDispersion, (mat?.dispersion ?: 0.0).toFloat())
            GLES20.glUniform3f(
                gUAttenColor,
                atten?.getOrElse(0) { 1.0 }?.toFloat() ?: 1f,
                atten?.getOrElse(1) { 1.0 }?.toFloat() ?: 1f,
                atten?.getOrElse(2) { 1.0 }?.toFloat() ?: 1f,
            )
            GLES20.glUniform1f(gUAttenDist, (mat?.attenuationDistance ?: 2.5).toFloat())

            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, sub.posBuf)
            GLES20.glEnableVertexAttribArray(gAPos)
            GLES20.glVertexAttribPointer(gAPos, 3, GLES20.GL_FLOAT, false, 0, 0)

            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, sub.normBuf)
            GLES20.glEnableVertexAttribArray(gANorm)
            GLES20.glVertexAttribPointer(gANorm, 3, GLES20.GL_FLOAT, false, 0, 0)

            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, sub.idxBuf)
            GLES20.glDrawElements(GLES20.GL_TRIANGLES, sub.count, sub.indexType, 0)
        }

        fun dispose() {
            for (list in meshes.values) {
                for (s in list) {
                    GLES20.glDeleteBuffers(4, intArrayOf(s.posBuf, s.normBuf, s.uvBuf, s.idxBuf), 0)
                }
            }
            meshes.clear()
            if (transmissionTex != 0) GLES20.glDeleteTextures(1, intArrayOf(transmissionTex), 0)
            if (transmissionDepth != 0) GLES20.glDeleteRenderbuffers(1, intArrayOf(transmissionDepth), 0)
            if (transmissionFbo != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(transmissionFbo), 0)
            if (fastProg != 0) GLES20.glDeleteProgram(fastProg)
            if (glassProg != 0) GLES20.glDeleteProgram(glassProg)
            transmissionTex = 0; transmissionDepth = 0; transmissionFbo = 0
            fastProg = 0; glassProg = 0
        }
    }

    companion object {
        private fun writeMat4Mul(out: FloatArray, a: FloatArray, b: FloatArray) {
            for (c in 0 until 4) {
                val c4 = c * 4
                val b0 = b[c4]; val b1 = b[c4 + 1]; val b2 = b[c4 + 2]; val b3 = b[c4 + 3]
                out[c4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3
                out[c4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3
                out[c4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3
                out[c4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3
            }
        }

        private fun writeMat4TRS(
            out: FloatArray,
            tx: Float, ty: Float, tz: Float,
            rx: Float, ry: Float, rz: Float,
            sx: Float, sy: Float, sz: Float,
        ) {
            val cx = cos(rx); val sxr = sin(rx)
            val cy = cos(ry); val syr = sin(ry)
            val cz = cos(rz); val szr = sin(rz)
            val r00 = cz * cy; val r01 = cz * syr * sxr - szr * cx; val r02 = cz * syr * cx + szr * sxr
            val r10 = szr * cy; val r11 = szr * syr * sxr + cz * cx; val r12 = szr * syr * cx - cz * sxr
            val r20 = -syr; val r21 = cy * sxr; val r22 = cy * cx
            out[0] = r00 * sx; out[1] = r10 * sx; out[2] = r20 * sx; out[3] = 0f
            out[4] = r01 * sy; out[5] = r11 * sy; out[6] = r21 * sy; out[7] = 0f
            out[8] = r02 * sz; out[9] = r12 * sz; out[10] = r22 * sz; out[11] = 0f
            out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1f
        }

        private fun writeMat4Perspective(out: FloatArray, fovRad: Float, aspect: Float, near: Float, far: Float) {
            val f = (1.0 / tan(fovRad * 0.5)).toFloat()
            val nf = 1f / (near - far)
            out.fill(0f)
            out[0] = f / aspect
            out[5] = f
            out[10] = (far + near) * nf
            out[11] = -1f
            out[14] = 2f * far * near * nf
        }

        private fun writeMat4LookAt(out: FloatArray, eye: FloatArray, target: FloatArray, up: FloatArray) {
            var zx = eye[0] - target[0]; var zy = eye[1] - target[1]; var zz = eye[2] - target[2]
            val zl = hypot(hypot(zx.toDouble(), zy.toDouble()), zz.toDouble()).toFloat().coerceAtLeast(1e-6f)
            zx /= zl; zy /= zl; zz /= zl
            var xx = up[1] * zz - up[2] * zy; var xy = up[2] * zx - up[0] * zz; var xz = up[0] * zy - up[1] * zx
            val xl = hypot(hypot(xx.toDouble(), xy.toDouble()), xz.toDouble()).toFloat().coerceAtLeast(1e-6f)
            xx /= xl; xy /= xl; xz /= xl
            val yx = zy * xz - zz * xy; val yy = zz * xx - zx * xz; val yz = zx * xy - zy * xx
            out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0f
            out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0f
            out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0f
            out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2])
            out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2])
            out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2])
            out[15] = 1f
        }

        private fun writeMat3NormalFromMat4(out: FloatArray, m: FloatArray) {
            val a00 = m[0]; val a01 = m[1]; val a02 = m[2]
            val a10 = m[4]; val a11 = m[5]; val a12 = m[6]
            val a20 = m[8]; val a21 = m[9]; val a22 = m[10]
            val b01 = a22 * a11 - a12 * a21
            val b11 = -a22 * a10 + a12 * a20
            val b21 = a21 * a10 - a11 * a20
            val det = a00 * b01 + a01 * b11 + a02 * b21
            if (abs(det) < 1e-8f) {
                out[0] = a00; out[1] = a01; out[2] = a02
                out[3] = a10; out[4] = a11; out[5] = a12
                out[6] = a20; out[7] = a21; out[8] = a22
                return
            }
            val inv = 1f / det
            out[0] = b01 * inv; out[1] = b11 * inv; out[2] = b21 * inv
            out[3] = (-a22 * a01 + a02 * a21) * inv
            out[4] = (a22 * a00 - a02 * a20) * inv
            out[5] = (-a21 * a00 + a01 * a20) * inv
            out[6] = (a12 * a01 - a02 * a11) * inv
            out[7] = (-a12 * a00 + a02 * a10) * inv
            out[8] = (a11 * a00 - a01 * a10) * inv
        }

        private const val VERT_SRC = """
attribute vec3 aPos;
attribute vec3 aNorm;
uniform mat4 uModel;
uniform mat3 uNormalMat;
uniform mat4 uViewProj;
varying vec3 vNorm;
varying vec3 vWorld;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorld = wp.xyz;
  vNorm = normalize(uNormalMat * aNorm);
  gl_Position = uViewProj * wp;
}
"""

        private const val FAST_FRAG_SRC = """
precision mediump float;
varying vec3 vNorm;
uniform vec4 uColor;
uniform vec3 uEmissive;
uniform float uOpacity;
uniform float uPremultiply;
uniform vec3 uAmbient;
uniform vec3 uLightDir0;
uniform vec3 uLightCol0;
void main() {
  vec3 N = normalize(vNorm);
  float ndl = max(dot(N, normalize(-uLightDir0)), 0.0);
  vec3 lit = uColor.rgb * (uAmbient + uLightCol0 * (0.35 + 0.65 * ndl)) + uEmissive;
  vec3 soft = clamp(lit / (vec3(1.0) + max(lit - vec3(0.84), vec3(0.0)) * 0.65), 0.0, 1.0);
  float a = clamp(uColor.a * uOpacity, 0.0, 1.0);
  gl_FragColor = uPremultiply > 0.5 ? vec4(soft * a, a) : vec4(soft, a);
}
"""

        // Aspect-matched smooth 5-band chromatic dispersion glass shader (zero glGenerateMipmap stall, silky bokeh)
        private const val GLASS_FRAG_SRC = """
precision highp float;
varying vec3 vNorm;
varying vec3 vWorld;
uniform vec4 uColor;
uniform float uRoughness;
uniform float uMetalness;
uniform vec3 uEmissive;
uniform float uOpacity;
uniform float uClearcoat;
uniform float uIridescence;
uniform float uTransmission;
uniform float uIor;
uniform float uThickness;
uniform float uDispersion;
uniform vec3 uAttenuationColor;
uniform float uAttenuationDistance;
uniform sampler2D uTransmissionTex;
uniform float uHasTransmissionTex;
uniform vec2 uResolution;
uniform mat4 uViewProj;
uniform float uEnvMode;
uniform float uPremultiply;
uniform vec3 uCamPos;
uniform vec3 uAmbient;
uniform vec3 uLightDir0;
uniform vec3 uLightCol0;
uniform vec3 uLightDir1;
uniform vec3 uLightCol1;

const float PI = 3.14159265;

float D_GGX(float ndh, float a) {
  float a2 = a * a;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 0.0001);
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  float x = clamp(1.0 - cosTheta, 0.0, 1.0);
  float x2 = x * x;
  return F0 + (1.0 - F0) * (x2 * x2 * x);
}

vec3 sampleStudioEnv(vec3 R, float rough) {
  float y = clamp(R.y, -1.0, 1.0);
  vec3 skyLo = vec3(0.05, 0.06, 0.09);
  vec3 skyHi = vec3(0.18, 0.21, 0.28);
  vec3 floorLo = vec3(0.03, 0.035, 0.05);
  vec3 floorHi = vec3(0.09, 0.10, 0.14);
  vec3 keyTint = vec3(1.45, 1.48, 1.55);
  vec3 rimTint = vec3(1.15, 1.28, 1.48);

  if (uEnvMode < 0.5) {
    skyLo = vec3(0.70, 0.71, 0.74); skyHi = vec3(1.06, 1.05, 1.03);
    floorLo = vec3(0.46, 0.43, 0.39); floorHi = vec3(0.68, 0.64, 0.59);
    keyTint = vec3(1.0, 0.98, 0.93); rimTint = vec3(0.88, 0.93, 1.0);
  } else if (uEnvMode < 1.5) {
    skyLo = vec3(0.76, 0.70, 0.60); skyHi = vec3(1.12, 1.05, 0.92);
    floorLo = vec3(0.48, 0.38, 0.26); floorHi = vec3(0.76, 0.64, 0.46);
    keyTint = vec3(1.08, 0.96, 0.80); rimTint = vec3(1.0, 0.90, 0.74);
  } else if (uEnvMode >= 2.5) {
    skyLo = vec3(0.82, 0.80, 0.92); skyHi = vec3(1.06, 1.02, 1.08);
    floorLo = vec3(0.66, 0.60, 0.68); floorHi = vec3(0.88, 0.80, 0.84);
    keyTint = vec3(1.05, 0.96, 0.98); rimTint = vec3(0.84, 0.92, 1.08);
  }

  vec3 sky = mix(skyLo, skyHi, smoothstep(-0.12, 0.70, y));
  vec3 floorBounce = mix(floorLo, floorHi, smoothstep(-1.0, -0.05, y));
  vec3 env = mix(floorBounce, sky, smoothstep(-0.18, 0.16, y));

  float sharpness = mix(32.0, 2.5, rough);
  float frontSoftbox = pow(max(dot(R, vec3(-0.2206, 0.3409, 0.9136)), 0.0), mix(10.0, 1.8, rough));
  float keyCard = pow(max(dot(R, vec3(-0.4802, 0.6203, 0.6203)), 0.0), sharpness);
  float topStrip = pow(max(dot(R, vec3(0.1801, 0.8806, 0.4403)), 0.0), sharpness * 0.8);
  float rimCard = pow(max(dot(R, vec3(0.7615, 0.2405, -0.6012)), 0.0), sharpness * 0.65);

  float cardGain = mix(1.15, 0.24, rough);
  env += keyTint * (frontSoftbox * mix(0.46, 0.14, rough) + keyCard * cardGain);
  env += vec3(0.96, 0.98, 1.0) * topStrip * (cardGain * 0.72);
  env += rimTint * rimCard * (cardGain * 0.68);
  return env;
}

vec3 evalDirSpec(vec3 N, vec3 V, vec3 L, vec3 lightCol, vec3 F0, float r, float coat) {
  float ndl = max(dot(N, L), 0.0);
  if (ndl <= 0.0001) return vec3(0.0);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float vdh = max(dot(V, H), 0.0);
  float ndv = max(dot(N, V), 0.001);
  float a = max(0.055, r * r);
  float vis = 0.25 / max(ndv * max(ndl, 0.05) + 0.12, 0.12);
  vec3 spec = min(D_GGX(ndh, a) * fresnelSchlick(vdh, F0) * vis, vec3(3.4)) * ndl;
  if (coat > 0.01) {
    spec += min(D_GGX(ndh, 0.045) * fresnelSchlick(vdh, vec3(0.04)) * vis, vec3(2.5)) * ndl * coat;
  }
  return spec * lightCol;
}

vec2 refractedUv(vec3 V, vec3 N, vec3 worldPos, float ior, float thick) {
  vec3 refr = refract(-V, N, 1.0 / max(ior, 1.001));
  if (dot(refr, refr) < 0.0001) refr = reflect(-V, N);
  vec4 clipExit = uViewProj * vec4(worldPos + refr * thick, 1.0);
  return clamp((clipExit.xy / max(abs(clipExit.w), 0.001)) * 0.5 + 0.5, vec2(0.004), vec2(0.996));
}

// Smooth 3-tap tangent-blurred sample on 1/3-res bilinear FBO (silky optical bokeh, zero pixel blocks)
vec4 sampleBand(vec2 uv, vec2 blurStep, vec3 darkGlass) {
  vec4 c = texture2D(uTransmissionTex, uv);
  vec4 a = texture2D(uTransmissionTex, clamp(uv + blurStep, vec2(0.004), vec2(0.996)));
  vec4 b = texture2D(uTransmissionTex, clamp(uv - blurStep, vec2(0.004), vec2(0.996)));
  vec4 bg = c * 0.42 + (a + b) * 0.29;
  float cov = clamp(bg.a * 2.15, 0.0, 1.0);
  vec3 col = mix(darkGlass, bg.rgb * 2.45, cov);
  return vec4(col, cov);
}

void main() {
  vec4 base = uColor;
  vec3 N = normalize(gl_FrontFacing ? vNorm : -vNorm);
  vec3 V = normalize(uCamPos - vWorld);
  float r = clamp(uRoughness, 0.02, 1.0);
  float coat = clamp(uClearcoat, 0.0, 1.0);
  float irid = clamp(uIridescence, 0.0, 1.0);
  float trans = clamp(uTransmission, 0.0, 1.0);
  float ior = clamp(uIor, 1.0, 2.5);
  float ndv = max(dot(N, V), 0.0);

  float dielF0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  vec3 F0 = vec3(dielF0);
  vec3 iridCol = vec3(0.0);
  if (irid > 0.01) {
    float phase = (1.0 - ndv) * 6.2 + (vWorld.x * 1.4 + vWorld.y * 1.1);
    iridCol = 0.55 + 0.45 * cos(phase + vec3(0.0, 2.094, 4.188));
    F0 = mix(F0, iridCol, irid * 0.45);
  }
  vec3 Fenv = fresnelSchlick(ndv, F0);
  vec3 lit = vec3(0.0);

  float refractedCoverage = 0.0;
  float unbentCoverage = 0.0;
  float thick = max(uThickness, 0.05);
  vec3 refrMid = refract(-V, N, 1.0 / max(ior, 1.001));
  if (dot(refrMid, refrMid) < 0.0001) refrMid = reflect(-V, N);
  vec3 darkGlass = mix(vec3(0.036, 0.044, 0.056), sampleStudioEnv(refrMid, r) * 0.22, 0.45);

  vec3 transmitted = darkGlass;
  if (uHasTransmissionTex > 0.5) {
    vec2 screenUv = clamp(gl_FragCoord.xy / max(uResolution, vec2(1.0)), vec2(0.004), vec2(0.996));
    unbentCoverage = texture2D(uTransmissionTex, screenUv).a;
    float halfSpread = min((ior - 1.0) * 0.025 * max(uDispersion, 0.0), (ior - 1.0) * 0.85);
    if (halfSpread > 0.001) {
      vec2 uvStart = refractedUv(V, N, vWorld, max(1.001, ior - halfSpread), thick);
      vec2 uvEnd = refractedUv(V, N, vWorld, ior + halfSpread, thick);
      vec2 bandStep = (uvEnd - uvStart) * 0.25;
      float sLen = length(bandStep);
      vec2 blurStep = (sLen > 0.032 ? bandStep * (0.032 / sLen) : bandStep) * 0.55;
      vec4 s0 = sampleBand(uvStart, blurStep, darkGlass);
      vec4 s1 = sampleBand(mix(uvStart, uvEnd, 0.25), blurStep, darkGlass);
      vec4 s2 = sampleBand(mix(uvStart, uvEnd, 0.50), blurStep, darkGlass);
      vec4 s3 = sampleBand(mix(uvStart, uvEnd, 0.75), blurStep, darkGlass);
      vec4 s4 = sampleBand(uvEnd, blurStep, darkGlass);
      transmitted = vec3(
        s0.r * 0.56 + s1.r * 0.44,
        s1.g * 0.26 + s2.g * 0.48 + s3.g * 0.26,
        s3.b * 0.44 + s4.b * 0.56
      );
      refractedCoverage = max(max(s0.a, s1.a), max(s2.a, max(s3.a, s4.a)));
    } else {
      vec4 s = sampleBand(refractedUv(V, N, vWorld, ior, thick), vec2(0.002), darkGlass);
      transmitted = s.rgb;
      refractedCoverage = s.a;
    }
  }
  vec3 atten = pow(max(uAttenuationColor, vec3(0.01)), vec3(thick / max(uAttenuationDistance, 0.01)));
  lit += transmitted * atten * base.rgb * (vec3(1.0) - Fenv) * trans;

  vec3 R = reflect(-V, N);
  vec3 envSpec = sampleStudioEnv(R, r);
  lit += envSpec * Fenv * mix(1.25, 0.18, r * r);
  if (coat > 0.01) {
    float oneMinusNdv = 1.0 - ndv;
    float o2 = oneMinusNdv * oneMinusNdv;
    float coatF = 0.04 + 0.96 * (o2 * o2 * oneMinusNdv);
    lit += sampleStudioEnv(R, 0.04) * coatF * coat * 1.15;
  }
  if (irid > 0.01) {
    lit += iridCol * pow(1.0 - ndv, 2.2) * irid * 0.35;
  }

  lit += evalDirSpec(N, V, normalize(-uLightDir0), uLightCol0, F0, r, coat);
  lit += evalDirSpec(N, V, normalize(-uLightDir1), uLightCol1, F0, r, coat);

  float rim = pow(1.0 - ndv, 2.8);
  float edgeHighlight = pow(1.0 - ndv, 4.5);
  lit += vec3(0.86, 0.91, 0.98) * (rim * 0.22 + edgeHighlight * 0.68) * (0.4 + 0.6 * coat) + uEmissive;

  float glassBodyAlpha = clamp(mix(0.76, 0.98, clamp(Fenv.r * 2.2 + rim * 0.82, 0.0, 1.0)) * uOpacity, 0.2, 1.0);
  float replaceUnbent = smoothstep(0.02, 0.12, unbentCoverage);
  float refractedBoost = clamp(refractedCoverage * 1.15, 0.0, 1.0);
  float outAlpha = clamp(mix(base.a * uOpacity, max(max(glassBodyAlpha, refractedBoost), replaceUnbent), trans), 0.2, 1.0);

  vec3 soft = clamp(lit / (vec3(1.0) + max(lit - vec3(0.84), vec3(0.0)) * 0.65), 0.0, 1.0);
  gl_FragColor = uPremultiply > 0.5 ? vec4(soft * outAlpha, outAlpha) : vec4(soft, outAlpha);
}
"""
    }
}
