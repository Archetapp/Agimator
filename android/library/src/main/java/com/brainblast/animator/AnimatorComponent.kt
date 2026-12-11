package com.brainblast.animator

import android.os.Build
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.ui.Alignment
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/** Turns a text style token path such as `type.button` into a Compose text style. */
typealias TextStyleResolver = (String) -> TextStyle

private fun Look.num(field: String, fallback: Double) = (this[field] as? LookValue.Num)?.value ?: fallback

private fun Look.color(field: String): Color? = (this[field] as? LookValue.Vec)?.parts?.takeIf { it.size == 4 }?.let { animatorColor(it) }

/**
 * One of the app's elements built from its file as Compose UI
 * (spec/components.md): a `Box` per part laid out by the reference layout
 * with Compose's text engine, looks read in the draw phase so a transition
 * never recomposes, and presses, hover, focus, keys and TalkBack driving
 * the state machine. [forcedState] holds a state for previews; [timelines]
 * plays the component's own timelines, whose cues arrive through [onEvent]
 * and, with their value, [onCue].
 */
@Composable
fun AnimatorComponent(
    document: Document,
    props: Map<String, PropValue>,
    resolveColor: ColorResolver? = null,
    resolveTextStyle: TextStyleResolver? = null,
    modifier: Modifier = Modifier,
    forcedState: String? = null,
    reduceMotion: Boolean = AnimatorPlayer.systemReduceMotion(LocalContext.current),
    onStateChange: (String) -> Unit = {},
    onEvent: (String) -> Unit = {},
    timelines: ComponentTimelineController? = null,
    onCue: (String, Double?) -> Unit = { _, _ -> },
    slots: Map<String, @Composable () -> Unit> = emptyMap(),
    layoutDirection: LayoutDirection? = null,
) {
    val component = document.component ?: throw ComponentException("${document.name} is not a component")
    // Spec §2.2: the host's direction unless it names one. The component mirrors its own frames and looks (§4.1),
    // so its parts are placed with absolute (left-to-right) offsets.
    val direction = layoutDirection ?: LocalLayoutDirection.current
    val rtl = direction == LayoutDirection.Rtl
    val theme = document.theme
    val appearance = AnimatorTheme.appearance()
    val colors = resolveColor ?: remember(theme, appearance) { theme?.colorResolver(appearance) ?: Preparer.placeholderColor }
    val textStyles: TextStyleResolver = resolveTextStyle ?: remember(theme) { { token -> theme?.composeTextStyle(token) ?: TextStyle.Default } }
    val resolved = remember(component, props) { ComponentResolver.resolveProps(component, props) }
    val disabled = ComponentResolver.isDisabled(component, resolved)
    val interaction = remember { MutableInteractionSource() }
    val hovered by interaction.collectIsHoveredAsState()
    val focused by interaction.collectIsFocusedAsState()
    var pressed by remember { mutableStateOf(false) }
    var pressedPart by remember { mutableStateOf<String?>(null) }
    var heldPart by remember { mutableStateOf<String?>(null) }
    val readsPressed = remember(component) { component.machine.any { entry -> entry.`when`?.any { it.first == "pressed" } == true } }
    val handlesRootTap = remember(component) { readsPressed || component.hasRootTapTrigger }
    val keyboard = LocalInputModeManager.current.inputMode == InputMode.Keyboard
    val partPress = heldPart?.let { component.part(it)?.tap }?.let { mapOf("${it}Pressed" to true) } ?: emptyMap()
    val state = forcedState ?: ComponentResolver.state(component, resolved, mapOf("pressed" to pressed, "hovered" to hovered, "focused" to focused) + partPress)
    val target = remember(component, resolved, state, colors, theme) { ComponentResolver.looks(component, resolved, state, colors, theme) }
    val shown = remember(component) { mutableStateOf(target) }
    val running = remember(component) { RunningTransition() }
    val previous = remember(component) { mutableStateOf(state) }
    val emit by rememberUpdatedState(onEvent)
    val cue by rememberUpdatedState(onCue)
    val stateChanged by rememberUpdatedState(onStateChange)
    val currentState by rememberUpdatedState(state)
    val currentProps by rememberUpdatedState(resolved)
    val inputsMap = mapOf("pressed" to pressed, "hovered" to hovered, "focused" to focused) + partPress
    val currentInputs by rememberUpdatedState(inputsMap)
    var screenPointer by remember(component) { mutableStateOf(PointerLocation()) }
    // `pointerX` counts from the leading edge (spec §7.3).
    val pointer = if (rtl) screenPointer.copy(x = 1 - screenPointer.x) else screenPointer
    val overlay = remember(component) { mutableStateOf<Pair<Map<String, Map<String, Double>>, Map<String, String>>?>(null) }
    val blendFrom = remember(component) { mutableStateOf<Map<String, Look>?>(null) }
    val blendProgress = remember(component) { mutableStateOf(1.0) }
    val boundLooks = remember(component) { mutableStateOf<Map<String, Look>?>(null) }
    val baseDisplayed = remember(component) {
        derivedStateOf {
            val withTl = overlay.value?.let { ComponentTimeline.apply(it.first, shown.value, it.second) } ?: shown.value
            val from = blendFrom.value
            val p = blendProgress.value
            if (from != null && p < 1.0) ComponentResolver.blend(from, withTl, p) else withTl
        }
    }
    val displayed = remember(component) {
        derivedStateOf { boundLooks.value ?: baseDisplayed.value }
    }
    val drawn = remember(component, rtl) {
        derivedStateOf { if (rtl) ComponentMirror.looks(displayed.value, component) else displayed.value }
    }
    val internalTimelines = remember(component) { ComponentTimelineController() }
    val activeTimelines = timelines ?: internalTimelines
    val request = activeTimelines.request
    val laidOutSize = remember(component) { mutableStateOf(0.0 to 0.0) }
    val activeBlendSpec = remember(component) { mutableStateOf<Pair<BlendSpec, Int>?>(null) }
    val blendSerial = remember(component) { mutableStateOf(0) }
    val bindingStates = remember(component) { mutableListOf<BindingSpringState>() }

    fun triggerPoseBlend(spec: BlendSpec?) {
        val cfg = if (reduceMotion) null else ComponentBindings.resolveBlendConfig(spec, theme)
        if (cfg != null) {
            blendFrom.value = baseDisplayed.value
            blendProgress.value = 0.0
            blendSerial.value += 1
            activeBlendSpec.value = spec!! to blendSerial.value
        } else {
            blendFrom.value = null
            blendProgress.value = 1.0
            activeBlendSpec.value = null
        }
    }

    fun fireInteractionEvent(event: String, tap: ComponentTimeline.TapLocation = ComponentTimeline.TapLocation()) {
        emit(event)
        ComponentTimeline.resolveTrigger(component, event, currentProps, currentState, document.fps, laidOutSize.value, tap)?.let { trigger ->
            activeTimelines.play(
                trigger.timeline, trigger.params,
                blendIn = trigger.blendIn, blendOut = trigger.blendOut,
                then = trigger.then ?: "resumeStateTimeline",
            )
        }
    }

    LaunchedEffect(activeBlendSpec.value) {
        val pair = activeBlendSpec.value ?: return@LaunchedEffect
        val cfg = ComponentBindings.resolveBlendConfig(pair.first, theme) ?: run {
            blendFrom.value = null
            blendProgress.value = 1.0
            return@LaunchedEffect
        }
        val start = withFrameNanos { it }
        while (true) {
            val now = withFrameNanos { it }
            val elapsedMs = (now - start) / 1e6
            val rawT = if (cfg.durationMs > 0.0) (elapsedMs / cfg.durationMs).coerceIn(0.0, 1.0) else 1.0
            blendProgress.value = cfg.easing.progress(rawT, cfg.durationMs / 1000.0)
            if (rawT >= 1.0) {
                blendFrom.value = null
                blendProgress.value = 1.0
                break
            }
        }
    }

    LaunchedEffect(component, state, resolved) {
        val req = activeTimelines.request
        if (req != null && !req.isStateTimeline) return@LaunchedEffect
        val nextBind = ComponentBindings.stateTimeline(component, resolved, state)
        if (nextBind != null) {
            if (req?.isStateTimeline == true && req.name == nextBind.timeline) return@LaunchedEffect
            if (reduceMotion) return@LaunchedEffect
            val isInitial = req == null && previous.value == state
            activeTimelines.playStateTimeline(
                nextBind.timeline,
                blendIn = if (isInitial) null else nextBind.blendIn,
                blendOut = nextBind.blendOut,
            )
        } else if (req?.isStateTimeline == true) {
            triggerPoseBlend(req.blendOut)
            activeTimelines.stop()
        }
    }

    LaunchedEffect(component, pointer, hovered, pressed, focused, state, resolved) {
        if (!component.hasBindings) {
            boundLooks.value = null
            return@LaunchedEffect
        }
        snapshotFlow { baseDisplayed.value }.collect { latestBase ->
            val (initial, active) = ComponentBindings.step(
                component, latestBase, bindingStates, currentProps, currentInputs,
                currentState, document.fps, laidOutSize.value, pointer, 0.0, reduceMotion, theme,
            )
            boundLooks.value = initial
            if (!active) return@collect
            var lastNanos = withFrameNanos { it }
            while (true) {
                val now = withFrameNanos { it }
                val dt = ((now - lastNanos) / 1e9).coerceAtLeast(0.0)
                lastNanos = now
                val (nextLooks, stillActive) = ComponentBindings.step(
                    component, baseDisplayed.value, bindingStates, currentProps, currentInputs,
                    currentState, document.fps, laidOutSize.value, pointer, dt, reduceMotion, theme,
                )
                boundLooks.value = nextLooks
                if (!stillActive) break
            }
        }
    }

    LaunchedEffect(request, resolved) {
        val asked = request ?: run {
            overlay.value = null
            return@LaunchedEffect
        }
        fun prepared(size: Pair<Double, Double>) = ComponentTimeline.prepare(component, resolved, asked.name, document.fps, asked.params, size)
        var timeline = prepared(laidOutSize.value)
        asked.frozenAt?.let { frame ->
            snapshotFlow { laidOutSize.value }.collect { size ->
                overlay.value = prepared(size).let {
                    val f = frame.coerceIn(0.0, it.duration)
                    it.sample(f) to it.samplePaths(f)
                }
            }
            return@LaunchedEffect
        }
        val blendInSpec = asked.blendIn ?: timeline.blendIn
        val blendOutSpec = asked.blendOut ?: timeline.blendOut
        triggerPoseBlend(blendInSpec)
        overlay.value = null
        var preparedSize = laidOutSize.value
        fun fire(cues: List<Cue>) = cues.forEach {
            emit(it.emit)
            cue(it.emit, it.value)
        }
        if (reduceMotion) {
            fire(timeline.cues(-1.0, timeline.duration))
            if (timeline.hold) activeTimelines.held(asked, timeline.duration) else activeTimelines.finished(asked)
            return@LaunchedEffect
        }
        var start = withFrameNanos { it }
        var last = -1.0
        while (true) {
            val now = withFrameNanos { it }
            var frame = minOf(timeline.duration, (now - start) / 1e9 * timeline.fps)
            if (timeline.loop && frame >= timeline.duration && timeline.duration > 0) {
                val wrapped = ((now - start) / 1e9 * timeline.fps) % timeline.duration
                fire(timeline.cues(last, timeline.duration))
                last = -1.0
                start = now - (wrapped / timeline.fps * 1e9).toLong()
                frame = wrapped
            }
            if (laidOutSize.value != preparedSize) {
                preparedSize = laidOutSize.value
                timeline = prepared(preparedSize)
            }
            val finished = !timeline.loop && frame >= timeline.duration
            if (finished && !timeline.hold) {
                overlay.value = timeline.sample(timeline.duration) to timeline.samplePaths(timeline.duration)
                fire(timeline.cues(last, frame))
                val resumeBind = if (asked.then != "stop") ComponentBindings.stateTimeline(component, currentProps, currentState) else null
                if (resumeBind != null) {
                    val exitBlend = blendOutSpec ?: resumeBind.blendIn
                    activeTimelines.playStateTimeline(resumeBind.timeline, blendIn = exitBlend, blendOut = resumeBind.blendOut)
                } else {
                    triggerPoseBlend(blendOutSpec)
                    overlay.value = null
                    activeTimelines.finished(asked)
                }
                return@LaunchedEffect
            }
            overlay.value = timeline.sample(frame) to timeline.samplePaths(frame)
            fire(timeline.cues(last, frame))
            last = frame
            if (finished) break
        }
        if (timeline.hold) activeTimelines.held(asked, timeline.duration) else activeTimelines.finished(asked)
    }

    LaunchedEffect(state, target) {
        val from = shown.value
        // Looks changing within one state continue the running transition from the look on screen over the time it
        // had left, keeping its easing and color mix (web `continuingTransition`), rather than snapping.
        val transition = if (reduceMotion) null
        else if (previous.value == state) running.continuing()
        else ComponentResolver.transition(component, previous.value, state, document.fps, theme)
        if (previous.value != state) stateChanged(state)
        previous.value = state
        running.transition = transition
        running.frame = 0.0
        if (transition == null) {
            shown.value = target
            return@LaunchedEffect
        }
        val start = withFrameNanos { it }
        while (true) {
            val frame = (withFrameNanos { it } - start) / 1e9 * document.fps
            running.frame = frame
            shown.value = ComponentResolver.sample(transition, from, target, frame, document.fps)
            if (frame >= transition.frames) break
        }
        running.transition = null
    }

    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    BoxWithConstraints(modifier) {
        val proposedWidth = ComponentLayoutEngine.proposedWidth(component, resolved, constraints.hasBoundedWidth, maxWidth.value.toDouble())
        val layout = remember(component, resolved, proposedWidth, density, textStyles, theme, direction) {
            ComponentLayoutEngine.layout(component, resolved, proposedWidth, 100_000.0, theme, direction) { text, style, maxWidth, hugLines ->
                val px = with(density) { maxWidth.dp.roundToPx() }
                val single = measurer.measure(text, textStyles(style), softWrap = false)
                val wraps = single.size.width > px && px > 0
                val result = if (!wraps) single else measurer.measure(text, textStyles(style), constraints = Constraints(maxWidth = px))
                val widthPx = if (wraps && hugLines) (0 until result.lineCount).maxOf { result.getLineRight(it) - result.getLineLeft(it) } else result.size.width.toFloat()
                with(density) { (if (text.isEmpty()) 0.0 else widthPx.toDp().value.toDouble()) to result.size.height.toDp().value.toDouble() }
            }
        }
        SideEffect { laidOutSize.value = layout.width to layout.height }
        val ring = component.accessibility.focusRing
        Box(
            Modifier
                .requiredSize(layout.width.dp, layout.height.dp)
                .hoverable(interaction, enabled = !disabled)
                .focusable(enabled = component.accessibility.role == "button" && !disabled, interactionSource = interaction)
                .onKeyEvent { event ->
                    if (disabled || (event.key != Key.Enter && event.key != Key.Spacebar)) return@onKeyEvent false
                    when (event.type) {
                        KeyEventType.KeyDown -> pressed = true
                        KeyEventType.KeyUp -> if (pressed) {
                            pressed = false
                            fireInteractionEvent("tap")
                        }
                    }
                    true
                }
                .pointerInput(component, disabled, layout) {
                    if (disabled || !component.hasBindings) return@pointerInput
                    val pixelsPerPoint = this.density.toDouble()
                    awaitPointerEventScope {
                        while (true) {
                            val event = awaitPointerEvent()
                            if (event.type == PointerEventType.Move || event.type == PointerEventType.Enter) {
                                val pos = event.changes.firstOrNull()?.position ?: continue
                                val x = if (layout.width > 0.0) (pos.x.toDouble() / pixelsPerPoint / layout.width).coerceIn(0.0, 1.0) else 0.5
                                val y = if (layout.height > 0.0) (pos.y.toDouble() / pixelsPerPoint / layout.height).coerceIn(0.0, 1.0) else 0.5
                                screenPointer = PointerLocation(x, y)
                            }
                        }
                    }
                }
                .pointerInput(disabled, layout, rtl) {
                    if (disabled) return@pointerInput
                    val pixelsPerPoint = this.density.toDouble()
                    fun tapPartAt(offset: androidx.compose.ui.geometry.Offset): Pair<Component.Part, PartFrame>? {
                        val x = offset.x.toDouble() / pixelsPerPoint
                        val y = offset.y.toDouble() / pixelsPerPoint
                        for (part in component.parts.asReversed()) {
                            if (part.tap == null) continue
                            if (shown.value[part.name]?.num("opacity", 1.0)?.let { it <= 0.01 } == true) continue
                            val frame = layout.frames[part.name] ?: continue
                            var left = frame.x
                            var top = frame.y
                            var parent = part.parent
                            while (parent != null) {
                                val box = layout.frames[parent] ?: break
                                left += box.x
                                top += box.y
                                parent = component.part(parent)?.parent
                            }
                            if (x >= left && x <= left + frame.width && y >= top && y <= top + frame.height) {
                                return part to PartFrame(left, top, frame.width, frame.height)
                            }
                        }
                        return null
                    }
                    fun tapLocation(offset: androidx.compose.ui.geometry.Offset, partRect: PartFrame? = null): ComponentTimeline.TapLocation {
                        val xPt = offset.x.toDouble() / pixelsPerPoint
                        val yPt = offset.y.toDouble() / pixelsPerPoint
                        val x = if (layout.width > 0.0) (xPt / layout.width).coerceIn(0.0, 1.0) else 0.5
                        val y = if (layout.height > 0.0) (yPt / layout.height).coerceIn(0.0, 1.0) else 0.5
                        val partX = if (partRect != null && partRect.width > 0.0) ((xPt - partRect.x) / partRect.width).coerceIn(0.0, 1.0) else x
                        val partY = if (partRect != null && partRect.height > 0.0) ((yPt - partRect.y) / partRect.height).coerceIn(0.0, 1.0) else y
                        // `tapX` and `partTapX` count from the leading edge (spec §7.2).
                        return if (rtl) ComponentTimeline.TapLocation(1 - x, y, 1 - partX, partY) else ComponentTimeline.TapLocation(x, y, partX, partY)
                    }
                    detectTapGestures(
                        onPress = { offset ->
                            pressedPart = tapPartAt(offset)?.first?.name
                            if (pressedPart != null) {
                                heldPart = pressedPart
                                tryAwaitRelease()
                                heldPart = null
                                return@detectTapGestures
                            }
                            if (!handlesRootTap) return@detectTapGestures
                            pressed = true
                            tryAwaitRelease()
                            pressed = false
                        },
                        onTap = { offset ->
                            val part = pressedPart
                            pressedPart = null
                            if (part == null) {
                                if (handlesRootTap) fireInteractionEvent("tap", tapLocation(offset))
                            } else {
                                tapPartAt(offset)?.takeIf { it.first.name == part }?.let { (hitPart, rect) ->
                                    hitPart.tap?.let { fireInteractionEvent(it, tapLocation(offset, rect)) }
                                }
                            }
                        },
                    )
                }
                .semantics {
                    when (component.accessibility.role) {
                        "button" -> role = Role.Button
                        "image" -> role = Role.Image
                    }
                    component.accessibility.label?.let { label ->
                        contentDescription = if (label.startsWith("=")) resolved[label.substring(1)]?.displayText ?: "" else label
                    }
                    if (disabled) disabled()
                    onClick {
                        if (!disabled) fireInteractionEvent("tap")
                        !disabled
                    }
                },
        ) {
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                for (name in component.rootParts) {
                    ComponentPart(component, name, layout, drawn, textStyles, ring.takeIf { focused && keyboard && it?.part != null }, colors, slots, direction)
                }
            }
        }
    }
}

@Composable
private fun ComponentPart(
    component: Component,
    name: String,
    layout: ComponentLayout,
    shown: State<Map<String, Look>>,
    resolveTextStyle: TextStyleResolver,
    ring: Component.FocusRing?,
    resolveColor: ColorResolver,
    slots: Map<String, @Composable () -> Unit>,
    direction: LayoutDirection,
) {
    val part = component.part(name) ?: return
    val frame = layout.frames[name] ?: return
    val drawCache = remember(name) { PartDrawCache() }
    Box(
        Modifier
            .offset(frame.x.dp, frame.y.dp)
            .wrapContentSize(Alignment.TopStart, unbounded = true)
            .requiredSize(frame.width.dp, frame.height.dp)
            .graphicsLayer {
                val look = shown.value[name] ?: return@graphicsLayer
                val scale = look.num("scale", 1.0)
                translationX = look.num("translateX", 0.0).toFloat() * density
                translationY = look.num("translateY", 0.0).toFloat() * density
                rotationZ = Math.toDegrees(look.num("rotate", 0.0)).toFloat()
                scaleX = (scale * look.num("scaleX", 1.0)).toFloat()
                scaleY = (scale * look.num("scaleY", 1.0)).toFloat()
                alpha = look.num("opacity", 1.0).toFloat().coerceIn(0f, 1f)
                transformOrigin = TransformOrigin(look.num("anchorX", 0.5).toFloat(), look.num("anchorY", 0.5).toFloat())
            }
            .drawWithContent {
                val look = shown.value[name] ?: return@drawWithContent drawContent()
                if (isGooBlended(component, part, shown.value)) return@drawWithContent
                val focused = ring != null && ring.part == name
                if (part.kind == Component.Part.Kind.Path) drawPathPart(look, drawCache)
                if (part.kind == Component.Part.Kind.Image) drawImagePart(look)
                if (!part.kind.isSolid) {
                    if (part.kind == Component.Part.Kind.Group) drawGoo(component, part, look, layout, shown.value, drawCache)
                    if (focused) drawFocusRing(look, ring!!, resolveColor, oval = false)
                    return@drawWithContent drawContent()
                }
                val oval = part.kind == Component.Part.Kind.Ellipse
                val extrude = look.num("extrude", 0.0)
                val tiltX = look.num("tiltX", 0.0)
                val tiltY = look.num("tiltY", 0.0)
                val isFlat = extrude == 0.0 && tiltX == 0.0 && tiltY == 0.0
                if (isFlat) {
                    val face = cachedFacePath(look, oval, drawCache)
                    drawFlatShadow(look, face, drawCache)
                    drawFace(look, oval, face)
                    drawGoo(component, part, look, layout, shown.value, drawCache)
                    val square = !oval && ((look["cornerRadius"] as? LookValue.Vec)?.parts ?: emptyList()).all { it == 0.0 }
                    when {
                        look.num("clip", 0.0) == 0.0 -> drawContent()
                        square -> clipRect { this@drawWithContent.drawContent() }
                        else -> clipPath(face) { this@drawWithContent.drawContent() }
                    }
                    if (focused) drawFocusRing(look, ring!!, resolveColor, oval)
                    return@drawWithContent
                }
                val pivotX = look.num("anchorX", 0.5).toFloat() * size.width
                val pivotY = look.num("anchorY", 0.5).toFloat() * size.height
                val cachedSolid = cachedSolidGeometry(look, oval, pivotX, pivotY, drawCache)
                val solid = cachedSolid.solid
                drawSolid(look, cachedSolid, drawCache)
                if (!solid.facing) return@drawWithContent
                val tilt = tiltMatrix(solid, density, drawCache.tiltMatrix)
                withTransform({
                    translate(pivotX, pivotY)
                    transform(tilt)
                    translate(-pivotX, -pivotY)
                }) {
                    val face = cachedFacePath(look, oval, drawCache)
                    drawFace(look, oval, face)
                    drawGoo(component, part, look, layout, shown.value, drawCache)
                    val square = !oval && ((look["cornerRadius"] as? LookValue.Vec)?.parts ?: emptyList()).all { it == 0.0 }
                    when {
                        look.num("clip", 0.0) == 0.0 -> this@drawWithContent.drawContent()
                        square -> clipRect { this@drawWithContent.drawContent() }
                        else -> clipPath(face) { this@drawWithContent.drawContent() }
                    }
                    shadeColor(solid.faceShade)?.let { drawPath(face, it) }
                    if (focused) drawFocusRing(look, ring!!, resolveColor, oval)
                }
            },
    ) {
        if (part.kind == Component.Part.Kind.Text) {
            val textProps by remember(shown, name) {
                derivedStateOf {
                    val look = shown.value[name]
                    TextRenderProps(
                        text = (look?.get("text") as? LookValue.Txt)?.value ?: "",
                        styleToken = (look?.get("style") as? LookValue.Txt)?.value ?: "",
                        alignToken = (look?.get("textAlign") as? LookValue.Txt)?.value,
                        maxLines = (look?.get("maxLines") as? LookValue.Num)?.value?.toInt()?.takeIf { it > 0 } ?: Int.MAX_VALUE,
                    )
                }
            }
            BasicText(
                text = textProps.text,
                // Lines sit on the layout's leading or trailing edge; the paragraph's direction comes from its first
                // strong character, else the layout direction (spec §4.1).
                style = resolveTextStyle(textProps.styleToken).copy(
                    textAlign = when (textProps.alignToken) {
                        "center" -> androidx.compose.ui.text.style.TextAlign.Center
                        "end" -> if (direction == LayoutDirection.Rtl) androidx.compose.ui.text.style.TextAlign.Left else androidx.compose.ui.text.style.TextAlign.Right
                        else -> if (direction == LayoutDirection.Rtl) androidx.compose.ui.text.style.TextAlign.Right else androidx.compose.ui.text.style.TextAlign.Left
                    },
                    textDirection = if (direction == LayoutDirection.Rtl) androidx.compose.ui.text.style.TextDirection.ContentOrRtl else androidx.compose.ui.text.style.TextDirection.ContentOrLtr,
                ),
                color = { shown.value[name]?.color("color") ?: Color.Unspecified },
                maxLines = textProps.maxLines,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            )
        }
        slots[name]?.let { slot -> CompositionLocalProvider(LocalLayoutDirection provides direction) { slot() } }
        for (child in part.children) ComponentPart(component, child, layout, shown, resolveTextStyle, ring, resolveColor, slots, direction)
    }
}

private data class TextRenderProps(
    val text: String,
    val styleToken: String,
    val alignToken: String?,
    val maxLines: Int,
)

private data class CachedSolid(
    val solid: SolidGeometry,
    val outlinePath: Path,
    val wallBatches: List<Pair<Double, Path>>,
    val backPath: Path?,
)

private class PartDrawCache {
    var cachedD: String? = null
    var cachedVb0: Double = Double.NaN
    var cachedVb1: Double = Double.NaN
    var cachedVb2: Double = Double.NaN
    var cachedVb3: Double = Double.NaN
    var cachedW: Float = -1f
    var cachedH: Float = -1f
    var cachedPath: Path? = null

    var faceKey: Long = 0L
    var faceStyle: String? = null
    var cachedFace: Path? = null

    var solidKey: Long = 0L
    var solidStyle: String? = null
    var cachedSolid: CachedSolid? = null

    var shadowKey: Long = 0L
    var shadowOriginX: Float = 0f
    var shadowOriginY: Float = 0f
    var cachedShadowBitmap: android.graphics.Bitmap? = null

    val shadowPaint: android.graphics.Paint by lazy {
        android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            style = android.graphics.Paint.Style.FILL
        }
    }
    val bitmapPaint: android.graphics.Paint by lazy {
        android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG or android.graphics.Paint.ANTI_ALIAS_FLAG)
    }
    val tiltMatrix = Matrix()

    var gooKey: Any? = null
    var gooPath: Path? = null
    var gooColor: Color? = null
}

/** True when [part] is a childless rect or ellipse inside a group or rect whose `blendRadius` is above 0: its parent draws it as goo (spec §3.10). */
private fun isGooBlended(component: Component, part: Component.Part, shown: Map<String, Look>): Boolean {
    if (!part.kind.isSolid || part.children.isNotEmpty()) return false
    val parentName = part.parent ?: return false
    val parent = component.part(parentName) ?: return false
    if (parent.kind != Component.Part.Kind.Group && parent.kind != Component.Part.Kind.Rect) return false
    return (shown[parentName]?.num("blendRadius", 0.0) ?: 0.0) > 0.0
}

/**
 * Liquid goo (spec §3.10): a group or rect with `blendRadius` > 0 fills its childless rect and ellipse children's
 * smooth-min merged outline ([ComponentGoo.contours]) with the first one's fill, under its other children.
 */
private fun DrawScope.drawGoo(component: Component, part: Component.Part, look: Look, layout: ComponentLayout, shown: Map<String, Look>, cache: PartDrawCache) {
    val radius = look.num("blendRadius", 0.0)
    if (radius <= 0.0) return
    val shapes = ArrayList<ComponentGoo.Shape>()
    var fill: List<Double>? = null
    for (childName in part.children) {
        val child = component.part(childName) ?: continue
        if (!child.kind.isSolid || child.children.isNotEmpty()) continue
        val childLook = shown[childName] ?: continue
        val frame = layout.frames[childName] ?: continue
        if (frame.width <= 0.0 || frame.height <= 0.0) continue
        if (childLook.num("opacity", 1.0) <= 0.0) continue
        shapes += ComponentGoo.shape(child.kind, listOf(frame.x, frame.y, frame.width, frame.height), childLook)
        if (fill == null) fill = (childLook["fill"] as? LookValue.Vec)?.parts
    }
    val key = listOf(radius, fill, shapes, density)
    if (cache.gooKey != key) {
        val path = Path().apply { fillType = PathFillType.EvenOdd }
        for (loop in ComponentGoo.contours(shapes, radius)) {
            for (index in loop.indices step 2) {
                val x = (loop[index] * density).toFloat()
                val y = (loop[index + 1] * density).toFloat()
                if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            path.close()
        }
        cache.gooKey = key
        cache.gooPath = path
        cache.gooColor = fill?.takeIf { it.size == 4 }?.let { animatorColor(it) }
    }
    val color = cache.gooColor ?: return
    drawPath(cache.gooPath ?: return, color)
}

private val parsedPathCache = object : LinkedHashMap<String, PathData>(64, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, PathData>?): Boolean = size > 128
}

private fun parsePathCached(d: String): PathData = synchronized(parsedPathCache) {
    parsedPathCache.getOrPut(d) { PathData.parse(d) }
}

private fun DrawScope.roundRect(look: Look, inset: Float = 0f): RoundRect {
    val corners = (look["cornerRadius"] as? LookValue.Vec)?.parts ?: listOf(0.0, 0.0, 0.0, 0.0)
    fun corner(index: Int) = CornerRadius(max(0f, corners[index].toFloat() * density - inset))
    return RoundRect(inset, inset, size.width - inset, size.height - inset, corner(0), corner(1), corner(2), corner(3))
}

private fun DrawScope.solidOf(look: Look, oval: Boolean): SolidGeometry = SolidGeometry.of(
    size.width / density.toDouble(), size.height / density.toDouble(),
    (look["cornerRadius"] as? LookValue.Vec)?.parts ?: listOf(0.0, 0.0, 0.0, 0.0),
    look.num("anchorX", 0.5), look.num("anchorY", 0.5),
    look.num("extrude", 0.0), look.num("extrudeRest", 0.0), look.num("tiltX", 0.0), look.num("tiltY", 0.0),
    look.num("viewAngle", SolidGeometry.VIEW_ELEVATION), oval, look.num("perspective", 0.0), look.num("lit", 1.0) != 0.0,
    if (oval) "circular" else cornerStyle(look),
)

/** A rect's `cornerStyle` (spec §3.7). */
private fun cornerStyle(look: Look): String = (look["cornerStyle"] as? LookValue.Txt)?.value ?: "circular"

/** A continuous-cornered rect's outline in pixels, inset by [inset] with its radii shrunk to match (spec §3.7). */
private fun DrawScope.continuousOutline(look: Look, inset: Float, closed: Boolean = true): Path = Path().apply {
    val corners = ((look["cornerRadius"] as? LookValue.Vec)?.parts ?: listOf(0.0, 0.0, 0.0, 0.0)).map { max(0.0, it - inset / density.toDouble()) }
    val d = inset / density.toDouble()
    val outline = Corners.outline(d, d, size.width / density - 2 * d, size.height / density - 2 * d, corners, cornerStyle(look))
    fun px(value: Double) = value.toFloat() * density
    for (segment in outline) {
        val v = segment.values
        when (segment.op) {
            'M' -> moveTo(px(v[0]), px(v[1]))
            'L' -> lineTo(px(v[0]), px(v[1]))
            'C' -> cubicTo(px(v[0]), px(v[1]), px(v[2]), px(v[3]), px(v[4]), px(v[5]))
            'Z' -> if (closed) close()
        }
    }
}

/** A rect's or ellipse's outline in its own box, for its fill, clip and shade. */
private fun DrawScope.facePath(look: Look, oval: Boolean, inset: Float = 0f): Path = if (!oval && Corners.isContinuous(cornerStyle(look))) continuousOutline(look, inset) else Path().apply {
    if (oval) addOval(androidx.compose.ui.geometry.Rect(inset, inset, size.width - inset, size.height - inset)) else addRoundRect(roundRect(look, inset))
}

/** A color lit by [shade] (spec §3.5): darker multiplies RGB; lighter mixes toward white by `(shade − 1) · 0.6`. */
private fun shaded(color: Color, shade: Double): Color {
    fun light(value: Float) = if (shade <= 1) (value * shade).toFloat() else (value + (1 - value) * minOf(1.0, (shade - 1) * 0.6)).toFloat()
    return color.copy(red = light(color.red), green = light(color.green), blue = light(color.blue))
}

/** The overlay that shades a face and its children: black for darker, white for lighter, none at rest. */
private fun shadeColor(shade: Double): Color? = when {
    kotlin.math.abs(shade - 1) < 1e-4 -> null
    shade < 1 -> Color.Black.copy(alpha = (1 - shade).toFloat())
    else -> Color.White.copy(alpha = minOf(1.0, (shade - 1) * 0.6).toFloat())
}

private fun DrawScope.polygon(points: List<Pair<Double, Double>>, pivotX: Float, pivotY: Float): Path = Path().apply {
    points.forEachIndexed { index, (x, y) ->
        val px = x.toFloat() * density + pivotX
        val py = y.toFloat() * density + pivotY
        if (index == 0) moveTo(px, py) else lineTo(px, py)
    }
    close()
}

/** A path part (spec §3.1): its drawing fitted inside its box, filled. */
private fun DrawScope.drawPathPart(look: Look, cache: PartDrawCache) {
    val viewBox = (look["viewBox"] as? LookValue.Vec)?.parts ?: return
    if (viewBox.size < 4) return
    val d = ComponentWave.resolvedPathData(look)
    val path = if (
        cache.cachedPath != null &&
        cache.cachedD == d &&
        cache.cachedW == size.width &&
        cache.cachedH == size.height &&
        cache.cachedVb0 == viewBox[0] &&
        cache.cachedVb1 == viewBox[1] &&
        cache.cachedVb2 == viewBox[2] &&
        cache.cachedVb3 == viewBox[3]
    ) {
        cache.cachedPath!!
    } else {
        val (scale, tx, ty) = PathData.fit(viewBox, size.width.toDouble(), size.height.toDouble())
        fun x(value: Double) = (tx + value * scale).toFloat()
        fun y(value: Double) = (ty + value * scale).toFloat()
        Path().apply {
            for (command in parsePathCached(d).commands) {
                when (command) {
                    is PathData.Command.Move -> moveTo(x(command.x), y(command.y))
                    is PathData.Command.Line -> lineTo(x(command.x), y(command.y))
                    is PathData.Command.Cubic -> cubicTo(x(command.x1), y(command.y1), x(command.x2), y(command.y2), x(command.x), y(command.y))
                    PathData.Command.Close -> close()
                }
            }
        }.also {
            cache.cachedD = d
            cache.cachedVb0 = viewBox[0]
            cache.cachedVb1 = viewBox[1]
            cache.cachedVb2 = viewBox[2]
            cache.cachedVb3 = viewBox[3]
            cache.cachedW = size.width
            cache.cachedH = size.height
            cache.cachedPath = it
        }
    }
    look.color("fill")?.let { drawPath(path, it) }
    drawPathStroke(look, path)
    drawGradient(look, path)
}

/**
 * A path's stroke (spec §3.1): centered with round caps and joins, `strokeWidth` points wide, drawn along the
 * pieces [ComponentTrim.pathTrimSegments] gives: from `trimStart` to the end, slid by `trimOffset` and wrapped.
 */
private fun DrawScope.drawPathStroke(look: Look, path: Path) {
    val width = look.num("strokeWidth", 0.0)
    val color = look.color("stroke") ?: return
    val pieces = ComponentTrim.pathTrimSegments(look)
    if (width <= 0.0 || pieces.isEmpty()) return
    val stroke = Stroke(width = (width * density).toFloat(), cap = StrokeCap.Round, join = StrokeJoin.Round)
    if (pieces.size == 1 && pieces[0].first <= 0.0 && pieces[0].second >= 1.0) {
        drawPath(path, color, style = stroke)
        return
    }
    val measure = PathMeasure()
    measure.setPath(path, false)
    val length = measure.length
    val piece = Path()
    for ((start, end) in pieces) measure.getSegment((start * length).toFloat(), (end * length).toFloat(), piece, true)
    drawPath(piece, color, style = stroke)
}

/** An image part (spec §3.6): its registered image centered in its box, fitted whole (`contain`) or filling it, clipped (`cover`). */
private fun DrawScope.drawImagePart(look: Look) {
    val image = AnimatorImages.image((look["src"] as? LookValue.Txt)?.value ?: "") ?: return
    if (image.width <= 0 || image.height <= 0 || size.width <= 0f || size.height <= 0f) return
    val cover = (look["fit"] as? LookValue.Txt)?.value == "cover"
    val scale = if (cover) maxOf(size.width / image.width, size.height / image.height) else minOf(size.width / image.width, size.height / image.height)
    val width = image.width * scale
    val height = image.height * scale
    val offset = androidx.compose.ui.unit.IntOffset(((size.width - width) / 2).roundToInt(), ((size.height - height) / 2).roundToInt())
    val drawn = androidx.compose.ui.unit.IntSize(width.roundToInt(), height.roundToInt())
    clipRect { drawImage(image, dstOffset = offset, dstSize = drawn, filterQuality = androidx.compose.ui.graphics.FilterQuality.High) }
}

/** The face's tilt and sink about its anchor, in pixels: x' = a·x + c·y + tx, y' = b·x + d·y + ty. */
private fun tiltMatrix(solid: SolidGeometry, density: Float, out: Matrix) = out.apply {
    reset()
    this[0, 0] = solid.a.toFloat()
    this[0, 1] = solid.b.toFloat()
    this[1, 0] = solid.c.toFloat()
    this[1, 1] = solid.d.toFloat()
    this[3, 0] = solid.tx.toFloat() * density
    this[3, 1] = solid.ty.toFloat() * density
    this[0, 3] = (solid.px / density).toFloat()
    this[1, 3] = (solid.py / density).toFloat()
}

private fun DrawScope.drawCachedShadow(
    path: Path,
    shapeKey: Long,
    look: Look,
    cache: PartDrawCache,
) {
    val shadowOpacity = look.num("shadowOpacity", 0.0)
    val shadowColor = look.color("shadowColor") ?: return
    if (shadowOpacity <= 0.0) return
    val sigma = (look.num("shadowRadius", 0.0) / 2.0 * density).toFloat()
    val blurRadius = max(0.5f, (sigma - 0.5f) / 0.57735f)
    val offsetX = look.num("shadowOffsetX", 0.0).toFloat() * density
    val offsetY = look.num("shadowOffsetY", 0.0).toFloat() * density
    val opaqueArgb = shadowColor.toArgb()

    var key = shapeKey
    key = key * 31L + blurRadius.toRawBits().toLong()
    key = key * 31L + opaqueArgb.toLong()

    var bmp = cache.cachedShadowBitmap
    if (bmp == null || cache.shadowKey != key) {
        val bounds = path.getBounds()
        if (bounds.width <= 0f || bounds.height <= 0f) return
        val pad = max(4, kotlin.math.ceil(blurRadius * 2.5f).toInt())
        val w = (kotlin.math.ceil(bounds.width).toInt() + pad * 2).coerceIn(1, 2048)
        val h = (kotlin.math.ceil(bounds.height).toInt() + pad * 2).coerceIn(1, 2048)
        val newBmp = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(newBmp)
        c.translate(pad - bounds.left, pad - bounds.top)
        val paint = cache.shadowPaint
        paint.color = opaqueArgb
        paint.maskFilter = android.graphics.BlurMaskFilter(blurRadius, android.graphics.BlurMaskFilter.Blur.NORMAL)
        c.drawPath(path.asAndroidPath(), paint)
        paint.maskFilter = null
        bmp?.recycle()
        cache.cachedShadowBitmap = newBmp
        cache.shadowKey = key
        cache.shadowOriginX = bounds.left - pad
        cache.shadowOriginY = bounds.top - pad
        bmp = newBmp
    }
    val paint = cache.bitmapPaint
    paint.alpha = (shadowOpacity.coerceIn(0.0, 1.0) * 255.0).roundToInt()
    drawIntoCanvas { canvas ->
        canvas.nativeCanvas.drawBitmap(bmp, cache.shadowOriginX + offsetX, cache.shadowOriginY + offsetY, paint)
    }
}

private fun DrawScope.drawFlatShadow(look: Look, face: Path, cache: PartDrawCache) {
    drawCachedShadow(face, cache.faceKey, look, cache)
}

private fun DrawScope.cachedFacePath(look: Look, oval: Boolean, cache: PartDrawCache): Path {
    val corners = (look["cornerRadius"] as? LookValue.Vec)?.parts
    val c0 = corners?.getOrNull(0) ?: 0.0
    val c1 = corners?.getOrNull(1) ?: 0.0
    val c2 = corners?.getOrNull(2) ?: 0.0
    val c3 = corners?.getOrNull(3) ?: 0.0
    val style = if (oval) "oval" else cornerStyle(look)
    var h = size.width.toRawBits().toLong()
    h = h * 31L + size.height.toRawBits().toLong()
    h = h * 31L + density.toRawBits().toLong()
    h = h * 31L + java.lang.Double.doubleToRawLongBits(c0)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(c1)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(c2)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(c3)
    val existing = cache.cachedFace
    if (existing != null && cache.faceKey == h && cache.faceStyle == style) return existing
    return facePath(look, oval).also {
        cache.faceKey = h
        cache.faceStyle = style
        cache.cachedFace = it
    }
}

private fun DrawScope.cachedSolidGeometry(
    look: Look,
    oval: Boolean,
    pivotX: Float,
    pivotY: Float,
    cache: PartDrawCache,
): CachedSolid {
    val corners = (look["cornerRadius"] as? LookValue.Vec)?.parts
    val c0 = corners?.getOrNull(0) ?: 0.0
    val c1 = corners?.getOrNull(1) ?: 0.0
    val c2 = corners?.getOrNull(2) ?: 0.0
    val c3 = corners?.getOrNull(3) ?: 0.0
    val ax = look.num("anchorX", 0.5)
    val ay = look.num("anchorY", 0.5)
    val ext = look.num("extrude", 0.0)
    val extRest = look.num("extrudeRest", 0.0)
    val tx = look.num("tiltX", 0.0)
    val ty = look.num("tiltY", 0.0)
    val va = look.num("viewAngle", SolidGeometry.VIEW_ELEVATION)
    val persp = look.num("perspective", 0.0)
    val lit = look.num("lit", 1.0) != 0.0
    val style = if (oval) "circular" else cornerStyle(look)
    var h = size.width.toRawBits().toLong()
    h = h * 31L + size.height.toRawBits().toLong()
    h = h * 31L + density.toRawBits().toLong()
    h = h * 31L + java.lang.Double.doubleToRawLongBits(c0)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(c1)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(c2)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(c3)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(ax)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(ay)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(ext)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(extRest)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(tx)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(ty)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(va)
    h = h * 31L + java.lang.Double.doubleToRawLongBits(persp)
    h = h * 31L + (if (lit) 1L else 0L)
    h = h * 31L + (if (oval) 1L else 0L)
    val existing = cache.cachedSolid
    if (existing != null && cache.solidKey == h && cache.solidStyle == style) return existing

    val solid = solidOf(look, oval)
    val outlinePath = polygon(solid.outline, pivotX, pivotY)
    // Batch consecutive wall strips with nearly identical shade into shared Paths (~10x fewer Skia draws)
    val batches = ArrayList<Pair<Double, Path>>(8)
    var curShade = Double.NaN
    var curPath: Path? = null
    for (strip in solid.walls) {
        val pts = strip.points
        if (pts.isEmpty()) continue
        if (curPath == null || abs(strip.shade - curShade) > 0.012) {
            curShade = strip.shade
            curPath = Path().also { batches += curShade to it }
        }
        val p = curPath!!
        pts.forEachIndexed { idx, (x, y) ->
            val px = x.toFloat() * density + pivotX
            val py = y.toFloat() * density + pivotY
            if (idx == 0) p.moveTo(px, py) else p.lineTo(px, py)
        }
        p.close()
    }
    val backPath = solid.back?.let { polygon(it.points, pivotX, pivotY) }
    return CachedSolid(solid, outlinePath, batches, backPath).also {
        cache.solidKey = h
        cache.solidStyle = style
        cache.cachedSolid = it
    }
}

/**
 * A rect's or ellipse's solid (spec §3.3 to §3.5): the shadow cast by its
 * whole outline, then its walls, each strip lit by its own direction, then
 * the back when the face turns away, all under the face. The outline already
 * holds the tilt.
 */
private fun DrawScope.drawSolid(look: Look, cached: CachedSolid, cache: PartDrawCache) {
    val outline = cached.outlinePath
    drawCachedShadow(outline, cache.solidKey, look, cache)
    val wall = look.color("extrudeFill")
    if (look.num("extrude", 0.0) > 0 && wall != null) {
        drawPath(outline, wall)
        val seam = Stroke(0.6f * density, join = androidx.compose.ui.graphics.StrokeJoin.Round)
        for ((shade, path) in cached.wallBatches) {
            val color = shaded(wall, shade)
            drawPath(path, color)
            drawPath(path, color, style = seam)
        }
    }
    val fill = look.color("backFill") ?: look.color("fill")
    val back = cached.solid.back
    val backPath = cached.backPath
    if (back != null && backPath != null && fill != null) {
        val color = shaded(fill, back.shade)
        drawPath(backPath, color)
        drawPath(backPath, color, style = Stroke(0.6f * density))
    }
}

private fun DrawScope.drawFace(look: Look, oval: Boolean, face: Path) {
    look.color("fill")?.let { drawPath(face, it) }
    drawGradient(look, face)
    val strokeWidth = look.num("strokeWidth", 0.0).toFloat() * density
    val stroke = look.color("stroke")
    if (strokeWidth <= 0 || stroke == null) return
    val window = ComponentTrim.solidTrim(look)
    val length = window.length.toFloat()
    val start = window.start.toFloat()
    val trimmed = length < 1f || start > 0f
    if (!oval && !trimmed) return drawPath(facePath(look, oval, strokeInset(look, strokeWidth)), stroke, style = Stroke(strokeWidth))
    if (length <= 0f) return
    val outline = strokeOutline(look, oval, strokeWidth)
    val style = Stroke(strokeWidth, cap = androidx.compose.ui.graphics.StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round)
    if (!trimmed) return drawPath(outline, stroke, style = style)
    val measure = androidx.compose.ui.graphics.PathMeasure().apply { setPath(outline, false) }
    val total = measure.length
    val piece = Path()
    measure.getSegment(start * total, minOf(1f, start + length) * total, piece, true)
    if (start + length > 1f) measure.getSegment(0f, (start + length - 1f) * total, piece, false)
    drawPath(piece, stroke, style = style)
}

/**
 * A face's or path's gradient (spec §3.1) over its fill, inside [face]. A
 * linear one runs from its start to its end point in the box's unit space, as
 * `CAGradientLayer` draws it; a radial one is an ellipse centered on the start
 * whose radii reach the end.
 */
private fun DrawScope.drawGradient(look: Look, face: Path) {
    val gradient = (look["gradient"] as? LookValue.Vec)?.parts?.takeIf { it.size >= 15 } ?: return
    val stops = (5 until gradient.size - 4 step 5)
        .map { gradient[it].toFloat() to animatorColor(gradient.subList(it + 1, it + 5)) }
        .toTypedArray()
    val width = size.width
    val height = size.height
    val (sx, sy, ex, ey) = gradient.subList(1, 5).map { it.toFloat() }
    val start = androidx.compose.ui.geometry.Offset(sx * width, sy * height)
    if (gradient[0] == 1.0) {
        val rx = abs(ex - sx) * width
        val ry = abs(ey - sy) * height
        if (rx <= 0f || ry <= 0f) return
        val squash = ry / rx
        clipPath(face) {
            withTransform({ scale(1f, squash, start) }) {
                drawRect(
                    androidx.compose.ui.graphics.Brush.radialGradient(*stops, center = start, radius = rx),
                    topLeft = androidx.compose.ui.geometry.Offset(0f, start.y - start.y / squash),
                    size = androidx.compose.ui.geometry.Size(width, height / squash),
                )
            }
        }
        return
    }
    val dx = ex - sx
    val dy = ey - sy
    val span = dx * dx + dy * dy
    if (span <= 0f || width <= 0f || height <= 0f) return
    val gx = dx / width / span
    val gy = dy / height / span
    val reach = gx * gx + gy * gy
    val end = androidx.compose.ui.geometry.Offset(start.x + gx / reach, start.y + gy / reach)
    drawPath(face, androidx.compose.ui.graphics.Brush.linearGradient(*stops, start = start, end = end))
}

/** How far inside the edge a stroke's center line runs: half its width, or none when `strokeAlign` is `center`. */
private fun strokeInset(look: Look, width: Float): Float =
    if ((look["strokeAlign"] as? LookValue.Txt)?.value == "center") 0f else width / 2

/** The outline a stroke follows, inset by [strokeInset], from 12 o'clock clockwise (spec §3.1). */
private fun DrawScope.strokeOutline(look: Look, oval: Boolean, width: Float): Path =
    if (!oval && Corners.isContinuous(cornerStyle(look))) continuousOutline(look, strokeInset(look, width), closed = false) else roundStrokeOutline(look, oval, width)

private fun DrawScope.roundStrokeOutline(look: Look, oval: Boolean, width: Float): Path = Path().apply {
    val inset = strokeInset(look, width)
    val x0 = inset
    val y0 = inset
    val x1 = size.width - inset
    val y1 = size.height - inset
    val cx = size.width / 2
    if (oval) {
        val box = androidx.compose.ui.geometry.Rect(x0, y0, x1, y1)
        arcTo(box, -90f, 180f, true)
        arcTo(box, 90f, 180f, false)
        return@apply
    }
    val corners = (look["cornerRadius"] as? LookValue.Vec)?.parts ?: listOf(0.0, 0.0, 0.0, 0.0)
    val r = maxOf(0f, minOf((corners.maxOrNull() ?: 0.0).toFloat() * density - inset, (x1 - x0) / 2, (y1 - y0) / 2))
    fun corner(left: Float, top: Float) = androidx.compose.ui.geometry.Rect(left, top, left + 2 * r, top + 2 * r)
    moveTo(cx, y0)
    lineTo(x1 - r, y0)
    arcTo(corner(x1 - 2 * r, y0), -90f, 90f, false)
    lineTo(x1, y1 - r)
    arcTo(corner(x1 - 2 * r, y1 - 2 * r), 0f, 90f, false)
    lineTo(x0 + r, y1)
    arcTo(corner(x0, y1 - 2 * r), 90f, 90f, false)
    lineTo(x0, y0 + r)
    arcTo(corner(x0, y0), 180f, 90f, false)
    lineTo(cx, y0)
}

private fun DrawScope.drawFocusRing(look: Look, ring: Component.FocusRing, resolveColor: ColorResolver, oval: Boolean) {
    val width = ring.width.toFloat() * density
    val outset = (ring.offset.toFloat() + ring.width.toFloat() / 2) * density
    val corners = (look["cornerRadius"] as? LookValue.Vec)?.parts ?: listOf(0.0, 0.0, 0.0, 0.0)
    fun corner(index: Int) = CornerRadius(corners[index].toFloat() * density + outset)
    val path = Path().apply {
        if (oval) addOval(androidx.compose.ui.geometry.Rect(-outset, -outset, size.width + outset, size.height + outset))
        else addRoundRect(RoundRect(-outset, -outset, size.width + outset, size.height + outset, corner(0), corner(1), corner(2), corner(3)))
    }
    drawPath(path, animatorColor(resolveColor(ring.color.removePrefix("token:"))), style = Stroke(width))
}

/** The state transition easing on screen and how far into it the last frame was. */
internal class RunningTransition {
    var transition: ComponentTransition? = null
    var frame = 0.0

    /** The rest of the running transition, or null when none is running or under a frame is left. */
    fun continuing(): ComponentTransition? {
        val current = transition ?: return null
        val left = current.frames - frame
        return if (left <= 1) null else current.copy(frames = left)
    }
}
