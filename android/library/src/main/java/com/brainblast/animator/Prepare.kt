package com.brainblast.animator

import kotlin.math.floor
import kotlin.math.max

/** Resolves every expression in one timeline for a set of params and a theme. Matches `web/src/prepare.ts` and `scene.ts`. */
object Preparer {

    /** The document's bundle theme in [AnimatorTheme.appearanceOverride] (light when following the system outside Compose), or mid grey. */
    fun defaultColors(document: Document): ColorResolver =
        document.theme?.colorResolver(AnimatorTheme.appearanceOverride ?: Appearance.Light) ?: placeholderColor

    /** Stands in for a theme when only checking a file: every token is mid grey. */
    val placeholderColor: ColorResolver = { listOf(0.5, 0.5, 0.5, 1.0) }

    /** Prepares [timelineName], or throws [PrepareException] listing every problem. */
    fun prepare(
        document: Document,
        timelineName: String,
        params: Map<String, Double> = emptyMap(),
        resolveColor: ColorResolver = defaultColors(document),
    ): Timeline {
        val (timeline, issues) = tryPrepare(document, timelineName, params, resolveColor)
        if (timeline == null || issues.isNotEmpty()) throw PrepareException(issues)
        return timeline
    }

    /** Like [prepare], but returns problems instead of throwing. */
    fun tryPrepare(
        document: Document,
        timelineName: String,
        params: Map<String, Double> = emptyMap(),
        resolveColor: ColorResolver = defaultColors(document),
    ): Pair<Timeline?, List<Issue>> {
        val raw = document.timelines[timelineName] ?: return null to listOf(Issue("timelines", "No timeline named \"$timelineName\""))
        val scope = baseScope(document)
        for ((name, param) in raw.params) scope[name] = param.default
        val work = Work(resolveColor)
        val allowScene3DParams = document.scene3d != null
        for ((name, value) in params) {
            if (name !in scope && !allowScene3DParams) work.issues += Issue("params.$name", "The file declares no param \"$name\"")
            else scope[name] = value
        }
        val path = "timelines.$timelineName"
        val duration = work.number(raw.duration, scope, "$path.duration") ?: 0.0
        if (duration < 0) work.issues += Issue("$path.duration", "Duration can't be negative")

        val scene3dNodes = mutableSetOf<String>()
        fun collect3d(list: List<RawScene3DNode>) {
            for (n in list) {
                scene3dNodes += n.name
                collect3d(n.children)
            }
        }
        document.scene3d?.let { collect3d(it.nodes) }

        val seen = mutableSetOf<String>()
        val tracks = mutableListOf<Track>()
        raw.tracks.forEachIndexed { index, rawTrack ->
            val trackPath = "$path.tracks[$index]"
            val node = document.nodes[rawTrack.target]
            if (node is RawNode.Emitter) {
                work.issues += Issue("$trackPath.target", "\"${rawTrack.target}\" is an emitter; animate its particles with props")
            } else if (rawTrack.target !in document.targets && node == null && rawTrack.target !in scene3dNodes) {
                work.issues += Issue("$trackPath.target", "No target or node named \"${rawTrack.target}\"")
            }
            if ((rawTrack.prop == "strokes") != (node is RawNode.Strokes)) {
                work.issues += Issue("$trackPath.prop", "Only strokes nodes take \"strokes\", and they take nothing else")
            }
            val id = "${rawTrack.target}.${rawTrack.prop}"
            val composition = Properties.all[rawTrack.prop]?.composition
            val stacks = composition != null && composition != Composition.Replace
            if (id in seen && !stacks) work.issues += Issue(trackPath, "\"$id\" replaces its value, so only one track may animate it")
            seen += id
            work.track(rawTrack, scope, trackPath, duration, allowScene3DProps = rawTrack.target in scene3dNodes)?.let { tracks += it }
        }

        val cues = mutableListOf<Cue>()
        raw.cues.forEachIndexed { order, rawCue ->
            val cuePath = "$path.cues[$order]"
            val frame = work.number(rawCue.at, scope, "$cuePath.at")
            val value = rawCue.value?.let { work.number(it, scope, "$cuePath.value") }
            if (frame == null) return@forEachIndexed
            if (frame < 0 || frame > duration) work.issues += Issue("$cuePath.at", "Frame ${format(frame)} is outside the timeline (0 to ${format(duration)})")
            cues += Cue(frame, rawCue.emit, value, order)
        }
        cues.sortWith(compareBy<Cue> { it.frame }.thenBy { it.order })

        val (nodes, particles) = work.scene(document, scope)
        val timeline = Timeline(document.name, timelineName, document.fps, duration, tracks, cues, nodes, particles, document.reduceMotion)
        return timeline to work.issues
    }

    /** `unit` = 1 plus every param's default. */
    internal fun baseScope(document: Document): MutableMap<String, Double> {
        val scope = linkedMapOf("unit" to 1.0)
        for ((name, param) in document.params) scope[name] = param.default
        return scope
    }

    /** The kind of value a property holds; custom `x-` properties take theirs from the first key. */
    fun kindOf(track: RawTrack, allowScene3DProps: Boolean = false): ValueKind? {
        Properties.all[track.prop]?.let { return it.kind }
        if (allowScene3DProps) Properties.scene3DTrackKind(track.prop)?.let { return it }
        if (!Properties.isCustom(track.prop)) return null
        val first = track.keys.firstOrNull()?.value
        if (first is Json.Arr) return ValueKind.Point
        if (first is Json.Str && first.value.startsWith("token:")) return ValueKind.Color
        return ValueKind.Scalar
    }

    private fun format(value: Double): String = if (value == floor(value) && kotlin.math.abs(value) < 1e15) value.toLong().toString() else value.toString()

    private class Work(val resolveColor: ColorResolver) {
        val issues = mutableListOf<Issue>()

        fun number(raw: Json, scope: Map<String, Double>, path: String): Double? {
            if (raw is Json.Num) return raw.value
            val source = raw.str ?: return null.also { issues += Issue(path, "Must be a number or expression") }
            return try {
                Expression.evaluate(source, scope)
            } catch (error: ExpressionException) {
                issues += Issue(path, "\"$source\": ${error.message}")
                null
            }
        }

        fun color(token: String?, path: String): List<Double>? {
            val ref = token?.let { ColorRef.parse(it) }
            if (ref == null) {
                issues += Issue(path, "Colors must be theme tokens like \"token:shared.text.primary\", optionally with brightness(…), saturation(…) or alpha(…), got ${token?.let { "\"$it\"" } ?: "nothing"}")
                return null
            }
            return ref.resolve(resolveColor)
        }

        fun value(raw: Json, kind: ValueKind, scope: Map<String, Double>, path: String): Value? = when (kind) {
            ValueKind.Strokes -> {
                val text = raw.str
                if (text == null) {
                    issues += Issue(path, "Strokes are written as a string of x,y,width triples")
                    null
                } else try {
                    Value.Strokes(Strokes.parse(text))
                } catch (error: StrokesException) {
                    issues += Issue(path, error.message ?: "Bad strokes")
                    null
                }
            }
            ValueKind.Color -> color(raw.str, path)?.let { Value.Vector(it) }
            ValueKind.Point -> {
                val parts = raw.arr
                if (parts == null || parts.size < 2) {
                    issues += Issue(path, "Points must be a list of at least two numbers")
                    null
                } else {
                    val numbers = parts.mapIndexed { index, part -> number(part, scope, "$path[$index]") }
                    if (numbers.all { it != null }) Value.Vector(numbers.map { it!! }) else null
                }
            }
            ValueKind.Path -> {
                val text = raw.str
                if (text == null || text.isBlank() || PathData.parse(text).commands.isEmpty()) {
                    issues += Issue(path, "Path keys must be valid SVG path data")
                    null
                } else {
                    Value.Path(text)
                }
            }
            ValueKind.Scalar -> when {
                raw is Json.Arr -> null.also { issues += Issue(path, "Expected a single number, not a list") }
                raw.str?.startsWith("token:") == true -> null.also { issues += Issue(path, "A color token can't animate a number property") }
                else -> number(raw, scope, path)?.let { Value.Scalar(it) }
            }
        }

        fun track(raw: RawTrack, scope: Map<String, Double>, path: String, duration: Double, allowScene3DProps: Boolean = false): Track? {
            val kind = kindOf(raw, allowScene3DProps) ?: return null.also { issues += Issue("$path.prop", "Unknown property \"${raw.prop}\"; custom ones start with \"x-\"") }
            val holdOnly = Properties.all[raw.prop]?.holdOnly == true
            val keys = mutableListOf<Key>()
            raw.keys.forEachIndexed { index, rawKey ->
                val keyPath = "$path.keys[$index]"
                val frame = number(rawKey.time, scope, "$keyPath[0]")
                val value = value(rawKey.value, kind, scope, "$keyPath[1]")
                var easing: Easing = Easing.Linear
                try {
                    easing = Easing.parse(rawKey.easing)
                } catch (error: EasingException) {
                    issues += Issue("$keyPath[2]", error.message ?: "Bad easing")
                }
                if (frame == null || value == null) return@forEachIndexed
                val previous = keys.lastOrNull()
                if (previous != null && frame < previous.frame) {
                    issues += Issue("$keyPath[0]", "Key at frame ${format(frame)} comes before the previous key at ${format(previous.frame)}")
                }
                if (frame < 0 || frame > duration) issues += Issue("$keyPath[0]", "Frame ${format(frame)} is outside the timeline (0 to ${format(duration)})")
                if (holdOnly && rawKey.easing != null && rawKey.easing != "hold" && index < raw.keys.size - 1) {
                    issues += Issue("$keyPath[2]", "\"${raw.prop}\" only supports \"hold\"")
                }
                val previousValue = previous?.value
                if (kind == ValueKind.Point && value is Value.Vector && previousValue is Value.Vector && previousValue.parts.size != value.parts.size) {
                    issues += Issue("$keyPath[1]", "Every point in a track needs the same number of parts")
                }
                keys += Key(frame, value, if (holdOnly) Easing.Hold else easing)
            }
            if ((raw.colorSpace != null || raw.hueMode != null) && kind != ValueKind.Color) {
                issues += Issue("$path.${if (raw.colorSpace != null) "colorSpace" else "hueMode"}", "Only color tracks mix in a color space; \"${raw.prop}\" isn't a color")
            }
            if (raw.hueMode != null && raw.colorSpace != "oklch") issues += Issue("$path.hueMode", "hueMode only applies to colorSpace \"oklch\"")
            return Track(raw.target, raw.prop, kind, keys, raw.colorSpace, raw.hueMode)
        }

        fun parse(raw: Json, path: String): ExprNode? {
            if (raw is Json.Num) return ExprNode.Number(raw.value, "")
            val source = raw.str ?: return null
            return try {
                Expression.parse(source)
            } catch (error: ExpressionException) {
                issues += Issue(path, "\"$source\": ${error.message}")
                null
            }
        }

        fun sceneNumber(raw: Json?, fallback: Double, scope: Map<String, Double>, path: String): Double {
            if (raw == null) return fallback
            val node = parse(raw, path) ?: return fallback
            try {
                val value = Expression.evaluate(node, scope)
                if (value.isFinite()) return value
                issues += Issue(path, "\"${raw.str ?: raw.num}\" is not a finite number")
            } catch (error: ExpressionException) {
                issues += Issue(path, "\"${raw.str ?: raw.num}\": ${error.message}")
            }
            return fallback
        }

        fun shape(raw: RawShape, scope: Map<String, Double>, path: String, index: Int = 0): Shape {
            if (raw.fill.isEmpty()) issues += Issue("$path.fill", "Needs at least one fill")
            return Shape(
                type = raw.type,
                width = sceneNumber(raw.width, 0.0, scope, "$path.width"),
                height = sceneNumber(raw.height, 0.0, scope, "$path.height"),
                cornerRadius = sceneNumber(raw.cornerRadius, 0.0, scope, "$path.cornerRadius"),
                fill = color(raw.fill.getOrNull(index % max(raw.fill.size, 1)), "$path.fill") ?: listOf(0.0, 0.0, 0.0, 0.0),
                widthScale = 1.0,
            )
        }

        fun strokesShape(raw: RawNode.Strokes, scope: Map<String, Double>, path: String): Shape = Shape(
            type = "strokes",
            width = sceneNumber(raw.width, 0.0, scope, "$path.width"),
            height = sceneNumber(raw.height, 0.0, scope, "$path.height"),
            cornerRadius = 0.0,
            fill = color(raw.fill, "$path.fill") ?: listOf(0.0, 0.0, 0.0, 0.0),
            widthScale = sceneNumber(raw.widthScale, 1.0, scope, "$path.widthScale"),
        )

        fun scene(document: Document, scope: Map<String, Double>): Pair<List<SceneNode>, List<Particle>> {
            val nodes = mutableListOf<SceneNode>()
            val particles = mutableListOf<Particle>()
            for ((name, raw) in document.nodes) {
                val path = "nodes.$name"
                when (raw) {
                    is RawNode.Shape -> nodes += SceneNode(
                        name,
                        sceneNumber(raw.x, 0.0, scope, "$path.x"),
                        sceneNumber(raw.y, 0.0, scope, "$path.y"),
                        shape(raw.shape, scope, path),
                    )
                    is RawNode.Strokes -> nodes += SceneNode(
                        name,
                        sceneNumber(raw.x, 0.0, scope, "$path.x"),
                        sceneNumber(raw.y, 0.0, scope, "$path.y"),
                        strokesShape(raw, scope, path),
                    )
                    is RawNode.Emitter -> particles += emitter(name, raw, scope, path)
                }
            }
            return nodes to particles
        }

        private fun emitter(name: String, raw: RawNode.Emitter, scope: Map<String, Double>, path: String): List<Particle> {
            val particles = mutableListOf<Particle>()
            val count = max(0.0, floor(sceneNumber(raw.count, 0.0, scope, "$path.count"))).toInt()
            val seed = sceneNumber(raw.seed, 0.0, scope, "$path.seed")
            val props = mutableListOf<Pair<String, ExprNode>>()
            for ((prop, source) in raw.props) {
                if (prop !in Properties.particle) {
                    issues += Issue("$path.props.$prop", "Particles can't animate \"$prop\"")
                    continue
                }
                parse(source, "$path.props.$prop")?.let { props += prop to it }
            }
            val issuesBefore = issues.size
            for (index in 0 until count) {
                val particleScope = LinkedHashMap(scope).apply {
                    put("seed", seed)
                    put("i", index.toDouble())
                }
                for ((letName, source) in raw.lets) particleScope[letName] = sceneNumber(source, 0.0, particleScope, "$path.let.$letName")
                val particle = Particle(
                    emitter = name,
                    index = index,
                    start = sceneNumber(raw.start, 0.0, particleScope, "$path.start"),
                    life = sceneNumber(raw.life, 0.0, particleScope, "$path.life"),
                    shape = shape(raw.shape, particleScope, "$path.shape", index),
                    scope = particleScope,
                    props = props,
                )
                particles += particle
                if (index == 0) {
                    try {
                        Sampler.particle(particle, particle.start)
                    } catch (error: ExpressionException) {
                        issues += Issue("$path.props", error.message ?: "Bad prop")
                    }
                }
                if (issues.size > issuesBefore) break
            }
            return particles
        }
    }
}
