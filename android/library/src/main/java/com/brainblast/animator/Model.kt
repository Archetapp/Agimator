package com.brainblast.animator

/** A problem found while loading or preparing a document, with the JSON path it came from. */
data class Issue(val path: String, val message: String)

/** A document that failed to load, with every problem found. */
class LoadException(val issues: List<Issue>) : Exception(issues.joinToString("\n") { "${it.path}: ${it.message}" })

/** A timeline that could not be prepared, with every problem found. */
class PrepareException(val issues: List<Issue>) : Exception(issues.joinToString("\n") { "${it.path}: ${it.message}" })

/** A host-supplied number declared by the file. */
data class RawParam(val default: Double, val min: Double?, val max: Double?)

/** A keyframe as written: a time, a value and an optional easing. Times and scalars are [Json.Num] or [Json.Str]. */
data class RawKey(val time: Json, val value: Json, val easing: String?)

/** A track as written in a timeline. */
data class RawTrack(val target: String, val prop: String, val keys: List<RawKey>, val colorSpace: String? = null, val hueMode: String? = null)

/** A cue as written in a timeline. */
data class RawCue(val at: Json, val emit: String, val value: Json?)

/** A timeline as written in a file. */
data class RawTimeline(
    val duration: Json,
    val tracks: List<RawTrack>,
    val cues: List<RawCue>,
    val params: Map<String, RawParam> = emptyMap(),
)

/** A rectangle or ellipse as written; `fill` holds one token, or several for emitter particles. */
data class RawShape(val type: String, val width: Json, val height: Json, val cornerRadius: Json?, val fill: List<String>)

/** Something the runtime draws in the host's scene container. */
sealed class RawNode {
    /** A shape centered on `x`, `y`. */
    data class Shape(val shape: RawShape, val x: Json?, val y: Json?) : RawNode()

    /** Particles that each resolve `let` in order, live from `start` for `life` seconds, and evaluate `props` against their age `t`. */
    data class Emitter(
        val count: Json,
        val seed: Json,
        val start: Json?,
        val life: Json,
        val lets: List<Pair<String, Json>>,
        val shape: RawShape,
        val props: List<Pair<String, Json>>,
    ) : RawNode()

    /** A box the runtime draws variable-width strokes into. */
    data class Strokes(val x: Json?, val y: Json?, val width: Json, val height: Json, val fill: String, val widthScale: Json?) : RawNode()
}

/** Timelines played back to back in seeded random order, forever. */
data class RawSequence(val random: List<String>, val seed: Json)

/** What to do when the viewer has reduced motion on. */
sealed class ReduceMotion {
    data object Skip : ReduceMotion()
    data object SkipToEnd : ReduceMotion()
    data class PlayTimeline(val timeline: String) : ReduceMotion()
}

/** A whole `.bba.json` document, after structural validation. Every map keeps file order. */
data class Document(
    val name: String,
    val doc: String?,
    val fps: Double,
    val params: Map<String, RawParam>,
    val targets: List<String>,
    val nodes: Map<String, RawNode>,
    val timelines: Map<String, RawTimeline>,
    val sequences: Map<String, RawSequence>,
    val reduceMotion: ReduceMotion,
    /** One of the app's elements, when the file describes a component. See `spec/components.md`. */
    val component: Component? = null,
    /** Self-contained 3D scene graph, PBR materials, states, constraints, interactions, and flight. See `spec/scene3d.md`. */
    val scene3d: RawScene3D? = null,
    /** The theme `token:` values resolve against, when the document came from a bundle. */
    val theme: AnimatorTheme? = null,
) {
    companion object {
        /** Parses and checks a `.bba.json` file's text. Throws [LoadException] listing every problem. */
        fun load(text: String): Document {
            val json = try {
                Json.parse(text)
            } catch (error: IllegalArgumentException) {
                throw LoadException(listOf(Issue("", "Not valid JSON: ${error.message}")))
            }
            val (document, issues) = DocumentChecker.check(json)
            return document ?: throw LoadException(issues)
        }
    }
}

/** How a property's values are stored and interpolated. */
enum class ValueKind { Scalar, Color, Point, Strokes, Path }

/** How an animated value combines with the target's resting state. */
enum class Composition { Add, Multiply, Replace }

/** A motion property every runtime knows. */
data class PropertySpec(val kind: ValueKind, val composition: Composition, val holdOnly: Boolean = false)

/** The v0 motion properties. Custom host properties start with `x-`. Matches `web/src/props.ts`. */
object Properties {
    val all: Map<String, PropertySpec> = mapOf(
        "translateX" to PropertySpec(ValueKind.Scalar, Composition.Add),
        "translateY" to PropertySpec(ValueKind.Scalar, Composition.Add),
        "scale" to PropertySpec(ValueKind.Scalar, Composition.Multiply),
        "scaleX" to PropertySpec(ValueKind.Scalar, Composition.Multiply),
        "scaleY" to PropertySpec(ValueKind.Scalar, Composition.Multiply),
        "rotate" to PropertySpec(ValueKind.Scalar, Composition.Add),
        "rotateX" to PropertySpec(ValueKind.Scalar, Composition.Add),
        "rotateY" to PropertySpec(ValueKind.Scalar, Composition.Add),
        "opacity" to PropertySpec(ValueKind.Scalar, Composition.Multiply),
        "anchorX" to PropertySpec(ValueKind.Scalar, Composition.Replace),
        "anchorY" to PropertySpec(ValueKind.Scalar, Composition.Replace),
        "cornerRadius" to PropertySpec(ValueKind.Scalar, Composition.Replace),
        "borderWidth" to PropertySpec(ValueKind.Scalar, Composition.Replace),
        "shadowOpacity" to PropertySpec(ValueKind.Scalar, Composition.Replace),
        "shadowRadius" to PropertySpec(ValueKind.Scalar, Composition.Replace),
        "backgroundColor" to PropertySpec(ValueKind.Color, Composition.Replace),
        "borderColor" to PropertySpec(ValueKind.Color, Composition.Replace),
        "shadowColor" to PropertySpec(ValueKind.Color, Composition.Replace),
        "zIndex" to PropertySpec(ValueKind.Scalar, Composition.Replace, holdOnly = true),
        "strokes" to PropertySpec(ValueKind.Strokes, Composition.Replace, holdOnly = true),
    )

    /** Properties an emitter's `props` may set on each particle. */
    val particle: Set<String> = setOf("translateX", "translateY", "rotate", "scale", "scaleX", "scaleY", "opacity", "zIndex")

    private val custom = Regex("^x-[a-z][A-Za-z0-9]*$")

    /** True for `x-` properties the host interprets itself. */
    fun isCustom(prop: String): Boolean = custom.matches(prop)

    private val scene3DScalarProps = setOf(
        "translateZ", "rotateZ", "scaleZ",
        "peel", "arch", "curl", "cornerCurl",
        "wave.lobes", "wave.amplitude", "wave.phase",
        "wave.secondaryLobes", "wave.secondaryAmplitude", "wave.secondaryPhase",
    )
    private val morphProp = Regex("^morph\\.[a-z][A-Za-z0-9]*$")

    /** Additional property kinds supported on Scene3D node targets. */
    fun scene3DTrackKind(prop: String): ValueKind? = when {
        prop == "d" -> ValueKind.Path
        prop in scene3DScalarProps || morphProp.matches(prop) -> ValueKind.Scalar
        else -> null
    }
}

/** A resolved value: a scalar, the components of a color (RGBA, 0 to 1) or point, strokes, or an SVG path string. */
sealed class Value {
    data class Scalar(val value: Double) : Value()
    data class Vector(val parts: List<Double>) : Value()
    data class Strokes(val strokes: List<List<Double>>) : Value()
    data class Path(val d: String) : Value()

    /** The scalar, or null for other kinds. */
    val scalar: Double? get() = (this as? Scalar)?.value

    /** The SVG path string, or null for other kinds. */
    val pathString: String? get() = (this as? Path)?.d
}

/** Turns a theme token path such as `shared.text.primary` into straight-alpha sRGB, 0 to 1. */
typealias ColorResolver = (String) -> List<Double>

/** A keyframe with its time, value and easing resolved. */
data class Key(val frame: Double, val value: Value, val easing: Easing)

/** A track ready to sample. */
/** `colorSpace`/`hueMode` (RFC-11): how a color track mixes between keys; null is plain sRGB. */
data class Track(val target: String, val prop: String, val kind: ValueKind, val keys: List<Key>, val colorSpace: String? = null, val hueMode: String? = null)

/** A cue ready to fire. */
data class Cue(val frame: Double, val emit: String, val value: Double?, val order: Int)

/** A shape with its size and color resolved. `type` is `rect`, `ellipse` or `strokes`. */
data class Shape(val type: String, val width: Double, val height: Double, val cornerRadius: Double, val fill: List<Double>, val widthScale: Double)

/** A scene shape node, resolved. */
data class SceneNode(val name: String, val x: Double, val y: Double, val shape: Shape)

/** One particle of an emitter, resolved except for its age-dependent props. `start` and `life` are seconds. */
data class Particle(
    val emitter: String,
    val index: Int,
    val start: Double,
    val life: Double,
    val shape: Shape,
    val scope: Map<String, Double>,
    val props: List<Pair<String, ExprNode>>,
)

/** A timeline with every expression evaluated for one set of params. */
data class Timeline(
    val animation: String,
    val name: String,
    val fps: Double,
    val duration: Double,
    val tracks: List<Track>,
    val cues: List<Cue>,
    val nodes: List<SceneNode>,
    val particles: List<Particle>,
    val reduceMotion: ReduceMotion,
)

/** Property values at one moment, by target then property. */
typealias Frame = Map<String, Map<String, Value>>
