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
            val tracks = raw.tracks.mapIndexed { index, track ->
                val keys = track.keys.mapIndexed { keyIndex, (frame, value, easing) ->
                    Key(
                        ComponentResolver.number(frame, scope, "$path.tracks[$index].keys[$keyIndex][0]"),
                        Value.Scalar(ComponentResolver.number(value, scope, "$path.tracks[$index].keys[$keyIndex][1]")),
                        Easing.parse(easing),
                    )
                }.sortedBy { it.frame }
                Track(track.part, track.field, ValueKind.Scalar, keys)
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
