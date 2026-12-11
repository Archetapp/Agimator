package com.brainblast.animator

/** Samples prepared timelines, particles and sequences. Matches `web/src/evaluate.ts`, `scene.ts` and `sequence.ts`. */
object Sampler {
    private fun lerp(from: Value, to: Value, amount: Double): Value = when {
        from is Value.Scalar && to is Value.Scalar -> Value.Scalar(from.value + (to.value - from.value) * amount)
        from is Value.Vector && to is Value.Vector -> Value.Vector(from.parts.mapIndexed { index, part -> part + (to.parts[index] - part) * amount })
        from is Value.Path && to is Value.Path -> Value.Path(PathData.interpolate(from.d, to.d, amount))
        else -> from
    }

    private fun lastKeyAtOrBefore(keys: List<Key>, frame: Double): Int {
        var low = 0
        var high = keys.size - 1
        var found = -1
        while (low <= high) {
            val middle = (low + high) ushr 1
            if (keys[middle].frame <= frame) {
                found = middle
                low = middle + 1
            } else {
                high = middle - 1
            }
        }
        return found
    }

    /**
     * A track's value at [frame]: the first value before the first key, the
     * last after the last key, and between keys the starting key's easing.
     * Two keys on one frame jump, and the later key wins on that frame.
     */
    fun track(track: Track, frame: Double, fps: Double): Value {
        val keys = track.keys
        val index = lastKeyAtOrBefore(keys, frame)
        if (index < 0) return keys[0].value
        if (index == keys.size - 1) return keys[index].value
        val start = keys[index]
        val end = keys[index + 1]
        if (start.easing.isHold) return start.value
        val length = end.frame - start.frame
        val progress = start.easing.progress((frame - start.frame) / length, length / fps)
        if (track.kind == ValueKind.Color && ColorSpaces.isPerceptual(track.colorSpace)) {
            val from = (start.value as? Value.Vector)?.parts
            val to = (end.value as? Value.Vector)?.parts
            if (from != null && to != null) return Value.Vector(ColorSpaces.mixColor(from, to, progress, track.colorSpace!!, track.hueMode ?: "shorter"))
        }
        return lerp(start.value, end.value, progress)
    }

    /** Every animated property's value at [frame]. Tracks on one property add or multiply by its composition. */
    fun timeline(timeline: Timeline, frame: Double): Frame {
        val values = LinkedHashMap<String, LinkedHashMap<String, Value>>()
        for (track in timeline.tracks) {
            val target = values.getOrPut(track.target) { LinkedHashMap() }
            val value = track(track, frame, timeline.fps)
            val previous = target[track.prop]
            target[track.prop] = if (previous is Value.Scalar && value is Value.Scalar) {
                if (Properties.all[track.prop]?.composition == Composition.Multiply) Value.Scalar(previous.value * value.value)
                else Value.Scalar(previous.value + value.value)
            } else {
                value
            }
        }
        return values
    }

    /** Cues with frames in `(from, to]`, in time order then file order. Pass `from = -1` at the start so frame 0 fires. */
    fun cuesBetween(timeline: Timeline, from: Double, to: Double): List<Cue> = timeline.cues.filter { it.frame > from && it.frame <= to }

    /** A particle's props at [seconds] into the timeline, or null while it is not alive. */
    fun particle(particle: Particle, seconds: Double): Map<String, Double>? {
        val age = seconds - particle.start
        if (age < 0 || age > particle.life) return null
        val scope = HashMap(particle.scope).apply { put("t", age) }
        val values = LinkedHashMap<String, Double>()
        for ((prop, expression) in particle.props) {
            val value = Expression.evaluate(expression, scope)
            if (!value.isFinite()) throw ExpressionException("${particle.emitter}[${particle.index}].$prop is not finite at t=$age", 0)
            values[prop] = value
        }
        return values
    }

    /** Resolves a sequence's seed for [params]. */
    fun sequenceSeed(document: Document, sequence: String, params: Map<String, Double> = emptyMap()): Double {
        val raw = document.sequences[sequence] ?: throw IllegalArgumentException("${document.name} has no sequence named \"$sequence\"")
        val scope = Preparer.baseScope(document).apply { putAll(params) }
        return raw.seed.num ?: Expression.evaluate(raw.seed.str!!, scope)
    }

    /** The index of the [index]-th timeline a sequence plays, given the previous pick. */
    fun sequenceTimeline(document: Document, sequence: String, seed: Double, index: Int, previous: Int?): Int =
        Strokes.sequencePick(seed, index, document.sequences[sequence]?.random?.size ?: 0, previous)
}
