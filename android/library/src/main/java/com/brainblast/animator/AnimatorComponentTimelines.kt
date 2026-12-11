package com.brainblast.animator

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue

/**
 * Plays an [AnimatorComponent]'s own timelines (spec §7.1). Pass it as the
 * component's `timelines`, then call [play] (from a click, an effect or a
 * test); cues arrive through the component's `onEvent` and `onCue`.
 */
class ComponentTimelineController {
    /** What the component shows: a timeline playing from its start, or one frozen at a frame. */
    internal data class Request(
        val name: String,
        val params: Map<String, Double>,
        val frozenAt: Double?,
        val serial: Int,
        val blendIn: BlendSpec? = null,
        val blendOut: BlendSpec? = null,
        val then: String = "resumeStateTimeline",
        val isStateTimeline: Boolean = false,
    )

    internal var request by mutableStateOf<Request?>(null)
        private set
    private var serial = 0

    /** Plays the timeline [name] on top of the component's state; playing again restarts. At the end the state's look is back, or the last frame stays when the timeline holds. */
    fun play(
        name: String,
        params: Map<String, Double> = emptyMap(),
        blendIn: BlendSpec? = null,
        blendOut: BlendSpec? = null,
        then: String = "resumeStateTimeline",
    ) {
        serial += 1
        request = Request(name, params, null, serial, blendIn, blendOut, then, false)
    }

    internal fun playStateTimeline(
        name: String,
        blendIn: BlendSpec? = null,
        blendOut: BlendSpec? = null,
    ) {
        serial += 1
        request = Request(name, emptyMap(), null, serial, blendIn, blendOut, "resumeStateTimeline", true)
    }

    /** Shows the timeline [name] frozen at [frame], for previews and screenshots; null goes back to the state. */
    fun showFrame(name: String?, frame: Double = 0.0, params: Map<String, Double> = emptyMap()) {
        serial += 1
        request = name?.let { Request(it, params, frame, serial) }
    }

    /** Stops a playing timeline and shows the state's look. */
    fun stop() {
        request = null
    }

    internal fun finished(done: Request) {
        if (request == done) request = null
    }

    /** A holding timeline ended: it stays frozen on [frame], its last. */
    internal fun held(done: Request, frame: Double) {
        if (request == done) request = done.copy(frozenAt = frame)
    }
}

/** A [ComponentTimelineController] that lives as long as the composition. */
@Composable
fun rememberComponentTimelineController(): ComponentTimelineController = remember { ComponentTimelineController() }
