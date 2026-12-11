package com.brainblast.animator

import android.content.Context
import android.opengl.EGL14
import android.opengl.EGLExt
import android.os.Build
import android.os.PerformanceHintManager
import android.os.PowerManager
import android.os.Process
import android.util.Log
import android.view.animation.AnimationUtils
import kotlin.math.max
import kotlin.math.min

/**
 * Swappy-style frame pacing and ADPF (Android Dynamic Performance Framework) quality scaling for
 * [Scene3DGLSurfaceView]. Not used by the golden render test, which drives the renderer directly.
 *
 * Pacing: each frame gets an `eglPresentationTimeANDROID` stamp a fixed [LATENCY_PERIODS] after the Choreographer
 * frame its pose was evaluated for. A fast frame is then not shown early and a slow one does not shift the next.
 * Motion keeps an even cadence, because animation time and display time stay a constant distance apart.
 * When frames keep missing the display period, the pacer drops to every other vsync (swap interval 2). The
 * alternative is a mix of 1- and 2-vsync frames, which reads as judder. It probes back up after a backoff that
 * doubles each time the probe fails.
 *
 * ADPF:
 * - The GL thread reports its work duration to a PerformanceHintManager session (API 31+), so the CPU governor
 *   clocks for the frame budget instead of reacting late.
 * - Thermal headroom (API 30+) is polled at most once a second and steps [quality] with hysteresis.
 *   Level 1 shrinks the glass backdrop. Level 2 also renders at 75% and paces at interval 2.
 *   SEVERE thermal status (API 29+) jumps straight to level 2.
 *
 * Threading: [onPose] and [attach]/[detach] run on the main thread; [beginFrame]/[endFrame] on the GL thread.
 */
internal class Scene3DFramePacer(
    private val context: Context,
    /** Called on the GL thread with the new quality level (0 = full, 1 = reduced backdrop, 2 = reduced resolution). */
    private val onQualityChange: (Int) -> Unit,
) {
    @Volatile private var periodNanos = 16_666_667L
    @Volatile private var poseFrameNanos = 0L
    @Volatile private var thermalSevere = false

    // GL thread state.
    private var eglChecked = false
    private var presentationTimeSupported = false
    private var hintSession: PerformanceHintManager.Session? = null
    private var hintTargetNanos = 0L
    private var frameStart = 0L
    private var lastFrameStart = 0L
    private var lastTarget = 0L
    private var swapInterval = 1
    private val missWindow = BooleanArray(MISS_WINDOW)
    private var missIndex = 0
    private var missCount = 0
    private var probeAt = 0L
    private var probeStartedAt = 0L
    private var backoffNanos = MIN_BACKOFF_NANOS
    private var lastThermalPoll = 0L
    private var headroomHighSince = 0L
    private var headroomLowSince = 0L

    /** Current ADPF quality level; written on the GL thread. */
    @Volatile var quality = 0
        private set

    private val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    private val thermalListener: Any? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        PowerManager.OnThermalStatusChangedListener { status ->
            thermalSevere = status >= PowerManager.THERMAL_STATUS_SEVERE
        }
    } else {
        null
    }

    /** Main thread: call when the view is attached, with the display's refresh rate. */
    fun attach(refreshRateHz: Float) {
        if (refreshRateHz > 1f) periodNanos = (1_000_000_000.0 / refreshRateHz).toLong()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            (thermalListener as? PowerManager.OnThermalStatusChangedListener)?.let { powerManager?.addThermalStatusListener(it) }
        }
    }

    fun detach() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            (thermalListener as? PowerManager.OnThermalStatusChangedListener)?.let { powerManager?.removeThermalStatusListener(it) }
        }
    }

    /**
     * Main thread, from the pose listener: records the Choreographer frame time the pose was evaluated for.
     * Choreographer locks the animation clock to that frame time while it runs frame callbacks; the clock is
     * CLOCK_MONOTONIC, the same base `eglPresentationTimeANDROID` takes.
     */
    fun onPose() {
        poseFrameNanos = AnimationUtils.currentAnimationTimeMillis() * 1_000_000L
    }

    /** GL thread: call at the start of `onDrawFrame`. */
    fun beginFrame() {
        if (!eglChecked) setUpOnGlThread()
        frameStart = System.nanoTime()
    }

    /** GL thread: call at the end of `onDrawFrame`, before GLSurfaceView swaps. */
    fun endFrame() {
        val now = System.nanoTime()
        val period = periodNanos
        reportWork(now - frameStart, period)
        trackCadence(period)
        pollThermal(now)
        stampPresentationTime(now, period)
    }

    /** GL thread: the surface is going away; the next frame re-queries EGL. */
    fun onSurfaceLost() {
        eglChecked = false
        lastTarget = 0L
        lastFrameStart = 0L
    }

    fun release() {
        hintSession?.close()
        hintSession = null
    }

    private fun setUpOnGlThread() {
        eglChecked = true
        val display = EGL14.eglGetCurrentDisplay()
        val exts = if (display != EGL14.EGL_NO_DISPLAY) EGL14.eglQueryString(display, EGL14.EGL_EXTENSIONS) ?: "" else ""
        presentationTimeSupported = exts.contains("EGL_ANDROID_presentation_time")
        if (hintSession == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val manager = context.getSystemService(Context.PERFORMANCE_HINT_SERVICE) as? PerformanceHintManager
            hintTargetNanos = periodNanos
            hintSession = runCatching { manager?.createHintSession(intArrayOf(Process.myTid()), hintTargetNanos) }.getOrNull()
        }
        Log.i(
            TAG,
            "Scene3D pacing: presentationTime=$presentationTimeSupported hintSession=${hintSession != null} " +
                "thermalHeadroom=${Build.VERSION.SDK_INT >= Build.VERSION_CODES.R} period=${periodNanos / 1000}us",
        )
    }

    private fun reportWork(workNanos: Long, period: Long) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        val session = hintSession ?: return
        val target = period * swapInterval
        if (target != hintTargetNanos) {
            hintTargetNanos = target
            runCatching { session.updateTargetWorkDuration(target) }
        }
        if (workNanos > 0) runCatching { session.reportActualWorkDuration(workNanos) }
    }

    private fun trackCadence(period: Long) {
        val interval = frameStart - lastFrameStart
        lastFrameStart = frameStart
        // Only back-to-back frames say anything about cadence; a gap means the animation was idle.
        if (interval <= 0 || interval > 3 * period) return
        val missed = interval > period * swapInterval + period / 2
        if (missWindow[missIndex]) missCount--
        missWindow[missIndex] = missed
        if (missed) missCount++
        missIndex = (missIndex + 1) % MISS_WINDOW

        val now = frameStart
        if (swapInterval == 1 && missCount >= MISS_THRESHOLD) {
            // A probe that fails quickly doubles the wait before the next one.
            backoffNanos = if (probeStartedAt != 0L && now - probeStartedAt < PROBE_GRACE_NANOS) {
                min(backoffNanos * 2, MAX_BACKOFF_NANOS)
            } else {
                MIN_BACKOFF_NANOS
            }
            setSwapInterval(2)
            probeAt = now + backoffNanos
        } else if (swapInterval == 2 && quality < 2 && now >= probeAt) {
            setSwapInterval(1)
            probeStartedAt = now
        }
    }

    private fun setSwapInterval(interval: Int) {
        swapInterval = interval
        missWindow.fill(false)
        missCount = 0
        lastTarget = 0L
    }

    private fun pollThermal(now: Long) {
        var level = quality
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && now - lastThermalPoll >= THERMAL_POLL_NANOS) {
            lastThermalPoll = now
            // 0 = cool, 1 = throttling now; the forecast covers the next few seconds of sustained load.
            val headroom = powerManager?.getThermalHeadroom(THERMAL_FORECAST_SECONDS) ?: Float.NaN
            if (!headroom.isNaN()) {
                val target = when {
                    headroom >= 0.95f -> 2
                    headroom >= 0.85f -> 1
                    else -> 0
                }
                if (target > level) {
                    // Step down promptly but not on a single sample.
                    if (headroomHighSince == 0L) headroomHighSince = now
                    if (now - headroomHighSince >= THERMAL_STEP_DOWN_NANOS) level = target
                } else {
                    headroomHighSince = 0L
                }
                if (level > 0 && headroom < RECOVER_BELOW[level]) {
                    // Step back up only after a sustained cool period.
                    if (headroomLowSince == 0L) headroomLowSince = now
                    if (now - headroomLowSince >= THERMAL_RECOVER_NANOS) {
                        level--
                        headroomLowSince = 0L
                    }
                } else {
                    headroomLowSince = 0L
                }
            }
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            // No headroom reading: follow the thermal status alone.
            level = if (thermalSevere) 2 else 0
        } else if (thermalSevere) {
            level = 2
        }
        if (level != quality) {
            quality = level
            if (level >= 2 && swapInterval == 1) setSwapInterval(2)
            probeAt = now + backoffNanos
            onQualityChange(level)
        }
    }

    private fun stampPresentationTime(now: Long, period: Long) {
        if (!presentationTimeSupported) return
        val poseTime = poseFrameNanos
        // A frame without a fresh pose (scene swap, resize) has nothing to pace against.
        if (poseTime <= 0L || now - poseTime > STALE_POSE_PERIODS * period) return
        // Half a period early so SurfaceFlinger latches it for the vsync at poseTime + LATENCY_PERIODS * period.
        var target = poseTime + LATENCY_PERIODS * period - period / 2
        if (swapInterval == 2 && lastTarget != 0L) target = max(target, lastTarget + 2 * period)
        // Never hold a buffer back more than a few periods (clock or refresh-rate surprises).
        target = min(target, now + MAX_AHEAD_PERIODS * period)
        lastTarget = target
        val display = EGL14.eglGetCurrentDisplay()
        val surface = EGL14.eglGetCurrentSurface(EGL14.EGL_DRAW)
        if (display == EGL14.EGL_NO_DISPLAY || surface == EGL14.EGL_NO_SURFACE) return
        EGLExt.eglPresentationTimeANDROID(display, surface, target)
    }

    private companion object {
        const val TAG = "Scene3DFramePacer"
        /** Display latency, in vsync periods, from a pose's Choreographer frame to its presentation. */
        const val LATENCY_PERIODS = 2
        const val MAX_AHEAD_PERIODS = 4
        const val STALE_POSE_PERIODS = 4
        const val MISS_WINDOW = 30
        const val MISS_THRESHOLD = 6
        const val MIN_BACKOFF_NANOS = 2_000_000_000L
        const val MAX_BACKOFF_NANOS = 16_000_000_000L
        const val PROBE_GRACE_NANOS = 1_000_000_000L
        const val THERMAL_POLL_NANOS = 1_000_000_000L
        const val THERMAL_FORECAST_SECONDS = 10
        const val THERMAL_STEP_DOWN_NANOS = 2_000_000_000L
        const val THERMAL_RECOVER_NANOS = 10_000_000_000L
        /** Headroom below which level n steps back to n - 1 (hysteresis under the 0.85 / 0.95 step-down marks). */
        val RECOVER_BELOW = floatArrayOf(0f, 0.75f, 0.88f)
    }
}
