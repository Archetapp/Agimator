package com.brainblast.animator

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout

/** A color from straight-alpha sRGB components, 0 to 1. */
fun animatorColor(parts: List<Double>, opacity: Double = 1.0): Color =
    Color(parts[0].toFloat(), parts[1].toFloat(), parts[2].toFloat(), (parts.getOrElse(3) { 1.0 } * opacity).toFloat().coerceIn(0f, 1f))

/**
 * Makes this element the file's target [name]: its transform, opacity,
 * anchor and stacking follow [player], and an animated background, corner
 * radius, border or shadow is drawn behind its content. Every read happens
 * in the layout or draw phase, so playback never recomposes the element.
 * Transform order matches every runtime: rest · T · Rz · Ry · Rx · S.
 * [perspective] is the viewing distance in dp for `rotateX`/`rotateY`, like
 * CSS `perspective` or a host-set `m34` on iOS; 0 keeps them flat.
 */
fun Modifier.animatorTarget(player: AnimatorPlayer, name: String, perspective: Float = 0f): Modifier = this
    .layout { measurable, constraints ->
        val placeable = measurable.measure(constraints)
        layout(placeable.width, placeable.height) {
            val zIndex = player.values(name)?.get("zIndex")?.scalar ?: 0.0
            placeable.place(0, 0, zIndex.toFloat())
        }
    }
    .graphicsLayer {
        val layer = LayerValues.from(player.values(name))
        translationX = layer.translateX.toFloat() * density
        translationY = layer.translateY.toFloat() * density
        rotationZ = layer.rotateDegrees.toFloat()
        rotationX = layer.rotateXDegrees.toFloat()
        rotationY = layer.rotateYDegrees.toFloat()
        cameraDistance = (if (perspective > 0f) perspective else 100_000f) * density / 72f
        scaleX = layer.scaleX.toFloat()
        scaleY = layer.scaleY.toFloat()
        alpha = layer.opacity.toFloat().coerceIn(0f, 1f)
        transformOrigin = TransformOrigin(layer.anchorX.toFloat(), layer.anchorY.toFloat())
        val shadowOpacity = layer.shadowOpacity
        if (shadowOpacity != null && shadowOpacity > 0) {
            val color = animatorColor(layer.shadowColor ?: listOf(0.0, 0.0, 0.0, 1.0), shadowOpacity)
            shadowElevation = (layer.shadowRadius ?: 3.0).toFloat() * density
            ambientShadowColor = color
            spotShadowColor = color
            shape = RoundedCornerShape((layer.cornerRadius ?: 0.0).toFloat() * density)
        } else {
            shadowElevation = 0f
        }
    }
    .drawBehind {
        val layer = LayerValues.from(player.values(name))
        if (!layer.hasDecoration) return@drawBehind
        val radius = CornerRadius((layer.cornerRadius ?: 0.0).toFloat() * density)
        layer.backgroundColor?.let { drawRoundRect(animatorColor(it), cornerRadius = radius) }
        val borderWidth = (layer.borderWidth ?: 0.0).toFloat() * density
        val borderColor = layer.borderColor
        if (borderWidth > 0 && borderColor != null) {
            val inset = borderWidth / 2
            drawRoundRect(
                animatorColor(borderColor),
                topLeft = androidx.compose.ui.geometry.Offset(inset, inset),
                size = androidx.compose.ui.geometry.Size(size.width - borderWidth, size.height - borderWidth),
                cornerRadius = CornerRadius((radius.x - inset).coerceAtLeast(0f)),
                style = Stroke(borderWidth),
            )
        }
    }

/** A name from a generated animation object: a timeline, target, cue or sequence. */
interface AnimatorName {
    val id: String
}

/** [animatorTarget] for a generated target name. */
fun Modifier.animatorTarget(player: AnimatorPlayer, target: AnimatorName, perspective: Float = 0f): Modifier =
    animatorTarget(player, target.id, perspective)
