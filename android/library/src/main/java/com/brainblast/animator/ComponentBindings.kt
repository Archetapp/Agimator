package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/** Crossfade duration specification: milliseconds or a theme motion token (`"token:motion.*"`). */
sealed class BlendSpec {
    data class Milliseconds(val ms: Double) : BlendSpec()
    data class Token(val ref: String) : BlendSpec()

    companion object {
        internal fun from(json: Json?): BlendSpec? = when (json) {
            is Json.Num -> if (json.value.isFinite() && json.value >= 0.0) Milliseconds(json.value) else null
            is Json.Str -> if (json.value.startsWith("token:")) Token(json.value) else null
            else -> null
        }
    }
}

/** Normalized pointer position `[0, 1]` within component bounds (spec §7.3). */
data class PointerLocation(val x: Double = 0.5, val y: Double = 0.5)

/** Resolved physical parameters of a damped harmonic oscillator. */
data class SpringParams(val omega: Double, val zeta: Double)

/** Resolved crossfade timing for timeline `blendIn` / `blendOut` (spec §7.1 / §7.2). */
data class ResolvedBlend(val durationMs: Double, val easing: Easing)

/** Resolved state-bound timeline metadata from `states.<name>` (spec §5). */
data class StateTimelineBinding(
    val timeline: String,
    val blendIn: BlendSpec? = null,
    val blendOut: BlendSpec? = null,
)

/** Stateful per-binding spring tracker. */
data class BindingSpringState(
    var value: Double = 0.0,
    var velocity: Double = 0.0,
    var engaging: Boolean = false,
)

/** Spring solver, reactive binding evaluator, and timeline crossfade helpers. Matches `web/src/component-bindings.ts`. */
object ComponentBindings {
    private val defaultAdditiveFields = setOf("translateX", "translateY", "rotate", "tiltX", "tiltY")
    private val defaultMultiplicativeFields = setOf("scale", "scaleX", "scaleY")
    private val defaultBlendEasing: Easing = Easing.parse("easeOut")

    /** Resolves any state-bound timeline metadata (`timeline`, `blendIn`, `blendOut`) for [state] (spec §5). */
    fun stateTimeline(component: Component, props: Map<String, PropValue>, state: String): StateTimelineBinding? {
        var timelineName: String? = null
        var blendIn: BlendSpec? = null
        var blendOut: BlendSpec? = null

        fun apply(entries: List<Pair<String, Json>>?) {
            for ((key, value) in entries ?: emptyList()) {
                when (key) {
                    "timeline" -> when (value) {
                        is Json.Str -> timelineName = value.value
                        Json.Null -> timelineName = null
                        else -> Unit
                    }
                    "blendIn" -> blendIn = BlendSpec.from(value)
                    "blendOut" -> blendOut = BlendSpec.from(value)
                }
            }
        }

        apply(component.states[state])
        for (prop in component.props) {
            val value = props[prop.name] ?: continue
            val byValue = component.variants.firstOrNull { it.first == prop.name }?.second ?: continue
            if (value is PropValue.ListValue) {
                for (item in value.values) apply(byValue[item]?.states?.get(state))
            } else {
                apply(byValue[value.displayText]?.states?.get(state))
            }
        }

        val name = timelineName ?: return null
        if (component.timelines.none { it.first == name }) return null
        return StateTimelineBinding(name, blendIn, blendOut)
    }

    /** Resolves a `blendIn` / `blendOut` spec into duration in ms and easing. */
    fun resolveBlendConfig(spec: BlendSpec?, theme: AnimatorTheme? = null): ResolvedBlend? = when (spec) {
        null -> null
        is BlendSpec.Milliseconds -> if (spec.ms.isFinite() && spec.ms > 0.0) ResolvedBlend(spec.ms, defaultBlendEasing) else null
        is BlendSpec.Token -> {
            val preset = theme?.motion?.get(spec.ref.removePrefix("token:"))
            if (preset != null && preset.duration > 0.0) {
                val easing = try { Easing.parse(preset.easing) } catch (_: Exception) { defaultBlendEasing }
                ResolvedBlend(preset.duration * 1000.0, easing)
            } else {
                ResolvedBlend(180.0, defaultBlendEasing)
            }
        }
    }

    /** Resolves a binding's `spring` spec into oscillator parameters. */
    internal fun resolveBindingSpring(spec: Json?, theme: AnimatorTheme? = null): SpringParams? {
        if (spec == null) return null
        val fallback = SpringParams((2.0 * PI) / 0.28, 0.85)
        spec.obj?.let { obj ->
            if (obj["duration"] != null || obj["bounce"] != null) {
                val duration = max(0.02, obj["duration"]?.num ?: 0.28)
                val bounce = (obj["bounce"]?.num ?: 0.0).coerceIn(-1.0, 0.95)
                return SpringParams((2.0 * PI) / duration, max(0.05, 1.0 - bounce))
            }
            val response = max(0.02, obj["response"]?.num ?: 0.28)
            val zeta = max(0.05, obj["damping"]?.num ?: 0.85)
            return SpringParams((2.0 * PI) / response, zeta)
        }
        val str = spec.str ?: return null

        fun parseEasingSpring(raw: String, durationSec: Double?): SpringParams? {
            val compact = raw.filterNot { it.isWhitespace() }
            if (compact.startsWith("springResponse(") && compact.endsWith(")")) {
                val inner = compact.removePrefix("springResponse(").removeSuffix(")")
                val parts = inner.split(",").mapNotNull { it.toDoubleOrNull() }
                if (parts.size == 2 && parts[0] > 0.0 && parts[1] > 0.0) {
                    return SpringParams((2.0 * PI) / max(0.02, parts[0]), max(0.05, parts[1]))
                }
            }
            if (compact.startsWith("springBounce(") && compact.endsWith(")")) {
                val inner = compact.removePrefix("springBounce(").removeSuffix(")")
                val parts = inner.split(",").mapNotNull { it.toDoubleOrNull() }
                if (parts.size >= 2 && parts[0] > 0.0 && parts[1] >= -1.0 && parts[1] < 1.0) {
                    return SpringParams((2.0 * PI) / max(0.02, parts[0]), max(0.05, 1.0 - parts[1]))
                }
            }
            if (compact.startsWith("spring(") && compact.endsWith(")")) {
                val inner = compact.removePrefix("spring(").removeSuffix(")")
                val parts = inner.split(",").mapNotNull { it.toDoubleOrNull() }
                val damping = parts.firstOrNull()
                if (damping != null && damping > 0.0) {
                    val zeta = damping.coerceIn(0.05, 1.5)
                    val dur = max(0.05, if (durationSec != null && durationSec > 0.0) durationSec else 0.35)
                    return SpringParams(4.6 / (min(zeta, 0.999) * dur), zeta)
                }
            }
            return null
        }

        if (str.startsWith("token:")) {
            val preset = theme?.motion?.get(str.removePrefix("token:")) ?: return fallback
            parseEasingSpring(preset.easing, preset.duration)?.let { return it }
            val response = max(0.05, if (preset.duration > 0.0) preset.duration else 0.28)
            return SpringParams((2.0 * PI) / response, 1.0)
        }
        return parseEasingSpring(str, null) ?: fallback
    }

    /** Exact closed-form critically-damped O(1) inertial offset decay (RFC-01). */
    fun inertialDecay(
        x0: Double,
        v0: Double,
        t: Double,
        durationSec: Double,
    ): Triple<Double, Double, Boolean> {
        if (durationSec <= 0.0 || t >= durationSec) return Triple(0.0, 0.0, true)
        if (t <= 0.0) {
            val settled = abs(x0) < 1e-4 && abs(v0) < 1e-3
            return if (settled) Triple(0.0, 0.0, true) else Triple(x0, v0, false)
        }
        val omega = 5.0 / durationSec
        val e = exp(-omega * t)
        val k = v0 + omega * x0
        val offset = e * (x0 + k * t)
        val velocity = e * (v0 - omega * k * t)
        if (abs(offset) < 1e-4 && abs(velocity) < 1e-3) return Triple(0.0, 0.0, true)
        return Triple(offset, velocity, false)
    }

    /** Exact closed-form damped harmonic oscillator step over [dt] seconds. */
    fun stepSpring(
        value: Double,
        velocity: Double,
        target: Double,
        spring: SpringParams,
        dt: Double,
    ): Triple<Double, Double, Boolean> {
        val step = dt.coerceIn(0.0, 0.05)
        val x0 = value - target
        val v0 = velocity
        if (abs(x0) < 1e-4 && abs(v0) < 1e-3) return Triple(target, 0.0, true)
        if (step <= 0.0) return Triple(value, velocity, false)
        val omega = spring.omega
        val zeta = spring.zeta
        val x: Double
        val v: Double
        if (zeta < 1.0 - 1e-4) {
            val wd = omega * sqrt(1.0 - zeta * zeta)
            val e = exp(-zeta * omega * step)
            val c = cos(wd * step)
            val s = sin(wd * step)
            val c1 = x0
            val c2 = (v0 + zeta * omega * x0) / wd
            x = e * (c1 * c + c2 * s)
            v = e * ((-zeta * omega * c1 + wd * c2) * c + (-zeta * omega * c2 - wd * c1) * s)
        } else if (abs(zeta - 1.0) <= 1e-4) {
            val e = exp(-omega * step)
            val k = v0 + omega * x0
            x = e * (x0 + k * step)
            v = e * (v0 - k * omega * step)
        } else {
            val wd = omega * sqrt(zeta * zeta - 1.0)
            val r1 = -omega * zeta + wd
            val r2 = -omega * zeta - wd
            val c1 = (v0 - r2 * x0) / (r1 - r2)
            val c2 = x0 - c1
            val e1 = exp(r1 * step)
            val e2 = exp(r2 * step)
            x = c1 * e1 + c2 * e2
            v = c1 * r1 * e1 + c2 * r2 * e2
        }
        return if (abs(x) < 1e-3 && abs(v) < 1e-2) Triple(target, 0.0, true)
        else Triple(target + x, v, false)
    }

    private fun bindingMode(binding: Component.Binding): String = when {
        binding.additive == true -> "add"
        binding.additive == false -> "replace"
        binding.field in defaultAdditiveFields -> "add"
        binding.field in defaultMultiplicativeFields -> "multiply"
        else -> "replace"
    }

    private fun bindingMatches(
        `when`: List<Pair<String, PropValue>>?,
        props: Map<String, PropValue>,
        inputs: Map<String, Boolean>,
        state: String,
    ): Boolean = `when`?.all { (name, expected) ->
        if (name == "state") expected is PropValue.Text && expected.value == state
        else (props[name] ?: PropValue.Bool(inputs[name] ?: false)) == expected
    } ?: true

    private fun bindingScope(
        props: Map<String, PropValue>,
        inputs: Map<String, Boolean>,
        fps: Double,
        size: Pair<Double, Double>,
        pointer: PointerLocation,
    ): Map<String, Double> {
        fun clampUnit(v: Double) = if (v.isFinite()) v.coerceIn(0.0, 1.0) else 0.5
        val scope = LinkedHashMap(ComponentResolver.scope(props))
        scope["fps"] = fps
        scope["width"] = size.first
        scope["height"] = size.second
        scope["pointerX"] = clampUnit(pointer.x)
        scope["pointerY"] = clampUnit(pointer.y)
        scope["hovered"] = if (inputs["hovered"] == true) 1.0 else 0.0
        scope["pressed"] = if (inputs["pressed"] == true) 1.0 else 0.0
        scope["focused"] = if (inputs["focused"] == true) 1.0 else 0.0
        for ((k, v) in inputs) if (k !in scope) scope[k] = if (v) 1.0 else 0.0
        return scope
    }

    /** Evaluates `component.bindings` synchronously (settled / Reduce Motion) on top of [looks]. */
    fun evaluate(
        component: Component,
        looks: Map<String, Look>,
        props: Map<String, PropValue>,
        inputs: Map<String, Boolean> = emptyMap(),
        state: String,
        fps: Double,
        size: Pair<Double, Double> = 0.0 to 0.0,
        pointer: PointerLocation = PointerLocation(),
    ): Map<String, Look> {
        if (component.bindings.isEmpty()) return looks
        val scope = bindingScope(props, inputs, fps, size, pointer)
        val result = LinkedHashMap(looks)
        for (binding in component.bindings) {
            val baseLook = result[binding.part] ?: continue
            if (!bindingMatches(binding.`when`, props, inputs, state)) continue
            val value = try {
                ComponentResolver.number(binding.expr, scope, "component.bindings.${binding.part}.${binding.field}")
            } catch (_: Exception) {
                continue
            }
            if (!value.isFinite()) continue
            val next = LinkedHashMap(baseLook)
            val current = (baseLook[binding.field] as? LookValue.Num)?.value
            next[binding.field] = LookValue.Num(
                when (bindingMode(binding)) {
                    "add" -> (current ?: 0.0) + value
                    "multiply" -> (current ?: 1.0) * value
                    else -> value
                },
            )
            result[binding.part] = next
        }
        return result
    }

    /** Advances stateful spring-smoothed bindings by [dt] seconds and applies them on top of [looks]. */
    fun step(
        component: Component,
        looks: Map<String, Look>,
        states: MutableList<BindingSpringState>,
        props: Map<String, PropValue>,
        inputs: Map<String, Boolean>,
        state: String,
        fps: Double,
        size: Pair<Double, Double>,
        pointer: PointerLocation,
        dt: Double,
        reduceMotion: Boolean,
        theme: AnimatorTheme? = null,
    ): Pair<Map<String, Look>, Boolean> {
        if (component.bindings.isEmpty()) return looks to false
        val scope = bindingScope(props, inputs, fps, size, pointer)
        val result = LinkedHashMap(looks)
        var anyActive = false

        component.bindings.forEachIndexed { i, binding ->
            val baseLook = result[binding.part] ?: return@forEachIndexed
            val mode = bindingMode(binding)
            val restVal = when (mode) {
                "add" -> 0.0
                "multiply" -> 1.0
                else -> (baseLook[binding.field] as? LookValue.Num)?.value ?: 0.0
            }
            while (states.size <= i) states.add(BindingSpringState(value = restVal))
            val st = states[i]
            val matched = bindingMatches(binding.`when`, props, inputs, state)
            var target = restVal
            if (matched) {
                val evaluated = try {
                    ComponentResolver.number(binding.expr, scope, "component.bindings[$i].expr")
                } catch (_: Exception) {
                    Double.NaN
                }
                if (evaluated.isFinite()) target = evaluated
                st.engaging = true
            }
            val spring = if (reduceMotion) null else resolveBindingSpring(binding.spring, theme)
            if (spring != null) {
                if (mode == "replace" && !matched && !st.engaging) {
                    st.value = restVal
                    st.velocity = 0.0
                } else {
                    val (nv, nvel, settled) = stepSpring(st.value, st.velocity, target, spring, dt)
                    st.value = nv
                    st.velocity = nvel
                    if (!settled) anyActive = true
                    else if (!matched && mode == "replace") st.engaging = false
                }
            } else {
                st.value = target
                st.velocity = 0.0
                if (!matched) st.engaging = false
            }

            when (mode) {
                "add" -> if (abs(st.value) > 1e-6) {
                    val next = LinkedHashMap(baseLook)
                    val base = (baseLook[binding.field] as? LookValue.Num)?.value ?: 0.0
                    next[binding.field] = LookValue.Num(base + st.value)
                    result[binding.part] = next
                }
                "multiply" -> if (abs(st.value - 1.0) > 1e-6) {
                    val next = LinkedHashMap(baseLook)
                    val base = (baseLook[binding.field] as? LookValue.Num)?.value ?: 1.0
                    next[binding.field] = LookValue.Num(base * st.value)
                    result[binding.part] = next
                }
                else -> if (st.engaging) {
                    val next = LinkedHashMap(baseLook)
                    next[binding.field] = LookValue.Num(st.value)
                    result[binding.part] = next
                }
            }
        }
        return result to anyActive
    }
}
