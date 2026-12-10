package com.brainblast.animator

/** A component timeline ready to sample (spec §7.1). Matches `web/src/component-timeline.ts`. */
class ComponentTimeline internal constructor(
    val name: String,
    val fps: Double,
    val duration: Double,
    /** Plays again from the start at its end, forever, until stopped (spec §7.1). */
    val loop: Boolean,
    /** Keeps its last frame on screen when it ends, until the host plays again or stops it (spec §7.1). */
    val hold: Boolean,
    /** Tracks on the component's own parts: `target` is the part, `prop` the field. */
    val tracks: List<Track>,
    /** Cues in time order, ties in file order. */
    val cues: List<Cue>,
) {
    /** Every track's value at [frame], by part then field. Tracks on one field stack: translations add, scales multiply, others take the later track. */
    fun sample(frame: Double): Map<String, Map<String, Double>> {
        val values = LinkedHashMap<String, LinkedHashMap<String, Double>>()
        for (track in tracks) {
            val next = Sampler.track(track, frame, fps).scalar ?: continue
            val part = values.getOrPut(track.target) { LinkedHashMap() }
            val previous = part[track.prop]
            part[track.prop] = when {
                previous == null -> next
                track.prop in ADDS -> previous + next
                track.prop in MULTIPLIES -> previous * next
                else -> next
            }
        }
        return values
    }

    /** Cues in `(from, to]`; pass `from = -1` at the start so frame-0 cues fire. */
    fun cues(from: Double, to: Double): List<Cue> = cues.filter { it.frame > from && it.frame <= to }

    companion object {
        private val ADDS = setOf("translateX", "translateY")
        private val MULTIPLIES = setOf("scale", "scaleX", "scaleY")

        /**
         * Resolves the timeline [name] with these props and params (over the
         * timeline's defaults). Keys and cue frames may be expressions over the
         * number and bool props, the params, `fps`, and `width` and `height`: the
         * component's laid-out [size], so a motion can scale with the element.
         */
        fun prepare(
            component: Component, props: Map<String, PropValue>, name: String, fps: Double,
            params: Map<String, Double> = emptyMap(), size: Pair<Double, Double> = 0.0 to 0.0,
        ): ComponentTimeline {
            val raw = component.timelines.firstOrNull { it.first == name }?.second ?: throw ComponentException("No timeline named \"$name\"")
            val scope = LinkedHashMap(ComponentResolver.scope(props))
            scope["fps"] = fps
            scope["width"] = size.first
            scope["height"] = size.second
            for ((param, fallback) in raw.params) scope[param] = params[param] ?: fallback
            val path = "component.timelines.$name"
            fun interpolatePart(template: String, iterScope: Map<String, Double>, where: String): String {
                val out = StringBuilder()
                var idx = 0
                while (idx < template.length) {
                    if (template[idx] == '{') {
                        val close = template.indexOf('}', idx + 1)
                        if (close > idx) {
                            val expr = template.substring(idx + 1, close).trim()
                            val evaluated = Expression.evaluate(expr, iterScope)
                            if (!evaluated.isFinite()) throw ComponentException("$where part template \"$template\" evaluated to non-finite number")
                            out.append(Math.round(evaluated))
                            idx = close + 1
                            continue
                        }
                    }
                    out.append(template[idx])
                    idx += 1
                }
                return out.toString()
            }
            val tracks = mutableListOf<Track>()
            raw.tracks.forEachIndexed { index, track ->
                val trackPath = "$path.tracks[$index]"
                fun emit(iterScope: Map<String, Double>) {
                    val dynamic = track.part.contains('{')
                    val target = if (dynamic) interpolatePart(track.part, iterScope, trackPath) else track.part
                    if (dynamic && component.part(target) == null) return
                    val keys = track.keys.mapIndexed { keyIndex, (frame, value, easing) ->
                        Key(
                            ComponentResolver.number(frame, iterScope, "$trackPath.keys[$keyIndex][0]"),
                            Value.Scalar(ComponentResolver.number(value, iterScope, "$trackPath.keys[$keyIndex][1]")),
                            Easing.parse(easing),
                        )
                    }.sortedBy { it.frame }
                    tracks += Track(target, track.field, ValueKind.Scalar, keys)
                }
                val rep = track.repeat
                if (rep != null) {
                    val fromVal = if (rep.from == null) 1 else Math.round(ComponentResolver.number(rep.from, scope, "$trackPath.repeat.from")).toInt()
                    val toVal = when {
                        rep.to != null -> Math.round(ComponentResolver.number(rep.to, scope, "$trackPath.repeat.to")).toInt()
                        rep.count != null -> fromVal + Math.round(ComponentResolver.number(rep.count, scope, "$trackPath.repeat.count")).toInt() - 1
                        else -> fromVal - 1
                    }
                    val limit = minOf(toVal, fromVal + 199)
                    for (v in fromVal..limit) {
                        val iterScope = LinkedHashMap(scope)
                        iterScope[rep.variable] = v.toDouble()
                        emit(iterScope)
                    }
                } else {
                    emit(scope)
                }
            }
            val cues = raw.cues.mapIndexed { order, cue ->
                Cue(ComponentResolver.number(cue.at, scope, "$path.cues[$order].at"), cue.emit, cue.value, order)
            }.sortedWith(compareBy({ it.frame }, { it.order }))
            return ComponentTimeline(name, fps, ComponentResolver.number(raw.duration, scope, "$path.duration"), raw.loop, raw.hold, tracks, cues)
        }

        /** The looks with a timeline frame on top: translations add to the state's, scales multiply it, other fields replace it. */
        fun apply(frame: Map<String, Map<String, Double>>, looks: Map<String, Look>): Map<String, Look> = looks.mapValues { (name, look) ->
            val values = frame[name] ?: return@mapValues look
            val next = LinkedHashMap(look)
            for ((field, amount) in values) {
                val base = (look[field] as? LookValue.Num)?.value
                next[field] = LookValue.Num(
                    when (field) {
                        in ADDS -> (base ?: 0.0) + amount
                        in MULTIPLIES -> (base ?: 1.0) * amount
                        else -> amount
                    },
                )
            }
            next
        }
    }
}
