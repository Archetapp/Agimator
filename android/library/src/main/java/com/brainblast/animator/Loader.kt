package com.brainblast.animator

/** Structural checks for a parsed document, then the typed document. Matches `web/src/load.ts`. */
internal object DocumentChecker {
    private val identifier = Regex("^[a-z][A-Za-z0-9]*$")
    private val cueName = Regex("^[a-z][A-Za-z0-9]*(\\.[a-z][A-Za-z0-9]*)*$")
    private val topLevel = setOf("\$schema", "agim", "bba", "name", "doc", "fps", "params", "targets", "nodes", "timelines", "sequences", "reduceMotion", "component", "scene3d")
    private val shapeFields = listOf("type", "width", "height", "cornerRadius", "fill")

    /** Returns the document, or null and every problem found. */
    fun check(json: Json): Pair<Document?, List<Issue>> {
        val root = json.obj ?: return null to listOf(Issue("", "A file must be a JSON object"))
        val checker = Checker()
        for (key in root.keys) if (key !in topLevel) checker.fail(key, "Unknown field \"$key\"")
        val formatVersion = root["agim"]?.num ?: root["bba"]?.num
        if (formatVersion != 0.0) checker.fail(if (root["agim"] != null) "agim" else "bba", "This runtime reads format version 0")
        val name = root["name"]?.str
        if (name == null || !identifier.matches(name)) checker.fail("name", "Needs a camelCase name")
        if (root["doc"] != null && root["doc"] !is Json.Str) checker.fail("doc", "Must be text")
        val fps = root["fps"]?.num
        if (fps == null || fps <= 0) checker.fail("fps", "Needs a frame rate above 0")
        checker.params(root["params"])
        val isComponent = root["component"] != null
        val isScene3D = root["scene3d"] != null
        val component = root["component"]?.let { Component.load(it, checker.issues) }
        if ((!isComponent && !isScene3D) || root["targets"] != null) checker.targets(root["targets"], root["nodes"])
        checker.nodes(root["nodes"], root["targets"])
        val timelines = root["timelines"]?.obj?.map ?: emptyMap()
        if (timelines.isEmpty() && !isComponent && !isScene3D) checker.fail("timelines", "Needs at least one timeline")
        for ((timelineName, timeline) in timelines) {
            if (!identifier.matches(timelineName)) checker.fail("timelines.$timelineName", "\"$timelineName\" must be camelCase")
            checker.timeline(timeline, "timelines.$timelineName")
        }
        val scene3d = root["scene3d"]?.let { RawScene3D.load(it, timelines.keys, checker.issues) }
        checker.sequences(root["sequences"], timelines)
        val reduceMotion = checker.reduceMotion(root["reduceMotion"], timelines)
        if (checker.issues.isNotEmpty()) return null to checker.issues

        val document = Document(
            name = name!!,
            doc = root["doc"]?.str,
            fps = fps!!,
            params = root["params"]?.obj?.map?.mapValues { (_, raw) ->
                val param = raw.obj!!
                RawParam(param["default"]!!.num!!, param["min"]?.num, param["max"]?.num)
            } ?: emptyMap(),
            targets = root["targets"]?.obj?.keys ?: emptyList(),
            nodes = root["nodes"]?.obj?.map?.mapValues { (_, raw) -> node(raw.obj!!) } ?: emptyMap(),
            timelines = timelines.mapValues { (_, raw) -> timeline(raw.obj!!) },
            sequences = root["sequences"]?.obj?.map?.mapValues { (_, raw) ->
                val sequence = raw.obj!!
                RawSequence(sequence["random"]!!.arr!!.map { it.str!! }, sequence["seed"]!!)
            } ?: emptyMap(),
            reduceMotion = reduceMotion,
            component = component,
            scene3d = scene3d,
        )
        val issues = checker.issues.toMutableList()
        val scene3dTimelineDefaults = LinkedHashMap<String, MutableMap<String, Double>>()
        document.scene3d?.let { s3d ->
            for (action in s3d.actions.values) {
                if (action.params.isNotEmpty()) {
                    val map = scene3dTimelineDefaults.getOrPut(action.timeline) { LinkedHashMap() }
                    for ((k, v) in action.params) {
                        if (k !in map && v is Json.Num) map[k] = v.value
                    }
                }
            }
            for (tap in s3d.tapRules) {
                val actName = tap.action ?: continue
                val act = s3d.actions[actName] ?: continue
                if (tap.params.isNotEmpty()) {
                    val map = scene3dTimelineDefaults.getOrPut(act.timeline) { LinkedHashMap() }
                    for ((k, v) in tap.params) {
                        if (k !in map && v is Json.Num) map[k] = v.value
                    }
                }
            }
        }
        for (timelineName in document.timelines.keys) {
            issues += Preparer.tryPrepare(document, timelineName, params = scene3dTimelineDefaults[timelineName] ?: emptyMap()).second
        }
        return if (issues.isEmpty()) document to emptyList() else null to issues
    }

    private fun shape(raw: Json.Obj): RawShape = RawShape(
        type = raw["type"]!!.str!!,
        width = raw["width"]!!,
        height = raw["height"]!!,
        cornerRadius = raw["cornerRadius"],
        fill = raw["fill"]!!.arr?.map { it.str!! } ?: listOf(raw["fill"]!!.str!!),
    )

    private fun node(raw: Json.Obj): RawNode = when (raw["type"]?.str) {
        "strokes" -> RawNode.Strokes(raw["x"], raw["y"], raw["width"]!!, raw["height"]!!, raw["fill"]!!.str!!, raw["widthScale"])
        "emitter" -> RawNode.Emitter(
            count = raw["count"]!!,
            seed = raw["seed"]!!,
            start = raw["start"],
            life = raw["life"]!!,
            lets = raw["let"]?.obj?.map?.toList() ?: emptyList(),
            shape = shape(raw["shape"]!!.obj!!),
            props = raw["props"]!!.obj!!.map.toList(),
        )
        else -> RawNode.Shape(shape(raw), raw["x"], raw["y"])
    }

    private fun timeline(raw: Json.Obj): RawTimeline = RawTimeline(
        duration = raw["duration"]!!,
        tracks = raw["tracks"]?.arr?.map { item ->
            val track = item.obj!!
            RawTrack(
                target = track["target"]!!.str!!,
                prop = track["prop"]!!.str!!,
                keys = track["keys"]!!.arr!!.map { key ->
                    val parts = key.arr!!
                    RawKey(parts[0], parts[1], parts.getOrNull(2)?.str)
                },
                colorSpace = track["colorSpace"]?.str,
                hueMode = track["hueMode"]?.str,
            )
        } ?: emptyList(),
        cues = raw["cues"]?.arr?.map { item ->
            val cue = item.obj!!
            RawCue(cue["at"]!!, cue["emit"]!!.str!!, cue["value"])
        } ?: emptyList(),
        params = raw["params"]?.obj?.map?.mapValues { (_, pVal) ->
            val pObj = pVal.obj!!
            RawParam(pObj["default"]!!.num!!, pObj["min"]?.num, pObj["max"]?.num)
        } ?: emptyMap(),
    )

    private class Checker {
        val issues = mutableListOf<Issue>()

        fun fail(path: String, message: String) {
            issues += Issue(path, message)
        }

        private fun scalar(value: Json?) = value != null && value.isScalar

        private fun allowOnly(raw: Json.Obj, allowed: List<String>, path: String) {
            for (key in raw.keys) if (key !in allowed) fail(if (path.isEmpty()) key else "$path.$key", "Unknown field \"$key\"")
        }

        private fun docField(raw: Json.Obj, path: String) {
            if (raw["doc"] != null && raw["doc"] !is Json.Str) fail("$path.doc", "Must be text")
        }

        fun params(raw: Json?, pathPrefix: String = "params") {
            if (raw == null) return
            val params = raw.obj ?: return fail(pathPrefix, "Must be an object")
            for ((name, value) in params.map) {
                val path = "$pathPrefix.$name"
                if (!identifier.matches(name) || name in Expression.reservedNames) fail(path, "\"$name\" can't be a param name")
                val param = value.obj
                if (param == null || param["default"] !is Json.Num) {
                    fail(path, "Needs a numeric \"default\"")
                    continue
                }
                allowOnly(param, listOf("default", "min", "max", "doc"), path)
                docField(param, path)
                for (bound in listOf("min", "max")) if (param[bound] != null && param[bound] !is Json.Num) fail("$path.$bound", "Must be a number")
            }
        }

        fun targets(raw: Json?, nodes: Json?) {
            val hasNodes = (nodes?.obj?.map?.size ?: 0) > 0
            if (raw == null && hasNodes) return
            val targets = raw?.obj
            if (targets == null || (targets.map.isEmpty() && !hasNodes)) return fail("targets", "Needs at least one target or node")
            for ((name, target) in targets.map) {
                val path = "targets.$name"
                if (!identifier.matches(name)) fail(path, "\"$name\" must be camelCase")
                val body = target.obj
                if (body == null) fail(path, "Must be an object")
                else {
                    allowOnly(body, listOf("doc"), path)
                    docField(body, path)
                }
            }
        }

        private fun shape(raw: Json?, path: String, allowFillList: Boolean, extra: List<String>) {
            val shape = raw?.obj ?: return fail(path, "Must be an object")
            allowOnly(shape, shapeFields + extra, path)
            val type = shape["type"]?.str
            if (type != "rect" && type != "ellipse") fail("$path.type", "Must be \"rect\" or \"ellipse\"")
            for (field in listOf("width", "height")) if (!scalar(shape[field])) fail("$path.$field", "Needs a number or expression")
            for (field in listOf("cornerRadius", "x", "y")) {
                if (shape[field] != null && !scalar(shape[field])) fail("$path.$field", "Must be a number or expression")
            }
            val fill = shape["fill"]
            val fillOk = fill is Json.Str || (allowFillList && fill is Json.Arr && fill.items.isNotEmpty() && fill.items.all { it is Json.Str })
            if (!fillOk) fail("$path.fill", if (allowFillList) "Needs a token or a list of tokens" else "Needs a token")
        }

        fun nodes(raw: Json?, targets: Json?) {
            if (raw == null) return
            val nodes = raw.obj ?: return fail("nodes", "Must be an object")
            val targetNames = targets?.obj?.map?.keys ?: emptySet()
            for ((name, value) in nodes.map) {
                val path = "nodes.$name"
                if (!identifier.matches(name)) fail(path, "\"$name\" must be camelCase")
                if (name in targetNames) fail(path, "\"$name\" is already a target")
                val node = value.obj
                if (node == null) {
                    fail(path, "Must be an object")
                    continue
                }
                when (node["type"]?.str) {
                    "strokes" -> strokesNode(node, path)
                    "emitter" -> emitter(node, path)
                    else -> shape(node, path, false, listOf("x", "y", "doc"))
                }
            }
        }

        private fun strokesNode(node: Json.Obj, path: String) {
            allowOnly(node, listOf("type", "x", "y", "width", "height", "fill", "widthScale", "doc"), path)
            for (field in listOf("width", "height")) if (!scalar(node[field])) fail("$path.$field", "Needs a number or expression")
            for (field in listOf("x", "y", "widthScale")) {
                if (node[field] != null && !scalar(node[field])) fail("$path.$field", "Must be a number or expression")
            }
            if (node["fill"] !is Json.Str) fail("$path.fill", "Needs a token")
        }

        private fun emitter(node: Json.Obj, path: String) {
            allowOnly(node, listOf("type", "count", "seed", "start", "life", "let", "shape", "props", "doc"), path)
            for (field in listOf("count", "seed", "life")) if (!scalar(node[field])) fail("$path.$field", "Needs a number or expression")
            if (node["start"] != null && !scalar(node["start"])) fail("$path.start", "Must be a number or expression")
            node["let"]?.let { lets ->
                val body = lets.obj ?: return@let fail("$path.let", "Must be an object")
                for ((letName, value) in body.map) {
                    if (!identifier.matches(letName) || letName in Expression.reservedNames) fail("$path.let.$letName", "\"$letName\" can't be a let name")
                    if (!value.isScalar) fail("$path.let.$letName", "Must be a number or expression")
                }
            }
            shape(node["shape"], "$path.shape", true, emptyList())
            val props = node["props"]?.obj
            if (props == null || props.map.isEmpty()) fail("$path.props", "Needs at least one prop")
            else for ((prop, value) in props.map) if (!value.isScalar) fail("$path.props.$prop", "Must be a number or expression")
        }

        fun timeline(raw: Json, path: String) {
            val timeline = raw.obj ?: return fail(path, "Must be an object")
            allowOnly(timeline, listOf("duration", "tracks", "cues", "params", "doc"), path)
            docField(timeline, path)
            params(timeline["params"], "$path.params")
            if (!scalar(timeline["duration"])) fail("$path.duration", "Needs a duration in frames")
            if (timeline["tracks"] != null && timeline["tracks"] !is Json.Arr) fail("$path.tracks", "Must be a list")
            if (timeline["cues"] != null && timeline["cues"] !is Json.Arr) fail("$path.cues", "Must be a list")
            timeline["tracks"]?.arr?.forEachIndexed { index, track -> track(track, "$path.tracks[$index]") }
            timeline["cues"]?.arr?.forEachIndexed { index, cue -> cue(cue, "$path.cues[$index]") }
        }

        private fun track(raw: Json, path: String) {
            val track = raw.obj ?: return fail(path, "Must be an object")
            allowOnly(track, listOf("target", "prop", "keys", "colorSpace", "hueMode", "doc"), path)
            docField(track, path)
            if (track["colorSpace"] != null && !ColorSpaces.isColorSpace(track["colorSpace"]?.str)) {
                fail("$path.colorSpace", "Must be one of ${ColorSpaces.COLOR_SPACES.joinToString(", ") { "\"$it\"" }}")
            }
            if (track["hueMode"] != null && !ColorSpaces.isHueMode(track["hueMode"]?.str)) fail("$path.hueMode", "Must be \"shorter\" or \"longer\"")
            if (track["target"] !is Json.Str) fail("$path.target", "Needs a target name")
            if (track["prop"] !is Json.Str) fail("$path.prop", "Needs a property name")
            val keys = track["keys"]?.arr
            if (keys == null || keys.isEmpty()) return fail("$path.keys", "Needs at least one key")
            keys.forEachIndexed { index, key ->
                val keyPath = "$path.keys[$index]"
                val parts = key.arr
                if (parts == null || parts.size < 2 || parts.size > 3) return@forEachIndexed fail(keyPath, "A key is [time, value] or [time, value, easing]")
                if (!parts[0].isScalar) fail("$keyPath[0]", "Time must be a number or expression")
                val value = parts[1]
                val valueOk = value.isScalar || (value is Json.Arr && value.items.all { it.isScalar })
                if (!valueOk) fail("$keyPath[1]", "Value must be a number, expression, token or list")
                if (parts.size == 3 && parts[2] !is Json.Str) fail("$keyPath[2]", "Easing must be text")
            }
        }

        private fun cue(raw: Json, path: String) {
            val cue = raw.obj ?: return fail(path, "Must be an object")
            allowOnly(cue, listOf("at", "emit", "value", "doc"), path)
            docField(cue, path)
            if (!scalar(cue["at"])) fail("$path.at", "Needs a frame")
            val emit = cue["emit"]?.str
            if (emit == null || !cueName.matches(emit)) fail("$path.emit", "Needs a name like \"landed\" or \"haptic.tick\"")
            if (cue["value"] != null && !scalar(cue["value"])) fail("$path.value", "Must be a number or expression")
        }

        fun sequences(raw: Json?, timelines: Map<String, Json>) {
            if (raw == null) return
            val sequences = raw.obj ?: return fail("sequences", "Must be an object")
            for ((name, value) in sequences.map) {
                val path = "sequences.$name"
                if (!identifier.matches(name)) fail(path, "\"$name\" must be camelCase")
                val sequence = value.obj
                if (sequence == null) {
                    fail(path, "Must be an object")
                    continue
                }
                allowOnly(sequence, listOf("random", "seed", "doc"), path)
                if (!scalar(sequence["seed"])) fail("$path.seed", "Needs a number or expression")
                val random = sequence["random"]?.arr
                if (random == null || random.isEmpty()) {
                    fail("$path.random", "Needs a list of timeline names")
                    continue
                }
                random.forEachIndexed { index, timeline ->
                    val timelineName = timeline.str
                    if (timelineName == null || timelineName !in timelines) fail("$path.random[$index]", "No timeline named ${timelineName?.let { "\"$it\"" } ?: "that"}")
                }
            }
        }

        fun reduceMotion(raw: Json?, timelines: Map<String, Json>): ReduceMotion {
            if (raw == null) return ReduceMotion.SkipToEnd
            if (raw.str == "skip") return ReduceMotion.Skip
            if (raw.str == "skipToEnd") return ReduceMotion.SkipToEnd
            val timeline = raw.obj?.get("timeline")?.str
            if (timeline != null) {
                if (timeline !in timelines) fail("reduceMotion.timeline", "No timeline named \"$timeline\"")
                return ReduceMotion.PlayTimeline(timeline)
            }
            fail("reduceMotion", "Must be \"skip\", \"skipToEnd\" or { \"timeline\": name }")
            return ReduceMotion.SkipToEnd
        }
    }
}
