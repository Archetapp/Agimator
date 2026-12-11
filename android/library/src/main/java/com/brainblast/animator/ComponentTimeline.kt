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
    /** Optional crossfade duration in ms or `"token:motion.*"` when entering this timeline. */
    val blendIn: BlendSpec? = null,
    /** Optional crossfade duration in ms or `"token:motion.*"` when leaving this timeline. */
    val blendOut: BlendSpec? = null,
    /** Path morph tracks (`field == "d"`), sampled via normalized cubic Bézier interpolation (spec §3.9). */
    val pathTracks: List<PathTrack> = emptyList(),
) {
    /** One keyframe on a component timeline path morph track (`path.d`, spec §3.9). */
    data class PathKey(val frame: Double, val value: String, val easing: Easing)

    /** A component timeline track animating a `path` part's SVG `d` string. */
    data class PathTrack(val target: String, val prop: String = "d", val keys: List<PathKey>) {
        fun sample(frame: Double, fps: Double): String {
            var low = 0
            var high = keys.size - 1
            var found = -1
            while (low <= high) {
                val mid = (low + high) ushr 1
                if (keys[mid].frame <= frame) {
                    found = mid
                    low = mid + 1
                } else {
                    high = mid - 1
                }
            }
            if (found < 0) return keys[0].value
            if (found == keys.size - 1) return keys[found].value
            val start = keys[found]
            val end = keys[found + 1]
            if (start.easing.isHold) return start.value
            val length = end.frame - start.frame
            val progress = start.easing.progress((frame - start.frame) / length, length / fps)
            return PathData.interpolate(start.value, end.value, progress)
        }
    }

    /** Sampled SVG path `d` strings by part at [frame]. */
    fun samplePaths(frame: Double): Map<String, String> {
        if (pathTracks.isEmpty()) return emptyMap()
        val values = LinkedHashMap<String, String>()
        for (track in pathTracks) {
            values[track.target] = track.sample(frame, fps)
        }
        return values
    }

    /** Samples both scalar and path morph tracks at [frame] and applies them on top of [looks]. */
    fun apply(frame: Double, looks: Map<String, Look>): Map<String, Look> =
        apply(sample(frame), looks, samplePaths(frame))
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

    /** Normalized tap location passed to trigger resolution (spec §7.2). */
    data class TapLocation(val x: Double = 0.5, val y: Double = 0.5, val partX: Double = x, val partY: Double = y)

    /** A matched declarative trigger ready to pass to [ComponentTimelineController.play] (spec §7.2). */
    data class ResolvedTrigger(
        val timeline: String,
        val params: Map<String, Double>,
        val blendIn: BlendSpec? = null,
        val blendOut: BlendSpec? = null,
        val then: String? = null,
    )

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
            val pathTracks = mutableListOf<PathTrack>()
            raw.tracks.forEachIndexed { index, track ->
                val trackPath = "$path.tracks[$index]"
                fun emit(iterScope: Map<String, Double>) {
                    val dynamic = track.part.contains('{')
                    val target = if (dynamic) interpolatePart(track.part, iterScope, trackPath) else track.part
                    if (dynamic && component.part(target) == null) return
                    if (track.field == "d") {
                        val keys = track.keys.mapIndexed { keyIndex, (frame, value, easing) ->
                            val pathData = value.str ?: throw ComponentException("$trackPath.keys[$keyIndex][1] needs SVG path data")
                            PathKey(
                                ComponentResolver.number(frame, iterScope, "$trackPath.keys[$keyIndex][0]"),
                                pathData,
                                Easing.parse(easing),
                            )
                        }.sortedBy { it.frame }
                        pathTracks += PathTrack(target, "d", keys)
                        return
                    }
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
            return ComponentTimeline(name, fps, ComponentResolver.number(raw.duration, scope, "$path.duration"), raw.loop, raw.hold, tracks, cues, raw.blendIn, raw.blendOut, pathTracks)
        }

        /** The looks with a timeline frame on top: translations add to the state's, scales multiply it, other fields replace it. */
        fun apply(
            frame: Map<String, Map<String, Double>>,
            looks: Map<String, Look>,
            paths: Map<String, String> = emptyMap(),
        ): Map<String, Look> = looks.mapValues { (name, look) ->
            val values = frame[name]
            val pathData = paths[name]
            if (values == null && pathData == null) return@mapValues look
            val next = LinkedHashMap(look)
            if (values != null) {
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
            }
            if (pathData != null) {
                next["d"] = LookValue.Txt(pathData)
            }
            next
        }

        private fun clampUnit(value: Double): Double = if (value.isFinite()) value.coerceIn(0.0, 1.0) else 0.5

        /** Resolves the first matching declarative trigger for [event] (spec §7.2). */
        fun resolveTrigger(
            component: Component,
            event: String,
            props: Map<String, PropValue>,
            state: String,
            fps: Double,
            size: Pair<Double, Double> = 0.0 to 0.0,
            tap: TapLocation = TapLocation(),
        ): ResolvedTrigger? {
            if (component.triggers.isEmpty()) return null
            val compX = clampUnit(tap.x)
            val compY = clampUnit(tap.y)
            val partX = clampUnit(tap.partX)
            val partY = clampUnit(tap.partY)

            component.triggers.forEachIndexed { index, trigger ->
                if (trigger.on != event) return@forEachIndexed
                val condition = trigger.`when`
                if (condition != null) {
                    val matched = condition.all { (name, expected) ->
                        if (name == "state") expected is PropValue.Text && expected.value == state
                        else props[name] == expected
                    }
                    if (!matched) return@forEachIndexed
                }
                val rawTimeline = component.timelines.firstOrNull { it.first == trigger.play }?.second ?: return@forEachIndexed
                val tapX = if (trigger.space == "part") partX else compX
                val tapY = if (trigger.space == "part") partY else compY
                val scope = LinkedHashMap(ComponentResolver.scope(props))
                scope["fps"] = fps
                scope["width"] = size.first
                scope["height"] = size.second
                scope["tapX"] = tapX
                scope["tapY"] = tapY
                scope["partTapX"] = partX
                scope["partTapY"] = partY

                val resolvedParams = LinkedHashMap<String, Double>()
                val declared = rawTimeline.params.map { it.first }.toSet()
                for (key in listOf("tapX", "tapY", "partTapX", "partTapY")) {
                    if (key in declared) resolvedParams[key] = scope[key]!!
                }
                for ((paramName, rawVal) in trigger.params) {
                    resolvedParams[paramName] = ComponentResolver.number(rawVal, scope, "component.triggers[$index].params.$paramName")
                }
                return ResolvedTrigger(trigger.play, resolvedParams, trigger.blendIn, trigger.blendOut, trigger.then)
            }
            return null
        }
    }
}
