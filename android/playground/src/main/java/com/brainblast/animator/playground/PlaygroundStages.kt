package com.brainblast.animator.playground

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.brainblast.animator.AnimatorPlayer
import com.brainblast.animator.AnimatorScene
import com.brainblast.animator.animatorTarget
import com.brainblast.animator.library.PathCoinDropIn

private val coinFace = Color(0xFF1CB0F6)
private val coinLedge = Color(0xFF1899D6)
private val footprint = Color(0x24000000)
private val cardSurface = Color.White
private val cardBorder = Color(0xFFE5E5E5)
private val cardText = Color(0xFF333333)

/** The path coin as Brainblast-Android's `HomeLevelButton` draws it: an 84×64 face over a 10dp ledge in a 108dp frame. */
@Composable
fun PathCoin(modifier: Modifier = Modifier) {
    Box(
        modifier.size(108.dp).drawBehind {
            val face = Size(84.dp.toPx(), 64.dp.toPx())
            drawOval(coinLedge, topLeft = Offset(12.dp.toPx(), 27.dp.toPx()), size = face)
            drawOval(coinFace, topLeft = Offset(12.dp.toPx(), 17.dp.toPx()), size = face)
            val glyph = 18.dp.toPx()
            drawCircle(Color.White, radius = glyph / 2, center = Offset(54.dp.toPx(), 49.dp.toPx()))
        },
    )
}

/**
 * The pilot: the coin rig from iOS `PathNodeButton+DropIn` and web
 * `use-coin-celebration`. `coin` places the rig, `spin` tumbles inside an
 * 840dp perspective like the web rig, and `shadow` is the footprint.
 */
@Composable
fun PathCoinRig(player: AnimatorPlayer, modifier: Modifier = Modifier) {
    Box(modifier.size(108.dp)) {
        Box(
            Modifier
                .offset(12.dp, 78.dp)
                .size(84.dp, 22.dp)
                .animatorTarget(player, PathCoinDropIn.TargetName.Shadow)
                .drawBehind { drawOval(footprint) },
        )
        Box(Modifier.matchParentSize().animatorTarget(player, PathCoinDropIn.TargetName.Coin)) {
            PathCoin(Modifier.animatorTarget(player, PathCoinDropIn.TargetName.Spin, perspective = 840f))
        }
    }
}

/** The coin with its lightning drawn over the face and ledge, an 84×74 box. */
@Composable
fun LightningCoin(player: AnimatorPlayer, modifier: Modifier = Modifier) {
    Box(modifier.size(108.dp)) {
        PathCoin()
        AnimatorScene(player, Modifier.offset(12.dp, 17.dp).size(84.dp, 74.dp))
    }
}

/** A finished-day card, the shape the confetti bursts from. */
@Composable
fun DoneCard(modifier: Modifier = Modifier) {
    Box(
        modifier
            .background(cardSurface, RoundedCornerShape(16.dp))
            .border(2.dp, cardBorder, RoundedCornerShape(16.dp)),
        contentAlignment = Alignment.Center,
    ) {
        BasicText("Today done", style = TextStyle(color = cardText, fontSize = 18.sp, fontWeight = FontWeight.Bold))
    }
}

/** A scene with its origin at the stage's center, for files without host targets. */
@Composable
fun CenteredScene(player: AnimatorPlayer) {
    AnimatorScene(player, Modifier.fillMaxSize(), centered = true)
}
