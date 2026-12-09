package com.brainblast.animator

import android.content.Context
import android.provider.Settings
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.platform.LocalContext
import kotlin.math.min

/**
 * Plays one timeline of a document on Compose's frame clock. Targets read
 * its values in their draw phase ([animatorTarget], [AnimatorScene]), so a
 * playing timeline redraws without recomposing. Matches iOS `BBAPlayer`:
 * targets rest until [play], show frame 0 during a delay, hold the last
 * frame afterwards, and follow the file's Reduce Motion policy.
 */
@Stable
class AnimatorPlayer(
    val document: Document,
    timelineName: String,
    private val params: Map<String, Double> = emptyMap(),
    private val resolveColor: ColorResolver = Preparer.defaultColors(document),
    private val reduceMotion: Boolean = false,
) {
    private val prepared = HashMap<String, Timeline>()
    private val cueHandlers = LinkedHashMap<String, MutableList<(Cue) -> Unit>>()
    private val endHandlers = mutableListOf<() -> Unit>()
    private var cachedFrame = Double.NaN
    private var cachedTimeline: Timeline? = null
    private var cachedValues: Frame = emptyMap()

    /** The timeline on screen. A sequence swaps it as it plays. */
    var timeline: Timeline by mutableStateOf(prepare(chooseTimeline(timelineName)))
        private set

    /** The playhead in frames, or -1 while the targets rest. */
    var frame: Double by mutableDoubleStateOf(-1.0)
        private set

    /** True while the clock runs. */
    var isPlaying: Boolean by mutableStateOf(false)
        private set

    /** False once a timeline ends, so its particles leave the scene. */
    var showsParticles: Boolean by mutableStateOf(true)
        private set

    private fun chooseTimeline(name: String): String {
        val policy = document.reduceMotion
        return if (reduceMotion && policy is ReduceMotion.PlayTimeline) policy.timeline else name
    }

    private fun prepare(name: String): Timeline = prepared.getOrPut(name) { Preparer.prepare(document, name, params, resolveColor) }

    /** Calls [handler] for every cue named [emit], or every cue for `"*"`. */
    fun on(emit: String, handler: (Cue) -> Unit) {
        cueHandlers.getOrPut(emit) { mutableListOf() } += handler
    }

    /** Calls [handler] for a generated cue name. */
    fun on(cue: AnimatorName, handler: (Cue) -> Unit) = on(cue.id, handler)

    /** Calls [handler] when a timeline finishes, or right away when Reduce Motion skips it. */
    fun onEnd(handler: () -> Unit) {
        endHandlers += handler
    }

    /** Every animated value at the playhead, by target then prop. Empty while resting. Reading it subscribes to the playhead. */
    fun values(): Frame {
        val at = frame
        val current = timeline
        if (at < 0) return emptyMap()
        if (at != cachedFrame || current !== cachedTimeline) {
            cachedValues = Sampler.timeline(current, at)
            cachedFrame = at
            cachedTimeline = current
        }
        return cachedValues
    }

    /** One target's values at the playhead, for drawing it or for its `x-` props. */
    fun values(target: String): Map<String, Value>? = values()[target]

    /** Puts every target back at rest. */
    fun stop() {
        frame = -1.0
        isPlaying = false
    }

    /** Shows [at] without playing, for scrubbing and previews. */
    fun seek(at: Double) {
        showsParticles = true
        frame = at.coerceIn(0.0, timeline.duration)
    }

    /**
     * Plays the timeline from the start after [delaySeconds] and returns when
     * it ends. Cancelling the calling coroutine stops the clock and leaves
     * the frame it reached.
     */
    suspend fun play(delaySeconds: Double = 0.0) {
        if (skipForReduceMotion()) return
        run(timeline, delaySeconds)
        finish()
    }

    /**
     * Plays a sequence's timelines back to back in seeded random order until
     * cancelled. Under Reduce Motion it plays one pick and stops.
     */
    suspend fun playSequence(sequence: String) {
        val names = document.sequences[sequence]?.random ?: throw IllegalArgumentException("${document.name} has no sequence named \"$sequence\"")
        val seed = Sampler.sequenceSeed(document, sequence, params)
        var previous: Int? = null
        var index = 0
        while (true) {
            val pick = Sampler.sequenceTimeline(document, sequence, seed, index, previous)
            previous = pick
            index += 1
            timeline = prepare(names[pick])
            if (skipForReduceMotion()) return
            run(timeline, 0.0)
            finish()
            if (reduceMotion) return
        }
    }

    /** [playSequence] for a generated sequence name. */
    suspend fun playSequence(sequence: AnimatorName) = playSequence(sequence.id)

    private fun skipForReduceMotion(): Boolean {
        if (!reduceMotion) return false
        when (timeline.reduceMotion) {
            is ReduceMotion.PlayTimeline -> return false
            ReduceMotion.Skip -> stop()
            ReduceMotion.SkipToEnd -> {
                showsParticles = false
                frame = timeline.duration
                Sampler.cuesBetween(timeline, -1.0, timeline.duration).filterNot { isSensory(it.emit) }.forEach(::emit)
            }
        }
        finish()
        return true
    }

    private suspend fun run(playing: Timeline, delaySeconds: Double) {
        showsParticles = true
        frame = 0.0
        isPlaying = true
        var lastFrame = -1.0
        try {
            var now = withFrameNanos { it }
            val begin = now + (delaySeconds * 1e9).toLong()
            while (true) {
                val elapsed = (now - begin) / 1e9
                if (elapsed >= 0) {
                    val at = min(elapsed * playing.fps, playing.duration)
                    frame = at
                    val due = Sampler.cuesBetween(playing, lastFrame, at)
                    lastFrame = at
                    due.forEach(::emit)
                    if (at >= playing.duration) break
                }
                now = withFrameNanos { it }
            }
            showsParticles = false
        } finally {
            isPlaying = false
        }
    }

    private fun finish() {
        endHandlers.forEach { it() }
    }

    private fun emit(cue: Cue) {
        cueHandlers[cue.emit]?.forEach { it(cue) }
        cueHandlers["*"]?.forEach { it(cue) }
    }

    companion object {
        /** True for cues that only make sense while motion plays, which Reduce Motion drops. */
        fun isSensory(emit: String): Boolean = emit.startsWith("haptic.") || emit.startsWith("sound.")

        /** The system's "Remove animations" setting, Android's Reduce Motion. */
        fun systemReduceMotion(context: Context): Boolean =
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

/** Remembers a player for [timeline] of [document], following the system's Reduce Motion setting. */
@Composable
fun rememberAnimatorPlayer(
    document: Document,
    timeline: String,
    params: Map<String, Double> = emptyMap(),
    resolveColor: ColorResolver? = null,
): AnimatorPlayer {
    val context = LocalContext.current
    val appearance = AnimatorTheme.appearance()
    val colors = resolveColor ?: document.theme?.colorResolver(appearance) ?: Preparer.placeholderColor
    return remember(document, timeline, params, colors) {
        AnimatorPlayer(document, timeline, params, colors, AnimatorPlayer.systemReduceMotion(context))
    }
}
