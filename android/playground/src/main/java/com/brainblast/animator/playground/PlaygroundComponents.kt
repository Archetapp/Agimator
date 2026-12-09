package com.brainblast.animator.playground

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.brainblast.animator.AnimatorComponent
import com.brainblast.animator.Appearance
import com.brainblast.animator.animatorColor
import com.brainblast.animator.PropValue
import com.brainblast.animator.library.AnimatorLibrary
import com.brainblast.animator.library.DepthButton
import com.brainblast.animator.library.LevelButton
import com.brainblast.animator.rememberComponentTimelineController
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.draw.clip

private val ink = Color(0xFF333333)

@Composable
private fun Toggle(label: String, on: Boolean, onClick: () -> Unit) {
    BasicText(
        label,
        Modifier
            .background(if (on) Color(0xFF1CB0F6) else Color.White, RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        style = TextStyle(color = if (on) Color.White else ink, fontSize = 12.sp, fontWeight = FontWeight.Bold),
    )
}

/** The depth button on a Light and a Dark panel, colored and set in type by the bundle theme, with its props, a state switcher and a readout. */
@Composable
fun ComponentsPage(startState: String?, startTimeline: String? = null, holdFrame: Double? = null) {
    var title by remember { mutableStateOf("UNLOCK NOW") }
    var role by remember { mutableStateOf(DepthButton.Role.Primary) }
    var enabled by remember { mutableStateOf(true) }
    var forced by remember { mutableStateOf(DepthButton.StateName.entries.firstOrNull { it.id == startState }) }
    var lastEvent by remember { mutableStateOf("") }
    val props = DepthButton.Props(title, role, enabled)
    val controllers = listOf(rememberComponentTimelineController(), rememberComponentTimelineController())
    LaunchedEffect(startTimeline, holdFrame) {
        val timeline = startTimeline ?: return@LaunchedEffect
        for (controller in controllers) if (holdFrame != null) controller.showFrame(timeline, holdFrame) else controller.play(timeline)
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val bundleTheme = AnimatorLibrary.bundle.theme
        for (appearance in listOf(Appearance.Light, Appearance.Dark)) {
            val theme = appearance.name.lowercase()
            val resolve = remember(appearance) { bundleTheme.colorResolver(appearance) }
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(150.dp)
                    .background(animatorColor(resolve("shared.surfaces.page")), RoundedCornerShape(20.dp))
                    .border(1.dp, Color(0x40808080), RoundedCornerShape(20.dp))
                    .padding(horizontal = 24.dp),
                contentAlignment = Alignment.Center,
            ) {
                DepthButton.Content(
                    props, resolveColor = resolve, forcedState = forced,
                    onEvent = { event -> lastEvent = "${event.id} ($theme)" },
                    timelines = controllers[if (appearance == Appearance.Light) 0 else 1],
                )
            }
        }
        BasicText(
            "state: ${forced?.id?.let { "$it (forced)" } ?: "live"}${if (lastEvent.isEmpty()) "" else " · last event: $lastEvent"}",
            style = TextStyle(color = ink, fontSize = 13.sp),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            BasicText("title", style = TextStyle(color = ink, fontSize = 13.sp))
            BasicTextField(
                title,
                { title = it },
                Modifier.background(Color.White, RoundedCornerShape(8.dp)).padding(8.dp).fillMaxWidth(),
                textStyle = TextStyle(color = ink, fontSize = 15.sp),
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (value in DepthButton.Role.entries) Toggle(value.id, value == role) { role = value }
            Toggle("enabled", enabled) { enabled = !enabled }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Toggle("live", forced == null) { forced = null }
            for (state in DepthButton.StateName.entries) Toggle(state.id, forced == state) { forced = state }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (timeline in DepthButton.TimelineName.entries) Toggle("play ${timeline.id}", false) { controllers.forEach { it.play(timeline.id) } }
        }
    }
}

/** The level button coin on a Light and a Dark panel side by side, clipped, with room above to fall from, with its palettes, and its own timelines played by a controller (or held at [holdFrame]). */
@Composable
fun LevelButtonPage(startTimeline: String?, holdFrame: Double?, onCue: (String) -> Unit) {
    var palette by remember { mutableStateOf(LevelButton.Palette.Blue) }
    var icon by remember { mutableStateOf(LevelButton.Icon.None) }
    var glints by remember { mutableStateOf(false) }
    var ring by remember { mutableStateOf(LevelButton.Ring.None) }
    val props = LevelButton.Props(number = "1", icon = icon, palette = palette, glints = glints, ring = ring)
    val controllers = listOf(rememberComponentTimelineController(), rememberComponentTimelineController())
    fun applyWith(timeline: String) {
        val with = timelineWith(LevelButton.NAME, timeline)
        (with["glints"] as? PropValue.Bool)?.let { glints = it.value }
        (with["ring"] as? PropValue.Text)?.let { value -> LevelButton.Ring.entries.firstOrNull { it.id == value.value }?.let { ring = it } }
    }
    LaunchedEffect(startTimeline, holdFrame) {
        val timeline = startTimeline ?: return@LaunchedEffect
        applyWith(timeline)
        for (controller in controllers) if (holdFrame != null) controller.showFrame(timeline, holdFrame) else controller.play(timeline)
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val bundleTheme = AnimatorLibrary.bundle.theme
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            listOf(Appearance.Light, Appearance.Dark).forEachIndexed { index, appearance ->
                val resolve = remember(appearance) { bundleTheme.colorResolver(appearance) }
                Box(
                    Modifier
                        .weight(1f)
                        .height(300.dp)
                        .clip(RoundedCornerShape(20.dp))
                        .background(animatorColor(resolve("shared.surfaces.page")))
                        .border(1.dp, Color(0x40808080), RoundedCornerShape(20.dp)),
                    contentAlignment = Alignment.BottomCenter,
                ) {
                    Box(Modifier.padding(bottom = 28.dp)) {
                        LevelButton.Content(props, resolveColor = resolve, timelines = controllers[index], onCue = { name, value -> onCue(if (value == null) name else "$name $value") })
                    }
                }
            }
        }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (value in LevelButton.Palette.entries) Toggle(value.id, value == palette) { palette = value }
            Toggle("lock", icon == LevelButton.Icon.Lock) { icon = if (icon == LevelButton.Icon.Lock) LevelButton.Icon.None else LevelButton.Icon.Lock }
            Toggle("glints", glints) { glints = !glints }
            for (value in LevelButton.Ring.entries) Toggle("ring ${value.id}", value == ring) { ring = value }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (timeline in LevelButton.TimelineName.entries) Toggle("play ${timeline.id}", false) {
                applyWith(timeline.id)
                controllers.forEach { it.play(timeline.id) }
            }
        }
    }
}

/** Any component in the library at its default props, on a Light and a Dark panel, with a button per timeline (or [startTimeline] played, or held at [holdFrame]). */
@Composable
fun ComponentPreviewPage(name: String, startTimeline: String? = null, holdFrame: Double? = null, startState: String? = null, onCue: (String) -> Unit = {}) {
    val document = remember(name) { AnimatorLibrary.bundle.document(name) } ?: return
    val bundleTheme = AnimatorLibrary.bundle.theme
    val controllers = listOf(rememberComponentTimelineController(), rememberComponentTimelineController())
    var props by remember(name) { mutableStateOf(emptyMap<String, PropValue>()) }
    var timelineState by remember(name) { mutableStateOf<String?>(null) }
    LaunchedEffect(name, startTimeline, holdFrame) {
        val timeline = startTimeline ?: return@LaunchedEffect
        props = timelineWith(name, timeline)
        timelineState = timelineState(name, timeline)
        if (holdFrame == null) kotlinx.coroutines.delay(1500)
        for (controller in controllers) if (holdFrame != null) controller.showFrame(timeline, holdFrame) else controller.play(timeline)
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for ((index, appearance) in listOf(Appearance.Light, Appearance.Dark).withIndex()) {
            val resolve = remember(appearance) { bundleTheme.colorResolver(appearance) }
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 300.dp)
                    .clip(RoundedCornerShape(20.dp))
                    .background(animatorColor(resolve("shared.surfaces.page")))
                    .border(1.dp, Color(0x40808080), RoundedCornerShape(20.dp))
                    .padding(horizontal = 24.dp),
                contentAlignment = Alignment.Center,
            ) {
                AnimatorComponent(
                    document, props, resolveColor = resolve, timelines = controllers[index], forcedState = startState ?: timelineState,
                    onCue = { cue, value -> onCue(if (value == null) cue else "$cue $value") },
                )
            }
        }
        for (row in document.component?.timelineNames.orEmpty().chunked(2)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (timeline in row) Toggle("play $timeline", false) {
                    props = timelineWith(name, timeline)
                    timelineState = timelineState(name, timeline)
                    controllers.forEach { it.play(timeline) }
                }
            }
        }
    }
}

/** The state a component timeline plays in (its `state`, spec components §7.1), from the bundle. */
private fun timelineState(name: String, timeline: String): String? = runCatching {
    org.json.JSONObject(AnimatorLibrary.bundleText).getJSONObject("documents").getJSONObject(name)
        .getJSONObject("component").getJSONObject("timelines").getJSONObject(timeline).optString("state").ifEmpty { null }
}.getOrNull()

/** The props a component timeline is designed around (its `with`, spec components §7.1), from the bundle. */
private fun timelineWith(name: String, timeline: String): Map<String, PropValue> {
    val with = runCatching {
        org.json.JSONObject(AnimatorLibrary.bundleText).getJSONObject("documents").getJSONObject(name)
            .getJSONObject("component").getJSONObject("timelines").getJSONObject(timeline).optJSONObject("with")
    }.getOrNull() ?: return emptyMap()
    return with.keys().asSequence().associateWith { key ->
        when (val value = with.get(key)) {
            is Boolean -> PropValue.Bool(value)
            is Number -> PropValue.Number(value.toDouble())
            else -> PropValue.Text(value.toString())
        }
    }
}
