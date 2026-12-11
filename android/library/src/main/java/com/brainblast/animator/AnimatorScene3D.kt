package com.brainblast.animator

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/**
 * Interactive Compose controller for any BrainblastAnimator `scene3d` document.
 * Evaluates states, spring transitions, peeling-sheet actions, orbit gestures, and tap rules.
 */
class Scene3DController(
    val document: Document,
    private val scope: CoroutineScope,
    params: Map<String, Double> = emptyMap(),
    private val resolveColor: ColorResolver? = null,
    private val colorSlots: MutableMap<String, List<Double>> = LinkedHashMap(),
    private val imageSlots: MutableMap<String, ImageBitmap> = LinkedHashMap(),
    props: Map<String, Json> = emptyMap(),
    private val onEvent: ((String) -> Unit)? = null,
    private val onCue: ((String, Double?) -> Unit)? = null,
    /** Reduce Motion: `springFollow` secondary motion rests on its goals (spec/scene3d.md §6.3.1). */
    val reduceMotion: Boolean = false,
) {
    /** Optional profiler for frames from the OpenGL renderer. */
    @Volatile var frameProfiler: Scene3DFrameProfiler? = null

    private val allParams: Map<String, Double> = params
    private val effectiveResolveColor: ColorResolver? = resolveColor ?: document.theme?.colorResolver(Appearance.Light)
    private val timelineParams: Map<String, Double> =
        params.filterKeys { it == "unit" || it in document.params }
    private val currentProps: MutableMap<String, Json> = LinkedHashMap(props)

    var scene: Scene3D by mutableStateOf(
        Scene3DEvaluator.prepare(document, params, effectiveResolveColor, colorSlots, currentProps),
    )
        private set

    var currentState: String by mutableStateOf(scene.initialState)
        private set

    private var _currentRestPose: Scene3DEvaluatedPose = Scene3DEvaluator.evaluateState(scene, scene.initialState)
    private var _currentPose: Scene3DEvaluatedPose = _currentRestPose
    /** The last pose drawn: [currentPose] with animation layers applied (rig constraints are solved by the renderer). */
    private var _shownPose: Scene3DEvaluatedPose? = null
    private var composePoseState: Scene3DEvaluatedPose by mutableStateOf(_currentPose)
    private val poseListeners = ArrayList<(Scene3DEvaluatedPose) -> Unit>(2)

    /** The evaluated pose (state, loops, transitions, actions), before animation layers. */
    val currentPose: Scene3DEvaluatedPose
        get() = _currentPose

    /** The pose last drawn, with animation layers applied on top of [currentPose]. */
    val presentedPose: Scene3DEvaluatedPose
        get() = _shownPose ?: _currentPose

    /** Read by the fallback Compose Canvas renderer so it redraws without forcing GL TextureView recompositions. */
    internal val observedCanvasPose: Scene3DEvaluatedPose
        get() = composePoseState

    internal fun hasActiveAnimation(): Boolean =
        idleJob?.isActive == true || transitionJob?.isActive == true || actionJob?.isActive == true

    internal fun addPoseListener(listener: (Scene3DEvaluatedPose) -> Unit) {
        if (listener !in poseListeners) poseListeners += listener
    }

    internal fun removePoseListener(listener: (Scene3DEvaluatedPose) -> Unit) {
        poseListeners.remove(listener)
    }

    /** Publishes [next] as the current pose and draws it with animation layers applied (web `present`). */
    private fun publishPose(next: Scene3DEvaluatedPose, nowNanos: Long = System.nanoTime()) {
        _currentPose = next
        val shown = layeredPose(next, nowNanos / 1_000_000.0)
        _shownPose = shown
        if (poseListeners.isNotEmpty()) {
            for (i in poseListeners.indices) poseListeners[i](shown)
        } else {
            composePoseState = shown
        }
        ensurePresentLoop()
    }

    fun setProps(newProps: Map<String, Json>) {
        currentProps.putAll(newProps)
        scene = Scene3DEvaluator.prepare(document, allParams, effectiveResolveColor, colorSlots, currentProps)
        adoptRebuiltScene()
        _currentRestPose = Scene3DEvaluator.evaluateState(scene, currentState, orbitYaw, orbitPitch)
        publishPose(applyActiveLoopToPose(_currentRestPose, System.nanoTime()))
    }

    private var orbitYaw = 0.0
    private var orbitPitch = 0.0
    private var transitionJob: Job? = null
    private var transitionBlendingLoops = false
    private var actionJob: Job? = null
    private var idleJob: Job? = null
    private var activeLoopPrepared: Timeline? = null
    private var activeLoopName: String? = null
    private var activeLoopSpeed: Double = 1.0
    private var activeLoopStartNanos: Long = -1L
    private val loopClockOrigins = LinkedHashMap<String, Long>()

    /** Animation layer playback (spec/scene3d.md §6.7), keyed by layer name. */
    private data class LayerRuntime(
        val layer: Scene3DLayer,
        val timeline: String,
        val prepared: Timeline,
        val startMs: Double,
        val fadeFrom: Double,
        val fadeTo: Double,
        val fadeStartMs: Double,
        val fadeMs: Double,
        val stopAfterFade: Boolean,
    )

    /** A layer now playing: its name, timeline and current weight. */
    data class PlayingLayer(val name: String, val timeline: String, val weight: Double)

    private val layerRuntimes = LinkedHashMap<String, LayerRuntime>()
    /** Keeps frames coming while layers play or springs settle, when no loop, transition or action draws them. */
    private var presentJob: Job? = null

    /** Set by the GL view: true while its rig's springs are still moving (spec/scene3d.md §6.3.1). */
    @Volatile internal var rigUnsettledProbe: (() -> Boolean)? = null

    init {
        for (layer in scene.layers) {
            layer.timeline?.let { startLayer(layer.name, it, layer.weight, 0.0) }
        }
        syncIdleLoop()
        if (layerRuntimes.isNotEmpty()) publishPose(_currentPose)
    }

    private fun nowMs(): Double = System.nanoTime() / 1_000_000.0

    // MARK: Animation layers (spec/scene3d.md §6.7)

    private fun hasActiveLayers(): Boolean = layerRuntimes.values.any { it.layer.activeIn(currentState) }

    private fun startLayer(name: String, timeline: String, weight: Double, blendMs: Double): Boolean {
        val layer = scene.layers.firstOrNull { it.name == name } ?: return false
        if (timeline !in document.timelines) return false
        val prepared = try {
            Preparer.prepare(document, timeline, params = timelineParams, resolveColor = resolveColor ?: Preparer.defaultColors(document))
        } catch (_: Exception) {
            return false
        }
        val now = nowMs()
        val prev = layerRuntimes[name]
        val from = if (prev != null) layerWeightAt(prev, now) else 0.0
        layerRuntimes[name] = LayerRuntime(
            layer = layer,
            timeline = timeline,
            prepared = prepared,
            startMs = if (prev?.timeline == timeline) prev.startMs else now,
            fadeFrom = if (blendMs > 0) from else weight,
            fadeTo = weight,
            fadeStartMs = now,
            fadeMs = max(0.0, blendMs),
            stopAfterFade = false,
        )
        return true
    }

    private fun layerWeightAt(rt: LayerRuntime, now: Double): Double {
        if (rt.fadeMs <= 0) return rt.fadeTo
        val u = min(1.0, max(0.0, (now - rt.fadeStartMs) / rt.fadeMs))
        return rt.fadeFrom + (rt.fadeTo - rt.fadeFrom) * u
    }

    /** Applies every playing layer, in document order, on top of [pose]. */
    private fun layeredPose(pose: Scene3DEvaluatedPose, now: Double): Scene3DEvaluatedPose {
        if (layerRuntimes.isEmpty()) return pose
        var out = pose
        for (layer in scene.layers) {
            val rt = layerRuntimes[layer.name] ?: continue
            if (!layer.activeIn(currentState)) continue
            val weight = layerWeightAt(rt, now)
            if (rt.stopAfterFade && now - rt.fadeStartMs >= rt.fadeMs) {
                layerRuntimes.remove(layer.name)
                continue
            }
            if (weight <= 0 || rt.prepared.duration <= 0) continue
            val elapsedSec = max(0.0, (now - rt.startMs) * 0.001)
            val f = (elapsedSec * rt.prepared.fps * layer.speed) % rt.prepared.duration
            out = Scene3DEvaluator.applyLayer(scene, _currentRestPose, out, layer, Sampler.timeline(rt.prepared, f), weight)
        }
        return out
    }

    private fun present() = publishPose(_currentPose)

    /**
     * Plays [timeline] (default: the layer's own) on animation layer [name], fading its weight in over [blendMs]
     * (spec/scene3d.md §6.7). Returns false for an unknown layer or timeline.
     */
    fun playLayer(name: String, timeline: String? = null, blendMs: Double = 0.0, weight: Double? = null): Boolean {
        val layer = scene.layers.firstOrNull { it.name == name } ?: return false
        val tl = timeline ?: layer.timeline ?: return false
        val ok = startLayer(name, tl, max(0.0, min(1.0, weight ?: layer.weight)), blendMs)
        if (ok) present()
        return ok
    }

    /** Fades animation layer [name] out over [blendMs] and stops it. */
    fun stopLayer(name: String, blendMs: Double = 0.0) {
        val rt = layerRuntimes[name] ?: return
        val now = nowMs()
        if (blendMs <= 0) {
            layerRuntimes.remove(name)
        } else {
            layerRuntimes[name] = rt.copy(fadeFrom = layerWeightAt(rt, now), fadeTo = 0.0, fadeStartMs = now, fadeMs = blendMs, stopAfterFade = true)
        }
        present()
    }

    /** Moves animation layer [name]'s weight (0–1) to [weight] over [blendMs]. */
    fun setLayerWeight(name: String, weight: Double, blendMs: Double = 0.0) {
        val rt = layerRuntimes[name] ?: return
        val now = nowMs()
        layerRuntimes[name] = rt.copy(
            fadeFrom = layerWeightAt(rt, now),
            fadeTo = max(0.0, min(1.0, weight)),
            fadeStartMs = now,
            fadeMs = max(0.0, blendMs),
            stopAfterFade = false,
        )
        present()
    }

    /** Names, timelines and weights of the layers now playing. */
    val playingLayers: List<PlayingLayer>
        get() {
            val now = nowMs()
            return layerRuntimes.values.map { PlayingLayer(it.layer.name, it.timeline, layerWeightAt(it, now)) }
        }

    /** After a re-prepare: playing layers rebind to the new layer definitions (the renderer resets its springs). */
    private fun adoptRebuiltScene() {
        for ((name, rt) in layerRuntimes.entries.toList()) {
            val layer = scene.layers.firstOrNull { it.name == name }
            if (layer != null) layerRuntimes[name] = rt.copy(layer = layer) else layerRuntimes.remove(name)
        }
    }

    /** Called by the GL view while its rig's springs are unsettled: keep drawing until they rest. */
    internal fun requestRigFrames() = ensurePresentLoop()

    private fun needsPresentLoop(): Boolean = hasActiveLayers() || rigUnsettledProbe?.invoke() == true

    private fun ensurePresentLoop() {
        if (presentJob?.isActive == true || !needsPresentLoop()) return
        presentJob = scope.launch {
            while (true) {
                val nanos = withFrameNanos { it }
                // Springs settled and no layer plays: sleep until the next change wakes the loop.
                if (!needsPresentLoop()) break
                // Loops, transitions and actions publish (and layer) their own frames; only fill the gaps.
                if (idleJob?.isActive == true || transitionJob?.isActive == true || actionJob?.isActive == true) continue
                publishPose(_currentPose, nanos)
            }
        }
    }

    private fun resolveActiveLoopConfig(): Pair<String, Double>? {
        val st = scene.states[currentState]
        if (st?.timeline != null && st.timeline in document.timelines) {
            return st.timeline to st.speed
        }
        val idle = scene.idle
        if (idle != null && idle.timeline in document.timelines) {
            if (idle.whenState == null || currentState in idle.whenState) {
                return idle.timeline to idle.speed
            }
        }
        return null
    }

    private fun prepareActiveLoop() {
        val cfg = resolveActiveLoopConfig()
        if (cfg == null) {
            activeLoopPrepared = null
            activeLoopName = null
            return
        }
        val (timelineName, speed) = cfg
        if (activeLoopName != timelineName || activeLoopPrepared == null) {
            val prepared = try {
                Preparer.prepare(document, timelineName, params = timelineParams, resolveColor = resolveColor ?: Preparer.defaultColors(document))
            } catch (_: Exception) {
                activeLoopPrepared = null
                activeLoopName = null
                return
            }
            if (prepared.duration <= 0.0) {
                activeLoopPrepared = null
                activeLoopName = null
                return
            }
            activeLoopPrepared = prepared
            activeLoopName = timelineName
            activeLoopStartNanos = loopClockOrigins[timelineName] ?: -1L
        }
        activeLoopSpeed = speed
    }

    private fun applyActiveLoopToPose(rest: Scene3DEvaluatedPose, nowNanos: Long): Scene3DEvaluatedPose {
        val prepared = activeLoopPrepared
        if (prepared != null && prepared.duration > 0.0) {
            if (activeLoopStartNanos < 0L) {
                activeLoopStartNanos = nowNanos
                activeLoopName?.let { loopClockOrigins[it] = nowNanos }
            }
            val elapsedSec = max(0.0, (nowNanos - activeLoopStartNanos) / 1_000_000_000.0)
            val f = (elapsedSec * prepared.fps * activeLoopSpeed) % prepared.duration
            val idleFrame = Sampler.timeline(prepared, f)
            return Scene3DEvaluator.evaluateIdleFrame(scene, rest, idleFrame)
        }
        return rest
    }

    private fun evaluateLiveBasePose(nowNanos: Long): Scene3DEvaluatedPose {
        val rest = Scene3DEvaluator.evaluateState(scene, currentState, orbitYaw, orbitPitch)
        return applyActiveLoopToPose(rest, nowNanos)
    }

    private fun syncIdleLoop() {
        idleJob?.cancel()
        idleJob = null
        prepareActiveLoop()
        val prepared = activeLoopPrepared ?: return
        val timelineName = activeLoopName ?: return
        idleJob = scope.launch {
            var cachedScene: Scene3D? = null
            var cachedState = ""
            var cachedYaw = Double.NaN
            var cachedPitch = Double.NaN
            var cachedBase: Scene3DEvaluatedPose? = null
            while (true) {
                val nowNanos = withFrameNanos { nanos ->
                    if (activeLoopStartNanos < 0L) {
                        activeLoopStartNanos = nanos
                        loopClockOrigins[timelineName] = nanos
                    }
                    nanos
                }
                if (transitionJob?.isActive == true || actionJob?.isActive == true) continue
                val curScene = scene
                val basePose = if (cachedBase != null && cachedScene === curScene && cachedState == currentState && cachedYaw == orbitYaw && cachedPitch == orbitPitch) {
                    cachedBase
                } else {
                    Scene3DEvaluator.evaluateState(curScene, currentState, orbitYaw, orbitPitch).also {
                        cachedScene = curScene
                        cachedState = currentState
                        cachedYaw = orbitYaw
                        cachedPitch = orbitPitch
                        cachedBase = it
                    }
                }
                _currentRestPose = basePose
                publishPose(applyActiveLoopToPose(basePose, nowNanos), nowNanos)
            }
        }
    }

    fun resetOrbit() {
        orbitYaw = 0.0
        orbitPitch = 0.0
        _currentRestPose = Scene3DEvaluator.evaluateState(scene, currentState)
        publishPose(applyActiveLoopToPose(_currentRestPose, System.nanoTime()))
    }

    fun setSlotColor(slot: String, rgba: List<Double>) {
        colorSlots[slot] = rgba
        publishPose(_currentPose.copy())
    }

    fun setSlotImage(slot: String, image: ImageBitmap?) {
        if (image != null) imageSlots[slot] = image else imageSlots.remove(slot)
        publishPose(_currentPose.copy())
    }

    internal fun imageForMaterial(matName: String?): ImageBitmap? {
        val mat = matName?.let { scene.materials[it] } ?: return null
        val key = mat.textureSlot ?: mat.componentTexture ?: return null
        return imageSlots[key]
    }

    fun transition(toState: String) {
        actionJob?.cancel()
        val wasBlendingLoops = transitionBlendingLoops
        transitionJob?.cancel()
        transitionBlendingLoops = false
        val from = currentState
        val prevLoopName = activeLoopName
        val startRest = _currentRestPose
        val startBase = currentPose
        orbitYaw = 0.0
        orbitPitch = 0.0
        currentState = toState

        val rule = Scene3DEvaluator.findTransition(scene, from, toState)
        if (rule == null || rule.timeline !in document.timelines) {
            syncIdleLoop()
            _currentRestPose = Scene3DEvaluator.evaluateState(scene, toState)
            publishPose(applyActiveLoopToPose(_currentRestPose, System.nanoTime()))
            return
        }
        prepareActiveLoop()
        val sharedLoop = !wasBlendingLoops && prevLoopName != null && prevLoopName == activeLoopName && activeLoopPrepared != null
        transitionBlendingLoops = !sharedLoop

        val prepared = Preparer.prepare(document, rule.timeline, params = timelineParams, resolveColor = resolveColor ?: Preparer.defaultColors(document))
        val targetName = rule.target ?: "transition"
        transitionJob = scope.launch {
            var startNanos = -1L
            var prevFrame = -1.0
            while (true) {
                var frameNowNanos = 0L
                val frame = withFrameNanos { nanos ->
                    frameNowNanos = nanos
                    if (startNanos < 0L) startNanos = nanos
                    ((nanos - startNanos) / 1_000_000_000.0) * prepared.fps
                }
                val clamped = min(frame, prepared.duration)
                for (cue in Sampler.cuesBetween(prepared, prevFrame, clamped)) {
                    onCue?.invoke(cue.emit, cue.value)
                }
                prevFrame = clamped
                val sampled = Sampler.timeline(prepared, clamped)
                val endRest = Scene3DEvaluator.evaluateState(scene, toState, orbitYaw, orbitPitch)
                val restPose = Scene3DEvaluator.evaluateTransitionToPose(scene, startRest, endRest, sampled, targetName)
                val basePose = if (sharedLoop) {
                    applyActiveLoopToPose(restPose, frameNowNanos)
                } else {
                    val liveEnd = applyActiveLoopToPose(endRest, frameNowNanos)
                    Scene3DEvaluator.evaluateTransitionToPose(scene, startBase, liveEnd, sampled, targetName)
                }
                _currentRestPose = restPose
                publishPose(basePose)
                if (clamped >= prepared.duration) break
            }
            transitionBlendingLoops = false
            _currentRestPose = Scene3DEvaluator.evaluateState(scene, toState, orbitYaw, orbitPitch)
            syncIdleLoop()
        }
    }

    fun runAction(
        name: String,
        actionParams: Map<String, Double> = emptyMap(),
        onComplete: (() -> Unit)? = null,
    ) {
        val action = scene.actions[name] ?: return
        if (action.requireState != null && currentState != action.requireState) return
        actionJob?.cancel()

        val startPose = currentPose
        val basePose = Scene3DEvaluator.evaluateState(scene, currentState, orbitYaw, orbitPitch)
        val mergedParams = LinkedHashMap(timelineParams).apply {
            putAll(Scene3DEvaluator.resolveActionParams(scene, action, actionParams))
        }
        val prepared = Preparer.prepare(document, action.timeline, params = mergedParams, resolveColor = resolveColor ?: Preparer.defaultColors(document))
        val blendInCfg = ComponentBindings.resolveBlendConfig(action.blendIn, document.theme)
        actionJob = scope.launch {
            var startNanos = -1L
            var prevFrame = -1.0
            var lastNanos = -1L
            while (true) {
                val nowNanos = withFrameNanos { nanos ->
                    if (startNanos < 0L) startNanos = nanos
                    nanos
                }
                lastNanos = nowNanos
                val elapsedSec = (nowNanos - startNanos) / 1_000_000_000.0
                val frame = elapsedSec * prepared.fps
                val clamped = min(frame, prepared.duration)
                for (cue in Sampler.cuesBetween(prepared, prevFrame, clamped)) {
                    onCue?.invoke(cue.emit, cue.value)
                }
                prevFrame = clamped
                val sampled = Sampler.timeline(prepared, clamped)
                val liveBase = evaluateLiveBasePose(nowNanos)
                val targetPose = Scene3DEvaluator.evaluateActionFrame(scene, liveBase, action, sampled)
                publishPose(
                    if (blendInCfg != null && blendInCfg.durationMs > 0.0 && elapsedSec * 1000.0 < blendInCfg.durationMs) {
                        val w = blendInCfg.easing.progress((elapsedSec * 1000.0) / blendInCfg.durationMs, blendInCfg.durationMs / 1000.0)
                        Scene3DEvaluator.blendPoses(scene, startPose, targetPose, w)
                    } else {
                        targetPose
                    },
                )
                if (clamped >= prepared.duration) break
            }
            if (action.then != null && action.then != "resumeStateTimeline" && action.then in scene.states) {
                transition(action.then)
            } else {
                publishPose(if (lastNanos >= 0L) evaluateLiveBasePose(lastNanos) else basePose)
            }
            onComplete?.invoke()
        }
    }

    fun applyOrbitDelta(dx: Double, dy: Double) {
        val orbit = scene.orbit ?: return
        val degToRad = PI / 180.0
        orbitYaw += dx * orbit.yawSensitivity * degToRad
        orbitPitch = min(orbit.maxOrbitPitch, max(-orbit.maxOrbitPitch, orbitPitch + dy * orbit.pitchSensitivity * degToRad))
        publishPose(Scene3DEvaluator.evaluateState(scene, currentState, orbitYaw, orbitPitch))
    }

    fun handleTap(normalizedX: Double, normalizedY: Double? = null, aspect: Double = 1.0) {
        val hitChain = if (normalizedY != null) {
            Scene3DEvaluator.raycast(scene, currentPose, normalizedX, normalizedY, aspect)?.chain ?: emptyList()
        } else emptyList()
        val rule = Scene3DEvaluator.matchTap(scene, currentState, normalizedX, normalizedY, hitChain) ?: return
        rule.transitionTo?.let { transition(it) }
        rule.action?.let { actName ->
            val callParams = LinkedHashMap<String, Double>()
            for ((k, v) in rule.params) {
                when (v) {
                    is Json.Num -> callParams[k] = v.value
                    is Json.Str -> try { callParams[k] = Expression.evaluate(v.value, scene.scope) } catch (_: Exception) {}
                    else -> Unit
                }
            }
            runAction(actName, callParams)
        }
        rule.emit?.let { onEvent?.invoke(it) }
    }

    internal fun colorForMaterial(matName: String?): List<Double> {
        val mat = matName?.let { currentPose.materials?.get(it) ?: scene.materials[it] } ?: return listOf(0.95, 0.93, 0.88, 1.0)
        val base = mat.colorSlot?.let { colorSlots[it] } ?: mat.color
        val alpha = (base.getOrElse(3) { 1.0 } * mat.opacity * (1.0 - mat.transmission * 0.45)).coerceIn(0.15, 1.0)
        return if (mat.transmission > 0.001) {
            listOf(
                base[0] * mat.attenuationColor.getOrElse(0) { 1.0 },
                base[1] * mat.attenuationColor.getOrElse(1) { 1.0 },
                base[2] * mat.attenuationColor.getOrElse(2) { 1.0 },
                alpha,
            )
        } else {
            listOf(base[0], base[1], base[2], alpha)
        }
    }
}

@Composable
fun rememberScene3DController(
    document: Document,
    params: Map<String, Double> = emptyMap(),
    props: Map<String, Json> = emptyMap(),
    resolveColor: ColorResolver? = null,
    colorSlots: Map<String, List<Double>> = emptyMap(),
    imageSlots: Map<String, ImageBitmap> = emptyMap(),
    onEvent: ((String) -> Unit)? = null,
    onCue: ((String, Double?) -> Unit)? = null,
): Scene3DController {
    val scope = rememberCoroutineScope()
    val reduceMotion = AnimatorPlayer.systemReduceMotion(LocalContext.current)
    val appearance = AnimatorTheme.appearance()
    val effectiveResolver = resolveColor ?: document.theme?.colorResolver(appearance)
    return remember(document.name, params, appearance) {
        Scene3DController(
            document = document,
            scope = scope,
            params = params,
            resolveColor = effectiveResolver,
            colorSlots = LinkedHashMap(colorSlots),
            imageSlots = LinkedHashMap(imageSlots),
            props = props,
            onEvent = onEvent,
            onCue = onCue,
            reduceMotion = reduceMotion,
        )
    }
}

/** Renders a live interactive `scene3d` document in Compose using depth-sorted lit 3D projection. */
@Composable
fun AnimatorScene3D(
    controller: Scene3DController,
    modifier: Modifier = Modifier,
) {
    val scene = controller.scene
    val useGpuGl = remember(scene) {
        // Glass, fur (shells, fins and their motion), GPU-deformed meshes and rigs only render on the GL path.
        scene.materials.values.any { it.transmission > 0.001 || it.fur > 0.0 } ||
            scene.nodeMap.values.any { it.type == Scene3DNodeType.Extrude || it.type == Scene3DNodeType.WaveSphere } ||
            Scene3DRig.hasRig(scene)
    }

    val gestureMod = modifier
        .pointerInput(controller) {
            detectDragGestures { change, dragAmount ->
                change.consume()
                controller.applyOrbitDelta(dragAmount.x.toDouble(), dragAmount.y.toDouble())
            }
        }
        .pointerInput(controller) {
            detectTapGestures { offset ->
                val normX = (offset.x / max(size.width, 1)).toDouble()
                val normY = (offset.y / max(size.height, 1)).toDouble()
                val aspect = size.width.toDouble() / max(size.height, 1).toDouble()
                controller.handleTap(normX, normY, aspect)
            }
        }

    if (useGpuGl) {
        // Direct SurfaceFlinger GLSurfaceView path: bypasses TextureView's Skia copy & RenderThread sync stall.
        AndroidView(
            modifier = gestureMod,
            factory = { ctx -> Scene3DGLSurfaceView(ctx, controller) },
            update = { view -> view.syncScene(scene) },
        )
        return
    }

    // The fallback draws without spring state: rig constraints are solved statelessly (springs rest on their goals).
    val pose = Scene3DRig.solve(scene, controller.observedCanvasPose)
    Canvas(modifier = gestureMod) {
        val tris = ArrayList<ProjectedTri>(256)
        val aspect = size.width / max(size.height, 1f)
        val f = 1.0 / tan((pose.cameraFov * PI / 180.0) * 0.5)
        val cam = pose.cameraPosition

        fun project(wx: Double, wy: Double, wz: Double): Triple<Float, Float, Double>? {
            val vx = wx - cam.x
            val vy = wy - cam.y
            val vz = wz - cam.z
            val depth = -vz
            if (depth <= scene.camera.near) return null
            val nx = (vx * f / aspect) / depth
            val ny = (vy * f) / depth
            val sx = ((nx * 0.5 + 0.5) * size.width).toFloat()
            val sy = ((0.5 - ny * 0.5) * size.height).toFloat()
            return Triple(sx, sy, depth)
        }

        val lightDir = Vec3(0.45, 0.40, 0.80)
        val lightLen = sqrt(lightDir.x * lightDir.x + lightDir.y * lightDir.y + lightDir.z * lightDir.z)
        val lx = lightDir.x / lightLen
        val ly = lightDir.y / lightLen
        val lz = lightDir.z / lightLen

        fun shade(base: List<Double>, nx: Double, ny: Double, nz: Double): Color {
            val ndl = max(0.0, nx * lx + ny * ly + nz * lz)
            val lit = 0.36 + 0.64 * ndl
            return Color(
                red = min(1.0, base[0] * lit).toFloat(),
                green = min(1.0, base[1] * lit).toFloat(),
                blue = min(1.0, base[2] * lit).toFloat(),
                alpha = base.getOrElse(3) { 1.0 }.toFloat(),
            )
        }

        fun emitQuad(
            m: DoubleArray,
            p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3,
            n: Vec3,
            color: List<Double>,
            bitmap: ImageBitmap? = null,
        ) {
            val w0 = transformPoint(m, p0)
            val w1 = transformPoint(m, p1)
            val w2 = transformPoint(m, p2)
            val w3 = transformPoint(m, p3)
            val wn = transformNormal(m, n)
            val col = shade(color, wn.x, wn.y, wn.z)
            val s0 = project(w0.x, w0.y, w0.z) ?: return
            val s1 = project(w1.x, w1.y, w1.z) ?: return
            val s2 = project(w2.x, w2.y, w2.z) ?: return
            val s3 = project(w3.x, w3.y, w3.z) ?: return
            val avgDepth = (s0.third + s1.third + s2.third + s3.third) * 0.25
            tris += ProjectedTri(s0.first, s0.second, s1.first, s1.second, s2.first, s2.second, (s0.third + s1.third + s2.third) / 3.0, col, bitmap, s3.first, s3.second, avgDepth)
            if (bitmap == null) {
                tris += ProjectedTri(s0.first, s0.second, s2.first, s2.second, s3.first, s3.second, (s0.third + s2.third + s3.third) / 3.0, col)
            }
        }

        fun walk(node: Scene3DNode, parentMat: DoubleArray) {
            val t = pose.nodes[node.name] ?: node.base
            if (!t.visible) return
            val world = mulMat4(parentMat, Scene3DRig.localMatrix(node, t))
            val nodeMats = t.materials ?: node.materials

            if (node.skin != null || node.type == Scene3DNodeType.WaveSphere || node.conformTo != null || (t.morphWeights.isNotEmpty() && (node.type == Scene3DNodeType.Mesh || node.type == Scene3DNodeType.Lathe || node.type == Scene3DNodeType.Tube))) {
                val meshes = Scene3DEvaluator.evaluateNodeMeshes(scene, pose, node.name)
                val c = controller.colorForMaterial(nodeMats.firstOrNull())
                for (mesh in meshes) {
                    var k = 0
                    while (k + 2 < mesh.indices.size) {
                        val i0 = mesh.indices[k] * 3
                        val i1 = mesh.indices[k + 1] * 3
                        val i2 = mesh.indices[k + 2] * 3
                        val w0 = transformPoint(world, Vec3(mesh.positions[i0], mesh.positions[i0 + 1], mesh.positions[i0 + 2]))
                        val w1 = transformPoint(world, Vec3(mesh.positions[i1], mesh.positions[i1 + 1], mesh.positions[i1 + 2]))
                        val w2 = transformPoint(world, Vec3(mesh.positions[i2], mesh.positions[i2 + 1], mesh.positions[i2 + 2]))
                        val wn = transformNormal(world, Vec3(mesh.normals[i0], mesh.normals[i0 + 1], mesh.normals[i0 + 2]))
                        val s0 = project(w0.x, w0.y, w0.z)
                        val s1 = project(w1.x, w1.y, w1.z)
                        val s2 = project(w2.x, w2.y, w2.z)
                        if (s0 != null && s1 != null && s2 != null) {
                            tris += ProjectedTri(
                                s0.first, s0.second, s1.first, s1.second, s2.first, s2.second,
                                (s0.third + s1.third + s2.third) / 3.0,
                                shade(c, wn.x, wn.y, wn.z),
                            )
                        }
                        k += 3
                    }
                }
                for (child in node.children) walk(child, world)
                return
            }

            when (node.type) {
                Scene3DNodeType.Box, Scene3DNodeType.RoundedBoard -> {
                    val hw = node.width * 0.5
                    val hh = node.height * 0.5
                    val hd = node.depth * 0.5
                    val frontMat = node.materials.getOrNull(0)
                    val backMat = node.materials.getOrNull(if (node.type == Scene3DNodeType.RoundedBoard) 1 else 2) ?: node.materials.firstOrNull()
                    val sideMat = node.materials.getOrNull(if (node.type == Scene3DNodeType.RoundedBoard) 2 else 3) ?: node.materials.firstOrNull()
                    val cFront = controller.colorForMaterial(frontMat)
                    val cBack = controller.colorForMaterial(backMat)
                    val cSide = controller.colorForMaterial(sideMat)
                    emitQuad(world, Vec3(-hw, -hh, hd), Vec3(hw, -hh, hd), Vec3(hw, hh, hd), Vec3(-hw, hh, hd), Vec3(0.0, 0.0, 1.0), cFront, controller.imageForMaterial(frontMat))
                    emitQuad(world, Vec3(hw, -hh, -hd), Vec3(-hw, -hh, -hd), Vec3(-hw, hh, -hd), Vec3(hw, hh, -hd), Vec3(0.0, 0.0, -1.0), cBack, controller.imageForMaterial(backMat))
                    emitQuad(world, Vec3(hw, -hh, hd), Vec3(hw, -hh, -hd), Vec3(hw, hh, -hd), Vec3(hw, hh, hd), Vec3(1.0, 0.0, 0.0), cSide)
                    emitQuad(world, Vec3(-hw, -hh, -hd), Vec3(-hw, -hh, hd), Vec3(-hw, hh, hd), Vec3(-hw, hh, -hd), Vec3(-1.0, 0.0, 0.0), cSide)
                    emitQuad(world, Vec3(-hw, hh, hd), Vec3(hw, hh, hd), Vec3(hw, hh, -hd), Vec3(-hw, hh, -hd), Vec3(0.0, 1.0, 0.0), cSide)
                    emitQuad(world, Vec3(-hw, -hh, -hd), Vec3(hw, -hh, -hd), Vec3(hw, -hh, hd), Vec3(-hw, -hh, hd), Vec3(0.0, -1.0, 0.0), cSide)
                }
                Scene3DNodeType.Plane -> {
                    val hw = node.width * 0.5
                    val hh = node.height * 0.5
                    val mat = node.materials.firstOrNull()
                    val c = controller.colorForMaterial(mat)
                    emitQuad(world, Vec3(-hw, -hh, 0.0), Vec3(hw, -hh, 0.0), Vec3(hw, hh, 0.0), Vec3(-hw, hh, 0.0), Vec3(0.0, 0.0, 1.0), c, controller.imageForMaterial(mat))
                }
                Scene3DNodeType.Cylinder -> {
                    val segs = node.segments.coerceIn(6, 48)
                    val hh = node.height * 0.5
                    val r = node.radius
                    val cSide = controller.colorForMaterial(node.materials.getOrNull(0))
                    val cCap = controller.colorForMaterial(node.materials.getOrNull(1) ?: node.materials.firstOrNull())
                    val cBot = controller.colorForMaterial(node.materials.getOrNull(2) ?: node.materials.firstOrNull())
                    for (i in 0 until segs) {
                        val a0 = i * 2.0 * PI / segs
                        val a1 = (i + 1) * 2.0 * PI / segs
                        val x0 = cos(a0) * r; val z0 = sin(a0) * r
                        val x1 = cos(a1) * r; val z1 = sin(a1) * r
                        val am = (a0 + a1) * 0.5
                        emitQuad(world, Vec3(x0, -hh, z0), Vec3(x1, -hh, z1), Vec3(x1, hh, z1), Vec3(x0, hh, z0), Vec3(cos(am), 0.0, sin(am)), cSide)
                        emitQuad(world, Vec3(0.0, hh, 0.0), Vec3(x0, hh, z0), Vec3(x1, hh, z1), Vec3(0.0, hh, 0.0), Vec3(0.0, 1.0, 0.0), cCap)
                        emitQuad(world, Vec3(0.0, -hh, 0.0), Vec3(x1, -hh, z1), Vec3(x0, -hh, z0), Vec3(0.0, -hh, 0.0), Vec3(0.0, -1.0, 0.0), cBot)
                    }
                }
                Scene3DNodeType.Sphere -> {
                    val lon = node.segments.coerceIn(10, 32)
                    val lat = max(6, (lon * 0.65).toInt())
                    val r = node.radius
                    val c = controller.colorForMaterial(node.materials.firstOrNull())
                    for (j in 0 until lat) {
                        val t0 = j * PI / lat; val t1 = (j + 1) * PI / lat
                        for (i in 0 until lon) {
                            val p0 = i * 2.0 * PI / lon; val p1 = (i + 1) * 2.0 * PI / lon
                            fun pt(th: Double, ph: Double) = Vec3(sin(th) * cos(ph) * r, cos(th) * r, sin(th) * sin(ph) * r)
                            val tm = (t0 + t1) * 0.5; val pm = (p0 + p1) * 0.5
                            val n = Vec3(sin(tm) * cos(pm), cos(tm), sin(tm) * sin(pm))
                            emitQuad(world, pt(t0, p0), pt(t1, p0), pt(t1, p1), pt(t0, p1), n, c)
                        }
                    }
                }
                Scene3DNodeType.Torus -> {
                    val segs = node.segments.coerceIn(8, 36)
                    val tSegs = node.tubeSegments.coerceIn(6, 16)
                    val c = controller.colorForMaterial(node.materials.firstOrNull())
                    for (i in 0 until segs) {
                        val p0 = i * 2.0 * PI / segs; val p1 = (i + 1) * 2.0 * PI / segs
                        val pm = (p0 + p1) * 0.5
                        for (j in 0 until tSegs) {
                            val t0 = j * 2.0 * PI / tSegs; val t1 = (j + 1) * 2.0 * PI / tSegs
                            val tm = (t0 + t1) * 0.5
                            fun pt(ph: Double, th: Double): Vec3 {
                                val rr = node.radius + node.tubeRadius * cos(th)
                                return Vec3(rr * cos(ph), node.tubeRadius * sin(th), rr * sin(ph))
                            }
                            val n = Vec3(cos(tm) * cos(pm), sin(tm), cos(tm) * sin(pm))
                            emitQuad(world, pt(p0, t0), pt(p0, t1), pt(p1, t1), pt(p1, t0), n, c)
                        }
                    }
                }
                Scene3DNodeType.Lathe -> {
                    val profile = node.profile
                    if (profile.size >= 2) {
                        val segs = node.segments.coerceIn(3, 48)
                        val c = controller.colorForMaterial(node.materials.firstOrNull())
                        var flux = 0.0
                        for (j in 0 until profile.size - 1) {
                            flux += (max(0.0, profile[j].x) + max(0.0, profile[j + 1].x)) * (profile[j + 1].y - profile[j].y)
                        }
                        val ordered = if (flux < 0.0) profile.reversed() else profile
                        for (j in 0 until ordered.size - 1) {
                            val r0 = max(0.0, ordered[j].x); val y0 = ordered[j].y
                            val r1 = max(0.0, ordered[j + 1].x); val y1 = ordered[j + 1].y
                            val dr = r1 - r0; val dy = y1 - y0
                            val l = sqrt(dr * dr + dy * dy).coerceAtLeast(1e-6)
                            val nr = dy / l; val ny = -dr / l
                            for (i in 0 until segs) {
                                val a0 = i * 2.0 * PI / segs; val a1 = (i + 1) * 2.0 * PI / segs
                                val am = (a0 + a1) * 0.5
                                val n = Vec3(nr * cos(am), ny, nr * sin(am))
                                emitQuad(
                                    world,
                                    Vec3(r0 * cos(a0), y0, r0 * sin(a0)),
                                    Vec3(r1 * cos(a0), y1, r1 * sin(a0)),
                                    Vec3(r1 * cos(a1), y1, r1 * sin(a1)),
                                    Vec3(r0 * cos(a1), y0, r0 * sin(a1)),
                                    n,
                                    c,
                                )
                            }
                        }
                    }
                }
                Scene3DNodeType.Extrude -> {
                    val shapes = if (node.shapes.isNotEmpty()) node.shapes else listOf(Scene3DExtrudeShape(node.points, node.holes))
                    val nonEmpty = shapes.filter { it.outer.size >= 3 }
                    if (nonEmpty.isNotEmpty()) {
                        val hd = max(node.depth, 0.002) * 0.5
                        val cFront = controller.colorForMaterial(node.materials.getOrNull(0))
                        val cBack = controller.colorForMaterial(node.materials.getOrNull(1) ?: node.materials.firstOrNull())
                        val cSide = controller.colorForMaterial(node.materials.getOrNull(2) ?: node.materials.firstOrNull())
                        fun mapPt(p: Vec2) = if (node.flipY) Vec2(p.x, -p.y) else p
                        var minX = Double.POSITIVE_INFINITY; var maxX = Double.NEGATIVE_INFINITY
                        var minY = Double.POSITIVE_INFINITY; var maxY = Double.NEGATIVE_INFINITY
                        for (sh in nonEmpty) for (raw in sh.outer) {
                            val p = mapPt(raw)
                            minX = min(minX, p.x); maxX = max(maxX, p.x)
                            minY = min(minY, p.y); maxY = max(maxY, p.y)
                        }
                        val cx = if (node.center) (minX + maxX) * 0.5 else 0.0
                        val cy = if (node.center) (minY + maxY) * 0.5 else 0.0
                        fun xform(p: Vec2): Vec2 { val m = mapPt(p); return Vec2(m.x - cx, m.y - cy) }
                        fun emitRingWall(ring: List<Vec2>) {
                            val n = ring.size
                            for (i in 0 until n) {
                                val a = ring[i]; val b = ring[(i + 1) % n]
                                val dx = b.x - a.x; val dy = b.y - a.y
                                val l = sqrt(dx * dx + dy * dy).coerceAtLeast(1e-6)
                                emitQuad(world, Vec3(a.x, a.y, hd), Vec3(a.x, a.y, -hd), Vec3(b.x, b.y, -hd), Vec3(b.x, b.y, hd), Vec3(dy / l, -dx / l, 0.0), cSide)
                            }
                        }
                        for (sh in nonEmpty) {
                            val outer = sh.outer.map(::xform)
                            emitRingWall(outer)
                            for (h in sh.holes) if (h.size >= 3) emitRingWall(h.map(::xform))
                            val n = outer.size
                            for (i in 1 until n - 1) {
                                val a = outer[0]; val b = outer[i]; val cPt = outer[i + 1]
                                emitQuad(world, Vec3(a.x, a.y, hd), Vec3(b.x, b.y, hd), Vec3(cPt.x, cPt.y, hd), Vec3(a.x, a.y, hd), Vec3(0.0, 0.0, 1.0), cFront)
                                emitQuad(world, Vec3(a.x, a.y, -hd), Vec3(cPt.x, cPt.y, -hd), Vec3(b.x, b.y, -hd), Vec3(a.x, a.y, -hd), Vec3(0.0, 0.0, -1.0), cBack)
                            }
                        }
                    }
                }
                Scene3DNodeType.Tube -> {
                    val path = node.path
                    if (path.size >= 2) {
                        val c = controller.colorForMaterial(node.materials.firstOrNull())
                        val r = node.tubeRadius.coerceAtLeast(0.01)
                        val radial = node.tubeSegments.coerceIn(6, 14)
                        for (i in 0 until path.size - 1) {
                            val a = path[i]; val b = path[i + 1]
                            val tx = b.x - a.x; val ty = b.y - a.y; val tz = b.z - a.z
                            val tl = sqrt(tx * tx + ty * ty + tz * tz).coerceAtLeast(1e-6)
                            val ux = tx / tl; val uy = ty / tl; val uz = tz / tl
                            val ref = if (kotlin.math.abs(uy) < 0.9) Vec3(0.0, 1.0, 0.0) else Vec3(1.0, 0.0, 0.0)
                            val nx0 = uy * ref.z - uz * ref.y; val ny0 = uz * ref.x - ux * ref.z; val nz0 = ux * ref.y - uy * ref.x
                            val nl = sqrt(nx0 * nx0 + ny0 * ny0 + nz0 * nz0).coerceAtLeast(1e-6)
                            val nx = nx0 / nl; val ny = ny0 / nl; val nz = nz0 / nl
                            val bx = uy * nz - uz * ny; val by = uz * nx - ux * nz; val bz = ux * ny - uy * nx
                            for (j in 0 until radial) {
                                val a0 = j * 2.0 * PI / radial; val a1 = (j + 1) * 2.0 * PI / radial
                                val am = (a0 + a1) * 0.5
                                val c0 = cos(a0); val s0 = sin(a0); val c1 = cos(a1); val s1 = sin(a1)
                                val r0 = Vec3((nx * c0 + bx * s0) * r, (ny * c0 + by * s0) * r, (nz * c0 + bz * s0) * r)
                                val r1 = Vec3((nx * c1 + bx * s1) * r, (ny * c1 + by * s1) * r, (nz * c1 + bz * s1) * r)
                                val nm = Vec3(nx * cos(am) + bx * sin(am), ny * cos(am) + by * sin(am), nz * cos(am) + bz * sin(am))
                                emitQuad(
                                    world,
                                    Vec3(a.x + r0.x, a.y + r0.y, a.z + r0.z),
                                    Vec3(b.x + r0.x, b.y + r0.y, b.z + r0.z),
                                    Vec3(b.x + r1.x, b.y + r1.y, b.z + r1.z),
                                    Vec3(a.x + r1.x, a.y + r1.y, a.z + r1.z),
                                    nm,
                                    c,
                                )
                            }
                        }
                    }
                }
                Scene3DNodeType.Sparkle -> {
                    val hs = node.size * 0.5
                    val c = controller.colorForMaterial(node.materials.firstOrNull())
                    emitQuad(world, Vec3(-hs, 0.0, 0.0), Vec3(0.0, hs, 0.0), Vec3(hs, 0.0, 0.0), Vec3(0.0, -hs, 0.0), Vec3(0.0, 0.0, 1.0), c)
                }
                Scene3DNodeType.Mesh -> {
                    val verts = node.vertices
                    val c = controller.colorForMaterial(node.materials.firstOrNull())
                    for (face in node.faces) {
                        if (face.size < 3) continue
                        val v0 = verts.getOrNull(face[0]) ?: continue
                        for (k in 1 until face.size - 1) {
                            val v1 = verts.getOrNull(face[k]) ?: continue
                            val v2 = verts.getOrNull(face[k + 1]) ?: continue
                            val e1x = v1.x - v0.x; val e1y = v1.y - v0.y; val e1z = v1.z - v0.z
                            val e2x = v2.x - v0.x; val e2y = v2.y - v0.y; val e2z = v2.z - v0.z
                            var nx = e1y * e2z - e1z * e2y; var ny = e1z * e2x - e1x * e2z; var nz = e1x * e2y - e1y * e2x
                            val l = sqrt(nx * nx + ny * ny + nz * nz).coerceAtLeast(1e-6)
                            nx /= l; ny /= l; nz /= l
                            emitQuad(world, v0, v1, v2, v0, Vec3(nx, ny, nz), c)
                        }
                    }
                }
                Scene3DNodeType.PeelingSheet -> {
                    val peel = pose.peel
                    val isActiveAction = peel != null && peel.active && peel.sheetNode == node.name
                    val progress = if (isActiveAction) peel.progress else t.peel
                    val forward = if (isActiveAction) peel.forward else t.peelForward
                    val mesh = Scene3DEvaluator.evaluatePeelingSheetMesh(
                        node.width, node.height, node.outerRadius,
                        min(node.cols, 12), min(node.rows, 8),
                        node.maxAngle, node.curlBoost, progress, forward,
                        t.arch, t.curl, t.cornerCurl,
                    )
                    val cFront = controller.colorForMaterial(node.materials.getOrNull(0))
                    val cBack = controller.colorForMaterial(node.materials.getOrNull(1) ?: node.materials.firstOrNull())
                    fun emitMeshSide(indices: IntArray, color: List<Double>) {
                        var k = 0
                        while (k < indices.size) {
                            val i0 = indices[k] * 3
                            val i1 = indices[k + 1] * 3
                            val i2 = indices[k + 2] * 3
                            val w0 = transformPoint(world, Vec3(mesh.positions[i0], mesh.positions[i0 + 1], mesh.positions[i0 + 2]))
                            val w1 = transformPoint(world, Vec3(mesh.positions[i1], mesh.positions[i1 + 1], mesh.positions[i1 + 2]))
                            val w2 = transformPoint(world, Vec3(mesh.positions[i2], mesh.positions[i2 + 1], mesh.positions[i2 + 2]))
                            val wn = transformNormal(world, Vec3(mesh.normals[i0], mesh.normals[i0 + 1], mesh.normals[i0 + 2]))
                            val vx = cam.x - w0.x; val vy = cam.y - w0.y; val vz = cam.z - w0.z
                            if (wn.x * vx + wn.y * vy + wn.z * vz >= 0.0) {
                                val s0 = project(w0.x, w0.y, w0.z)
                                val s1 = project(w1.x, w1.y, w1.z)
                                val s2 = project(w2.x, w2.y, w2.z)
                                if (s0 != null && s1 != null && s2 != null) {
                                    tris += ProjectedTri(
                                        s0.first, s0.second, s1.first, s1.second, s2.first, s2.second,
                                        (s0.third + s1.third + s2.third) / 3.0,
                                        shade(color, wn.x, wn.y, wn.z),
                                    )
                                }
                            }
                            k += 3
                        }
                    }
                    emitMeshSide(mesh.frontIndices, cFront)
                    emitMeshSide(mesh.backIndices, cBack)
                }
                else -> {}
            }

            for (child in node.children) walk(child, world)
        }

        val identity = doubleArrayOf(1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0)
        for (root in scene.nodes) walk(root, identity)

        scene.shadow?.takeIf { it.enabled }?.let { sh ->
            val rootLift = max(0.0, pose.nodes[scene.nodes.firstOrNull()?.name]?.translateY ?: 0.0)
            val s = 1.0 + rootLift * sh.liftScale
            val center = project(0.0, sh.offsetY, 0.0)
            val edge = project(sh.radius * s, sh.offsetY, 0.0)
            if (center != null && edge != null) {
                val rx = kotlin.math.abs(edge.first - center.first).coerceAtLeast(8f)
                val ry = rx * 0.34f
                val alpha = (sh.opacity * (1.0 - rootLift * sh.liftScale * 0.7)).coerceIn(0.0, 1.0).toFloat()
                drawOval(
                    color = Color.Black.copy(alpha = alpha),
                    topLeft = Offset(center.first - rx, center.second - ry),
                    size = androidx.compose.ui.geometry.Size(rx * 2f, ry * 2f),
                )
            }
        }

        tris.sortByDescending { it.depth }
        val path = Path()
        for (tri in tris) {
            if (tri.bitmap != null) {
                val minX = minOf(tri.x0, tri.x1, tri.x2, tri.x3)
                val maxX = maxOf(tri.x0, tri.x1, tri.x2, tri.x3)
                val minY = minOf(tri.y0, tri.y1, tri.y2, tri.y3)
                val maxY = maxOf(tri.y0, tri.y1, tri.y2, tri.y3)
                val w = (maxX - minX).toInt().coerceAtLeast(1)
                val h = (maxY - minY).toInt().coerceAtLeast(1)
                drawImage(
                    image = tri.bitmap,
                    dstOffset = IntOffset(minX.toInt(), minY.toInt()),
                    dstSize = IntSize(w, h),
                )
            } else {
                path.reset()
                path.moveTo(tri.x0, tri.y0)
                path.lineTo(tri.x1, tri.y1)
                path.lineTo(tri.x2, tri.y2)
                path.close()
                drawPath(path, color = tri.color)
            }
        }
    }
}

private data class ProjectedTri(
    val x0: Float, val y0: Float,
    val x1: Float, val y1: Float,
    val x2: Float, val y2: Float,
    val depth: Double,
    val color: Color,
    val bitmap: ImageBitmap? = null,
    val x3: Float = x2,
    val y3: Float = y2,
    val quadDepth: Double = depth,
)

private fun mulMat4(a: DoubleArray, b: DoubleArray): DoubleArray {
    val out = DoubleArray(16)
    for (c in 0..3) {
        for (r in 0..3) {
            out[c * 4 + r] =
                a[0 * 4 + r] * b[c * 4 + 0] +
                a[1 * 4 + r] * b[c * 4 + 1] +
                a[2 * 4 + r] * b[c * 4 + 2] +
                a[3 * 4 + r] * b[c * 4 + 3]
        }
    }
    return out
}

private fun transformPoint(m: DoubleArray, p: Vec3): Vec3 = Vec3(
    m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
    m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
    m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14],
)

private fun transformNormal(m: DoubleArray, n: Vec3): Vec3 {
    val x = m[0] * n.x + m[4] * n.y + m[8] * n.z
    val y = m[1] * n.x + m[5] * n.y + m[9] * n.z
    val z = m[2] * n.x + m[6] * n.y + m[10] * n.z
    val len = sqrt(x * x + y * y + z * z).coerceAtLeast(1e-6)
    return Vec3(x / len, y / len, z / len)
}
