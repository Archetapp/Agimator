package com.brainblast.animator

import kotlin.math.abs

/** A prop value the host passes to a component. Enum values are [Text]; list props are [ListValue]. */
sealed class PropValue {
    data class Text(val value: String) : PropValue()
    data class Number(val value: Double) : PropValue()
    data class Bool(val value: Boolean) : PropValue()
    data class ListValue(val values: List<String>) : PropValue()

    /** The value as JavaScript's `String()` would write it, for `"=name"` text. */
    val displayText: String
        get() = when (this) {
            is Text -> value
            is Bool -> value.toString()
            is Number -> if (value == Math.rint(value) && abs(value) < 1e15) value.toLong().toString() else value.toString()
            is ListValue -> values.joinToString(",")
        }
}

/** One of the app's elements, as written in a file's `component` block. See `spec/components.md`. */
class Component internal constructor(
    val props: List<Prop>,
    /** Every part, parents before children, in file order. */
    val parts: List<Part>,
    /** The root's own children. */
    val rootParts: List<String>,
    val stateNames: List<String>,
    val machine: List<MachineEntry>,
    val events: List<String>,
    val accessibility: Accessibility,
    internal val width: Json?,
    internal val height: Json?,
    internal val variants: List<Pair<String, Map<String, Overrides>>>,
    internal val states: Map<String, List<Pair<String, Json>>>,
    internal val transitions: List<Transition>,
    internal val timelines: List<Pair<String, RawTimeline>> = emptyList(),
    val triggers: List<Trigger> = emptyList(),
    val bindings: List<Binding> = emptyList(),
) {
    /** The names of the component's own timelines (spec §7.1), in file order. */
    val timelineNames: List<String> get() = timelines.map { it.first }

    /** True when any declarative trigger binds the root `"tap"` event (spec §7.2). */
    val hasRootTapTrigger: Boolean get() = triggers.any { it.on == "tap" }

    /** True when the component declares continuous reactive bindings (spec §7.3). */
    val hasBindings: Boolean get() = bindings.isNotEmpty()

    /** A declarative event-to-timeline trigger (spec §7.2). */
    data class Trigger(
        val on: String,
        val play: String,
        val `when`: List<Pair<String, PropValue>>?,
        val space: String,
        internal val params: List<Pair<String, Json>>,
        val doc: String?,
        val blendIn: BlendSpec? = null,
        val blendOut: BlendSpec? = null,
        val then: String? = null,
    )

    /** A continuous reactive field binding on a component part (spec §7.3). */
    data class Binding(
        val part: String,
        val field: String,
        internal val expr: Json,
        val `when`: List<Pair<String, PropValue>>?,
        internal val spring: Json?,
        val additive: Boolean?,
        val doc: String?,
    )

    /** A timeline as written; [ComponentTimeline.prepare] resolves it. */
    internal data class RawTimeline(
        val duration: Json,
        val params: List<Pair<String, Double>>,
        val tracks: List<RawTrack>,
        val cues: List<RawCue>,
        val loop: Boolean = false,
        val hold: Boolean = false,
        val blendIn: BlendSpec? = null,
        val blendOut: BlendSpec? = null,
    )

    internal data class TrackRepeat(val from: Json?, val to: Json?, val count: Json?, val variable: String)

    internal data class RawTrack(val part: String, val field: String, val keys: List<Triple<Json, Json, String?>>, val repeat: TrackRepeat? = null)

    internal data class RawCue(val at: Json, val emit: String, val value: Double?)

    /** A typed input from the host. */
    data class Prop(val name: String, val kind: Kind, val defaultValue: PropValue, val doc: String?) {
        sealed class Kind {
            data object Text : Kind()
            data object Number : Kind()
            data object Bool : Kind()
            data class Enumeration(val values: List<String>) : Kind()
            data class ListEnum(val values: List<String>) : Kind()
        }
    }

    /** A part in the tree with its own fields in file order. */
    data class Part(val name: String, val kind: Kind, val parent: String?, val children: List<String>, internal val fields: List<Pair<String, Json>>) {
        /** The event this part sends when it is tapped on its own (spec §7), if it is a button inside the component. */
        val tap: String? get() = fields.firstOrNull { it.first == "tap" }?.second?.str

        enum class Kind {
            Group, Rect, Ellipse, Path, Text, Image;

            /** Rects and ellipses are solids: filled, stroked, shadowed, extruded and tilted (spec §3.3, §3.4). */
            val isSolid: Boolean get() = this == Rect || this == Ellipse
        }
    }

    /** A machine entry: the state shown when every `when` value matches. */
    data class MachineEntry(val `when`: List<Pair<String, PropValue>>?, val state: String)

    /** The keyboard focus ring drawn around one part. */
    data class FocusRing(val part: String, val color: String, val width: Double, val offset: Double)

    /** Role, label, when it is disabled, and its focus ring. */
    data class Accessibility(val role: String, val label: String?, val disabledWhen: List<Pair<String, PropValue>>?, val focusRing: FocusRing?)

    internal data class Overrides(val fields: List<Pair<String, Json>>, val states: Map<String, List<Pair<String, Json>>>)

    internal data class Transition(val from: String, val to: String, val duration: Json?, val easing: String?, val motion: String? = null, val colorSpace: String? = null, val hueMode: String? = null)

    private val partIndex = parts.withIndex().associate { it.value.name to it.index }

    /** The part named [name]. */
    fun part(name: String): Part? = partIndex[name]?.let { parts[it] }

    companion object {
        /** Inputs the runtime tracks. */
        val inputs: Set<String> = setOf("pressed", "hovered", "focused")

        private fun whenMap(json: Json?): List<Pair<String, PropValue>>? = json?.obj?.entries?.mapNotNull { (name, value) ->
            when (value) {
                is Json.Bool -> name to PropValue.Bool(value.value)
                is Json.Num -> name to PropValue.Number(value.value)
                is Json.Str -> name to PropValue.Text(value.value)
                is Json.Arr -> name to PropValue.ListValue(value.items.mapNotNull { it.str })
                else -> null
            }
        }

        /** Reads a `component` block. Deeper checks belong to `bba validate`; this reports what would stop a runtime. */
        internal fun load(json: Json, issues: MutableList<Issue>): Component? {
            fun fail(path: String, message: String) {
                issues += Issue(path, message)
            }
            val root = json.obj ?: return null.also { fail("component", "Must be an object") }
            val before = issues.size
            val props = mutableListOf<Prop>()
            for ((name, value) in root["props"]?.obj?.entries ?: emptyList()) {
                val prop = value.obj
                val kind = when (prop?.get("type")?.str) {
                    "text" -> Prop.Kind.Text
                    "number" -> Prop.Kind.Number
                    "bool" -> Prop.Kind.Bool
                    "enum" -> Prop.Kind.Enumeration(prop["values"]?.arr?.mapNotNull { it.str } ?: emptyList())
                    "list" -> Prop.Kind.ListEnum(prop["values"]?.arr?.mapNotNull { it.str } ?: emptyList())
                    else -> null
                }
                if (prop == null || kind == null) {
                    fail("component.props.$name", "Needs a \"type\": text, number, bool, enum or list")
                    continue
                }
                val fallback = when (kind) {
                    Prop.Kind.Text -> PropValue.Text(prop["default"]?.str ?: "")
                    Prop.Kind.Number -> PropValue.Number(prop["default"]?.num ?: 0.0)
                    Prop.Kind.Bool -> PropValue.Bool((prop["default"] as? Json.Bool)?.value ?: false)
                    is Prop.Kind.Enumeration -> PropValue.Text(prop["default"]?.str ?: kind.values.firstOrNull() ?: "")
                    is Prop.Kind.ListEnum -> PropValue.ListValue(prop["default"]?.arr?.mapNotNull { it.str } ?: emptyList())
                }
                props += Prop(name, kind, fallback, prop["doc"]?.str)
            }

            val exprFields = setOf(
                "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity",
                "strokeWidth", "shadowOpacity", "shadowRadius", "shadowOffsetX", "shadowOffsetY",
                "anchorX", "anchorY", "extrude", "tiltX", "tiltY", "viewAngle", "perspective",
                "trim", "trimStart", "trimEnd", "trimOffset", "blendRadius", "width", "height", "minWidth", "minHeight", "maxWidth",
                "padding", "gap", "present", "cornerRadius", "outset", "maxLines", "minScale",
            )
            fun isIdentChar(ch: Char) = ch.isLetterOrDigit() || ch == '_'
            fun substituteIdent(expr: String, variable: String, value: Int): String {
                if (expr == "fill" || expr == "hug" || expr.startsWith("token:")) return expr
                val rep = value.toString()
                val braced = expr.replace("{$variable}", rep)
                val out = StringBuilder()
                var idx = 0
                while (idx < braced.length) {
                    if (braced.startsWith(variable, idx)) {
                        val beforeOk = idx == 0 || !isIdentChar(braced[idx - 1])
                        val afterOk = idx + variable.length == braced.length || !isIdentChar(braced[idx + variable.length])
                        if (beforeOk && afterOk) {
                            out.append(rep)
                            idx += variable.length
                            continue
                        }
                    }
                    out.append(braced[idx])
                    idx += 1
                }
                return out.toString()
            }
            fun substituteName(raw: String, bindings: List<Pair<String, Int>>): String {
                var out = raw
                for ((variable, num) in bindings) out = out.replace("{$variable}", num.toString())
                return out
            }
            fun substituteFields(rawFields: List<Pair<String, Json>>, bindings: List<Pair<String, Int>>): List<Pair<String, Json>> {
                if (bindings.isEmpty()) return rawFields
                return rawFields.map { (key, value) ->
                    when {
                        key in exprFields && value is Json.Str -> {
                            var next = value.value
                            for ((variable, num) in bindings) next = substituteIdent(next, variable, num)
                            key to Json.Str(next)
                        }
                        key in exprFields && value is Json.Arr -> {
                            key to Json.Arr(
                                value.items.map { item ->
                                    if (item !is Json.Str) item
                                    else {
                                        var next = item.value
                                        for ((variable, num) in bindings) next = substituteIdent(next, variable, num)
                                        Json.Str(next)
                                    }
                                },
                            )
                        }
                        (key == "text" || key == "src") && value is Json.Str -> key to Json.Str(substituteName(value.value, bindings))
                        else -> key to value
                    }
                }
            }

            val parts = mutableListOf<Part>()
            fun visit(children: Json?, parent: String?, path: String, bindings: List<Pair<String, Int>> = emptyList()): List<String> {
                val entries = children?.obj?.entries ?: return emptyList<String>().also { fail(path, "Must be an object of parts") }
                val names = mutableListOf<String>()
                fun addOne(rawName: String, value: Json, curBindings: List<Pair<String, Int>>) {
                    val body = value.obj
                    val kind = when (body?.get("type")?.str) {
                        "group" -> Part.Kind.Group
                        "rect" -> Part.Kind.Rect
                        "ellipse" -> Part.Kind.Ellipse
                        "path" -> Part.Kind.Path
                        "text" -> Part.Kind.Text
                        "image" -> Part.Kind.Image
                        else -> null
                    }
                    if (body == null || kind == null) {
                        fail("$path.$rawName", "Needs a \"type\": group, rect, ellipse, path, text or image")
                        return
                    }
                    val name = substituteName(rawName, curBindings)
                    val index = parts.size
                    val fields = substituteFields(body.entries.filter { it.first != "children" && it.first != "type" && it.first != "repeat" }, curBindings)
                    parts += Part(name, kind, parent, emptyList(), fields)
                    val childNames = if (body["children"] == null) emptyList() else visit(body["children"], name, "$path.$rawName.children", curBindings)
                    parts[index] = Part(name, kind, parent, childNames, fields)
                    names += name
                }
                for ((rawName, value) in entries) {
                    val repeatObj = value.obj?.get("repeat")?.obj
                    val countNum = repeatObj?.get("count")?.num
                    if (repeatObj != null && countNum != null && countNum >= 1.0) {
                        val count = Math.round(countNum).toInt()
                        val from = Math.round(repeatObj["from"]?.num ?: 1.0).toInt()
                        val variable = repeatObj["as"]?.str ?: "i"
                        for (k in 0 until count) {
                            addOne(rawName, value, bindings + (variable to (from + k)))
                        }
                    } else {
                        addOne(rawName, value, bindings)
                    }
                }
                return names
            }
            val rootParts = visit(root["parts"], null, "component.parts")
            val partNames = parts.map { it.name }.toSet()

            fun overrideFields(json: Json?, path: String, isVariant: Boolean = false, indexed: Boolean = false): List<Pair<String, Json>> {
                val entries = json?.obj?.entries?.filter { it.first != "states" } ?: emptyList()
                for ((key, _) in entries) {
                    if (key == "width" || key == "height") {
                        if (!isVariant) fail("$path.$key", "States can't change the root's $key; use a variant")
                        continue
                    }
                    if (!isVariant && (key == "timeline" || key == "blendIn" || key == "blendOut")) {
                        continue
                    }
                    val part = key.substringBefore(".")
                    if (indexed && part.contains("{i}")) continue
                    if (!key.contains('.') || part !in partNames) fail("$path.$key", "No part named \"$part\"")
                }
                return entries
            }
            val stateEntries = root["states"]?.obj?.entries ?: emptyList()
            if (stateEntries.isEmpty()) fail("component.states", "Needs at least one state")
            val states = stateEntries.associate { (name, value) -> name to overrideFields(value, "component.states.$name") }

            val variants = (root["variants"]?.obj?.entries ?: emptyList()).map { (prop, byValue) ->
                val isIndexed = props.firstOrNull { it.name == prop }?.kind is Prop.Kind.ListEnum
                prop to (byValue.obj?.entries ?: emptyList()).associate { (value, entry) ->
                    val path = "component.variants.$prop.$value"
                    val stateOverrides = (entry.obj?.get("states")?.obj?.entries ?: emptyList()).associate { (state, overrides) ->
                        state to overrideFields(overrides, "$path.states.$state", indexed = isIndexed)
                    }
                    value to Overrides(overrideFields(entry, path, isVariant = true, indexed = isIndexed), stateOverrides)
                }
            }

            val machine = mutableListOf<MachineEntry>()
            root["machine"]?.arr?.forEachIndexed { index, entry ->
                val state = entry.obj?.get("state")?.str
                if (state == null || state !in states) fail("component.machine[$index]", "Needs a known \"state\"")
                else machine += MachineEntry(whenMap(entry.obj?.get("when")), state)
            }
            if (machine.isEmpty()) fail("component.machine", "Needs at least one entry")

            val transitions = mutableListOf<Transition>()
            root["transitions"]?.arr?.forEachIndexed { index, entry ->
                val body = entry.obj
                if (body == null) {
                    fail("component.transitions[$index]", "Must be an object")
                    return@forEachIndexed
                }
                val motion = body["motion"]?.str
                val duration = body["duration"]
                if (motion == null && (duration == null || !duration.isScalar)) {
                    fail("component.transitions[$index].duration", "Needs a duration in frames or a motion token")
                    return@forEachIndexed
                }
                body["easing"]?.str?.let { easing ->
                    try {
                        Easing.parse(easing)
                    } catch (error: EasingException) {
                        fail("component.transitions[$index].easing", error.message ?: "Bad easing")
                    }
                }
                val colorSpace = body["colorSpace"]
                val hueMode = body["hueMode"]
                if (colorSpace != null && !ColorSpaces.isColorSpace(colorSpace.str)) {
                    fail("component.transitions[$index].colorSpace", "Must be one of ${ColorSpaces.COLOR_SPACES.joinToString(", ") { "\"$it\"" }}")
                }
                if (hueMode != null && !ColorSpaces.isHueMode(hueMode.str)) fail("component.transitions[$index].hueMode", "Must be \"shorter\" or \"longer\"")
                else if (hueMode != null && colorSpace?.str != "oklch") fail("component.transitions[$index].hueMode", "hueMode only applies to colorSpace \"oklch\"")
                transitions += Transition(body["from"]?.str ?: "*", body["to"]?.str ?: "*", duration, body["easing"]?.str, motion, colorSpace?.str, hueMode?.str)
            }

            val access = root["accessibility"]?.obj
            val ring = access?.get("focusRing")?.obj?.let { ring ->
                val part = ring["part"]?.str
                val color = ring["color"]?.str
                val width = ring["width"]?.num
                val offset = ring["offset"]?.num
                if (part != null && color != null && width != null && offset != null) FocusRing(part, color, width, offset) else null
            }
            val accessibility = Accessibility(access?.get("role")?.str ?: "none", access?.get("label")?.str, whenMap(access?.get("disabledWhen")), ring)

            val timelines = loadTimelines(root["timelines"], partNames, ::fail)
            val eventNames = root["events"]?.obj?.keys ?: emptyList()
            val timelineNameSet = timelines.map { it.first }.toSet()
            val allowedEvents = setOf("tap") + eventNames
            val triggers = mutableListOf<Trigger>()
            root["triggers"]?.let { rawTriggers ->
                val list = rawTriggers.arr
                if (list == null) {
                    fail("component.triggers", "Must be a list")
                } else {
                    list.forEachIndexed { index, entry ->
                        val path = "component.triggers[$index]"
                        val obj = entry.obj
                        if (obj == null) {
                            fail(path, "Must be an object")
                            return@forEachIndexed
                        }
                        val on = obj["on"]?.str
                        if (on == null || on !in allowedEvents) {
                            fail("$path.on", "Must be \"tap\" or a declared event")
                            return@forEachIndexed
                        }
                        val play = obj["play"]?.str
                        if (play == null || play !in timelineNameSet) {
                            fail("$path.play", "Needs a known timeline name")
                            return@forEachIndexed
                        }
                        val space = obj["space"]?.str ?: "component"
                        if (space != "component" && space != "part") {
                            fail("$path.space", "Must be \"component\" or \"part\"")
                            return@forEachIndexed
                        }
                        val params = obj["params"]?.obj?.entries ?: emptyList()
                        val thenVal = obj["then"]?.str
                        if (thenVal != null && thenVal != "resumeStateTimeline" && thenVal != "stop") {
                            fail("$path.then", "Must be \"resumeStateTimeline\" or \"stop\"")
                            return@forEachIndexed
                        }
                        triggers += Trigger(
                            on, play, whenMap(obj["when"]), space, params, obj["doc"]?.str,
                            BlendSpec.from(obj["blendIn"]), BlendSpec.from(obj["blendOut"]), thenVal,
                        )
                    }
                }
            }

            val bindings = mutableListOf<Binding>()
            root["bindings"]?.let { rawBindings ->
                val list = rawBindings.arr
                if (list == null) {
                    fail("component.bindings", "Must be a list")
                } else {
                    list.forEachIndexed { index, entry ->
                        val path = "component.bindings[$index]"
                        val obj = entry.obj
                        if (obj == null) {
                            fail(path, "Must be an object")
                            return@forEachIndexed
                        }
                        val partName = obj["part"]?.str
                        if (partName == null || partName !in partNames) {
                            fail("$path.part", "Needs a known part name")
                            return@forEachIndexed
                        }
                        val fieldName = obj["field"]?.str
                        if (fieldName.isNullOrEmpty()) {
                            fail("$path.field", "Needs a field name")
                            return@forEachIndexed
                        }
                        val exprVal = obj["expr"]
                        if (exprVal == null || !exprVal.isScalar) {
                            fail("$path.expr", "Needs a number or expression")
                            return@forEachIndexed
                        }
                        bindings += Binding(
                            partName, fieldName, exprVal, whenMap(obj["when"]),
                            obj["spring"], (obj["additive"] as? Json.Bool)?.value, obj["doc"]?.str,
                        )
                    }
                }
            }

            if (issues.size != before) return null
            return Component(
                props, parts, rootParts, stateEntries.map { it.first }, machine,
                eventNames, accessibility, root["width"], root["height"], variants, states, transitions,
                timelines, triggers, bindings,
            )
        }

        /** Reads `component.timelines`: tracks on known parts with `[frame, value, easing?]` keys, and cues. */
        private fun loadTimelines(json: Json?, partNames: Set<String>, fail: (String, String) -> Unit): List<Pair<String, RawTimeline>> {
            val timelines = mutableListOf<Pair<String, RawTimeline>>()
            for ((name, value) in json?.obj?.entries ?: emptyList()) {
                val path = "component.timelines.$name"
                val body = value.obj
                val duration = body?.get("duration")
                if (body == null || duration == null || !duration.isScalar) {
                    fail("$path.duration", "Needs a duration in frames")
                    continue
                }
                val params = (body["params"]?.obj?.entries ?: emptyList()).map { (param, spec) -> param to (spec.obj?.get("default")?.num ?: 0.0) }
                val tracks = mutableListOf<RawTrack>()
                body["tracks"]?.arr?.forEachIndexed { index, track ->
                    val part = track.obj?.get("part")?.str
                    val field = track.obj?.get("field")?.str
                    if (part == null || (!part.contains('{') && part !in partNames) || field == null) {
                        fail("$path.tracks[$index]", "Needs a known \"part\" and a \"field\"")
                        return@forEachIndexed
                    }
                    val trackRepeat = track.obj?.get("repeat")?.obj?.let { rep ->
                        TrackRepeat(rep["from"], rep["to"], rep["count"], rep["as"]?.str ?: "i")
                    }
                    val keys = mutableListOf<Triple<Json, Json, String?>>()
                    track.obj?.get("keys")?.arr?.forEachIndexed { keyIndex, key ->
                        val items = key.arr
                        if (items == null || items.size < 2) {
                            fail("$path.tracks[$index].keys[$keyIndex]", "Must be [frame, value, easing?]")
                            return@forEachIndexed
                        }
                        val easing = items.getOrNull(2)?.str
                        try {
                            Easing.parse(easing)
                        } catch (error: EasingException) {
                            fail("$path.tracks[$index].keys[$keyIndex][2]", error.message ?: "Bad easing")
                        }
                        keys += Triple(items[0], items[1], easing)
                    }
                    if (keys.isEmpty()) fail("$path.tracks[$index].keys", "Needs at least one key")
                    tracks += RawTrack(part, field, keys, trackRepeat)
                }
                val cues = mutableListOf<RawCue>()
                body["cues"]?.arr?.forEachIndexed { index, cue ->
                    val at = cue.obj?.get("at")
                    val emit = cue.obj?.get("emit")?.str
                    if (at == null || emit == null) fail("$path.cues[$index]", "Needs \"at\" and \"emit\"")
                    else cues += RawCue(at, emit, cue.obj?.get("value")?.num)
                }
                timelines += name to RawTimeline(
                    duration, params, tracks, cues,
                    (body["loop"] as? Json.Bool)?.value ?: false,
                    (body["hold"] as? Json.Bool)?.value ?: false,
                    BlendSpec.from(body["blendIn"]),
                    BlendSpec.from(body["blendOut"]),
                )
            }
            return timelines
        }
    }
}
