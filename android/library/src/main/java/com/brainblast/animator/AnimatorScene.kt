package com.brainblast.animator

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import java.util.IdentityHashMap

private class ScenePiece(val zIndex: Double, val order: Int, val draw: DrawScope.() -> Unit)

/**
 * Draws [player]'s scene: shape and strokes nodes centered on their `x`, `y`
 * and every live particle, in this canvas's top-left space in dp, stacked by
 * `zIndex` then file order. Place it over the host's targets; it never takes
 * touches. With [centered] the scene's origin is the canvas's center.
 */
@Composable
fun AnimatorScene(player: AnimatorPlayer, modifier: Modifier = Modifier, centered: Boolean = false) {
    val outlines = remember(player) { IdentityHashMap<Value.Strokes, Path>() }
    Canvas(modifier) {
        val timeline = player.timeline
        val at = player.frame
        if (at < 0) return@Canvas
        val values = player.values()
        val pieces = ArrayList<ScenePiece>()
        timeline.nodes.forEachIndexed { order, node ->
            val nodeValues = values[node.name]
            val layer = LayerValues.from(nodeValues)
            pieces += ScenePiece(layer.zIndex ?: 0.0, order) {
                drawShape(node.shape, node.x, node.y, layer) { alpha ->
                    if (node.shape.type != "strokes") return@drawShape fillShape(node.shape, alpha)
                    val strokes = nodeValues?.get("strokes") as? Value.Strokes ?: return@drawShape
                    if (strokes.strokes.isEmpty()) return@drawShape
                    val path = outlines.getOrPut(strokes) { strokesPath(strokes, node.shape) }
                    drawPath(path, animatorColor(node.shape.fill), alpha = alpha)
                }
            }
        }
        if (player.showsParticles) {
            val seconds = at / timeline.fps
            timeline.particles.forEachIndexed { index, particle ->
                val particleValues = Sampler.particle(particle, seconds) ?: return@forEachIndexed
                val layer = LayerValues.fromParticle(particleValues)
                pieces += ScenePiece(layer.zIndex ?: 0.0, timeline.nodes.size + index) {
                    drawShape(particle.shape, 0.0, 0.0, layer) { alpha -> fillShape(particle.shape, alpha) }
                }
            }
        }
        pieces.sortWith(compareBy<ScenePiece> { it.zIndex }.thenBy { it.order })
        val originX = if (centered) size.width / 2 else 0f
        val originY = if (centered) size.height / 2 else 0f
        translate(originX, originY) {
            for (piece in pieces) piece.draw(this)
        }
    }
}

private fun DrawScope.drawShape(shape: Shape, x: Double, y: Double, layer: LayerValues, body: DrawScope.(alpha: Float) -> Unit) {
    val alpha = layer.opacity.toFloat().coerceAtMost(1f)
    if (alpha <= 0f) return
    val width = shape.width.toFloat() * density
    val height = shape.height.toFloat() * density
    val pivot = Offset((layer.anchorX.toFloat() - 0.5f) * width, (layer.anchorY.toFloat() - 0.5f) * height)
    val left = ((x + layer.translateX) * density).toFloat()
    val top = ((y + layer.translateY) * density).toFloat()
    withTransform({
        translate(left, top)
        translate(pivot.x, pivot.y)
        rotate(layer.rotateDegrees.toFloat(), Offset.Zero)
        scale(layer.scaleX.toFloat(), layer.scaleY.toFloat(), Offset.Zero)
        translate(-pivot.x - width / 2, -pivot.y - height / 2)
    }) {
        body(alpha)
    }
}

private fun DrawScope.fillShape(shape: Shape, alpha: Float) {
    val color = animatorColor(shape.fill)
    val size = Size(shape.width.toFloat() * density, shape.height.toFloat() * density)
    if (shape.type == "ellipse") drawOval(color, size = size, alpha = alpha)
    else drawRoundRect(color, size = size, cornerRadius = CornerRadius(shape.cornerRadius.toFloat() * density), alpha = alpha)
}

private fun DrawScope.strokesPath(value: Value.Strokes, shape: Shape): Path {
    val path = Path()
    val pieces = Strokes.outline(value.strokes, shape.width * density, shape.height * density, shape.widthScale)
    for (piece in pieces) when (piece) {
        is StrokePiece.Disc -> path.addOval(Rect(Offset(piece.x.toFloat(), piece.y.toFloat()), piece.radius.toFloat()), Path.Direction.Clockwise)
        is StrokePiece.Band -> {
            val first = piece.corners.first()
            path.moveTo(first.first.toFloat(), first.second.toFloat())
            for ((cornerX, cornerY) in piece.corners.drop(1)) path.lineTo(cornerX.toFloat(), cornerY.toFloat())
            path.close()
        }
    }
    return path
}
