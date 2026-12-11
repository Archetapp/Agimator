package com.brainblast.animator

import android.content.Context
import android.graphics.PixelFormat
import android.opengl.GLES20
import android.opengl.GLES30
import android.opengl.GLSurfaceView
import android.util.Log
import android.view.Choreographer
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.nio.IntBuffer
import java.nio.ShortBuffer
import java.util.concurrent.atomic.AtomicBoolean
import javax.microedition.khronos.egl.EGL10
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.egl.EGLDisplay
import javax.microedition.khronos.opengles.GL10
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sign
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/**
 * Hardware-accelerated OpenGL ES 2.0/3.0 GLSurfaceView renderer for `scene3d` documents.
 * Uses direct SurfaceFlinger compositing (bypassing TextureView's Skia copy & RenderThread stall),
 * the canonical Scene3D shader shared verbatim with the web renderer ([Scene3DShaders]), and an
 * aspect-matched offscreen transmission FBO, with zero per-frame heap allocations.
 */
internal class Scene3DGLSurfaceView(
    context: Context,
    private val controller: Scene3DController,
) : GLSurfaceView(context) {

    @Volatile private var pendingPose: Scene3DEvaluatedPose = controller.currentPose
    @Volatile private var lastSceneRef: Scene3D = controller.scene
    private var softwareRenderer = false
    private val coatTiming = CoatFrameTiming() // GL thread
    private var timedScene: Scene3D? = null // GL thread
    private var coatScale = 1f // UI thread
    private var thermalRenderScale = 1f
    private val glRenderer = GLSceneRenderer({ controller.scene }, { pendingPose }) { software ->
        post {
            softwareRenderer = software
            applyRenderScale()
        }
    }
    /** True while a Choreographer callback is queued to draw the next fur frame (see [keepFurMoving]). */
    private val furFrameQueued = AtomicBoolean(false)
    @Volatile private var attached = false
    private val furFrameCallback = Choreographer.FrameCallback {
        furFrameQueued.set(false)
        if (attached) {
            pacer.onPose()
            requestRender()
        }
    }
    private val pacer = Scene3DFramePacer(context) { level ->
        // GL thread. Level 1+: smaller glass backdrop; level 2: 75% render resolution.
        glRenderer.setReducedBackdrop(level >= 1)
        post {
            thermalRenderScale = if (level >= 2) ADPF_RENDER_SCALE else 1f
            applyRenderScale()
        }
    }
    private val poseListener: (Scene3DEvaluatedPose) -> Unit = { pose ->
        pacer.onPose()
        pendingPose = pose
        requestRender()
    }

    /** Paces and measures each frame around the shared renderer (the golden test drives [GLSceneRenderer] bare). */
    private val pacedRenderer = object : Renderer {
        override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
            coatTiming.resetWindow()
            pacer.onSurfaceLost()
            glRenderer.onSurfaceCreated(gl, config)
        }

        override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
            coatTiming.resetWindow()
            pacer.onSurfaceLost()
            glRenderer.onSurfaceChanged(gl, width, height)
        }

        override fun onDrawFrame(gl: GL10?) {
            glRenderer.frameProfiler = controller.frameProfiler
            val scene = controller.scene
            if (timedScene !== scene) {
                timedScene = scene
                coatTiming.reset()
            }
            pacer.beginFrame()
            glRenderer.onDrawFrame(gl)
            pacer.endFrame()
            if (glRenderer.furAnimating && !glRenderer.reduceMotion) {
                val previousScale = coatTiming.scale
                coatTiming.frame(System.nanoTime())
                val scale = coatTiming.scale
                if (scale != previousScale) post {
                    if (lastSceneRef === scene) {
                        coatScale = scale
                        applyRenderScale()
                    }
                }
            } else {
                coatTiming.resetWindow()
            }
            // A spring still moving toward rest: ask the controller for more frames (it sleeps once they settle).
            if (glRenderer.rigUnsettled) post(requestRigFrames)
            keepFurMoving()
        }
    }
    private val requestRigFrames = Runnable { controller.requestRigFrames() }

    /**
     * GL thread, after each frame. Fur swings on after the pose that moved it stops, and wind never stops (spec/scene3d.md
     * §4.1, Fur motion): while the renderer reports moving fur, the next VSYNC requests another frame of the current
     * pose (pose updates coalesce with it), until the fur settles. Reduce Motion leaves the fur hanging, so no loop.
     */
    private fun keepFurMoving() {
        if (!attached || glRenderer.reduceMotion || !glRenderer.furAnimating) return
        if (!furFrameQueued.compareAndSet(false, true)) return
        post { if (attached) Choreographer.getInstance().postFrameCallback(furFrameCallback) else furFrameQueued.set(false) }
    }

    init {
        glRenderer.minimumFurShells = 8
        glRenderer.setSpringsEnabled(!controller.reduceMotion)
        setEGLContextClientVersion(3)
        // 4x MSAA to match iOS (`antialiasingMode = .multisampling4X`); falls back to no MSAA if unavailable.
        setEGLConfigChooser(MultisampleConfigChooser())
        holder.setFormat(PixelFormat.TRANSLUCENT)
        setZOrderOnTop(true)
        preserveEGLContextOnPause = true
        setRenderer(pacedRenderer)
        // Drive renders 1:1 with Choreographer VSYNC pose updates via requestRender() to avoid GL busy-loop contention
        renderMode = RENDERMODE_WHEN_DIRTY
    }

    fun syncScene(nextScene: Scene3D) {
        if (nextScene !== lastSceneRef) {
            coatScale = 1f
            lastSceneRef = nextScene
            applyRenderScale()
            pendingPose = controller.currentPose
            requestRender()
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        applyRenderScale()
    }

    private fun applyRenderScale() {
        if (width <= 0 || height <= 0) return
        // Software rasterizers pay for every covered pixel on every fur layer.
        val deviceScale = if (softwareRenderer) {
            val shortSide = if (lastSceneRef.materials.values.any { it.fur > 0 }) 384f else 640f
            min(1f, shortSide / min(width, height))
        } else 1f
        val scale = min(thermalRenderScale, deviceScale) * coatScale
        if (scale >= 1f) {
            holder.setSizeFromLayout()
        } else {
            holder.setFixedSize(max(1, (width * scale).toInt()), max(1, (height * scale).toInt()))
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        attached = true
        glRenderer.reduceMotion = AnimatorPlayer.systemReduceMotion(context)
        pacer.attach(display?.refreshRate ?: 60f)
        controller.addPoseListener(poseListener)
        controller.rigUnsettledProbe = { glRenderer.rigUnsettled }
        pendingPose = controller.currentPose
        requestRender()
    }

    override fun onDetachedFromWindow() {
        attached = false
        Choreographer.getInstance().removeFrameCallback(furFrameCallback)
        furFrameQueued.set(false)
        controller.removePoseListener(poseListener)
        if (controller.rigUnsettledProbe != null) controller.rigUnsettledProbe = null
        pacer.detach()
        queueEvent {
            glRenderer.dispose()
            pacer.release()
        }
        super.onDetachedFromWindow()
    }

    private class GLSubMesh(
        val posBuf: Int,
        val normBuf: Int,
        val uvBuf: Int,
        val tanBuf: Int,
        val idxBuf: Int,
        val vertCount: Int,
        val count: Int,
        val indexType: Int,
        val materialSlot: Int,
        /** CPU copies of the vertex data, kept for baking a fur groom and growing outline strands on first need. */
        var src: FurSource? = null,
        /** The seam groups its tangents weld ([scene3dTangentWeld]), kept for re-skinning without re-welding. */
        val weld: List<IntArray>? = null,
    ) {
        /** The fur groom (§4.1, Fur groom) for this mesh, baked on its first fur draw; null when it gets none. */
        var groom: GLFurGroom? = null
        /** Outline strands (§4.1, Fur strands) for this mesh, grown on its first fur draw ([strandsKey] they were grown for). */
        var strands: GLFurStrands? = null
        var strandsKey: String? = null
    }

    private class FurSource(
        val positions: FloatArray,
        val normals: FloatArray,
        val uvs: FloatArray,
        val tangents: FloatArray,
        val indices: IntArray,
    )

    /** A mesh's baked fur groom: the per-vertex aGroom data and buffer, and the seam width and comb it was baked for. */
    private class GLFurGroom(val seam: Double, val comb: Double, var data: FloatArray, val buf: Int)

    /**
     * A mesh's outline strands: their ribbon geometry plus its aStrand and aGroom buffers, and the grown strands, kept so
     * a skinned surface can move their roots ([updateScene3DFurStrandSurface]).
     */
    private class GLFurStrands(val mesh: GLSubMesh, val strandBuf: Int, val groomBuf: Int, val data: Scene3DFurStrands)

    /**
     * The scene's starting pose with its node world matrices and colliders, for baking fur grooms (§4.1, Fur groom) and
     * rooting skinned nodes' outline strands.
     */
    private class FurRest(val pose: Scene3DEvaluatedPose, val worlds: Map<String, DoubleArray>, val colliders: List<Scene3DFurCollider>)

    private class PendingDraw(
        var node: Scene3DNode? = null,
        var sub: GLSubMesh? = null,
        val world: FloatArray = FloatArray(16),
        var distSq: Float = 0f,
    )

    /**
     * The GL renderer behind the view. Also driven directly on an offscreen EGL pbuffer by the Scene3D golden
     * instrumentation test (androidTest `Scene3DGoldenRenderTest`), so it only reads the scene and pose it is given.
     */
    internal class GLSceneRenderer(
        private val sceneProvider: () -> Scene3D,
        private val poseProvider: () -> Scene3DEvaluatedPose,
        /** Clock (seconds) the fur motion steps by (spec/scene3d.md §4.1, Fur motion); tools may pass a fixed one. */
        private val furClock: () -> Double = { System.nanoTime() * 1e-9 },
        private val onRendererReady: (software: Boolean) -> Unit,
    ) : Renderer {
        var minimumFurShells = SCENE3D_FUR_MIN_SHELLS
        var frameProfiler: Scene3DFrameProfiler? = null

        /** Fur only hangs under gravity: no wind and no swing from motion (the system's Reduce Motion setting). */
        @Volatile var reduceMotion = false

        /** Whether fur is still moving (a swing settling or a wind blowing): hosts keep drawing frames while true. */
        @Volatile var furAnimating = false
            private set

        private var viewWidth = 1
        private var viewHeight = 1
        private var transW = 256
        private var transH = 512

        // Canonical program (Scene3DShaders, shared verbatim with the web renderer) for every lit draw:
        // opaque, translucent and transmissive glass.
        private var litProg = 0
        private var aPos = -1; private var aNorm = -1; private var aUv = -1; private var aTangent = -1
        private var uModel = -1; private var uNormalMat = -1; private var uViewProj = -1
        private var uDeformMode = -1; private var uWave0 = -1; private var uWave1 = -1
        private var uConform = -1; private var uConform2 = -1
        private var uCamPos = -1; private var uColor = -1
        private var uHasTex = -1; private var uTexTint = -1; private var uUnlit = -1; private var uDebugMode = -1
        private var uRoughness = -1; private var uMetalness = -1; private var uEmissive = -1
        private var uOpacity = -1; private var uClearcoat = -1; private var uIridescence = -1
        private var uSheen = -1; private var uSheenColor = -1; private var uSheenRoughness = -1
        private var uAnisotropy = -1; private var uAnisotropyRotation = -1
        private var uFur = -1; private var uFurLook = -1; private var uFurStrand = -1
        private var uFurBend = -1; private var uFurSwirl = -1; private var uFurWind = -1
        private var aStrand = -1; private var aGroom = -1
        /** While drawing outline strands: uFurStrand (amount, radians per pixel, node world scale, 0); null otherwise. */
        private var furStrand: FloatArray? = null
        private val furStrandScratch = FloatArray(4)
        private val furStrandOff = floatArrayOf(0f, 0f, 1f, 0f)
        /** Node world matrices and colliders in the scene's starting pose, for baking fur grooms; built on first need. */
        private var furRest: FurRest? = null
        /** Motion uniforms of the furry node being drawn (shells and outline strands). */
        private var furMotion: Scene3DFurMotionUniforms? = null
        /** Per-node fur springs (Scene3DFur.kt). */
        private val furDynamics = Scene3DFurDynamics()
        private val furSeen = HashSet<String>()
        private val zero4 = FloatArray(4)
        private val furQueue = ArrayList<PendingDraw>(8)
        private var uTransmission = -1; private var uIor = -1; private var uThickness = -1
        private var uDispersion = -1; private var uAttenColor = -1; private var uAttenDist = -1
        private var uTransTex = -1; private var uHasTransTex = -1; private var uResolution = -1
        private var uEnvMode = -1; private var uOutputMode = -1
        private var uToneMap = -1; private var uDither = -1
        private var uAmbient = -1; private var uLightDir = -1; private var uLightCol = -1

        private var transmissionFbo = 0
        private var transmissionTex = 0
        private var transmissionDepth = 0
        private val meshes = HashMap<String, List<GLSubMesh>>()
        private val skinSources = HashMap<String, List<Scene3DMeshData>>()
        private val lastDynamicKeys = HashMap<String, String>()
        private val baseExtrudeCache = HashMap<String, Pair<String, List<Scene3DMeshData>>>()
        private var scratchPosF = FloatArray(0)
        private var scratchNormF = FloatArray(0)
        private var scratchDirectBuf: FloatBuffer = ByteBuffer.allocateDirect(4096).order(ByteOrder.nativeOrder()).asFloatBuffer()
        private var builtSceneRef: Scene3D? = null
        private var hasUint32Indices = true
        private var hasNpotMipmaps = false
        private var isSoftwareRenderer = false
        /** Backdrop target is RGBA16F when float color buffers render, else SRGB8_ALPHA8 (same as the web renderer). */
        private var hasHalfFloatTarget = false
        private var reducedBackdrop = false

        /** Spring particles and fixed-step clock of the scene's rig (spec/scene3d.md §6.3.1); GL thread only. */
        private val rig = Scene3DRigState()
        @Volatile private var springsEnabled = true
        @Volatile private var rigResetPending = false
        /** True while a `springFollow` is still moving toward rest, so the host should keep drawing frames. */
        @Volatile var rigUnsettled = false
            private set
        /**
         * Clock (seconds) that advances `springFollow` secondary motion; null uses the monotonic wall clock.
         * Set a fixed value to hold springs still, or a scripted clock for deterministic captures.
         */
        @Volatile var rigTimeSec: Double? = null

        // Pre-computed static light arrays
        private var lights = scene3dLightUniforms(emptyList())
        private var envIdx: Float = 0f
        // The scene's view transform (scene3dToneMapCode) and dither switch, set with the scene's resources.
        private var toneMapIdx = 1f
        private var ditherIdx = 1f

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
        private val materialScratch = Scene3DMaterialUniforms()
        private val drawPool = ArrayList<PendingDraw>(96)
        private var poolUsed = 0
        private val opaqueQueue = ArrayList<PendingDraw>(64)
        private val translucentQueue = ArrayList<PendingDraw>(32)
        private val glassQueue = ArrayList<PendingDraw>(8)
        private val depthDescComparator = Comparator<PendingDraw> { a, b -> b.distSq.compareTo(a.distSq) }

        override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
            val exts = GLES20.glGetString(GLES20.GL_EXTENSIONS) ?: ""
            val ver = GLES20.glGetString(GLES20.GL_VERSION) ?: ""
            val rendererStr = GLES20.glGetString(GLES20.GL_RENDERER) ?: ""
            hasUint32Indices = ver.contains("ES 3.") || exts.contains("GL_OES_element_index_uint")
            hasNpotMipmaps = ver.contains("ES 3.")
            hasHalfFloatTarget = ver.contains("ES 3.") &&
                (exts.contains("GL_EXT_color_buffer_float") || exts.contains("GL_EXT_color_buffer_half_float"))
            // Only true CPU rasterizers count; host-GPU emulators ("Android Emulator OpenGL ES Translator") render
            // the full canonical shader and tessellation like a device.
            isSoftwareRenderer = rendererStr.contains("SwiftShader", ignoreCase = true) ||
                rendererStr.contains("LLVM", ignoreCase = true)

            onRendererReady(isSoftwareRenderer)
            litProg = linkProgram(Scene3DShaders.VERT, Scene3DShaders.FRAG)
            fun u(name: String) = GLES20.glGetUniformLocation(litProg, name)
            aPos = GLES20.glGetAttribLocation(litProg, "aPos")
            aNorm = GLES20.glGetAttribLocation(litProg, "aNorm")
            aUv = GLES20.glGetAttribLocation(litProg, "aUv")
            aTangent = GLES20.glGetAttribLocation(litProg, "aTangent")
            aStrand = GLES20.glGetAttribLocation(litProg, "aStrand")
            aGroom = GLES20.glGetAttribLocation(litProg, "aGroom")
            uModel = u("uModel"); uNormalMat = u("uNormalMat"); uViewProj = u("uViewProj")
            uDeformMode = u("uDeformMode"); uWave0 = u("uWave0"); uWave1 = u("uWave1")
            uConform = u("uConform"); uConform2 = u("uConform2")
            uCamPos = u("uCamPos"); uColor = u("uColor")
            uHasTex = u("uHasTex"); uTexTint = u("uTexTint"); uUnlit = u("uUnlit"); uDebugMode = u("uDebugMode")
            uRoughness = u("uRoughness"); uMetalness = u("uMetalness"); uEmissive = u("uEmissive")
            uOpacity = u("uOpacity"); uClearcoat = u("uClearcoat"); uIridescence = u("uIridescence")
            uSheen = u("uSheen"); uSheenColor = u("uSheenColor"); uSheenRoughness = u("uSheenRoughness")
            uAnisotropy = u("uAnisotropy"); uAnisotropyRotation = u("uAnisotropyRotation")
            uFur = u("uFur"); uFurLook = u("uFurLook"); uFurStrand = u("uFurStrand")
            uFurBend = u("uFurBend"); uFurSwirl = u("uFurSwirl"); uFurWind = u("uFurWind")
            uTransmission = u("uTransmission"); uIor = u("uIor"); uThickness = u("uThickness")
            uDispersion = u("uDispersion"); uAttenColor = u("uAttenuationColor"); uAttenDist = u("uAttenuationDistance")
            uTransTex = u("uTransmissionTex"); uHasTransTex = u("uHasTransmissionTex"); uResolution = u("uResolution")
            uEnvMode = u("uEnvMode"); uOutputMode = u("uOutputMode")
            uToneMap = u("uToneMap"); uDither = u("uDither")
            uAmbient = u("uAmbient"); uLightDir = u("uLightDir[0]"); uLightCol = u("uLightCol[0]")

            val currentScene = sceneProvider()
            rebuildSceneResources(currentScene, Scene3DRig.solve(currentScene, poseProvider()))
        }

        override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
            viewWidth = max(1, width)
            viewHeight = max(1, height)
            // Aspect-matched half-res, mipmapped transmission FBO — same as iOS captureTransmissionTexture. The canonical
            // shader's texture2D lodBias (0.4–3.2) and 7-band dispersion smear rely on a mip pyramid: without one, every
            // refracted star stamps 7 discrete colored copies and thin highlights alias.
            resizeTransmission()
        }

        /** Any thread. Turns `springFollow` lag on or off (off for Reduce Motion: springs then rest on their goals). */
        fun setSpringsEnabled(enabled: Boolean) {
            if (springsEnabled == enabled) return
            springsEnabled = enabled
            rigResetPending = true
        }

        /** Solves rig constraints once for this frame, advancing springs on the rig clock (web `solveRig`). */
        private fun solveRig(currentScene: Scene3D, pose: Scene3DEvaluatedPose): Scene3DEvaluatedPose {
            if (rigResetPending) {
                rigResetPending = false
                rig.reset()
            }
            if (currentScene.rigConstraints.isEmpty()) {
                rigUnsettled = false
                return pose
            }
            if (!springsEnabled) {
                rigUnsettled = false
                return Scene3DRig.solve(currentScene, pose)
            }
            val now = rigTimeSec ?: (System.nanoTime() / 1_000_000_000.0)
            val solved = Scene3DRig.solve(currentScene, pose, rig, rig.advance(now))
            rigUnsettled = !rig.settled
            return solved
        }

        /** GL thread. ADPF thermal step: shrink the glass backdrop from half to about a third of the view. */
        fun setReducedBackdrop(reduced: Boolean) {
            if (reduced == reducedBackdrop) return
            reducedBackdrop = reduced
            if (litProg != 0) resizeTransmission()
        }

        private fun resizeTransmission() {
            val scale = if (isSoftwareRenderer || reducedBackdrop) 0.35f else 0.5f
            transW = max(128, (viewWidth * scale).toInt())
            transH = max(128, (viewHeight * scale).toInt())
            setupTransmissionFbo(transW, transH)
        }

        override fun onDrawFrame(gl: GL10?) {
            render(poseProvider(), viewWidth, viewHeight)
        }

        private fun compileShader(type: Int, src: String): Int {
            val shader = GLES20.glCreateShader(type)
            GLES20.glShaderSource(shader, src)
            GLES20.glCompileShader(shader)
            val ok = IntArray(1)
            GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, ok, 0)
            if (ok[0] == 0) {
                val kind = if (type == GLES20.GL_VERTEX_SHADER) "vertex" else "fragment"
                Log.e(TAG, "Scene3D $kind shader failed to compile: ${GLES20.glGetShaderInfoLog(shader)}")
            }
            return shader
        }

        /** Links the canonical program; returns 0 (and logs the driver's message) if compile or link fails. */
        private fun linkProgram(vSrc: String, fSrc: String): Int {
            val vs = compileShader(GLES20.GL_VERTEX_SHADER, vSrc)
            val fs = compileShader(GLES20.GL_FRAGMENT_SHADER, fSrc)
            val prog = GLES20.glCreateProgram()
            GLES20.glAttachShader(prog, vs)
            GLES20.glAttachShader(prog, fs)
            GLES20.glLinkProgram(prog)
            GLES20.glDeleteShader(vs)
            GLES20.glDeleteShader(fs)
            val ok = IntArray(1)
            GLES20.glGetProgramiv(prog, GLES20.GL_LINK_STATUS, ok, 0)
            if (ok[0] == 0) {
                Log.e(TAG, "Scene3D program failed to link: ${GLES20.glGetProgramInfoLog(prog)}")
                GLES20.glDeleteProgram(prog)
                return 0
            }
            return prog
        }

        private fun deleteSubMeshes(list: List<GLSubMesh>?) {
            if (list == null) return
            for (s in list) freeSubMesh(s)
        }

        /** Deletes a mesh's buffers, its fur groom and outline strands included. */
        private fun freeSubMesh(s: GLSubMesh) {
            GLES20.glDeleteBuffers(5, intArrayOf(s.posBuf, s.normBuf, s.uvBuf, s.tanBuf, s.idxBuf), 0)
            s.groom?.let { GLES20.glDeleteBuffers(1, intArrayOf(it.buf), 0) }
            s.groom = null
            freeFurStrands(s)
        }

        private fun freeFurStrands(s: GLSubMesh) {
            s.strands?.let { f ->
                freeSubMesh(f.mesh)
                GLES20.glDeleteBuffers(2, intArrayOf(f.strandBuf, f.groomBuf), 0)
            }
            s.strands = null
            s.strandsKey = null
        }

        private fun rebuildSceneResources(currentScene: Scene3D, pose: Scene3DEvaluatedPose) {
            furDynamics.reset()
            furRest = null
            for (list in meshes.values) deleteSubMeshes(list)
            meshes.clear()
            skinSources.clear()
            lastDynamicKeys.clear()
            baseExtrudeCache.clear()
            envIdx = when (currentScene.environment) {
                "warmJewelry" -> 1f
                "dramaticDark" -> 2f
                "softPastel" -> 3f
                else -> 0f
            }
            toneMapIdx = scene3dToneMapCode(currentScene.toneMapping)
            ditherIdx = if (currentScene.dither) 1f else 0f
            precomputeLights(currentScene)
            buildMeshes(currentScene, currentScene.nodes, pose)
            builtSceneRef = currentScene
        }

        private fun precomputeLights(currentScene: Scene3D) {
            lights = scene3dLightUniforms(currentScene.lights)
        }

        private fun buildParametricWaveSphereGrid(segments: Int, latSegments: Int): Scene3DMeshData {
            // Same clamps as Scene3DEvaluator.evaluateWaveSphereMesh / the web and iOS lattices.
            val segs = max(8, segments)
            val rings = max(6, latSegments)
            val stride = segs + 1
            val vCount = (rings + 1) * stride
            val positions = DoubleArray(vCount * 3)
            val normals = DoubleArray(vCount * 3)
            val uvs = DoubleArray(vCount * 2)
            for (j in 0..rings) {
                val v = j.toDouble() / rings.toDouble()
                val theta = v * PI
                val pole = when (j) {
                    0 -> 1.0
                    rings -> -1.0
                    else -> 0.0
                }
                val rowOff = j * stride
                for (i in 0..segs) {
                    val u = i.toDouble() / segs.toDouble()
                    val phi = u * 2.0 * PI
                    val idx = rowOff + i
                    val i3 = idx * 3
                    positions[i3] = theta
                    positions[i3 + 1] = phi
                    positions[i3 + 2] = pole
                    normals[i3] = 0.0; normals[i3 + 1] = 0.0; normals[i3 + 2] = 1.0
                    uvs[idx * 2] = u; uvs[idx * 2 + 1] = v
                }
            }
            val indices = IntArray(rings * segs * 6)
            var k = 0
            for (j in 0 until rings) {
                for (i in 0 until segs) {
                    val a = j * stride + i
                    val b = a + 1
                    val c = (j + 1) * stride + i
                    val d = c + 1
                    indices[k++] = a; indices[k++] = c; indices[k++] = b
                    indices[k++] = b; indices[k++] = c; indices[k++] = d
                }
            }
            return Scene3DMeshData(positions, normals, uvs, indices, 0)
        }

        private fun isGpuConformedToWaveSphere(currentScene: Scene3D, node: Scene3DNode): Boolean {
            // Skinned surfaces are deformed on the CPU and skip conform (spec/scene3d.md §5.5).
            if (node.skin != null) return false
            val ct = node.conformTo ?: return false
            return currentScene.nodeMap[ct]?.type == Scene3DNodeType.WaveSphere
        }

        private fun buildMeshes(currentScene: Scene3D, nodes: List<Scene3DNode>, pose: Scene3DEvaluatedPose) {
            for (node in nodes) {
                if (node.type != Scene3DNodeType.Group && node.type != Scene3DNodeType.Sparkle && node.type != Scene3DNodeType.Joint) {
                    val dataList = when {
                        node.skin != null -> {
                            // Skinned surfaces are deformed on the CPU from the shared evaluators (syncDynamicMeshes), so
                            // they skip the GPU wave/conform paths; fur shells then follow the skinned positions and normals.
                            lastDynamicKeys[node.name] = skinMeshKey(currentScene, node, pose)
                            skinnedMeshes(currentScene, node, pose)
                        }
                        node.type == Scene3DNodeType.WaveSphere && node.conformTo == null -> {
                            val segs = if (isSoftwareRenderer) min(node.segments, 84) else node.segments
                            val lats = if (isSoftwareRenderer) min(node.latSegments, 32) else node.latSegments
                            listOf(buildParametricWaveSphereGrid(segs, lats))
                        }
                        isGpuConformedToWaveSphere(currentScene, node) -> {
                            // Upload unconformed local mesh; GPU vertex shader projects onto waveSphere in real time
                            val t = pose.nodes[node.name] ?: node.base
                            val activeD = t.d ?: node.d ?: ""
                            lastDynamicKeys[node.name] = "gpuConform:$activeD:${morphKeyOf(t)}"
                            Scene3DEvaluator.evaluateUnconformedNodeMeshes(currentScene, pose, node.name)
                        }
                        // Tessellation matches web/iOS on GPUs; the coarse caps only apply to CPU rasterizers.
                        node.type == Scene3DNodeType.Sphere -> {
                            val lon = when {
                                node.radius < 0.05 -> 8
                                isSoftwareRenderer -> min(node.segments, 24)
                                else -> max(8, node.segments)
                            }
                            val lat = if (node.radius < 0.05) 6 else max(6, (lon * 0.67).roundToInt())
                            listOf(Scene3DEvaluator.evaluateUvSphereMesh(node.radius, lon, lat))
                        }
                        node.type == Scene3DNodeType.Torus -> {
                            val segs = if (isSoftwareRenderer) min(node.segments, 64) else node.segments
                            val tubeSegs = if (isSoftwareRenderer) min(node.tubeSegments, 6) else node.tubeSegments
                            listOf(Scene3DEvaluator.evaluateTorusMesh(node.radius, node.tubeRadius, segs, tubeSegs))
                        }
                        node.type == Scene3DNodeType.Cylinder -> {
                            val hh = node.height * 0.5
                            val prof = listOf(Vec2(0.0, -hh), Vec2(node.radius, -hh), Vec2(node.radius, hh), Vec2(0.0, hh))
                            val segs = if (isSoftwareRenderer) min(node.segments, 12) else max(3, node.segments)
                            listOf(Scene3DEvaluator.evaluateMorphedLatheMesh(prof, segments = segs))
                        }
                        else -> Scene3DEvaluator.evaluateNodeMeshes(currentScene, pose, node.name)
                    }
                    if (dataList.isNotEmpty()) {
                        meshes[node.name] = dataList.filter { it.indices.isNotEmpty() }.map { uploadSubMesh(it, dynamic = node.skin != null) }
                    }
                }
                buildMeshes(currentScene, node.children, pose)
            }
        }

        private fun waveKeyOf(t: Scene3DNodeTransform): String =
            "${(t.waveLobes * 100.0).toInt()}:${(t.waveAmplitude * 10000.0).toInt()}:${(t.wavePhase * 10000.0).toInt()}:${(t.waveSecondaryLobes * 100.0).toInt()}:${(t.waveSecondaryAmplitude * 10000.0).toInt()}:${(t.waveSecondaryPhase * 10000.0).toInt()}"

        private fun ensureScratchFloats(floatCount: Int) {
            if (scratchPosF.size < floatCount) {
                scratchPosF = FloatArray(floatCount)
                scratchNormF = FloatArray(floatCount)
            }
            if (scratchDirectBuf.capacity() < floatCount) {
                scratchDirectBuf = ByteBuffer.allocateDirect(floatCount * 4)
                    .order(ByteOrder.nativeOrder()).asFloatBuffer()
            }
        }

        private fun updateFloatBufInPlace(bufId: Int, data: FloatArray, floatCount: Int) {
            scratchDirectBuf.clear()
            scratchDirectBuf.put(data, 0, floatCount)
            scratchDirectBuf.flip()
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, bufId)
            frameProfiler?.begin("buffer upload / geometry rebuild")
            GLES20.glBufferSubData(GLES20.GL_ARRAY_BUFFER, 0, floatCount * 4, scratchDirectBuf)
            frameProfiler?.count("buffers uploaded")
            frameProfiler?.end()
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, 0)
        }

        private fun morphKeyOf(t: Scene3DNodeTransform): String = if (t.morphWeights.isNotEmpty()) {
            t.morphWeights.entries.sortedBy { it.key }.joinToString(",") { "${it.key}=${(it.value * 10000.0).toInt()}" }
        } else ""

        /** Changes whenever a skinned node's joints, wave, morphs or path move (web `syncDynamicMeshes` skin key). */
        private fun skinMeshKey(currentScene: Scene3D, node: Scene3DNode, pose: Scene3DEvaluatedPose): String {
            val t = pose.nodes[node.name] ?: node.base
            return "skin:${Scene3DRig.skinKey(currentScene, node, pose)}|${waveKeyOf(t)}|${morphKeyOf(t)}|${t.d ?: ""}"
        }

        /** Writes [built] into the node's existing buffers when the topology matches, else re-uploads them. */
        private fun updateOrReplaceMeshes(name: String, built: List<Scene3DMeshData>, withTangents: Boolean) {
            if (built.isEmpty()) return
            frameProfiler?.begin("buffer upload / geometry rebuild")
            val existing = meshes[name]
            if (existing != null && existing.size == built.size &&
                existing.indices.all { idx -> existing[idx].vertCount == built[idx].positions.size / 3 && existing[idx].count == built[idx].indices.size }
            ) {
                for (idx in built.indices) {
                    val bm = built[idx]
                    val fCount = bm.positions.size
                    ensureScratchFloats(fCount)
                    val sub = existing[idx]
                    val pos = if (withTangents) sub.src?.positions ?: FloatArray(fCount) else scratchPosF
                    val norm = if (withTangents) sub.src?.normals ?: FloatArray(fCount) else scratchNormF
                    for (k in 0 until fCount) {
                        pos[k] = bm.positions[k].toFloat()
                        norm[k] = bm.normals[k].toFloat()
                    }
                    updateFloatBufInPlace(sub.posBuf, pos, fCount)
                    updateFloatBufInPlace(sub.normBuf, norm, fCount)
                    if (withTangents) reskinFur(name, sub, bm, pos, norm)
                }
            } else {
                frameProfiler?.count("meshes rebuilt", built.size)
                val uploaded = built.map { uploadSubMesh(it, dynamic = true) }
                deleteSubMeshes(existing)
                meshes[name] = uploaded
            }
            frameProfiler?.end()
        }

        /**
         * Moves a skinned mesh's fur to its new pose (web `reskinNodeMeshes`): tangents from the kept weld, the groom
         * re-baked for the pose into its own buffer, and the outline strands' roots, which ride the skin
         * ([updateScene3DFurStrandSurface]) instead of being regrown.
         */
        private fun reskinFur(name: String, sub: GLSubMesh, mesh: Scene3DMeshData, posF: FloatArray, normF: FloatArray) {
            val prev = sub.src
            val uvF = prev?.uvs ?: FloatArray(mesh.uvs.size) { mesh.uvs[it].toFloat() }
            val tan = if (sub.weld != null) computeVertexTangents(posF, normF, uvF, mesh.indices, sub.weld) else computeVertexTangents(posF, normF, uvF, mesh.indices)
            ensureScratchFloats(tan.size)
            updateFloatBufInPlace(sub.tanBuf, tan, tan.size)
            sub.src = FurSource(posF, normF, uvF, tan, prev?.indices ?: mesh.indices)
            val groom = sub.groom
            if (groom != null) {
                val rest = furRest
                val world = rest?.worlds?.get(name)
                if (rest != null && world != null) {
                    frameProfiler?.begin("fur groom bake")
                    groom.data = buildScene3DFurGroom(
                        DoubleArray(posF.size) { posF[it].toDouble() },
                        DoubleArray(normF.size) { normF[it].toDouble() },
                        world, rest.colliders, name, groom.seam, groom.comb,
                    )
                    frameProfiler?.end()
                    frameProfiler?.count("grooms rebuilt")
                    ensureScratchFloats(groom.data.size)
                    updateFloatBufInPlace(groom.buf, groom.data, groom.data.size)
                }
            }
            val strands = sub.strands ?: return
            val f = strands.data
            frameProfiler?.begin("fur strands/shells sync")
            updateScene3DFurStrandSurface(f, posF, normF, tan, groom?.data)
            frameProfiler?.end()
            ensureScratchFloats(f.groom.size)
            updateFloatBufInPlace(strands.mesh.posBuf, f.positions, f.positions.size)
            updateFloatBufInPlace(strands.mesh.normBuf, f.normals, f.normals.size)
            updateFloatBufInPlace(strands.mesh.tanBuf, f.tangents, f.tangents.size)
            if (groom != null) updateFloatBufInPlace(strands.groomBuf, f.groom, f.groom.size)
        }

        private fun skinnedMeshes(scene: Scene3D, node: Scene3DNode, pose: Scene3DEvaluatedPose): List<Scene3DMeshData> {
            if (node.type == Scene3DNodeType.WaveSphere || node.type == Scene3DNodeType.Extrude || node.morphTargets.isNotEmpty()) {
                return Scene3DEvaluator.evaluateNodeMeshes(scene, pose, node.name)
            }
            val cached = skinSources[node.name]
            val source = if (cached != null) {
                frameProfiler?.count("skin sources reused")
                cached
            } else {
                Scene3DEvaluator.evaluateSkinSourceMeshes(scene, node, pose).also { skinSources[node.name] = it }
            }
            return Scene3DRig.skinMeshes(scene, node, pose, source)
        }

        private fun syncDynamicMeshes(currentScene: Scene3D, pose: Scene3DEvaluatedPose) {
            for (node in currentScene.nodeMap.values) {
                val t = pose.nodes[node.name] ?: node.base
                if (!t.visible) continue

                if (node.skin != null) {
                    val key = skinMeshKey(currentScene, node, pose)
                    if (lastDynamicKeys[node.name] != key) {
                        lastDynamicKeys[node.name] = key
                        frameProfiler?.begin("skinning")
                        val built = skinnedMeshes(currentScene, node, pose).filter { it.indices.isNotEmpty() }
                        frameProfiler?.end()
                        updateOrReplaceMeshes(node.name, built, withTangents = true)
                    }
                    continue
                }

                // WaveSphere deformation runs 100% in VERT_SRC on the GPU — zero CPU rebuild or VBO upload!
                if (node.type == Scene3DNodeType.WaveSphere && node.conformTo == null) continue

                val morphKey = morphKeyOf(t)

                // Nodes conformed to a WaveSphere project on the GPU; only re-extrude (or re-sweep a morphed tube's path)
                // when SVG `d` or morph weights change!
                if (isGpuConformedToWaveSphere(currentScene, node)) {
                    val activeD = t.d ?: node.d ?: ""
                    val key = "gpuConform:$activeD:$morphKey"
                    if (lastDynamicKeys[node.name] == key) continue
                    lastDynamicKeys[node.name] = key
                    val built = Scene3DEvaluator.evaluateUnconformedNodeMeshes(currentScene, pose, node.name)
                        .filter { it.indices.isNotEmpty() }
                    updateOrReplaceMeshes(node.name, built, withTangents = false)
                    continue
                }

                val isDynamic = node.conformTo != null ||
                    (node.type == Scene3DNodeType.Extrude && t.d != null) ||
                    ((node.type == Scene3DNodeType.Mesh || node.type == Scene3DNodeType.Lathe || node.type == Scene3DNodeType.Tube) && t.morphWeights.isNotEmpty())
                if (!isDynamic) continue

                val targetKey = node.conformTo?.let { ct ->
                    val targetNode = currentScene.nodeMap[ct]
                    val tt = targetNode?.let { pose.nodes[ct] ?: it.base }
                    if (tt != null) {
                        "${(tt.translateX * 1000.0).toInt()}:${(tt.translateY * 1000.0).toInt()}:${(tt.scaleX * 1000.0).toInt()}:${(tt.scaleY * 1000.0).toInt()}:${(tt.scaleZ * 1000.0).toInt()}:${waveKeyOf(tt)}"
                    } else ""
                } ?: ""
                val key = "${(t.translateX * 1000.0).toInt()}:${(t.translateY * 1000.0).toInt()}:${t.d ?: ""}:$morphKey:$targetKey"
                if (lastDynamicKeys[node.name] == key) continue
                lastDynamicKeys[node.name] = key

                val dataList = Scene3DEvaluator.evaluateNodeMeshes(currentScene, pose, node.name)
                if (dataList.isNotEmpty()) {
                    val uploaded = dataList.filter { it.indices.isNotEmpty() }.map { uploadSubMesh(it, dynamic = true) }
                    if (uploaded.isNotEmpty()) {
                        deleteSubMeshes(meshes[node.name])
                        meshes[node.name] = uploaded
                    }
                }
            }
        }

        private fun uploadSubMesh(mesh: Scene3DMeshData, dynamic: Boolean = false): GLSubMesh {
            val bufs = IntArray(5)
            GLES20.glGenBuffers(5, bufs, 0)
            val usage = if (dynamic) GLES20.GL_DYNAMIC_DRAW else GLES20.GL_STATIC_DRAW

            val posF = FloatArray(mesh.positions.size) { mesh.positions[it].toFloat() }
            val normF = FloatArray(mesh.normals.size) { mesh.normals[it].toFloat() }
            val uvF = FloatArray(mesh.uvs.size) { mesh.uvs[it].toFloat() }

            uploadFloatBuf(bufs[0], posF, usage)
            uploadFloatBuf(bufs[1], normF, usage)
            uploadFloatBuf(bufs[2], uvF, GLES20.GL_STATIC_DRAW)
            val weld = scene3dTangentWeld(posF, normF)
            val tangents = computeVertexTangents(posF, normF, uvF, mesh.indices, weld)
            uploadFloatBuf(bufs[4], tangents, usage)

            val maxIdx = mesh.indices.maxOrNull() ?: 0
            val useInt = maxIdx > 65535 && hasUint32Indices
            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, bufs[3])
            if (useInt) {
                val ib: IntBuffer = ByteBuffer.allocateDirect(mesh.indices.size * 4)
                    .order(ByteOrder.nativeOrder()).asIntBuffer()
                ib.put(mesh.indices)
                ib.position(0)
                frameProfiler?.begin("buffer upload / geometry rebuild")
                GLES20.glBufferData(GLES20.GL_ELEMENT_ARRAY_BUFFER, mesh.indices.size * 4, ib, GLES20.GL_STATIC_DRAW)
                frameProfiler?.count("buffers uploaded")
                frameProfiler?.end()
            } else {
                val sb: ShortBuffer = ByteBuffer.allocateDirect(mesh.indices.size * 2)
                    .order(ByteOrder.nativeOrder()).asShortBuffer()
                for (v in mesh.indices) sb.put(v.toShort())
                sb.position(0)
                frameProfiler?.begin("buffer upload / geometry rebuild")
                GLES20.glBufferData(GLES20.GL_ELEMENT_ARRAY_BUFFER, mesh.indices.size * 2, sb, GLES20.GL_STATIC_DRAW)
                frameProfiler?.count("buffers uploaded")
                frameProfiler?.end()
            }
            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, 0)

            return GLSubMesh(
                posBuf = bufs[0],
                normBuf = bufs[1],
                uvBuf = bufs[2],
                tanBuf = bufs[4],
                idxBuf = bufs[3],
                vertCount = mesh.positions.size / 3,
                count = mesh.indices.size,
                indexType = if (useInt) GLES30.GL_UNSIGNED_INT else GLES20.GL_UNSIGNED_SHORT,
                materialSlot = mesh.materialSlot,
                src = FurSource(posF, normF, uvF, tangents, mesh.indices),
                weld = weld,
            )
        }

        private fun furRestState(currentScene: Scene3D): FurRest = furRest ?: run {
            val restPose = Scene3DEvaluator.evaluateState(currentScene, currentScene.initialState)
            val worlds = scene3dNodeWorldMatrices(currentScene, restPose)
            FurRest(restPose, worlds, scene3dFurColliders(currentScene.nodes, worlds)).also { furRest = it }
        }

        /**
         * The surface a mesh's outline strands are rooted on (web `furSourceFor`): the mesh itself, or for a skinned node
         * the same mesh skinned to the scene's starting pose, so where strands grow doesn't depend on the pose they were
         * first drawn in. The roots then ride the skin ([reskinFur]).
         */
        private fun furSourceFor(currentScene: Scene3D, node: Scene3DNode, sub: GLSubMesh): FurSource? {
            val src = sub.src ?: return null
            if (node.skin == null) return src
            val index = meshes[node.name]?.indexOf(sub) ?: -1
            val rest = Scene3DEvaluator.evaluateNodeMeshes(currentScene, furRestState(currentScene).pose, node.name)
                .filter { it.indices.isNotEmpty() }.getOrNull(index) ?: return src
            if (rest.positions.size != src.positions.size) return src
            val posF = FloatArray(rest.positions.size) { rest.positions[it].toFloat() }
            val normF = FloatArray(rest.normals.size) { rest.normals[it].toFloat() }
            val tan = if (sub.weld != null) computeVertexTangents(posF, normF, src.uvs, src.indices, sub.weld) else computeVertexTangents(posF, normF, src.uvs, src.indices)
            return FurSource(posF, normF, src.uvs, tan, src.indices)
        }

        /** Whether a node is deformed on the GPU (a wave sphere, or a mesh conformed onto one): no groom or strands. */
        private fun isGpuDeformed(currentScene: Scene3D, node: Scene3DNode): Boolean =
            (node.type == Scene3DNodeType.WaveSphere && node.conformTo == null) || isGpuConformedToWaveSphere(currentScene, node)

        /**
         * The fur groom of a mesh (§4.1, Fur groom; web `furGroomFor`), baked and uploaded on first need, and again when
         * the material's seam width or comb changes. GPU-deformed meshes (wave spheres and meshes conformed onto them) get none:
         * their vertices are lattice coordinates, not positions, until the vertex stage runs.
         */
        private fun furGroomFor(currentScene: Scene3D, node: Scene3DNode, sub: GLSubMesh, mat: Scene3DMaterial): GLFurGroom? {
            val src = sub.src ?: return null
            if (isGpuDeformed(currentScene, node)) return null
            val rest = furRestState(currentScene)
            val world = rest.worlds[node.name] ?: return null
            val restScale = (sqrt(world[0] * world[0] + world[1] * world[1] + world[2] * world[2]) +
                sqrt(world[4] * world[4] + world[5] * world[5] + world[6] * world[6]) +
                sqrt(world[8] * world[8] + world[9] * world[9] + world[10] * world[10])) / 3.0
            val seam = mat.furSeam * mat.fur * restScale
            val comb = mat.furComb
            sub.groom?.let { if (it.seam == seam && it.comb == comb) return it }
            frameProfiler?.begin("fur groom bake")
            val data = buildScene3DFurGroom(
                DoubleArray(src.positions.size) { src.positions[it].toDouble() },
                DoubleArray(src.normals.size) { src.normals[it].toDouble() },
                world, rest.colliders, node.name, seam, comb,
            )
            frameProfiler?.end()
            frameProfiler?.count("grooms rebuilt")
            val buf = sub.groom?.buf ?: IntArray(1).also { GLES20.glGenBuffers(1, it, 0) }[0]
            uploadFloatBuf(buf, data)
            return GLFurGroom(seam, comb, data, buf).also { sub.groom = it }
        }

        /**
         * The outline strands of a mesh (§4.1, Fur strands; web `furStrandsFor`), grown and uploaded on first need, and
         * again when the density or groom changes. Like the groom, GPU-deformed meshes get none.
         */
        private fun furStrandsFor(currentScene: Scene3D, node: Scene3DNode, sub: GLSubMesh, mat: Scene3DMaterial, groom: GLFurGroom?): GLFurStrands? {
            val cur = sub.src ?: return null
            if (groom == null) return null
            val key = "${mat.furDensity}|${groom.seam}|${groom.comb}"
            if (sub.strandsKey == key) {
                if (sub.strands != null) frameProfiler?.count("fur parts reused")
                return sub.strands
            }
            freeFurStrands(sub)
            sub.strandsKey = key
            val src = furSourceFor(currentScene, node, sub) ?: cur
            val f = buildScene3DFurStrands(
                DoubleArray(src.positions.size) { src.positions[it].toDouble() },
                DoubleArray(src.normals.size) { src.normals[it].toDouble() },
                DoubleArray(src.uvs.size) { src.uvs[it].toDouble() },
                DoubleArray(src.tangents.size) { src.tangents[it].toDouble() },
                src.indices, mat.furDensity, groom.data,
            )
            if (f.count == 0) return null
            if (src !== cur) updateScene3DFurStrandSurface(f, cur.positions, cur.normals, cur.tangents, groom.data)
            val vertCount = f.positions.size / 3
            val useInt = vertCount > 65535
            if (useInt && !hasUint32Indices) return null
            val bufs = IntArray(7)
            GLES20.glGenBuffers(7, bufs, 0)
            uploadFloatBuf(bufs[0], f.positions)
            uploadFloatBuf(bufs[1], f.normals)
            uploadFloatBuf(bufs[2], f.uvs)
            uploadFloatBuf(bufs[4], f.tangents)
            uploadFloatBuf(bufs[5], f.strand)
            uploadFloatBuf(bufs[6], f.groom)
            uploadIndexBuf(bufs[3], f.indices, useInt)
            frameProfiler?.count("fur parts rebuilt")
            sub.strands = GLFurStrands(
                mesh = GLSubMesh(
                    posBuf = bufs[0], normBuf = bufs[1], uvBuf = bufs[2], tanBuf = bufs[4], idxBuf = bufs[3],
                    vertCount = vertCount, count = f.indices.size,
                    indexType = if (useInt) GLES30.GL_UNSIGNED_INT else GLES20.GL_UNSIGNED_SHORT,
                    materialSlot = sub.materialSlot,
                ),
                strandBuf = bufs[5],
                groomBuf = bufs[6],
                data = f,
            )
            return sub.strands
        }

        private fun uploadIndexBuf(bufId: Int, indices: IntArray, useInt: Boolean) {
            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, bufId)
            if (useInt) {
                val ib: IntBuffer = ByteBuffer.allocateDirect(indices.size * 4).order(ByteOrder.nativeOrder()).asIntBuffer()
                ib.put(indices)
                ib.position(0)
                frameProfiler?.begin("buffer upload / geometry rebuild")
                GLES20.glBufferData(GLES20.GL_ELEMENT_ARRAY_BUFFER, indices.size * 4, ib, GLES20.GL_STATIC_DRAW)
                frameProfiler?.count("buffers uploaded")
                frameProfiler?.end()
            } else {
                val sb: ShortBuffer = ByteBuffer.allocateDirect(indices.size * 2).order(ByteOrder.nativeOrder()).asShortBuffer()
                for (v in indices) sb.put(v.toShort())
                sb.position(0)
                frameProfiler?.begin("buffer upload / geometry rebuild")
                GLES20.glBufferData(GLES20.GL_ELEMENT_ARRAY_BUFFER, indices.size * 2, sb, GLES20.GL_STATIC_DRAW)
                frameProfiler?.count("buffers uploaded")
                frameProfiler?.end()
            }
            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, 0)
        }

        private fun uploadFloatBuf(bufId: Int, data: FloatArray, usage: Int = GLES20.GL_STATIC_DRAW) {
            val fb: FloatBuffer = ByteBuffer.allocateDirect(data.size * 4)
                .order(ByteOrder.nativeOrder()).asFloatBuffer()
            fb.put(data)
            fb.position(0)
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, bufId)
            frameProfiler?.begin("buffer upload / geometry rebuild")
            GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, data.size * 4, fb, usage)
            frameProfiler?.count("buffers uploaded")
            frameProfiler?.end()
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

            // The backdrop holds linear premultiplied color (uOutputMode 1). Half-float keeps dark refracted detail
            // from banding when the glass brightens it; SRGB8_ALPHA8 is the fallback with the same linear sampling.
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, transmissionTex)
            allocateTransmissionStorage(w, h, hasHalfFloatTarget)
            // NPOT mipmaps need ES 3.0 (the requested context version); ES 2.0 drivers fall back to plain bilinear.
            GLES20.glTexParameteri(
                GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER,
                if (hasNpotMipmaps) GLES20.GL_LINEAR_MIPMAP_LINEAR else GLES20.GL_LINEAR,
            )
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
            if (hasNpotMipmaps) GLES20.glGenerateMipmap(GLES20.GL_TEXTURE_2D)

            GLES20.glBindRenderbuffer(GLES20.GL_RENDERBUFFER, transmissionDepth)
            GLES20.glRenderbufferStorage(GLES20.GL_RENDERBUFFER, GLES20.GL_DEPTH_COMPONENT16, w, h)

            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, transmissionFbo)
            GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, transmissionTex, 0)
            GLES20.glFramebufferRenderbuffer(GLES20.GL_FRAMEBUFFER, GLES20.GL_DEPTH_ATTACHMENT, GLES20.GL_RENDERBUFFER, transmissionDepth)
            if (hasHalfFloatTarget && GLES20.glCheckFramebufferStatus(GLES20.GL_FRAMEBUFFER) != GLES20.GL_FRAMEBUFFER_COMPLETE) {
                Log.w(TAG, "Scene3D: RGBA16F backdrop is not renderable here; using SRGB8_ALPHA8")
                hasHalfFloatTarget = false
                allocateTransmissionStorage(w, h, false)
                if (hasNpotMipmaps) GLES20.glGenerateMipmap(GLES20.GL_TEXTURE_2D)
            }
            if (GLES20.glCheckFramebufferStatus(GLES20.GL_FRAMEBUFFER) != GLES20.GL_FRAMEBUFFER_COMPLETE) {
                Log.e(TAG, "Scene3D: transmission framebuffer is incomplete; glass renders without a backdrop")
                GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
                GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, 0)
                GLES20.glDeleteTextures(1, intArrayOf(transmissionTex), 0)
                GLES20.glDeleteRenderbuffers(1, intArrayOf(transmissionDepth), 0)
                GLES20.glDeleteFramebuffers(1, intArrayOf(transmissionFbo), 0)
                transmissionTex = 0; transmissionDepth = 0; transmissionFbo = 0
                return
            }
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, 0)
        }

        private fun allocateTransmissionStorage(w: Int, h: Int, halfFloat: Boolean) {
            if (halfFloat) {
                GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES30.GL_RGBA16F, w, h, 0, GLES20.GL_RGBA, GLES30.GL_HALF_FLOAT, null)
            } else if (hasNpotMipmaps) {
                GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES30.GL_SRGB8_ALPHA8, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
            } else {
                GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
            }
        }

        private fun resolveNodeMaterial(currentScene: Scene3D, node: Scene3DNode, slot: Int, pose: Scene3DEvaluatedPose): Scene3DMaterial? {
            val t = pose.nodes[node.name] ?: node.base
            val mats = if (!t.materials.isNullOrEmpty()) t.materials!! else node.materials
            if (mats.isEmpty()) return null
            val name = mats[min(slot, mats.lastIndex)]
            return pose.materials?.get(name) ?: currentScene.materials[name]
        }

        private fun borrowDraw(): PendingDraw {
            if (poolUsed >= drawPool.size) drawPool += PendingDraw()
            return drawPool[poolUsed++]
        }

        private fun render(rawPose: Scene3DEvaluatedPose, width: Int, height: Int) {
            if (litProg == 0 || width <= 0 || height <= 0) return

            val profiler = frameProfiler
            profiler?.beginFrame()
            profiler?.begin("rig solve")
            val currentScene = sceneProvider()
            if (builtSceneRef !== currentScene) rig.reset()
            // Rig constraints run once per drawn frame on the final pose (spec/scene3d.md §6.3.1).
            val pose = solveRig(currentScene, rawPose)
            profiler?.end()
            profiler?.begin("dynamic meshes")
            if (builtSceneRef !== currentScene) {
                rebuildSceneResources(currentScene, pose)
            } else {
                syncDynamicMeshes(currentScene, pose)
            }

            profiler?.end()
            profiler?.begin("pose apply / node transforms")
            val aspect = width.toFloat() / max(height, 1).toFloat()
            camArr[0] = pose.cameraPosition.x.toFloat()
            camArr[1] = pose.cameraPosition.y.toFloat()
            camArr[2] = pose.cameraPosition.z.toFloat()
            lookArr[0] = pose.cameraLookAt.x.toFloat()
            lookArr[1] = pose.cameraLookAt.y.toFloat()
            lookArr[2] = pose.cameraLookAt.z.toFloat()

            writeMat4Perspective(projMat, (pose.cameraFov * PI / 180.0).toFloat(), aspect, currentScene.camera.near.toFloat(), currentScene.camera.far.toFloat())
            writeMat4LookAt(viewMat, camArr, lookArr, upArr)
            writeMat4Mul(viewProjMat, projMat, viewMat)

            poolUsed = 0
            opaqueQueue.clear()
            translucentQueue.clear()
            glassQueue.clear()
            for (i in currentScene.nodes.indices) {
                collectNode(currentScene, currentScene.nodes[i], identMat, pose)
            }

            profiler?.end()
            profiler?.begin("render submit")
            val hasTransmissive = glassQueue.isNotEmpty() && transmissionFbo != 0 && transmissionTex != 0
            if (hasTransmissive) {
                // Pass 0: Render background into the aspect-matched half-res FBO, then build its mip pyramid
                GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
                GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, 0)
                GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, transmissionFbo)
                GLES20.glViewport(0, 0, transW, transH)
                GLES20.glClearColor(0f, 0f, 0f, 0f)
                GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
                GLES20.glEnable(GLES20.GL_DEPTH_TEST)
                GLES20.glDepthMask(true)
                GLES20.glDisable(GLES20.GL_BLEND)

                // uOutputMode 1: linear premultiplied color into the backdrop (spec/scene3d.md §4.1).
                useLitProgram(outputMode = 1f, resW = transW, resH = transH, hasTransTex = false)
                for (i in opaqueQueue.indices) drawLitSubMesh(currentScene, opaqueQueue[i], pose)
                if (translucentQueue.isNotEmpty()) {
                    translucentQueue.sortWith(depthDescComparator)
                    GLES20.glEnable(GLES20.GL_BLEND)
                    GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
                    GLES20.glDepthMask(false)
                    for (i in translucentQueue.indices) drawLitSubMesh(currentScene, translucentQueue[i], pose)
                    GLES20.glDepthMask(true)
                    GLES20.glDisable(GLES20.GL_BLEND)
                }
                GLES20.glDisable(GLES20.GL_CULL_FACE)
                GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
                if (hasNpotMipmaps) {
                    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, transmissionTex)
                    GLES20.glGenerateMipmap(GLES20.GL_TEXTURE_2D)
                    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, 0)
                }
            }

            // Main Pass: Direct SurfaceFlinger transparent surface
            GLES20.glViewport(0, 0, width, height)
            GLES20.glClearColor(0f, 0f, 0f, 0f)
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
            GLES20.glEnable(GLES20.GL_DEPTH_TEST)
            GLES20.glDepthMask(true)
            GLES20.glDisable(GLES20.GL_BLEND)

            // uOutputMode 0: tone-mapped, sRGB-encoded, dithered, premultiplied display color.
            useLitProgram(outputMode = 0f, resW = width, resH = height, hasTransTex = hasTransmissive)
            for (i in opaqueQueue.indices) drawLitSubMesh(currentScene, opaqueQueue[i], pose)

            // Fur (spec/scene3d.md §4.1, Fur) over the furry opaque surfaces, back to front: each mesh's shells from the
            // skin out, then its outline strands. As on web they blend and test depth without writing it, so strands
            // never hide strands. Each node's strands bend with its fur motion (Scene3DFur.kt), stepped once per frame,
            // and follow its groom, baked with the scene's starting-pose colliders (a skinned node's again for each pose,
            // its strands riding the skin: reskinFur).
            furQueue.clear()
            furSeen.clear()
            for (i in opaqueQueue.indices) {
                val item = opaqueQueue[i]
                val node = item.node ?: continue
                val sub = item.sub ?: continue
                if ((resolveNodeMaterial(currentScene, node, sub.materialSlot, pose)?.fur ?: 0.0) > 0.0) furQueue += item
            }
            if (furQueue.isNotEmpty()) {
                furQueue.sortWith(depthDescComparator)
                GLES20.glEnable(GLES20.GL_BLEND)
                GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
                GLES20.glDepthMask(false)
                val furTime = furClock()
                val radiansPerPixel = (2.0 * tan(pose.cameraFov * PI / 360.0) / max(1, height)).toFloat()
                for (i in furQueue.indices) {
                    val item = furQueue[i]
                    val node = item.node!!
                    val sub = item.sub!!
                    val mat = resolveNodeMaterial(currentScene, node, sub.materialSlot, pose)!!
                    furSeen += node.name
                    profiler?.begin("fur strands/shells sync")
                    furMotion = furDynamics.motion(node.name, item.world, mat.furMotionMaterial(), currentScene.wind, furTime, reduceMotion)
                    val w = item.world
                    val worldScale = (sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]) +
                        sqrt(w[4] * w[4] + w[5] * w[5] + w[6] * w[6]) +
                        sqrt(w[8] * w[8] + w[9] * w[9] + w[10] * w[10])) / 3f
                    val shells = scene3dFurShellCount(
                        mat.fur * worldScale, sqrt(item.distSq.toDouble()), pose.cameraFov, height.toDouble(), minimumFurShells,
                    )
                    val groom = furGroomFor(currentScene, node, sub, mat)
                    profiler?.end()
                    drawLitSubMesh(currentScene, item, pose, cull = CULL_BACK, groomBuf = groom?.buf ?: 0, shellCount = shells)
                    profiler?.begin("fur strands/shells sync")
                    val strands = if (mat.furStrands > 0.0) furStrandsFor(currentScene, node, sub, mat, groom) else null
                    profiler?.end()
                    if (strands != null) {
                        furStrandScratch[0] = mat.furStrands.toFloat()
                        furStrandScratch[1] = radiansPerPixel
                        furStrandScratch[2] = worldScale
                        furStrandScratch[3] = 0f
                        furStrand = furStrandScratch
                        drawLitSubMesh(
                            currentScene, item, pose, cull = CULL_NONE, mesh = strands.mesh,
                            strandBuf = strands.strandBuf, groomBuf = strands.groomBuf,
                        )
                        furStrand = null
                    }
                }
                furMotion = null
                GLES20.glDisable(GLES20.GL_CULL_FACE)
                GLES20.glDepthMask(true)
                GLES20.glDisable(GLES20.GL_BLEND)
            }
            furDynamics.endFrame(furSeen)
            furAnimating = furDynamics.active

            if (translucentQueue.isNotEmpty()) {
                translucentQueue.sortWith(depthDescComparator)
                GLES20.glEnable(GLES20.GL_BLEND)
                GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
                GLES20.glDepthMask(false)
                for (i in translucentQueue.indices) drawLitSubMesh(currentScene, translucentQueue[i], pose)
                GLES20.glDepthMask(true)
                GLES20.glDisable(GLES20.GL_BLEND)
            }
            GLES20.glDisable(GLES20.GL_CULL_FACE)

            if (glassQueue.isNotEmpty()) {
                glassQueue.sortWith(depthDescComparator)
                if (hasTransmissive) {
                    GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
                    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, transmissionTex)
                    GLES20.glUniform1i(uTransTex, 1)
                }

                GLES20.glEnable(GLES20.GL_BLEND)
                GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
                GLES20.glDepthMask(true)
                GLES20.glEnable(GLES20.GL_CULL_FACE)
                GLES20.glCullFace(GLES20.GL_BACK)
                for (i in glassQueue.indices) drawLitSubMesh(currentScene, glassQueue[i], pose)
                GLES20.glDisable(GLES20.GL_CULL_FACE)
                GLES20.glDisable(GLES20.GL_BLEND)
            }
            profiler?.end()
            profiler?.endFrame()
        }

        private fun useLitProgram(outputMode: Float, resW: Int, resH: Int, hasTransTex: Boolean) {
            GLES20.glUseProgram(litProg)
            GLES20.glUniformMatrix4fv(uViewProj, 1, false, viewProjMat, 0)
            GLES20.glUniform3fv(uCamPos, 1, camArr, 0)
            GLES20.glUniform1f(uOutputMode, outputMode)
            GLES20.glUniform1f(uEnvMode, envIdx)
            GLES20.glUniform1f(uToneMap, toneMapIdx)
            GLES20.glUniform1f(uDither, ditherIdx)
            GLES20.glUniform1f(uDebugMode, 0f)
            GLES20.glUniform1f(uUnlit, 0f)
            GLES20.glUniform1f(uHasTex, 0f)
            GLES20.glUniform1f(uTexTint, 0f)
            GLES20.glUniform2f(uResolution, resW.toFloat(), resH.toFloat())
            GLES20.glUniform1f(uHasTransTex, if (hasTransTex) 1f else 0f)
            GLES20.glUniform3fv(uAmbient, 1, lights.ambient, 0)
            GLES20.glUniform3fv(uLightDir, SCENE3D_MAX_DIR_LIGHTS, lights.dirs, 0)
            GLES20.glUniform3fv(uLightCol, SCENE3D_MAX_DIR_LIGHTS, lights.colors, 0)
        }

        private fun collectNode(currentScene: Scene3D, node: Scene3DNode, parentMat: FloatArray, pose: Scene3DEvaluatedPose) {
            val t = pose.nodes[node.name] ?: node.base
            if (!t.visible) return
            // Rotation and scale turn about the node's pivot: translate by `position + pivot − R·S·pivot`.
            val pt = Scene3DRig.pivotTranslation(node, t)
            writeMat4TRS(
                scratchLocal,
                pt.x.toFloat(), pt.y.toFloat(), pt.z.toFloat(),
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

                    val mat = resolveNodeMaterial(currentScene, node, sub.materialSlot, pose)
                    when {
                        (mat?.transmission ?: 0.0) > 0.001 -> glassQueue += draw
                        (mat?.opacity ?: 1.0) < 0.99 || (mat?.color?.getOrElse(3) { 1.0 } ?: 1.0) < 0.99 -> translucentQueue += draw
                        else -> opaqueQueue += draw
                    }
                }
            }
            if (worldMat != null) {
                for (i in node.children.indices) {
                    collectNode(currentScene, node.children[i], worldMat, pose)
                }
            }
        }

        private fun uploadDeformUniforms(
            currentScene: Scene3D,
            node: Scene3DNode,
            pose: Scene3DEvaluatedPose,
            uMode: Int, uW0: Int, uW1: Int, uConf: Int, uConf2: Int,
        ) {
            if (node.type == Scene3DNodeType.WaveSphere && node.conformTo == null && node.skin == null) {
                val t = pose.nodes[node.name] ?: node.base
                GLES20.glUniform1f(uMode, 1f)
                GLES20.glUniform4f(uW0, node.radiusXY.toFloat(), node.radiusZ.toFloat(), t.waveLobes.toFloat(), t.waveAmplitude.toFloat())
                GLES20.glUniform4f(uW1, t.wavePhase.toFloat(), t.waveSecondaryLobes.toFloat(), t.waveSecondaryAmplitude.toFloat(), t.waveSecondaryPhase.toFloat())
            } else if (isGpuConformedToWaveSphere(currentScene, node)) {
                val hostNode = currentScene.nodeMap[node.conformTo!!]!!
                val ht = pose.nodes[hostNode.name] ?: hostNode.base
                val t = pose.nodes[node.name] ?: node.base
                val invSx = if (abs(ht.scaleX) > 1e-6) (1.0 / ht.scaleX).toFloat() else 1f
                val invSy = if (abs(ht.scaleY) > 1e-6) (1.0 / ht.scaleY).toFloat() else 1f
                GLES20.glUniform1f(uMode, 2f)
                GLES20.glUniform4f(uW0, hostNode.radiusXY.toFloat(), hostNode.radiusZ.toFloat(), ht.waveLobes.toFloat(), ht.waveAmplitude.toFloat())
                GLES20.glUniform4f(uW1, ht.wavePhase.toFloat(), ht.waveSecondaryLobes.toFloat(), ht.waveSecondaryAmplitude.toFloat(), ht.waveSecondaryPhase.toFloat())
                GLES20.glUniform4f(uConf, (t.translateX - ht.translateX).toFloat(), (t.translateY - ht.translateY).toFloat(), node.conformOffset.toFloat(), invSx)
                GLES20.glUniform4f(uConf2, invSy, ht.scaleZ.toFloat(), 0f, 0f)
            } else {
                GLES20.glUniform1f(uMode, 0f)
            }
        }

        /**
         * Same uniforms and defaults as the web renderer's `drawSubMesh`. [mesh] draws other geometry (outline strands)
         * in [item]'s place; [strandBuf] and [groomBuf] feed aStrand and aGroom on fur draws; [cull] overrides the
         * material's culling (the fur pass).
         */
        private fun drawLitSubMesh(
            currentScene: Scene3D,
            item: PendingDraw,
            pose: Scene3DEvaluatedPose,
            cull: Int = CULL_MATERIAL,
            mesh: GLSubMesh? = null,
            strandBuf: Int = 0,
            groomBuf: Int = 0,
            shellCount: Int = 0,
        ) {
            val node = item.node ?: return
            val sub = mesh ?: item.sub ?: return
            val mat = resolveNodeMaterial(currentScene, node, sub.materialSlot, pose)
            // Canonical culling (matches web translucent/glass and SceneKit): back faces only on doubleSided materials.
            if (cull == CULL_NONE || (cull == CULL_MATERIAL && mat?.doubleSided == true)) {
                GLES20.glDisable(GLES20.GL_CULL_FACE)
            } else {
                GLES20.glEnable(GLES20.GL_CULL_FACE)
                GLES20.glCullFace(GLES20.GL_BACK)
            }
            val u = materialScratch.set(mat)

            uploadDeformUniforms(currentScene, node, pose, uDeformMode, uWave0, uWave1, uConform, uConform2)
            writeMat3NormalFromMat4(scratchNormalMat, item.world)
            GLES20.glUniformMatrix4fv(uModel, 1, false, item.world, 0)
            GLES20.glUniformMatrix3fv(uNormalMat, 1, false, scratchNormalMat, 0)
            GLES20.glUniform4fv(uColor, 1, u.color, 0)
            GLES20.glUniform1f(uRoughness, u.roughness)
            GLES20.glUniform1f(uMetalness, u.metalness)
            GLES20.glUniform3fv(uEmissive, 1, u.emissive, 0)
            GLES20.glUniform1f(uOpacity, u.opacity)
            GLES20.glUniform1f(uClearcoat, u.clearcoat)
            GLES20.glUniform1f(uIridescence, u.iridescence)
            GLES20.glUniform1f(uSheen, u.sheen)
            GLES20.glUniform3fv(uSheenColor, 1, u.sheenColor, 0)
            GLES20.glUniform1f(uSheenRoughness, u.sheenRoughness)
            GLES20.glUniform1f(uAnisotropy, u.anisotropy)
            GLES20.glUniform1f(uAnisotropyRotation, u.anisotropyRotation)
            if (shellCount == 0) GLES20.glUniform4f(uFur, 0f, u.furLength, u.furDensity, if (furStrand != null) 1f else 0f)
            GLES20.glUniform4f(uFurLook, u.furClump, if (shellCount > 0) 1f / shellCount else 0f, u.furCurl, u.furComb)
            GLES20.glUniform4fv(uFurStrand, 1, furStrand ?: furStrandOff, 0)
            val motion = furMotion
            GLES20.glUniform4fv(uFurBend, 1, motion?.bend ?: zero4, 0)
            GLES20.glUniform4fv(uFurSwirl, 1, motion?.swirl ?: zero4, 0)
            GLES20.glUniform4fv(uFurWind, 1, motion?.wind ?: zero4, 0)
            GLES20.glUniform1f(uTransmission, u.transmission)
            GLES20.glUniform1f(uIor, u.ior)
            GLES20.glUniform1f(uThickness, u.thickness)
            GLES20.glUniform1f(uDispersion, u.dispersion)
            GLES20.glUniform3fv(uAttenColor, 1, u.attenuationColor, 0)
            GLES20.glUniform1f(uAttenDist, u.attenuationDistance)

            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, sub.posBuf)
            GLES20.glEnableVertexAttribArray(aPos)
            GLES20.glVertexAttribPointer(aPos, 3, GLES20.GL_FLOAT, false, 0, 0)

            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, sub.normBuf)
            GLES20.glEnableVertexAttribArray(aNorm)
            GLES20.glVertexAttribPointer(aNorm, 3, GLES20.GL_FLOAT, false, 0, 0)

            if (aUv >= 0) {
                GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, sub.uvBuf)
                GLES20.glEnableVertexAttribArray(aUv)
                GLES20.glVertexAttribPointer(aUv, 2, GLES20.GL_FLOAT, false, 0, 0)
            }
            if (aTangent >= 0) {
                GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, sub.tanBuf)
                GLES20.glEnableVertexAttribArray(aTangent)
                GLES20.glVertexAttribPointer(aTangent, 3, GLES20.GL_FLOAT, false, 0, 0)
            }

            // Fur draws feed aStrand (outline strands) and aGroom; every other draw leaves them the constant
            // (0, 0, 0, 1): no strand, no comb and a full-length pile.
            val bindStrand = strandBuf != 0 && aStrand >= 0
            val bindGroom = groomBuf != 0 && aGroom >= 0
            if (bindStrand) {
                GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, strandBuf)
                GLES20.glEnableVertexAttribArray(aStrand)
                GLES20.glVertexAttribPointer(aStrand, 4, GLES20.GL_FLOAT, false, 0, 0)
            }
            if (bindGroom) {
                GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, groomBuf)
                GLES20.glEnableVertexAttribArray(aGroom)
                GLES20.glVertexAttribPointer(aGroom, 4, GLES20.GL_FLOAT, false, 0, 0)
            }

            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, sub.idxBuf)
            if (shellCount > 0) {
                // Every shell uses the same mesh and material; only its height changes.
                for (shell in 1..shellCount) {
                    GLES20.glUniform4f(uFur, shell.toFloat() / shellCount, u.furLength, u.furDensity, 0f)
                    GLES20.glDrawElements(GLES20.GL_TRIANGLES, sub.count, sub.indexType, 0)
                }
            } else {
                GLES20.glDrawElements(GLES20.GL_TRIANGLES, sub.count, sub.indexType, 0)
            }
            if (aTangent >= 0) GLES20.glDisableVertexAttribArray(aTangent)
            if (bindStrand) {
                GLES20.glDisableVertexAttribArray(aStrand)
                GLES20.glVertexAttrib4f(aStrand, 0f, 0f, 0f, 1f)
            }
            if (bindGroom) {
                GLES20.glDisableVertexAttribArray(aGroom)
                GLES20.glVertexAttrib4f(aGroom, 0f, 0f, 0f, 1f)
            }
        }

        fun dispose() {
            for (list in meshes.values) deleteSubMeshes(list)
            meshes.clear()
            furDynamics.reset()
            furAnimating = false
            if (transmissionTex != 0) GLES20.glDeleteTextures(1, intArrayOf(transmissionTex), 0)
            if (transmissionDepth != 0) GLES20.glDeleteRenderbuffers(1, intArrayOf(transmissionDepth), 0)
            if (transmissionFbo != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(transmissionFbo), 0)
            if (litProg != 0) GLES20.glDeleteProgram(litProg)
            transmissionTex = 0; transmissionDepth = 0; transmissionFbo = 0
            litProg = 0
        }
    }

    /** RGBA8888 + 16-bit depth, preferring 4x MSAA, then 2x, then none (some emulators/older GPUs lack MSAA configs). */
    private class MultisampleConfigChooser : EGLConfigChooser {
        override fun chooseConfig(egl: EGL10, display: EGLDisplay): EGLConfig {
            for (samples in intArrayOf(4, 2, 0)) {
                val attrs = intArrayOf(
                    EGL10.EGL_RED_SIZE, 8, EGL10.EGL_GREEN_SIZE, 8, EGL10.EGL_BLUE_SIZE, 8, EGL10.EGL_ALPHA_SIZE, 8,
                    EGL10.EGL_DEPTH_SIZE, 16,
                    EGL10.EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT_KHR,
                    EGL10.EGL_SAMPLE_BUFFERS, if (samples > 0) 1 else 0,
                    EGL10.EGL_SAMPLES, samples,
                    EGL10.EGL_NONE,
                )
                val count = IntArray(1)
                if (!egl.eglChooseConfig(display, attrs, null, 0, count) || count[0] <= 0) continue
                val configs = arrayOfNulls<EGLConfig>(count[0])
                egl.eglChooseConfig(display, attrs, configs, count[0], count)
                // eglChooseConfig treats color sizes as minimums; take the first exact RGBA8888 match.
                val value = IntArray(1)
                fun attr(c: EGLConfig, a: Int): Int = if (egl.eglGetConfigAttrib(display, c, a, value)) value[0] else -1
                val exact = configs.firstOrNull { c ->
                    c != null && attr(c, EGL10.EGL_RED_SIZE) == 8 && attr(c, EGL10.EGL_GREEN_SIZE) == 8 &&
                        attr(c, EGL10.EGL_BLUE_SIZE) == 8 && attr(c, EGL10.EGL_ALPHA_SIZE) == 8
                }
                (exact ?: configs.firstOrNull())?.let { return it }
            }
            throw IllegalStateException("No RGBA8888 EGL config available for Scene3D")
        }

        private companion object {
            const val EGL_OPENGL_ES3_BIT_KHR = 0x40
        }
    }

    companion object {
        /** Render resolution at ADPF quality level 2 (sustained thermal pressure). */
        private const val ADPF_RENDER_SCALE = 0.75f

        /** drawLitSubMesh culling: the material's (back faces unless doubleSided), back faces, or none. */
        private const val CULL_MATERIAL = 0
        private const val CULL_BACK = 1
        private const val CULL_NONE = 2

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
    }
}

private const val TAG = "Scene3DGLView"

/**
 * The `uToneMap` code for a scene's view transform (bbaToneMap in spec/shaders/scene3d-shading.glsl), as web
 * `toneMapCode`: 0 none, 1 pbrNeutral (also when the scene sets none), 2 agx, 3 aces2.
 */
internal fun scene3dToneMapCode(mapping: String?): Float = when (mapping) {
    "none" -> 0f
    "agx" -> 2f
    "aces2" -> 3f
    else -> 1f
}

/** Directional light slots in the canonical shader (`uLightDir[4]` / `uLightCol[4]`). */
internal const val SCENE3D_MAX_DIR_LIGHTS = 4

internal class Scene3DLightUniforms(val ambient: FloatArray, val dirs: FloatArray, val colors: FloatArray)

/**
 * Packs scene lights into the canonical shader uniforms (spec/scene3d.md §4.1), identically to the web
 * `scene3dLightUniforms`: the last ambient light wins, the first four directional lights in document order fill
 * the slots, each color is the light's sRGB color decoded to linear × intensity / 1000, and a directional light
 * travels along its rotated local -Z axis (SceneKit Rz·Ry·Rx order). No ambient light → 0.35 (linear) gray; no
 * directional light → the default key/fill pair.
 */
internal fun scene3dLightUniforms(lights: List<Scene3DLight>): Scene3DLightUniforms {
    val ambient = floatArrayOf(0.35f, 0.35f, 0.35f)
    val dirs = FloatArray(SCENE3D_MAX_DIR_LIGHTS * 3)
    val colors = FloatArray(SCENE3D_MAX_DIR_LIGHTS * 3)
    var n = 0
    for (light in lights) {
        val scale = light.intensity / 1000.0
        val r = (srgbToLinear(light.color.getOrElse(0) { 1.0 }) * scale).toFloat()
        val g = (srgbToLinear(light.color.getOrElse(1) { 1.0 }) * scale).toFloat()
        val b = (srgbToLinear(light.color.getOrElse(2) { 1.0 }) * scale).toFloat()
        if (light.type == "ambient") {
            ambient[0] = r; ambient[1] = g; ambient[2] = b
        } else if (n < SCENE3D_MAX_DIR_LIGHTS) {
            val cx = cos(light.rotation.x); val sx = sin(light.rotation.x)
            val cy = cos(light.rotation.y); val sy = sin(light.rotation.y)
            val cz = cos(light.rotation.z); val sz = sin(light.rotation.z)
            // Third column of Rz·Ry·Rx (the local +Z axis), negated.
            dirs[n * 3] = -(cz * sy * cx + sz * sx).toFloat()
            dirs[n * 3 + 1] = -(sz * sy * cx - cz * sx).toFloat()
            dirs[n * 3 + 2] = -(cy * cx).toFloat()
            colors[n * 3] = r; colors[n * 3 + 1] = g; colors[n * 3 + 2] = b
            n++
        }
    }
    if (n == 0) {
        floatArrayOf(0f, 0f, -1f, 0f, 0f, 1f).copyInto(dirs)
        floatArrayOf(0.8f, 0.8f, 0.8f, 0.4f, 0.4f, 0.45f).copyInto(colors)
    }
    return Scene3DLightUniforms(ambient, dirs, colors)
}

/** sRGB transfer function decode (IEC 61966-2-1), extended above 1; same as the web `srgbToLinear`. */
internal fun srgbToLinear(c: Double): Double {
    val x = max(0.0, c)
    return if (x <= 0.04045) x / 12.92 else Math.pow((x + 0.055) / 1.055, 2.4)
}

/**
 * Per-vertex tangents for the canonical shader's `aTangent`, identically to the web `computeVertexTangents`: the
 * direction texture u grows, from each triangle's dP/du weighted by its UV area, summed across vertices that share a
 * position and normal (UV seams), made perpendicular to the vertex normal and normalized; zero without usable UVs.
 */
internal fun computeVertexTangents(
    positions: FloatArray,
    normals: FloatArray,
    uvs: FloatArray,
    indices: IntArray,
    weld: List<IntArray> = scene3dTangentWeld(positions, normals),
): FloatArray {
    val n = positions.size / 3
    val acc = DoubleArray(n * 3)
    fun uv(i: Int, c: Int): Double = uvs.getOrElse(i * 2 + c) { 0f }.toDouble()
    var t = 0
    while (t + 2 < indices.size) {
        val i0 = indices[t]; val i1 = indices[t + 1]; val i2 = indices[t + 2]
        t += 3
        val e1x = (positions[i1 * 3] - positions[i0 * 3]).toDouble()
        val e1y = (positions[i1 * 3 + 1] - positions[i0 * 3 + 1]).toDouble()
        val e1z = (positions[i1 * 3 + 2] - positions[i0 * 3 + 2]).toDouble()
        val e2x = (positions[i2 * 3] - positions[i0 * 3]).toDouble()
        val e2y = (positions[i2 * 3 + 1] - positions[i0 * 3 + 1]).toDouble()
        val e2z = (positions[i2 * 3 + 2] - positions[i0 * 3 + 2]).toDouble()
        val du1 = uv(i1, 0) - uv(i0, 0); val dv1 = uv(i1, 1) - uv(i0, 1)
        val du2 = uv(i2, 0) - uv(i0, 0); val dv2 = uv(i2, 1) - uv(i0, 1)
        val det = du1 * dv2 - du2 * dv1
        if (abs(det) < 1e-12) continue
        val sgn = sign(det)
        val tx = (e1x * dv2 - e2x * dv1) * sgn
        val ty = (e1y * dv2 - e2y * dv1) * sgn
        val tz = (e1z * dv2 - e2z * dv1) * sgn
        acc[i0 * 3] += tx; acc[i0 * 3 + 1] += ty; acc[i0 * 3 + 2] += tz
        acc[i1 * 3] += tx; acc[i1 * 3 + 1] += ty; acc[i1 * 3 + 2] += tz
        acc[i2 * 3] += tx; acc[i2 * 3 + 1] += ty; acc[i2 * 3 + 2] += tz
    }
    for (list in weld) {
        var sx = 0.0; var sy = 0.0; var sz = 0.0
        for (i in list) { sx += acc[i * 3]; sy += acc[i * 3 + 1]; sz += acc[i * 3 + 2] }
        for (i in list) { acc[i * 3] = sx; acc[i * 3 + 1] = sy; acc[i * 3 + 2] = sz }
    }
    val out = FloatArray(n * 3)
    for (i in 0 until n) {
        val nx = normals.getOrElse(i * 3) { 0f }.toDouble()
        val ny = normals.getOrElse(i * 3 + 1) { 0f }.toDouble()
        val nz = normals.getOrElse(i * 3 + 2) { 0f }.toDouble()
        val d = acc[i * 3] * nx + acc[i * 3 + 1] * ny + acc[i * 3 + 2] * nz
        val x = acc[i * 3] - nx * d; val y = acc[i * 3 + 1] - ny * d; val z = acc[i * 3 + 2] - nz * d
        val len = sqrt(x * x + y * y + z * z)
        if (len > 1e-9) {
            out[i * 3] = (x / len).toFloat(); out[i * 3 + 1] = (y / len).toFloat(); out[i * 3 + 2] = (z / len).toFloat()
        }
    }
    return out
}

/**
 * The seam groups [computeVertexTangents] welds (web `scene3dTangentWeld`): vertices sharing a position and normal (to
 * 1e-4), two or more to a group. They depend only on how a mesh is built, so a mesh that deforms without tearing (a
 * skin) can keep its own.
 */
internal fun scene3dTangentWeld(positions: FloatArray, normals: FloatArray): List<IntArray> {
    val n = positions.size / 3
    fun q(x: Float): Long = Math.round(x * 1e4)
    val groups = LinkedHashMap<List<Long>, MutableList<Int>>()
    for (i in 0 until n) {
        val key = listOf(
            q(positions[i * 3]), q(positions[i * 3 + 1]), q(positions[i * 3 + 2]),
            q(normals.getOrElse(i * 3) { 0f }), q(normals.getOrElse(i * 3 + 1) { 0f }), q(normals.getOrElse(i * 3 + 2) { 0f }),
        )
        groups.getOrPut(key) { ArrayList(1) }.add(i)
    }
    return groups.values.filter { it.size > 1 }.map { it.toIntArray() }
}

/**
 * The canonical shader's per-draw material uniforms, every color linear (spec/scene3d.md §4.1). Mutable so the
 * renderer refills one instance per draw without allocating.
 */
internal class Scene3DMaterialUniforms {
    val color = FloatArray(4)
    var roughness = 0.5f
    var metalness = 0f
    val emissive = FloatArray(3)
    var opacity = 1f
    var clearcoat = 0f
    var iridescence = 0f
    var sheen = 0f
    val sheenColor = FloatArray(3)
    var sheenRoughness = 0.5f
    var anisotropy = 0f
    var anisotropyRotation = 0f
    /** Fur pile length (0 unless the material is opaque and furry) and strand density; the shell t is per draw. */
    var furLength = 0f
    var furDensity = 160f
    /** In [0, 1]: how strongly strands gather into tufts (uFurLook.x). */
    var furClump = 0.4f
    /** In [0, 1]: strand curl (uFurLook.z), downhill comb (uFurLook.w) and outline strand amount (uFurStrand.x). */
    var furCurl = 0.25f
    var furComb = 0f
    var furStrands = 0.5f
    var transmission = 0f
    var ior = 1.5f
    var thickness = 0.5f
    var dispersion = 0f
    val attenuationColor = FloatArray(3)
    var attenuationDistance = 2.5f

    /** Fills from a material's (sRGB) document values, identically to the web `scene3dMaterialUniforms`. */
    fun set(mat: Scene3DMaterial?): Scene3DMaterialUniforms {
        fun lin(v: Double) = srgbToLinear(v).toFloat()
        val col = mat?.color
        color[0] = lin(col?.getOrNull(0) ?: 0.95)
        color[1] = lin(col?.getOrNull(1) ?: 0.93)
        color[2] = lin(col?.getOrNull(2) ?: 0.88)
        color[3] = (col?.getOrNull(3) ?: 1.0).toFloat()
        roughness = (mat?.roughness ?: 0.5).toFloat()
        metalness = (mat?.metalness ?: 0.0).toFloat()
        val emInt = mat?.emissiveIntensity ?: 0.0
        for (i in 0 until 3) emissive[i] = lin((mat?.emissive?.getOrNull(i) ?: 0.0) * emInt)
        opacity = (mat?.opacity ?: 1.0).toFloat()
        clearcoat = (mat?.clearcoat ?: 0.0).toFloat()
        iridescence = (mat?.iridescence ?: 0.0).toFloat()
        sheen = (mat?.sheen ?: 0.0).toFloat()
        for (i in 0 until 3) sheenColor[i] = lin(mat?.sheenColor?.getOrNull(i) ?: 1.0)
        sheenRoughness = (mat?.sheenRoughness ?: 0.5).toFloat()
        anisotropy = (mat?.anisotropy ?: 0.0).toFloat()
        anisotropyRotation = (mat?.anisotropyRotation ?: 0.0).toFloat()
        furLength = if (scene3dMaterialHasFur(mat)) mat!!.fur.toFloat() else 0f
        furDensity = (mat?.furDensity ?: 160.0).toFloat()
        furClump = (mat?.furClump ?: 0.4).toFloat()
        furCurl = (mat?.furCurl ?: 0.25).toFloat()
        furComb = (mat?.furComb ?: 0.0).toFloat()
        furStrands = (mat?.furStrands ?: 0.5).toFloat()
        transmission = (mat?.transmission ?: 0.0).toFloat()
        ior = (mat?.ior ?: 1.5).toFloat()
        thickness = (mat?.thickness ?: 0.5).toFloat()
        dispersion = (mat?.dispersion ?: 0.0).toFloat()
        for (i in 0 until 3) attenuationColor[i] = lin(mat?.attenuationColor?.getOrNull(i) ?: 1.0)
        attenuationDistance = (mat?.attenuationDistance ?: 2.5).toFloat()
        return this
    }
}

/** Whether a material grows fur: a pile length above zero on an opaque surface (translucent and glass never do). */
internal fun scene3dMaterialHasFur(mat: Scene3DMaterial?): Boolean =
    mat != null && mat.fur > 0.0 && mat.opacity >= 0.99 && mat.transmission <= 0.001 && (mat.color.getOrElse(3) { 1.0 }) >= 0.99

/** Builds a material's uniforms (a new instance; the renderer reuses one via [Scene3DMaterialUniforms.set]). */
internal fun scene3dMaterialUniforms(mat: Scene3DMaterial?): Scene3DMaterialUniforms = Scene3DMaterialUniforms().set(mat)
