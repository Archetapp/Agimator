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

private class SceneItem(
    var zIndex: Double = 0.0,
    var order: Int = 0,
    var shape: Shape? = null,
    var x: Double = 0.0,
    var y: Double = 0.0,
    var layer: LayerValues? = null,
    var strokes: Value.Strokes? = null,
)

private val sceneItemComparator = Comparator<SceneItem> { a, b ->
    val cmp = a.zIndex.compareTo(b.zIndex)
    if (cmp != 0) cmp else a.order.compareTo(b.order)
}

/**
 * Draws [player]'s scene: shape and strokes nodes centered on their `x`, `y`
 * and every live particle, in this canvas's top-left space in dp, stacked by
 * `zIndex` then file order. Place it over the host's targets; it never takes
 * touches. With [centered] the scene's origin is the canvas's center.
 */
@Composable
fun AnimatorScene(player: AnimatorPlayer, modifier: Modifier = Modifier, centered: Boolean = false) {
    val outlines = remember(player) { IdentityHashMap<Value.Strokes, Path>() }
    val itemPool = remember(player) { ArrayList<SceneItem>(64) }
    val activeItems = remember(player) { ArrayList<SceneItem>(64) }
    Canvas(modifier) {
        val timeline = player.timeline
        val at = player.frame
        if (at < 0) return@Canvas
        val values = player.values()
        var poolUsed = 0
        activeItems.clear()

        fun borrow(): SceneItem {
            if (poolUsed >= itemPool.size) itemPool += SceneItem()
            return itemPool[poolUsed++]
        }

        val nodes = timeline.nodes
        for (order in nodes.indices) {
            val node = nodes[order]
            val nodeValues = values[node.name]
            val layer = LayerValues.from(nodeValues)
            if (layer.opacity <= 0.0) continue
            val item = borrow()
            item.zIndex = layer.zIndex ?: 0.0
            item.order = order
            item.shape = node.shape
            item.x = node.x
            item.y = node.y
            item.layer = layer
            item.strokes = if (node.shape.type == "strokes") nodeValues?.get("strokes") as? Value.Strokes else null
            activeItems += item
        }
        if (player.showsParticles) {
            val seconds = at / timeline.fps
            val particles = timeline.particles
            val baseOrder = nodes.size
            for (index in particles.indices) {
                val particle = particles[index]
                val particleValues = Sampler.particle(particle, seconds) ?: continue
                val layer = LayerValues.fromParticle(particleValues)
                if (layer.opacity <= 0.0) continue
                val item = borrow()
                item.zIndex = layer.zIndex ?: 0.0
                item.order = baseOrder + index
                item.shape = particle.shape
                item.x = 0.0
                item.y = 0.0
                item.layer = layer
                item.strokes = null
                activeItems += item
            }
        }
        if (activeItems.size > 1) activeItems.sortWith(sceneItemComparator)
        val originX = if (centered) size.width / 2 else 0f
        val originY = if (centered) size.height / 2 else 0f
        translate(originX, originY) {
            for (i in activeItems.indices) {
                val item = activeItems[i]
                val shape = item.shape ?: continue
                val layer = item.layer ?: continue
                drawShape(shape, item.x, item.y, layer) { alpha ->
                    if (shape.type != "strokes") {
                        fillShape(shape, alpha)
                    } else {
                        val strokes = item.strokes
                        if (strokes != null && strokes.strokes.isNotEmpty()) {
                            val path = outlines.getOrPut(strokes) { strokesPath(strokes, shape) }
                            drawPath(path, animatorColor(shape.fill), alpha = alpha)
                        }
                    }
                }
            }
        }
    }
}

private inline fun DrawScope.drawShape(shape: Shape, x: Double, y: Double, layer: LayerValues, body: DrawScope.(alpha: Float) -> Unit) {
    val alpha = layer.opacity.toFloat().coerceAtMost(1f)
    if (alpha <= 0f) return
    val width = shape.width.toFloat() * density
    val height = shape.height.toFloat() * density
    val pivotX = (layer.anchorX.toFloat() - 0.5f) * width
    val pivotY = (layer.anchorY.toFloat() - 0.5f) * height
    val left = ((x + layer.translateX) * density).toFloat()
    val top = ((y + layer.translateY) * density).toFloat()
    withTransform({
        translate(left + pivotX, top + pivotY)
        val deg = layer.rotateDegrees.toFloat()
        if (deg != 0f) rotate(deg, Offset.Zero)
        val sx = layer.scaleX.toFloat()
        val sy = layer.scaleY.toFloat()
        if (sx != 1f || sy != 1f) scale(sx, sy, Offset.Zero)
        translate(-pivotX - width / 2, -pivotY - height / 2)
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
            for (i in 1 until piece.corners.size) {
                val (cornerX, cornerY) = piece.corners[i]
                path.lineTo(cornerX.toFloat(), cornerY.toFloat())
            }
            path.close()
        }
    }
    return path
}
