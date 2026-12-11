package com.brainblast.animator

import android.graphics.Bitmap
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.GLES20
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Renders every scene in `fixtures/scene3d/goldens/scenes.json` through the real GL renderer on an offscreen,
 * 4x-multisampled EGL pbuffer and writes `<name>.android.png` to this app's external files dir (`goldens/`).
 * `npm run scene3d:goldens:android` runs this on a connected device or emulator and pulls the PNGs into
 * fixtures/scene3d/goldens; web/test/scene3d-goldens.test.ts compares them with the web and iOS renders.
 */
@RunWith(AndroidJUnit4::class)
class Scene3DGoldenRenderTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun asset(path: String): String =
        instrumentation.context.assets.open("bba/$path").bufferedReader().use { it.readText() }

    @Test
    fun renderGoldens() {
        val list = Json.parse(asset("fixtures/scene3d/goldens/scenes.json")).obj!!
        val width = list["width"]!!.num!!.toInt()
        val height = list["height"]!!.num!!.toInt()
        val theme = AnimatorTheme.load(asset("theme/agimator.theme.json"))
        val outDir = File(instrumentation.targetContext.getExternalFilesDir(null), "goldens").apply { mkdirs() }

        val egl = OffscreenEgl(width, height)
        try {
            for ((name, path) in list["scenes"]!!.obj!!.map) {
                val doc = Document.load(asset(path.str!!))
                val scene = Scene3DEvaluator.prepare(doc, resolveColor = (doc.theme ?: theme).colorResolver(Appearance.Light))
                val pose = Scene3DEvaluator.evaluateState(scene, scene.initialState)
                val renderer = Scene3DGLSurfaceView.GLSceneRenderer({ scene }, { pose }) { _, _ -> }
                renderer.onSurfaceCreated(null, null)
                renderer.onSurfaceChanged(null, width, height)
                renderer.onDrawFrame(null)
                GLES20.glFinish()
                val png = File(outDir, "$name.android.png")
                png.outputStream().use { readPixels(width, height).compress(Bitmap.CompressFormat.PNG, 100, it) }
                renderer.dispose()
                assertTrue("$name rendered", png.length() > 0)
            }
        } finally {
            egl.release()
        }
    }

    /** Reads the (premultiplied, bottom-up) GL framebuffer into a top-down premultiplied ARGB_8888 bitmap. */
    private fun readPixels(width: Int, height: Int): Bitmap {
        val buf = ByteBuffer.allocateDirect(width * height * 4).order(ByteOrder.nativeOrder())
        GLES20.glReadPixels(0, 0, width, height, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, buf)
        val flipped = ByteBuffer.allocateDirect(width * height * 4).order(ByteOrder.nativeOrder())
        val row = ByteArray(width * 4)
        for (y in height - 1 downTo 0) {
            buf.position(y * width * 4)
            buf.get(row)
            flipped.put(row)
        }
        flipped.rewind()
        return Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).apply { copyPixelsFromBuffer(flipped) }
    }

    /** An ES 3 context on a pbuffer with the same RGBA8 / depth16 / 4x MSAA config the live view asks for. */
    internal class OffscreenEgl(width: Int, height: Int) {
        private val display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        private val context: android.opengl.EGLContext
        private val surface: android.opengl.EGLSurface

        init {
            val version = IntArray(2)
            check(EGL14.eglInitialize(display, version, 0, version, 1)) { "eglInitialize failed" }
            val config = chooseConfig()
            context = EGL14.eglCreateContext(
                display, config, EGL14.EGL_NO_CONTEXT,
                intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE), 0,
            )
            surface = EGL14.eglCreatePbufferSurface(
                display, config, intArrayOf(EGL14.EGL_WIDTH, width, EGL14.EGL_HEIGHT, height, EGL14.EGL_NONE), 0,
            )
            check(EGL14.eglMakeCurrent(display, surface, surface, context)) { "eglMakeCurrent failed" }
        }

        private fun chooseConfig(): EGLConfig {
            for (samples in intArrayOf(4, 2, 0)) {
                val attrs = intArrayOf(
                    EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
                    EGL14.EGL_DEPTH_SIZE, 16,
                    EGL14.EGL_RENDERABLE_TYPE, 0x40, // EGL_OPENGL_ES3_BIT_KHR
                    EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
                    EGL14.EGL_SAMPLE_BUFFERS, if (samples > 0) 1 else 0,
                    EGL14.EGL_SAMPLES, samples,
                    EGL14.EGL_NONE,
                )
                val configs = arrayOfNulls<EGLConfig>(1)
                val count = IntArray(1)
                if (EGL14.eglChooseConfig(display, attrs, 0, configs, 0, 1, count, 0) && count[0] > 0) return configs[0]!!
            }
            error("No pbuffer EGL config")
        }

        fun release() {
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
            EGL14.eglDestroySurface(display, surface)
            EGL14.eglDestroyContext(display, context)
            EGL14.eglTerminate(display)
        }
    }
}
