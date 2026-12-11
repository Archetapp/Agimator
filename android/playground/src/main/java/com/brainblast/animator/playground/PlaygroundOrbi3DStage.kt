package com.brainblast.animator.playground

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.brainblast.animator.AnimatorScene3D
import com.brainblast.animator.Appearance
import com.brainblast.animator.Json
import com.brainblast.animator.library.Orbi3d
import com.brainblast.animator.rememberScene3DController

const val ORBI_3D_TAB = "orbi3d"

private val orbiMoods = listOf("idle", "curious", "happy", "surprised", "shy", "thinking", "sleepy", "wink", "dizzy")
private val orbiBodies = listOf("cloud", "blob", "dot", "star", "sparkle", "flower")
private val orbiActions = listOf("celebrate" to "▶ celebrate", "pat" to "▶ pat", "giggle" to "▶ giggle", "hurt" to "▶ hurt")
private val orbiPalettes = listOf(
    "ink" to Color(0xFF283557),
    "pebble" to Color(0xFF9EA8B8),
    "sky" to Color(0xFF70BCFA),
    "sage" to Color(0xFF7FCC9E),
    "butter" to Color(0xFFFCDC7A),
    "lilac" to Color(0xFFC7A8F5),
)

@Composable
fun Orbi3DPage(
    onOpenGlass: (() -> Unit)? = null,
    onOpenAllDemos: (() -> Unit)? = null,
) {
    val doc = remember { Orbi3d.document }
    val lightResolver = remember(doc) { doc.theme?.colorResolver(Appearance.Light) }
    var lastEvent by remember { mutableStateOf<String?>(null) }
    var selectedBody by remember { mutableStateOf("cloud") }
    var selectedPalette by remember { mutableStateOf("ink") }

    val controller = rememberScene3DController(
        document = doc,
        resolveColor = lightResolver,
        onEvent = { ev -> lastEvent = ev },
    )

    val inkColor = Color(0xFF1E2947)
    val accentBlue = Color(0xFF335CE0)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFFF6F7FB)),
    ) {
        // Light studio dot grid
        Canvas(Modifier.fillMaxSize()) {
            val step = 20.dp.toPx()
            val dotColor = inkColor.copy(alpha = 0.08f)
            val r = 0.85.dp.toPx()
            var y = step * 0.5f
            while (y < size.height) {
                var x = step * 0.5f
                while (x < size.width) {
                    drawCircle(color = dotColor, radius = r, center = Offset(x, y))
                    x += step
                }
                y += step
            }
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding(),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    BasicText(
                        "Orbi 3D",
                        style = TextStyle(color = inkColor, fontSize = 20.sp, fontWeight = FontWeight.Bold),
                    )
                    BasicText(
                        lastEvent?.let { "Event: $it" } ?: "Drag to orbit · Tap to poke, pat & tickle",
                        style = TextStyle(color = inkColor.copy(alpha = 0.6f), fontSize = 12.sp),
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (onOpenGlass != null) {
                        BasicText(
                            "Glass",
                            modifier = Modifier
                                .background(Color.Black.copy(alpha = 0.07f), RoundedCornerShape(999.dp))
                                .clickable { onOpenGlass() }
                                .padding(horizontal = 12.dp, vertical = 7.dp),
                            style = TextStyle(color = inkColor, fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                        )
                    }
                    if (onOpenAllDemos != null) {
                        BasicText(
                            "Demos",
                            modifier = Modifier
                                .background(Color.Black.copy(alpha = 0.07f), RoundedCornerShape(999.dp))
                                .clickable { onOpenAllDemos() }
                                .padding(horizontal = 12.dp, vertical = 7.dp),
                            style = TextStyle(color = inkColor, fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                        )
                    }
                    BasicText(
                        "Reset",
                        modifier = Modifier
                            .background(Color.Black.copy(alpha = 0.07f), RoundedCornerShape(999.dp))
                            .clickable {
                                lastEvent = null
                                controller.resetOrbit()
                                controller.transition("idle")
                            }
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                        style = TextStyle(color = inkColor, fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                    )
                }
            }

            AnimatorScene3D(
                controller = controller,
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
            )

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    for (mood in orbiMoods) {
                        val active = controller.currentState == mood
                        BasicText(
                            mood,
                            modifier = Modifier
                                .background(
                                    if (active) accentBlue else Color.Black.copy(alpha = 0.07f),
                                    RoundedCornerShape(999.dp),
                                )
                                .clickable { controller.transition(mood) }
                                .padding(horizontal = 14.dp, vertical = 8.dp),
                            style = TextStyle(
                                color = if (active) Color.White else inkColor,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                            ),
                        )
                    }
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    for (shape in orbiBodies) {
                        val active = selectedBody == shape
                        BasicText(
                            shape,
                            modifier = Modifier
                                .background(
                                    if (active) inkColor else Color.Black.copy(alpha = 0.06f),
                                    RoundedCornerShape(999.dp),
                                )
                                .clickable {
                                    selectedBody = shape
                                    controller.setProps(mapOf("body" to Json.Str(shape)))
                                }
                                .padding(horizontal = 12.dp, vertical = 7.dp),
                            style = TextStyle(
                                color = if (active) Color.White else inkColor,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                            ),
                        )
                    }
                    for ((actionId, label) in orbiActions) {
                        BasicText(
                            label,
                            modifier = Modifier
                                .background(Color.White, RoundedCornerShape(999.dp))
                                .border(1.dp, Color.Black.copy(alpha = 0.08f), RoundedCornerShape(999.dp))
                                .clickable { controller.runAction(actionId) }
                                .padding(horizontal = 12.dp, vertical = 7.dp),
                            style = TextStyle(color = inkColor, fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                        )
                    }
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    for ((palId, swatch) in orbiPalettes) {
                        val active = selectedPalette == palId
                        Row(
                            modifier = Modifier
                                .background(
                                    if (active) Color.White else Color.Black.copy(alpha = 0.05f),
                                    RoundedCornerShape(999.dp),
                                )
                                .border(
                                    if (active) 1.5.dp else 0.dp,
                                    if (active) accentBlue else Color.Transparent,
                                    RoundedCornerShape(999.dp),
                                )
                                .clickable {
                                    selectedPalette = palId
                                    controller.setProps(mapOf("palette" to Json.Str(palId)))
                                }
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(12.dp)
                                    .background(swatch, CircleShape)
                                    .border(0.75.dp, Color.Black.copy(alpha = 0.16f), CircleShape),
                            )
                            BasicText(
                                palId,
                                style = TextStyle(color = inkColor, fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                            )
                        }
                    }
                }
            }
        }
    }
}
