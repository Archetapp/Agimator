package com.brainblast.animator

/**
 * One target's sampled values in the units a view layer takes: dp for
 * lengths, degrees for rotations, combined scales, and the anchor as a
 * fraction of the target's box. Props a timeline doesn't animate keep
 * their rest values, and the optional ones stay null so the host's own
 * styling shows through.
 */
data class LayerValues(
    val translateX: Double = 0.0,
    val translateY: Double = 0.0,
    val rotateDegrees: Double = 0.0,
    val rotateXDegrees: Double = 0.0,
    val rotateYDegrees: Double = 0.0,
    val scaleX: Double = 1.0,
    val scaleY: Double = 1.0,
    val opacity: Double = 1.0,
    val anchorX: Double = 0.5,
    val anchorY: Double = 0.5,
    val zIndex: Double? = null,
    val cornerRadius: Double? = null,
    val borderWidth: Double? = null,
    val shadowOpacity: Double? = null,
    val shadowRadius: Double? = null,
    val backgroundColor: List<Double>? = null,
    val borderColor: List<Double>? = null,
    val shadowColor: List<Double>? = null,
) {
    /** True when the timeline paints a background, border or shadow the host must draw. */
    val hasDecoration: Boolean get() = backgroundColor != null || borderColor != null || borderWidth != null || cornerRadius != null

    companion object {
        private const val DEGREES = 180.0 / Math.PI

        /** Rest values: no motion at all. */
        val rest = LayerValues()

        /** Maps [values] (from [Sampler.timeline]) to layer values. */
        fun from(values: Map<String, Value>?): LayerValues {
            if (values.isNullOrEmpty()) return rest
            fun number(prop: String) = values[prop]?.scalar
            fun color(prop: String) = (values[prop] as? Value.Vector)?.parts
            val scale = number("scale") ?: 1.0
            return LayerValues(
                translateX = number("translateX") ?: 0.0,
                translateY = number("translateY") ?: 0.0,
                rotateDegrees = (number("rotate") ?: 0.0) * DEGREES,
                rotateXDegrees = (number("rotateX") ?: 0.0) * DEGREES,
                rotateYDegrees = (number("rotateY") ?: 0.0) * DEGREES,
                scaleX = scale * (number("scaleX") ?: 1.0),
                scaleY = scale * (number("scaleY") ?: 1.0),
                opacity = number("opacity") ?: 1.0,
                anchorX = number("anchorX") ?: 0.5,
                anchorY = number("anchorY") ?: 0.5,
                zIndex = number("zIndex"),
                cornerRadius = number("cornerRadius"),
                borderWidth = number("borderWidth"),
                shadowOpacity = number("shadowOpacity"),
                shadowRadius = number("shadowRadius"),
                backgroundColor = color("backgroundColor"),
                borderColor = color("borderColor"),
                shadowColor = color("shadowColor"),
            )
        }

        /** A particle's values, which use the same props as targets. */
        fun fromParticle(values: Map<String, Double>): LayerValues = from(values.mapValues { Value.Scalar(it.value) })
    }
}
