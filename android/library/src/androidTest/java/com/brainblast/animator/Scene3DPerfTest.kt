package com.brainblast.animator

import android.opengl.GLES20
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.sin

@RunWith(AndroidJUnit4::class)
class Scene3DPerfTest {
    @Test
    fun benchmark() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        assumeTrue("Run the Agimator perf command", "input.json" in instrumentation.context.assets.list("bba/perf").orEmpty())
        val input = instrumentation.context.assets.open("bba/perf/input.json").bufferedReader().use {
            JSONObject(it.readText())
        }
        val doc = Document.load(input.getJSONObject("doc").toString())
        val theme = AnimatorTheme.load(input.getJSONObject("theme").toString())
        val resolveColor = (doc.theme ?: theme).colorResolver(Appearance.Light)
        val scene = Scene3DEvaluator.prepare(doc, resolveColor = resolveColor)
        val state = if (input.isNull("state")) scene.initialState else input.getString("state")
        require(state == scene.initialState || state in scene.states) { "Unknown scene3d state: $state" }
        val config = scene.states[state]
        val idle = scene.idle?.takeIf { it.whenState?.contains(state) != false }
        val timelineName = config?.timeline ?: idle?.timeline
        val speed = if (config?.timeline != null) config.speed else idle?.speed ?: 1.0
        val timeline = timelineName?.let { Preparer.prepare(doc, it, resolveColor = resolveColor) }
        val base = Scene3DEvaluator.evaluateState(scene, state)
        val joints = scene.nodeMap.values.flatMap { it.skin?.joints.orEmpty() }.distinct().sorted()
            .ifEmpty { base.nodes.keys.sorted().take(1) }
        var pose = base
        var time = 0.0
        val frames = input.getInt("frames")
        val width = input.getInt("width")
        val height = input.getInt("height")
        val egl = Scene3DGoldenRenderTest.OffscreenEgl(width, height)
        val renderer = Scene3DGLSurfaceView.GLSceneRenderer({ scene }, { pose }, { time }) { _, _ -> }
        val profiler = Scene3DFrameProfiler(frames)
        renderer.frameProfiler = profiler
        val totals = JSONArray()
        val waits = JSONArray()
        val cpu = JSONArray()
        val backend = GLES20.glGetString(GLES20.GL_RENDERER)
        try {
            renderer.onSurfaceCreated(null, null)
            renderer.onSurfaceChanged(null, width, height)
            for (frame in 0 until frames + 5) {
                time = frame / 60.0
                renderer.rigTimeSec = time
                pose = if (timeline != null && timeline.duration > 0) {
                    val sample = Sampler.timeline(timeline, (time * timeline.fps * speed) % timeline.duration)
                    Scene3DEvaluator.evaluateIdleFrame(scene, base, sample)
                } else {
                    val nodes = base.nodes.toMutableMap()
                    for (joint in joints) {
                        val node = nodes[joint] ?: continue
                        nodes[joint] = node.copy(rotateZ = node.rotateZ + 0.03 * sin(frame * 0.7))
                    }
                    base.copy(nodes = nodes)
                }
                val start = System.nanoTime()
                renderer.onDrawFrame(null)
                val submitted = System.nanoTime()
                GLES20.glFinish()
                val end = System.nanoTime()
                if (frame >= 5) {
                    totals.put((end - start) / 1e6)
                    waits.put((end - submitted) / 1e6)
                    cpu.put((submitted - start) / 1e6)
                }
            }
            val samples = JSONArray()
            val measured = profiler.samples()
            check(measured.size == frames) { "The GLES renderer did not record all frames" }
            measured.forEachIndexed { index, frame ->
                val phases = JSONObject(frame.phases).put("total", totals.getDouble(index))
                samples.put(JSONObject().put("phases", phases).put("counters", JSONObject(frame.counters)))
            }
            val result = JSONObject().put("samples", samples).put("waits", waits).put("cpu", cpu).put("backend", backend)
            File(instrumentation.targetContext.getExternalFilesDir(null), input.getString("resultName")).writeText(result.toString())
        } finally {
            renderer.dispose()
            egl.release()
        }
    }
}
