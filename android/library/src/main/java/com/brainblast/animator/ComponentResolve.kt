package com.brainblast.animator

import kotlin.math.max
import kotlin.math.min

/** A resolved look field: a number, an RGBA color or four corner radii, or text. */
sealed class LookValue {
    data class Num(val value: Double) : LookValue()
    data class Vec(val parts: List<Double>) : LookValue()
    data class Txt(val value: String) : LookValue()
}

/** One part's resolved look, by field. */
typealias Look = Map<String, LookValue>

/** A problem resolving a component: a wrong prop, a bad expression or token. */
class ComponentException(message: String) : Exception(message)

/** A state change's eased run: its length in frames and its easing. */
/** A resolved state transition; `colorSpace`/`hueMode` (RFC-11) say how its colors and gradient stops mix (null: plain sRGB). */
data class ComponentTransition(val frames: Double, val easing: Easing, val colorSpace: String? = null, val hueMode: String? = null)

/** Props, state machine, override layers, looks and transitions. Matches `web/src/component.ts`. */
object ComponentResolver {
    private val numberFields = setOf(
        "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity", "strokeWidth", "shadowOpacity",
        "shadowRadius", "shadowOffsetX", "shadowOffsetY", "anchorX", "anchorY", "extrude", "tiltX", "tiltY", "viewAngle", "perspective", "trim", "trimStart",
        "trimEnd", "trimOffset", "blendRadius",
    ) + ComponentWave.animatableFields + ComponentWave.staticFields
    private val colorFields = setOf("fill", "stroke", "shadowColor", "color", "extrudeFill", "backFill")
    private val baseDefaults: Look = mapOf(
        "translateX" to LookValue.Num(0.0), "translateY" to LookValue.Num(0.0), "scale" to LookValue.Num(1.0),
        "scaleX" to LookValue.Num(1.0), "scaleY" to LookValue.Num(1.0), "rotate" to LookValue.Num(0.0),
        "opacity" to LookValue.Num(1.0), "anchorX" to LookValue.Num(0.5), "anchorY" to LookValue.Num(0.5),
    )
    private val clear = LookValue.Vec(listOf(0.0, 0.0, 0.0, 0.0))
    private val rectDefaults: Look = mapOf(
        "fill" to clear, "stroke" to clear, "strokeWidth" to LookValue.Num(0.0), "cornerRadius" to clear,
        "shadowColor" to clear, "shadowOpacity" to LookValue.Num(0.0), "shadowRadius" to LookValue.Num(0.0),
        "shadowOffsetX" to LookValue.Num(0.0), "shadowOffsetY" to LookValue.Num(0.0),
        "extrude" to LookValue.Num(0.0), "extrudeFill" to clear, "extrudeRest" to LookValue.Num(0.0),
        "tiltX" to LookValue.Num(0.0), "tiltY" to LookValue.Num(0.0), "viewAngle" to LookValue.Num(Math.PI / 6),
        "clip" to LookValue.Num(0.0), "trim" to LookValue.Num(1.0), "trimStart" to LookValue.Num(0.0),
        "trimEnd" to LookValue.Num(1.0), "trimOffset" to LookValue.Num(0.0),
        "gradient" to LookValue.Vec(emptyList()),
    )
    private val pathDefaults: Look = mapOf(
        "fill" to clear, "d" to LookValue.Txt(""), "viewBox" to clear,
        "stroke" to clear, "strokeWidth" to LookValue.Num(0.0), "trim" to LookValue.Num(1.0), "trimStart" to LookValue.Num(0.0),
        "trimEnd" to LookValue.Num(1.0), "trimOffset" to LookValue.Num(0.0),
    )
    /** Containers that can merge their solid children into liquid goo (spec §3.10). */
    private val containerDefaults: Look = mapOf("blendRadius" to LookValue.Num(0.0))
    private val imageDefaults: Look = mapOf("src" to LookValue.Txt(""), "fit" to LookValue.Txt("contain"))

    /** A path's `viewBox` as `[x, y, width, height]`; `[0, 0, 0, 0]` when missing. */
    internal fun viewBox(raw: Json?): List<Double> {
        val items = raw?.arr ?: return listOf(0.0, 0.0, 0.0, 0.0)
        val values = items.mapNotNull { it.num }
        return if (items.size == 4 && values.size == 4) values else listOf(0.0, 0.0, 0.0, 0.0)
    }

    /** Resolves a path's resting `viewBox`, deriving one from `wave` when `viewBox` is omitted (spec §3.8). */
    internal fun resolvePathViewBox(fields: Map<String, Json>?, scope: Map<String, Double>, name: String, theme: AnimatorTheme? = null): List<Double> {
        fields?.get("viewBox")?.let { return viewBox(it) }
        val w = fields?.get("wave")?.obj ?: return listOf(0.0, 0.0, 0.0, 0.0)
        val baseRadius = w["baseRadius"]?.let { number(it, scope, "$name.wave.baseRadius", theme) } ?: 0.0
        val amplitude = w["amplitude"]?.let { number(it, scope, "$name.wave.amplitude", theme) } ?: 0.0
        val secondaryAmplitude = w["secondaryAmplitude"]?.let { number(it, scope, "$name.wave.secondaryAmplitude", theme) } ?: 0.0
        val centerX = w["centerX"]?.let { number(it, scope, "$name.wave.centerX", theme) }
        val centerY = w["centerY"]?.let { number(it, scope, "$name.wave.centerY", theme) }
        return ComponentWave.defaultViewBox(baseRadius, amplitude, secondaryAmplitude, centerX, centerY)
    }

    /** A rect's resting depth (spec §3.3): its `extrude` with variants but no state. */
    internal fun restingDepth(fields: Map<String, Json>?, scope: Map<String, Double>, name: String, theme: AnimatorTheme? = null): Double =
        fields?.get("extrude")?.let { max(0.0, number(it, scope, "$name.extrude", theme)) } ?: 0.0

    /** Every prop with the host's values over the file's defaults. Throws on a wrong type or unknown name. */
    fun resolveProps(component: Component, given: Map<String, PropValue> = emptyMap()): Map<String, PropValue> {
        val resolved = LinkedHashMap<String, PropValue>()
        for (prop in component.props) resolved[prop.name] = prop.defaultValue
        for ((name, value) in given) {
            val prop = component.props.firstOrNull { it.name == name } ?: throw ComponentException("No prop named \"$name\"")
            val fits = when (val kind = prop.kind) {
                Component.Prop.Kind.Text -> value is PropValue.Text
                Component.Prop.Kind.Number -> value is PropValue.Number
                Component.Prop.Kind.Bool -> value is PropValue.Bool
                is Component.Prop.Kind.Enumeration -> value is PropValue.Text && value.value in kind.values
                is Component.Prop.Kind.ListEnum -> value is PropValue.ListValue && value.values.all { it in kind.values }
            }
            if (!fits) throw ComponentException("\"$name\" can't be $value")
            resolved[name] = value
        }
        return resolved
    }

    /** Number and bool props as an expression scope (bools are 1 and 0), plus `unit` = 1. */
    internal fun scope(props: Map<String, PropValue>): Map<String, Double> {
        val scope = linkedMapOf("unit" to 1.0)
        for ((name, value) in props) {
            when (value) {
                is PropValue.Number -> scope[name] = value.value
                is PropValue.Bool -> scope[name] = if (value.value) 1.0 else 0.0
                is PropValue.Text, is PropValue.ListValue -> Unit
            }
        }
        return scope
    }

    private fun matches(`when`: List<Pair<String, PropValue>>?, props: Map<String, PropValue>, inputs: Map<String, Boolean>): Boolean =
        `when`?.all { (name, value) -> (props[name] ?: PropValue.Bool(inputs[name] ?: false)) == value } ?: true

    /** The state the machine picks for these props and inputs. */
    fun state(component: Component, props: Map<String, PropValue>, inputs: Map<String, Boolean> = emptyMap()): String =
        component.machine.firstOrNull { matches(it.`when`, props, inputs) }?.state ?: component.stateNames.firstOrNull() ?: ""

    /** True when `accessibility.disabledWhen` matches: no presses, no `tap`. */
    fun isDisabled(component: Component, props: Map<String, PropValue>): Boolean =
        component.accessibility.disabledWhen?.let { matches(it, props, emptyMap()) } ?: false

    /** Every part's raw fields after the override layers (spec §5); with [state] null, only base and variants. */
    /** The root's `width` and `height` after variants (spec §5): a variant's own `width` or `height` replaces the component's. */
    internal fun rootSize(component: Component, props: Map<String, PropValue>): Pair<Json?, Json?> {
        var width = component.width
        var height = component.height
        for (prop in component.props) {
            val value = props[prop.name] ?: continue
            val entry = component.variants.firstOrNull { it.first == prop.name }?.second?.get(value.displayText) ?: continue
            for ((key, raw) in entry.fields) {
                if (key == "width") width = raw
                if (key == "height") height = raw
            }
        }
        return width to height
    }

    internal fun fields(component: Component, props: Map<String, PropValue>, state: String?): Map<String, Map<String, Json>> {
        val fields = LinkedHashMap<String, LinkedHashMap<String, Json>>()
        for (part in component.parts) fields[part.name] = LinkedHashMap<String, Json>().apply { part.fields.forEach { (key, value) -> put(key, value) } }
        fun apply(overrides: List<Pair<String, Json>>?, index: Int? = null) {
            for ((key, value) in overrides ?: emptyList()) {
                val dot = key.indexOf('.')
                if (dot < 0) continue
                val rawPart = key.substring(0, dot)
                val partName = if (index != null) rawPart.replace("{i}", index.toString()) else rawPart
                val target = fields[partName] ?: continue
                target[key.substring(dot + 1)] = value
            }
        }
        val entries = mutableListOf<Pair<Component.Overrides, Int?>>()
        for (prop in component.props) {
            val value = props[prop.name] ?: continue
            val byValue = component.variants.firstOrNull { it.first == prop.name }?.second ?: continue
            if (value is PropValue.ListValue) {
                value.values.forEachIndexed { idx, item ->
                    byValue[item]?.let { entries += it to (idx + 1) }
                }
            } else {
                byValue[value.displayText]?.let { entries += it to null }
            }
        }
        entries.forEach { (entry, idx) -> apply(entry.fields, idx) }
        if (state != null) {
            apply(component.states[state])
            entries.forEach { (entry, idx) -> apply(entry.states[state], idx) }
        }
        return fields
    }

    internal fun number(raw: Json, scope: Map<String, Double>, path: String, theme: AnimatorTheme? = null): Double = when (raw) {
        is Json.Num -> raw.value
        is Json.Str -> if (raw.value.startsWith("token:")) theme?.scalar(raw.value.removePrefix("token:")) ?: 0.0 else Expression.evaluate(raw.value, scope)
        else -> throw ComponentException("$path needs a number")
    }

    private fun color(raw: Json, resolveColor: ColorResolver, path: String): List<Double> {
        val ref = raw.str?.let { ColorRef.parse(it) } ?: throw ComponentException("$path needs a color token")
        return ref.resolve(resolveColor)
    }

    /**
     * A gradient (spec §3.1) as the flat look value every runtime shares:
     * `[radial, startX, startY, endX, endY]`, then `location, r, g, b, a` per color.
     */
    private fun gradient(raw: Json, resolveColor: ColorResolver, path: String): List<Double> {
        val gradient = raw.obj ?: throw ComponentException("$path needs { colors, locations?, start?, end?, radial? }")
        val colors = gradient["colors"]?.arr?.takeIf { it.size >= 2 } ?: throw ComponentException("$path needs two or more colors")
        val locations = gradient["locations"]?.arr?.mapNotNull { it.num }
        val start = gradient["start"]?.arr?.mapNotNull { it.num } ?: listOf(0.5, 0.0)
        val end = gradient["end"]?.arr?.mapNotNull { it.num } ?: listOf(0.5, 1.0)
        if (start.size != 2 || end.size != 2 || (locations != null && locations.size != colors.size)) {
            throw ComponentException("$path needs [x, y] points and one location per color")
        }
        val radial = if ((gradient["radial"] as? Json.Bool)?.value == true) 1.0 else 0.0
        return listOf(radial, start[0], start[1], end[0], end[1]) + colors.flatMapIndexed { index, color ->
            listOf(locations?.get(index) ?: (index.toDouble() / (colors.size - 1))) + color(color, resolveColor, "$path.colors[$index]")
        }
    }

    internal fun text(raw: Json?, props: Map<String, PropValue>): String {
        val source = raw?.str ?: return ""
        return if (source.startsWith("=")) props[source.substring(1)]?.displayText ?: "" else source
    }

    /** Every part's look for a state (spec §3.1), with defaults filled in. */
    fun looks(component: Component, props: Map<String, PropValue>, state: String, resolveColor: ColorResolver, theme: AnimatorTheme? = null): Map<String, Look> {
        val scope = scope(props)
        val looks = LinkedHashMap<String, Look>()
        val resting = fields(component, props, null)
        for ((name, fields) in fields(component, props, state)) {
            val part = component.part(name) ?: continue
            val look = LinkedHashMap(baseDefaults)
            if (part.kind.isSolid) {
                look.putAll(rectDefaults)
                look["extrudeRest"] = LookValue.Num(restingDepth(resting[name], scope, name, theme))
            } else if (part.kind == Component.Part.Kind.Path) {
                look.putAll(pathDefaults)
            } else if (part.kind == Component.Part.Kind.Image) {
                look.putAll(imageDefaults)
            }
            if (part.kind == Component.Part.Kind.Group || part.kind == Component.Part.Kind.Rect) look.putAll(containerDefaults)
            val shadowRef = fields["shadow"]?.str
            if (shadowRef != null && shadowRef.startsWith("token:")) {
                val preset = theme?.shadows?.get(shadowRef.removePrefix("token:"))
                if (preset != null) {
                    val shadowColor = if (preset.color.startsWith("#")) {
                        AnimatorTheme.parseHex(preset.color) ?: listOf(0.0, 0.0, 0.0, 0.0)
                    } else {
                        color(Json.Str(preset.color), resolveColor, "$name.shadow")
                    }
                    look["shadowColor"] = LookValue.Vec(shadowColor)
                    look["shadowOpacity"] = LookValue.Num(preset.opacity)
                    look["shadowRadius"] = LookValue.Num(preset.radius)
                    look["shadowOffsetX"] = LookValue.Num(preset.offsetX)
                    look["shadowOffsetY"] = LookValue.Num(preset.offsetY)
                }
            }
            if (part.kind == Component.Part.Kind.Path) {
                val w = fields["wave"]?.obj
                if (w != null) {
                    val lobes = w["lobes"]?.let { number(it, scope, "$name.wave.lobes", theme) } ?: 6.0
                    val secondaryLobes = w["secondaryLobes"]?.let { number(it, scope, "$name.wave.secondaryLobes", theme) } ?: 0.0
                    look["wave.lobes"] = LookValue.Num(lobes)
                    look["wave.baseRadius"] = LookValue.Num(w["baseRadius"]?.let { number(it, scope, "$name.wave.baseRadius", theme) } ?: 0.0)
                    look["wave.amplitude"] = LookValue.Num(w["amplitude"]?.let { number(it, scope, "$name.wave.amplitude", theme) } ?: 0.0)
                    look["wave.phase"] = LookValue.Num(w["phase"]?.let { number(it, scope, "$name.wave.phase", theme) } ?: 0.0)
                    look["wave.secondaryLobes"] = LookValue.Num(secondaryLobes)
                    look["wave.secondaryAmplitude"] = LookValue.Num(w["secondaryAmplitude"]?.let { number(it, scope, "$name.wave.secondaryAmplitude", theme) } ?: 0.0)
                    look["wave.secondaryPhase"] = LookValue.Num(w["secondaryPhase"]?.let { number(it, scope, "$name.wave.secondaryPhase", theme) } ?: 0.0)
                    w["centerX"]?.let { look["wave.centerX"] = LookValue.Num(number(it, scope, "$name.wave.centerX", theme)) }
                    w["centerY"]?.let { look["wave.centerY"] = LookValue.Num(number(it, scope, "$name.wave.centerY", theme)) }
                    val samples = w["samples"]?.let { number(it, scope, "$name.wave.samples", theme) }
                        ?: ComponentWave.defaultSamples(lobes, secondaryLobes).toDouble()
                    look["wave.samples"] = LookValue.Num(samples)
                    if ("viewBox" !in fields) {
                        look["viewBox"] = LookValue.Vec(resolvePathViewBox(resting[name], scope, name, theme))
                    }
                }
            }
            for ((field, raw) in fields) {
                if (field == "shadow" || field == "wave") continue
                val path = "$name.$field"
                when {
                    field in numberFields -> look[field] = LookValue.Num(number(raw, scope, path, theme))
                    field in colorFields -> look[field] = LookValue.Vec(color(raw, resolveColor, path))
                    field == "cornerRadius" -> look[field] = LookValue.Vec(
                        raw.arr?.mapIndexed { index, corner -> number(corner, scope, "$path[$index]", theme) } ?: List(4) { number(raw, scope, path, theme) },
                    )
                    field == "text" -> look[field] = LookValue.Txt(text(raw, props))
                    field == "style" -> raw.str?.let { look[field] = LookValue.Txt(it.removePrefix("token:")) }
                    field == "clip" -> look[field] = LookValue.Num(if ((raw as? Json.Bool)?.value == true) 1.0 else 0.0)
                    field == "lit" -> look[field] = LookValue.Num(if ((raw as? Json.Bool)?.value == false) 0.0 else 1.0)
                    field == "d" -> look[field] = LookValue.Txt(raw.str ?: "")
                    field == "viewBox" -> look[field] = LookValue.Vec(viewBox(raw))
                    field == "gradient" -> look[field] = LookValue.Vec(gradient(raw, resolveColor, path))
                    field == "src" -> look[field] = LookValue.Txt(text(raw, props))
                    field == "fit" -> look[field] = LookValue.Txt(raw.str ?: "contain")
                    field == "maxLines" -> look[field] = LookValue.Num(number(raw, scope, path, theme))
                    field == "textAlign" -> look[field] = LookValue.Txt(raw.str ?: "start")
                    field == "strokeAlign" -> look[field] = LookValue.Txt(raw.str ?: "inside")
                    field == "cornerStyle" -> look[field] = LookValue.Txt(raw.str ?: "circular")
                    field == "hugLines" -> look[field] = LookValue.Num(if ((raw as? Json.Bool)?.value == true) 1.0 else 0.0)
                    field == "minScale" -> look[field] = LookValue.Num(number(raw, scope, path, theme))
                    field == "mirrorInRTL" -> look[field] = LookValue.Num(if ((raw as? Json.Bool)?.value == true) 1.0 else 0.0)
                }
            }
            val presentRaw = fields["present"]
            if (presentRaw != null && number(presentRaw, scope, "$name.present", theme) <= 0.0) {
                look["opacity"] = LookValue.Num(0.0)
            }
            looks[name] = look
        }
        return looks
    }

    /** The transition for a state change, or null when the change is instant. */
    fun transition(component: Component, from: String, to: String, fps: Double, theme: AnimatorTheme? = null): ComponentTransition? {
        if (from == to) return null
        val entry = component.transitions.firstOrNull { it.from in listOf(from, "*") && it.to in listOf(to, "*") } ?: return null
        val preset = entry.motion?.takeIf { it.startsWith("token:") }?.let { theme?.motion?.get(it.removePrefix("token:")) }
        val frames = if (entry.duration != null) {
            try {
                number(entry.duration, mapOf("unit" to 1.0, "fps" to fps), "transition duration", theme)
            } catch (error: Exception) {
                return null
            }
        } else if (preset != null) {
            preset.duration * fps
        } else {
            return null
        }
        if (frames <= 0) return null
        return ComponentTransition(frames, Easing.parse(entry.easing ?: preset?.easing), entry.colorSpace, entry.hueMode)
    }

    /**
     * Looks part way through a transition: numbers, colors and SVG paths (`d`) eased from [from] to [to]; the rest
     * take [to]. Colors and gradient stops mix in [colorSpace] (plain sRGB when null), as `blendLooks` does on web.
     */
    fun blend(from: Map<String, Look>, to: Map<String, Look>, progress: Double, colorSpace: String? = null, hueMode: String? = null): Map<String, Look> = to.mapValues { (name, target) ->
        val start = from[name] ?: target
        val perceptual = ColorSpaces.isPerceptual(colorSpace)
        target.mapValues { (field, value) ->
            val was = start[field]
            when {
                value is LookValue.Num && was is LookValue.Num -> LookValue.Num(was.value + (value.value - was.value) * progress)
                perceptual && field in colorFields && value is LookValue.Vec && was is LookValue.Vec && was.parts.size == 4 && value.parts.size == 4 ->
                    LookValue.Vec(ColorSpaces.mixColor(was.parts, value.parts, progress, colorSpace!!, hueMode ?: "shorter"))
                perceptual && field == "gradient" && value is LookValue.Vec && was is LookValue.Vec && was.parts.size == value.parts.size && value.parts.size > 5 ->
                    LookValue.Vec(blendGradient(was.parts, value.parts, progress, colorSpace!!, hueMode ?: "shorter"))
                value is LookValue.Vec && was is LookValue.Vec && was.parts.size == value.parts.size ->
                    LookValue.Vec(was.parts.zip(value.parts) { a, b -> a + (b - a) * progress })
                field == "d" && value is LookValue.Txt && was is LookValue.Txt ->
                    LookValue.Txt(PathData.interpolate(was.value, value.value, progress))
                else -> value
            }
        }
    }

    /** A resolved gradient (`[radial, sx, sy, ex, ey, (location, r, g, b, a)…]`) part way to another with as many stops. */
    private fun blendGradient(from: List<Double>, to: List<Double>, progress: Double, colorSpace: String, hueMode: String): List<Double> {
        val out = from.mapIndexed { index, value -> value + (to[index] - value) * progress }.toMutableList()
        var stop = 5
        while (stop + 4 < to.size) {
            val mixed = ColorSpaces.mixColor(from.subList(stop + 1, stop + 5), to.subList(stop + 1, stop + 5), progress, colorSpace, hueMode)
            for (channel in 0 until 4) out[stop + 1 + channel] = mixed[channel]
            stop += 5
        }
        return out
    }

    /** Looks [frame] frames into [transition] from [from] to [to]. */
    fun sample(transition: ComponentTransition, from: Map<String, Look>, to: Map<String, Look>, frame: Double, fps: Double): Map<String, Look> {
        val linear = min(max(frame / transition.frames, 0.0), 1.0)
        return blend(from, to, transition.easing.progress(linear, transition.frames / fps), transition.colorSpace, transition.hueMode)
    }
}
