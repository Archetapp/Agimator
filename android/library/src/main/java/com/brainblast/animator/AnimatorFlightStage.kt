package com.brainblast.animator

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.min

/**
 * Shared-element flight coordinator for Jetpack Compose: flies a single persistent element
 * (such as an `AnimatorScene3D`) between registered source and destination slots using a
 * BrainblastAnimator flight timeline (`scene3d.flight.timeline`).
 */
class AnimatorFlightStageController(
    val document: Document,
    private val scope: CoroutineScope,
) {
    private val cfg = document.scene3d?.flight
    private val timelineName = cfg?.timeline ?: "bookFlight"
    private val targetName = cfg?.target ?: "transition"
    private val progressProp = cfg?.progressProp ?: "x-flight"
    val baseStageSize: Float = (cfg?.baseStageSize ?: 224.0).toFloat()

    private val slots = HashMap<String, Rect>()
    private var flightJob: Job? = null

    var isVisible: Boolean by mutableStateOf(false)
        private set
    var isFlying: Boolean by mutableStateOf(false)
        private set
    var hiddenSourceKey: String? by mutableStateOf(null)
        private set
    var centerX: Float by mutableFloatStateOf(0f)
        private set
    var centerY: Float by mutableFloatStateOf(0f)
        private set
    var scale: Float by mutableFloatStateOf(1f)
        private set

    fun registerSlot(key: String, rect: Rect) {
        if (rect.width > 8f && rect.height > 8f) slots[key] = rect
    }

    fun fly(fromKey: String?, toKey: String, onComplete: (() -> Unit)? = null) {
        val toRect = slots[toKey] ?: return
        val fromRect = fromKey?.let { slots[it] }
        val startX = fromRect?.center?.x ?: centerX
        val startY = fromRect?.center?.y ?: centerY
        val startScale = if (fromRect != null) fromRect.width / baseStageSize else scale
        val endX = toRect.center.x
        val endY = toRect.center.y
        val endScale = toRect.width / baseStageSize

        flightJob?.cancel()
        hiddenSourceKey = fromKey
        isVisible = true
        isFlying = true
        centerX = startX
        centerY = startY
        scale = startScale

        val prepared = Preparer.prepare(document, timelineName)
        flightJob = scope.launch {
            var startNanos = -1L
            while (true) {
                val frame = withFrameNanos { nanos ->
                    if (startNanos < 0L) startNanos = nanos
                    ((nanos - startNanos) / 1_000_000_000.0) * prepared.fps
                }
                val clamped = min(frame, prepared.duration)
                val sampled = Sampler.timeline(prepared, clamped)
                val t = (sampled[targetName]?.get(progressProp)?.scalar ?: 1.0).toFloat()
                centerX = startX + (endX - startX) * t
                centerY = startY + (endY - startY) * t
                scale = startScale + (endScale - startScale) * t
                if (clamped >= prepared.duration) break
            }
            centerX = endX
            centerY = endY
            scale = endScale
            isFlying = false
            onComplete?.invoke()
        }
    }

    fun hide() {
        flightJob?.cancel()
        isVisible = false
        isFlying = false
        hiddenSourceKey = null
    }
}

@Composable
fun rememberAnimatorFlightStageController(document: Document): AnimatorFlightStageController {
    val scope = rememberCoroutineScope()
    return remember(document.name) { AnimatorFlightStageController(document, scope) }
}

/** Registers a Composable's window bounds under [slotKey] for [controller]. */
fun Modifier.animatorFlightSlot(controller: AnimatorFlightStageController, slotKey: String): Modifier =
    onGloballyPositioned { coords -> controller.registerSlot(slotKey, coords.boundsInWindow()) }
