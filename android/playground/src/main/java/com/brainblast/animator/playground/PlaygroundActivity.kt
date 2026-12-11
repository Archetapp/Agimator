package com.brainblast.animator.playground

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.brainblast.animator.AnimatorPlayer
import com.brainblast.animator.AnimatorScene
import com.brainblast.animator.library.AnimatorLibrary
import com.brainblast.animator.library.AnswerConfettiGreen
import com.brainblast.animator.library.AnswerConfettiRed
import com.brainblast.animator.library.CardConfetti
import com.brainblast.animator.library.ConfettiBurst
import com.brainblast.animator.library.CoinLightning
import com.brainblast.animator.library.DepthButton
import com.brainblast.animator.library.LevelButton
import com.brainblast.animator.library.LevelUpBurst
import com.brainblast.animator.library.PathCoinDropIn

/**
 * Plays every animation in the library on real-looking elements. Launch
 * extras drive it for checks: `animation` picks a tab, `timeline` a
 * timeline, `frame` holds that frame instead of playing, and `state` holds a
 * component state (`animation` = `depthButton` or `levelButton`, whose
 * `timeline` and `frame` hold one of its own timelines).
 */
class PlaygroundActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val animation = intent.getStringExtra("animation") ?: ORBI_3D_TAB
        val timeline = intent.getStringExtra("timeline")
        val frame = if (intent.hasExtra("frame")) intent.getFloatExtra("frame", 0f).toDouble() else null
        val state = intent.getStringExtra("state")
        setContent { Playground(animation, timeline, frame, state) }
    }
}

private val page = Color(0xFFF7F7F7)
private val ink = Color(0xFF333333)
private val accent = Color(0xFF1CB0F6)

@Composable
private fun Playground(startAnimation: String, startTimeline: String?, holdFrame: Double?, startState: String?) {
    var animation by remember { mutableStateOf(startAnimation) }
    var lastCue by remember { mutableStateOf("") }
    if (animation == ORBI_3D_TAB) {
        Orbi3DPage(
            onOpenGlass = { animation = PRISM_GLASS_TAB },
            onOpenAllDemos = { animation = DepthButton.NAME },
        )
        return
    }
    if (animation == PRISM_GLASS_TAB) {
        PrismGlassPage(onOpenAllDemos = { animation = ORBI_3D_TAB })
        return
    }
    Column(Modifier.fillMaxSize().background(page).systemBarsPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        BasicText("BrainblastAnimator", style = TextStyle(color = ink, fontSize = 22.sp, fontWeight = FontWeight.Bold))
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (name in listOf(ORBI_3D_TAB, PRISM_GLASS_TAB, PathCoinDropIn.NAME, CoinLightning.NAME, CardConfetti.NAME, LevelUpBurst.NAME) + sceneConfetti + AnimatorLibrary.componentNames) {
                Chip(name, selected = name == animation) {
                    animation = name
                    lastCue = ""
                }
            }
        }
        val onCue: (String) -> Unit = { lastCue = it }
        when (animation) {
            CoinLightning.NAME -> LightningPage(holdFrame, onCue)
            CardConfetti.NAME -> ConfettiPage(holdFrame, onCue)
            LevelUpBurst.NAME -> BurstPage(holdFrame, onCue)
            in sceneConfetti -> SceneConfettiPage(animation, holdFrame, onCue)
            DepthButton.NAME -> ComponentsPage(startState, startTimeline, holdFrame)
            LevelButton.NAME -> LevelButtonPage(startTimeline, holdFrame) { lastCue = it }
            in AnimatorLibrary.componentNames -> ComponentPreviewPage(animation, startTimeline, holdFrame, startState) { lastCue = it }
            else -> PilotPage(startTimeline, holdFrame, onCue)
        }
        BasicText(if (lastCue.isEmpty()) "No cues yet" else "Last cue: $lastCue", style = TextStyle(color = ink, fontSize = 14.sp))
    }
}

@Composable
private fun Chip(label: String, selected: Boolean, onClick: () -> Unit) {
    BasicText(
        label,
        Modifier
            .background(if (selected) accent else Color.White, RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        style = TextStyle(color = if (selected) Color.White else ink, fontSize = 12.sp, fontWeight = FontWeight.Bold),
    )
}

@Composable
private fun Stage(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth().height(420.dp).background(Color.White, RoundedCornerShape(20.dp)), contentAlignment = Alignment.Center) {
        content()
    }
}

/** Plays [player] each time [run] goes up, or holds [holdFrame]; forwards cues and fires haptic cues. */
@Composable
private fun Drive(player: AnimatorPlayer, run: Int, holdFrame: Double?, onCue: (String) -> Unit, play: suspend AnimatorPlayer.() -> Unit = { play() }) {
    val haptics = LocalHapticFeedback.current
    LaunchedEffect(player) {
        player.on("*") { cue ->
            onCue("${cue.emit} @ ${"%.1f".format(cue.frame)}")
            when (cue.emit) {
                "haptic.land" -> haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                "haptic.start", "haptic.tick" -> haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            }
        }
    }
    LaunchedEffect(player, run, holdFrame) {
        if (holdFrame != null) player.seek(holdFrame) else if (run > 0) player.play()
    }
}

@Composable
private fun PilotPage(startTimeline: String?, holdFrame: Double?, onCue: (String) -> Unit) {
    var timeline by remember { mutableStateOf(PathCoinDropIn.TimelineName.entries.firstOrNull { it.id == startTimeline } ?: PathCoinDropIn.TimelineName.Throw) }
    var run by remember { mutableIntStateOf(if (holdFrame == null) 1 else 0) }
    val params = remember { PathCoinDropIn.Params(fromX = -110.0, fromY = -260.0) }
    val player = PathCoinDropIn.rememberPlayer(timeline, params)
    Drive(player, run, holdFrame, onCue)
    Stage { PathCoinRig(player, Modifier.offset(y = 90.dp)) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (name in PathCoinDropIn.TimelineName.entries) {
            Chip(name.id.replaceFirstChar { it.uppercase() }, selected = name == timeline) {
                timeline = name
                run += 1
            }
        }
    }
}

@Composable
private fun LightningPage(holdFrame: Double?, onCue: (String) -> Unit) {
    var running by remember { mutableStateOf(holdFrame == null) }
    val player = CoinLightning.rememberPlayer(CoinLightning.TimelineName.Strike0)
    Drive(player, 0, holdFrame, onCue)
    LaunchedEffect(player, running) {
        if (running && holdFrame == null) player.playSequence(CoinLightning.SequenceName.RandomStrikes) else if (holdFrame == null) player.stop()
    }
    Stage { LightningCoin(player) }
    Chip(if (running) "Stop" else "Strike", selected = running) { running = !running }
}

@Composable
private fun ConfettiPage(holdFrame: Double?, onCue: (String) -> Unit) {
    var run by remember { mutableIntStateOf(if (holdFrame == null) 1 else 0) }
    val params = remember { CardConfetti.Params(cardMinX = 24.0, cardMaxX = 300.0, cardMinY = 260.0) }
    val player = CardConfetti.rememberPlayer(CardConfetti.TimelineName.Burst, params)
    Drive(player, run, holdFrame, onCue)
    Stage {
        Box(Modifier.fillMaxSize()) {
            DoneCard(Modifier.offset(24.dp, 260.dp).size(276.dp, 120.dp))
            AnimatorScene(player, Modifier.fillMaxSize())
        }
    }
    Chip("Pop", selected = false) { run += 1 }
}

@Composable
private fun BurstPage(holdFrame: Double?, onCue: (String) -> Unit) {
    var run by remember { mutableIntStateOf(if (holdFrame == null) 1 else 0) }
    val player = LevelUpBurst.rememberPlayer(LevelUpBurst.TimelineName.Main)
    Drive(player, run, holdFrame, onCue)
    Stage { CenteredScene(player) }
    Chip("Play", selected = false) { run += 1 }
}

/** The confetti scenes that burst from a point: the green and red answer bursts and the big celebration. */
private val sceneConfetti = listOf(AnswerConfettiGreen.NAME, AnswerConfettiRed.NAME, ConfettiBurst.NAME)

/** Bursts [name] from the middle of the stage, with a new seed each time. */
@Composable
private fun SceneConfettiPage(name: String, holdFrame: Double?, onCue: (String) -> Unit) {
    var run by remember { mutableIntStateOf(if (holdFrame == null) 1 else 0) }
    val seed = run.toDouble() + 1
    val player = when (name) {
        AnswerConfettiGreen.NAME -> AnswerConfettiGreen.rememberPlayer(AnswerConfettiGreen.TimelineName.Burst, AnswerConfettiGreen.Params(burstSeed = seed, boxMinX = 50.0, boxMinY = 182.0, boxWidth = 280.0, boxHeight = 56.0))
        AnswerConfettiRed.NAME -> AnswerConfettiRed.rememberPlayer(AnswerConfettiRed.TimelineName.Burst, AnswerConfettiRed.Params(burstSeed = seed, boxMinX = 50.0, boxMinY = 182.0, boxWidth = 280.0, boxHeight = 56.0))
        else -> ConfettiBurst.rememberPlayer(ConfettiBurst.TimelineName.Burst, ConfettiBurst.Params(burstSeed = seed, originX = 190.0, originY = 210.0))
    }
    Drive(player, run, holdFrame, onCue)
    Stage { AnimatorScene(player, Modifier.fillMaxSize()) }
    Chip("Burst", selected = false) { run += 1 }
}
