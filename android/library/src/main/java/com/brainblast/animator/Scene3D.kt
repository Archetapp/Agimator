package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

// MARK: - Raw Scene3D structures (spec/scene3d.md)

data class Vec3(val x: Double, val y: Double, val z: Double)

data class RawVec3(val x: Json, val y: Json, val z: Json)

data class Vec2(val x: Double, val y: Double)

data class RawVec2(val x: Json, val y: Json)

enum class Scene3DNodeType(val wire: String) {
    Group("group"),
    Box("box"),
    RoundedBoard("roundedBoard"),
    Plane("plane"),
    Cylinder("cylinder"),
    Sphere("sphere"),
    Torus("torus"),
    Lathe("lathe"),
    Extrude("extrude"),
    Tube("tube"),
    Sparkle("sparkle"),
    Mesh("mesh"),
    PeelingSheet("peelingSheet");

    companion object {
        fun fromWire(value: String?): Scene3DNodeType? = entries.firstOrNull { it.wire == value }
    }
}

enum class Scene3DChannel(val wire: String) {
    TranslateX("translateX"), TranslateY("translateY"), TranslateZ("translateZ"),
    RotateX("rotateX"), RotateY("rotateY"), RotateZ("rotateZ"),
    ScaleX("scaleX"), ScaleY("scaleY"), ScaleZ("scaleZ"),
    Peel("peel"), Arch("arch"), Curl("curl"), CornerCurl("cornerCurl");

    companion object {
        fun fromWire(value: String?): Scene3DChannel? = entries.firstOrNull { it.wire == value }
    }
}

data class RawScene3DCamera(
    val fov: Json?,
    val near: Json?,
    val far: Json?,
    val position: RawVec3?,
    val lookAt: RawVec3?,
)

data class RawScene3DLight(
    val type: String,
    val intensity: Json?,
    val color: String?,
    val rotation: RawVec3?,
)

data class RawScene3DMaterial(
    val color: String?,
    val texture: String?,
    val roughness: Json?,
    val metalness: Json?,
    val emissive: String? = null,
    val emissiveIntensity: Json? = null,
    val opacity: Json? = null,
    val clearcoat: Json? = null,
    val iridescence: Json? = null,
    val transmission: Json? = null,
    val ior: Json? = null,
    val thickness: Json? = null,
    val dispersion: Json? = null,
    val attenuationColor: String? = null,
    val attenuationDistance: Json? = null,
    val wrap: String,
    val doubleSided: Boolean,
)

data class RawScene3DNode(
    val name: String,
    val type: Scene3DNodeType,
    val position: RawVec3?,
    val rotation: RawVec3?,
    val scale: RawVec3?,
    val visible: Boolean?,
    val blendTrack: String?,
    val liftTrack: String?,
    val width: Json?,
    val height: Json?,
    val depth: Json?,
    val radius: Json?,
    val tubeRadius: Json? = null,
    val spineRadius: Json?,
    val outerRadius: Json?,
    val chamferRadius: Json?,
    val segments: Json? = null,
    val tubeSegments: Json? = null,
    val flatShading: Boolean? = null,
    val profile: List<RawVec2>? = null,
    val points: List<RawVec2>? = null,
    val holes: List<List<RawVec2>>? = null,
    val d: String? = null,
    val bevelSegments: Json? = null,
    val curveSegments: Json? = null,
    val center: Boolean? = null,
    val flipY: Boolean? = null,
    val path: List<RawVec3>? = null,
    val closed: Boolean? = null,
    val size: Json? = null,
    val phase: Json? = null,
    val speed: Json? = null,
    val vertices: List<RawVec3>? = null,
    val faces: List<List<Int>>? = null,
    val cols: Json?,
    val rows: Json?,
    val maxAngle: Json?,
    val curlBoost: Json?,
    val peel: Json? = null,
    val arch: Json? = null,
    val curl: Json? = null,
    val cornerCurl: Json? = null,
    val materials: List<String>,
    val children: List<RawScene3DNode>,
)

data class RawScene3DState(
    val nodes: Map<String, Map<Scene3DChannel, Json>>,
    val nodeVisible: Map<String, Boolean> = emptyMap(),
    val cameraPosition: RawVec3?,
    val cameraLookAt: RawVec3?,
    val cameraFov: Json?,
)

data class RawScene3DTransition(
    val from: String,
    val to: String,
    val timeline: String,
    val target: String?,
)

sealed class RawScene3DConstraint {
    data class Clamp(val node: String, val prop: Scene3DChannel, val min: Json?, val max: Json?) : RawScene3DConstraint()
    data class FollowMin(
        val node: String, val prop: Scene3DChannel,
        val sourceNode: String, val sourceProp: Scene3DChannel,
        val offset: Json?, val max: Json?,
    ) : RawScene3DConstraint()
    data class Visibility(
        val node: String, val sourceNode: String, val sourceProp: Scene3DChannel,
        val absGreaterThan: Json?, val absLessThan: Json?,
    ) : RawScene3DConstraint()
    data class Drive(
        val node: String, val prop: Scene3DChannel,
        val sourceNode: String, val sourceProp: Scene3DChannel,
        val inputAbsMax: Json, val from: Json, val to: Json,
    ) : RawScene3DConstraint()
    data class DriveCamera(
        val sourceNode: String, val sourceProp: Scene3DChannel,
        val inputAbsMax: Json, val fromPosition: RawVec3, val toPosition: RawVec3,
    ) : RawScene3DConstraint()
}

data class RawScene3DAction(
    val name: String,
    val timeline: String,
    val sheetNode: String?,
    val target: String,
    val progressProp: String,
    val forward: Boolean,
    val rockNode: String?,
    val rockXProp: String?,
    val rockYProp: String?,
    val requireState: String?,
)

data class RawScene3DIdle(
    val timeline: String,
    val speed: Json? = null,
    val whenState: List<String>? = null,
)

data class Scene3DIdle(
    val timeline: String,
    val speed: Double = 1.0,
    val whenState: List<String>? = null,
)

data class RawScene3DOrbit(
    val target: String,
    val yawSensitivity: Json?,
    val pitchSensitivity: Json?,
    val minPitch: Json?,
    val maxPitch: Json?,
    val maxOrbitPitch: Json?,
)

data class RawScene3DTapRule(
    val whenState: List<String>?,
    val minX: Double?,
    val maxX: Double?,
    val transitionTo: String?,
    val action: String?,
    val emit: String?,
)

data class RawScene3DFlight(
    val timeline: String,
    val target: String,
    val progressProp: String,
    val baseStageSize: Double,
    val stageWidthScale: Double,
    val stageHeightScale: Double,
    val openDelayMs: Double,
)

data class RawScene3DShadow(
    val enabled: Boolean,
    val opacity: Json?,
    val radius: Json?,
    val offsetY: Json?,
    val liftScale: Json?,
)

data class Scene3DShadow(
    val enabled: Boolean,
    val opacity: Double,
    val radius: Double,
    val offsetY: Double,
    val liftScale: Double,
)

data class RawScene3D(
    val lets: List<Pair<String, Json>>,
    val environment: String = "studio",
    val backdrop: String? = null,
    val camera: RawScene3DCamera?,
    val lights: List<RawScene3DLight>,
    val materials: Map<String, RawScene3DMaterial>,
    val nodes: List<RawScene3DNode>,
    val initialState: String?,
    val states: Map<String, RawScene3DState>,
    val transitions: List<RawScene3DTransition>,
    val constraints: List<RawScene3DConstraint>,
    val actions: Map<String, RawScene3DAction>,
    val idle: RawScene3DIdle? = null,
    val orbit: RawScene3DOrbit?,
    val tapRules: List<RawScene3DTapRule>,
    val flight: RawScene3DFlight?,
    val shadow: RawScene3DShadow? = null,
) {
    companion object {
        private val identifier = Regex("^[a-z][A-Za-z0-9]*$")
        private val allowedTop = setOf(
            "doc", "let", "environment", "backdrop", "camera", "lights", "materials", "nodes",
            "initialState", "states", "transitions", "constraints", "actions", "idle", "interaction", "flight", "shadow",
        )
        private val allowedEnvironments = setOf("studio", "warmJewelry", "dramaticDark", "softPastel")

        internal fun load(json: Json, timelines: Set<String>, issues: MutableList<Issue>): RawScene3D? {
            val root = json.obj ?: run {
                issues += Issue("scene3d", "Must be an object")
                return null
            }
            for (k in root.keys) if (k !in allowedTop) issues += Issue("scene3d.$k", "Unknown field \"$k\"")
            val environment = root["environment"]?.str ?: "studio"
            if (environment !in allowedEnvironments) {
                issues += Issue("scene3d.environment", "Unknown environment \"$environment\"")
            }

            val lets = mutableListOf<Pair<String, Json>>()
            root["let"]?.let { rawLet ->
                val obj = rawLet.obj
                if (obj == null) issues += Issue("scene3d.let", "Must be an object")
                else for ((k, v) in obj.map) {
                    if (!identifier.matches(k) || k in Expression.reservedNames) {
                        issues += Issue("scene3d.let.$k", "\"$k\" can't be a let name")
                    }
                    if (v.isScalar) lets += k to v
                    else issues += Issue("scene3d.let.$k", "Must be a number or expression")
                }
            }

            val camera = root["camera"]?.let { rawCam ->
                val obj = rawCam.obj
                if (obj == null) { issues += Issue("scene3d.camera", "Must be an object"); null }
                else RawScene3DCamera(
                    fov = obj["fov"],
                    near = obj["near"],
                    far = obj["far"],
                    position = parseVec3(obj["position"], "scene3d.camera.position", issues),
                    lookAt = parseVec3(obj["lookAt"], "scene3d.camera.lookAt", issues),
                )
            }

            val lights = mutableListOf<RawScene3DLight>()
            root["lights"]?.let { rawLights ->
                val arr = rawLights.arr
                if (arr == null) issues += Issue("scene3d.lights", "Must be a list")
                else arr.forEachIndexed { i, item ->
                    val p = "scene3d.lights[$i]"
                    val obj = item.obj
                    if (obj == null) { issues += Issue(p, "Must be an object"); return@forEachIndexed }
                    val t = obj["type"]?.str ?: ""
                    if (t != "directional" && t != "ambient") issues += Issue("$p.type", "Must be \"directional\" or \"ambient\"")
                    lights += RawScene3DLight(
                        type = t,
                        intensity = obj["intensity"],
                        color = obj["color"]?.str,
                        rotation = parseVec3(obj["rotation"], "$p.rotation", issues),
                    )
                }
            }

            val materials = LinkedHashMap<String, RawScene3DMaterial>()
            root["materials"]?.let { rawMats ->
                val obj = rawMats.obj
                if (obj == null) issues += Issue("scene3d.materials", "Must be an object")
                else for ((mName, mVal) in obj.map) {
                    val p = "scene3d.materials.$mName"
                    if (!identifier.matches(mName)) issues += Issue(p, "\"$mName\" must be camelCase")
                    val mObj = mVal.obj
                    if (mObj == null) { issues += Issue(p, "Must be an object"); continue }
                    val wrap = mObj["wrap"]?.str ?: "clamp"
                    if (wrap != "clamp" && wrap != "repeat") issues += Issue("$p.wrap", "Must be \"clamp\" or \"repeat\"")
                    materials[mName] = RawScene3DMaterial(
                        color = mObj["color"]?.str,
                        texture = mObj["texture"]?.str,
                        roughness = mObj["roughness"],
                        metalness = mObj["metalness"],
                        emissive = mObj["emissive"]?.str,
                        emissiveIntensity = mObj["emissiveIntensity"],
                        opacity = mObj["opacity"],
                        clearcoat = mObj["clearcoat"],
                        iridescence = mObj["iridescence"],
                        transmission = mObj["transmission"],
                        ior = mObj["ior"],
                        thickness = mObj["thickness"],
                        dispersion = mObj["dispersion"],
                        attenuationColor = mObj["attenuationColor"]?.str,
                        attenuationDistance = mObj["attenuationDistance"],
                        wrap = wrap,
                        doubleSided = (mObj["doubleSided"] as? Json.Bool)?.value ?: false,
                    )
                }
            }

            val nodeNames = mutableSetOf<String>()
            fun parseNodes(value: Json?, path: String): List<RawScene3DNode> {
                val arr = value?.arr ?: run {
                    issues += Issue(path, "Must be a list of nodes")
                    return emptyList()
                }
                val out = mutableListOf<RawScene3DNode>()
                arr.forEachIndexed { i, item ->
                    val p = "$path[$i]"
                    val obj = item.obj ?: run { issues += Issue(p, "Must be an object"); return@forEachIndexed }
                    val name = obj["name"]?.str ?: ""
                    if (!identifier.matches(name)) issues += Issue("$p.name", "Needs a camelCase name")
                    else if (!nodeNames.add(name)) issues += Issue("$p.name", "Duplicate node name \"$name\"")
                    val nType = Scene3DNodeType.fromWire(obj["type"]?.str)
                    if (nType == null) { issues += Issue("$p.type", "Unknown 3D node type"); return@forEachIndexed }
                    val mats = mutableListOf<String>()
                    obj["materials"]?.let { rm ->
                        val ma = rm.arr
                        if (ma == null) issues += Issue("$p.materials", "Must be a list")
                        else for (m in ma) {
                            val mn = m.str
                            if (mn != null && mn in materials) mats += mn
                            else issues += Issue("$p.materials", "No material named $mn")
                        }
                    }
                    fun parseVec2List(rawVal: Json?): List<RawVec2>? {
                        val arr = rawVal?.arr ?: return null
                        return arr.mapNotNull { entry ->
                            val pair = entry.arr
                            if (pair != null && pair.size == 2) RawVec2(pair[0], pair[1]) else null
                        }
                    }
                    fun parseVec3List(rawVal: Json?): List<RawVec3>? {
                        val arr = rawVal?.arr ?: return null
                        return arr.mapNotNull { entry ->
                            val triple = entry.arr
                            if (triple != null && triple.size == 3) RawVec3(triple[0], triple[1], triple[2]) else null
                        }
                    }
                    fun parseFaces(rawVal: Json?): List<List<Int>>? {
                        val arr = rawVal?.arr ?: return null
                        return arr.mapNotNull { f ->
                            val fa = f.arr ?: return@mapNotNull null
                            val idxs = fa.mapNotNull { (it as? Json.Num)?.value?.toInt() }
                            if (idxs.size >= 3) idxs else null
                        }
                    }
                    fun parseHoles(rawVal: Json?): List<List<RawVec2>>? {
                        val arr = rawVal?.arr ?: return null
                        return arr.mapNotNull { h -> parseVec2List(h)?.takeIf { it.size >= 3 } }
                    }
                    val children = if (obj["children"] != null) parseNodes(obj["children"], "$p.children") else emptyList()
                    out += RawScene3DNode(
                        name = name,
                        type = nType,
                        position = parseVec3(obj["position"], "$p.position", issues),
                        rotation = parseVec3(obj["rotation"], "$p.rotation", issues),
                        scale = parseVec3(obj["scale"], "$p.scale", issues),
                        visible = (obj["visible"] as? Json.Bool)?.value,
                        blendTrack = obj["blendTrack"]?.str,
                        liftTrack = obj["liftTrack"]?.str,
                        width = obj["width"],
                        height = obj["height"],
                        depth = obj["depth"],
                        radius = obj["radius"],
                        tubeRadius = obj["tubeRadius"],
                        spineRadius = obj["spineRadius"],
                        outerRadius = obj["outerRadius"],
                        chamferRadius = obj["chamferRadius"],
                        segments = obj["segments"],
                        tubeSegments = obj["tubeSegments"],
                        flatShading = (obj["flatShading"] as? Json.Bool)?.value,
                        profile = parseVec2List(obj["profile"]),
                        points = parseVec2List(obj["points"]),
                        holes = parseHoles(obj["holes"]),
                        d = obj["d"]?.str,
                        bevelSegments = obj["bevelSegments"],
                        curveSegments = obj["curveSegments"],
                        center = (obj["center"] as? Json.Bool)?.value,
                        flipY = (obj["flipY"] as? Json.Bool)?.value,
                        path = parseVec3List(obj["path"]),
                        closed = (obj["closed"] as? Json.Bool)?.value,
                        size = obj["size"],
                        phase = obj["phase"],
                        speed = obj["speed"],
                        vertices = parseVec3List(obj["vertices"]),
                        faces = parseFaces(obj["faces"]),
                        cols = obj["cols"],
                        rows = obj["rows"],
                        maxAngle = obj["maxAngle"],
                        curlBoost = obj["curlBoost"],
                        peel = obj["peel"],
                        arch = obj["arch"],
                        curl = obj["curl"],
                        cornerCurl = obj["cornerCurl"],
                        materials = mats,
                        children = children,
                    )
                }
                return out
            }

            val nodes = parseNodes(root["nodes"], "scene3d.nodes")
            if (nodes.isEmpty()) issues += Issue("scene3d.nodes", "Needs at least one 3D node")

            val states = LinkedHashMap<String, RawScene3DState>()
            root["states"]?.obj?.map?.forEach { (sName, sVal) ->
                val p = "scene3d.states.$sName"
                if (!identifier.matches(sName)) issues += Issue(p, "\"$sName\" must be camelCase")
                val sObj = sVal.obj ?: return@forEach
                val nodePoses = LinkedHashMap<String, Map<Scene3DChannel, Json>>()
                val nodeVisible = LinkedHashMap<String, Boolean>()
                sObj["nodes"]?.obj?.map?.forEach { (nName, nVal) ->
                    if (nName !in nodeNames) issues += Issue("$p.nodes.$nName", "No node named \"$nName\"")
                    val chMap = LinkedHashMap<Scene3DChannel, Json>()
                    nVal.obj?.map?.forEach { (chStr, chVal) ->
                        if (chStr == "visible") {
                            val bv = (chVal as? Json.Bool)?.value
                            if (bv != null) nodeVisible[nName] = bv
                            else issues += Issue("$p.nodes.$nName.visible", "Must be a boolean")
                            return@forEach
                        }
                        val ch = Scene3DChannel.fromWire(chStr)
                        if (ch == null) issues += Issue("$p.nodes.$nName.$chStr", "Unknown channel \"$chStr\"")
                        else if (chVal.isScalar) chMap[ch] = chVal
                        else issues += Issue("$p.nodes.$nName.$chStr", "Must be a number or expression")
                    }
                    nodePoses[nName] = chMap
                }
                val camObj = sObj["camera"]?.obj
                states[sName] = RawScene3DState(
                    nodes = nodePoses,
                    nodeVisible = nodeVisible,
                    cameraPosition = parseVec3(camObj?.get("position"), "$p.camera.position", issues),
                    cameraLookAt = parseVec3(camObj?.get("lookAt"), "$p.camera.lookAt", issues),
                    cameraFov = camObj?.get("fov"),
                )
            }

            val initialState = root["initialState"]?.str
            if (initialState != null && states.isNotEmpty() && initialState !in states) {
                issues += Issue("scene3d.initialState", "Unknown initial state \"$initialState\"")
            }

            val transitions = mutableListOf<RawScene3DTransition>()
            root["transitions"]?.arr?.forEachIndexed { i, item ->
                val p = "scene3d.transitions[$i]"
                val obj = item.obj ?: return@forEachIndexed
                val from = obj["from"]?.str ?: return@forEachIndexed
                val to = obj["to"]?.str ?: return@forEachIndexed
                val tl = obj["timeline"]?.str ?: return@forEachIndexed
                if (tl !in timelines) issues += Issue("$p.timeline", "No timeline named \"$tl\"")
                transitions += RawScene3DTransition(from, to, tl, obj["target"]?.str)
            }

            val constraints = mutableListOf<RawScene3DConstraint>()
            root["constraints"]?.arr?.forEachIndexed { i, item ->
                val p = "scene3d.constraints[$i]"
                val obj = item.obj ?: return@forEachIndexed
                when (val cType = obj["type"]?.str) {
                    "clamp" -> {
                        val node = obj["node"]?.str ?: return@forEachIndexed
                        val prop = Scene3DChannel.fromWire(obj["prop"]?.str) ?: return@forEachIndexed
                        constraints += RawScene3DConstraint.Clamp(node, prop, obj["min"], obj["max"])
                    }
                    "followMin" -> {
                        val node = obj["node"]?.str ?: return@forEachIndexed
                        val prop = Scene3DChannel.fromWire(obj["prop"]?.str) ?: return@forEachIndexed
                        val src = obj["sourceNode"]?.str ?: return@forEachIndexed
                        val srcProp = Scene3DChannel.fromWire(obj["sourceProp"]?.str) ?: return@forEachIndexed
                        constraints += RawScene3DConstraint.FollowMin(node, prop, src, srcProp, obj["offset"], obj["max"])
                    }
                    "visibility" -> {
                        val node = obj["node"]?.str ?: return@forEachIndexed
                        val src = obj["sourceNode"]?.str ?: return@forEachIndexed
                        val srcProp = Scene3DChannel.fromWire(obj["sourceProp"]?.str) ?: return@forEachIndexed
                        constraints += RawScene3DConstraint.Visibility(node, src, srcProp, obj["absGreaterThan"], obj["absLessThan"])
                    }
                    "drive" -> {
                        val node = obj["node"]?.str ?: return@forEachIndexed
                        val prop = Scene3DChannel.fromWire(obj["prop"]?.str) ?: return@forEachIndexed
                        val src = obj["sourceNode"]?.str ?: return@forEachIndexed
                        val srcProp = Scene3DChannel.fromWire(obj["sourceProp"]?.str) ?: return@forEachIndexed
                        val inMax = obj["inputAbsMax"] ?: return@forEachIndexed
                        val from = obj["from"] ?: return@forEachIndexed
                        val to = obj["to"] ?: return@forEachIndexed
                        constraints += RawScene3DConstraint.Drive(node, prop, src, srcProp, inMax, from, to)
                    }
                    "driveCamera" -> {
                        val src = obj["sourceNode"]?.str ?: return@forEachIndexed
                        val srcProp = Scene3DChannel.fromWire(obj["sourceProp"]?.str) ?: return@forEachIndexed
                        val inMax = obj["inputAbsMax"] ?: return@forEachIndexed
                        val fromPos = parseVec3(obj["fromPosition"], "$p.fromPosition", issues) ?: return@forEachIndexed
                        val toPos = parseVec3(obj["toPosition"], "$p.toPosition", issues) ?: return@forEachIndexed
                        constraints += RawScene3DConstraint.DriveCamera(src, srcProp, inMax, fromPos, toPos)
                    }
                    else -> issues += Issue("$p.type", "Unknown constraint type \"$cType\"")
                }
            }

            val actions = LinkedHashMap<String, RawScene3DAction>()
            root["actions"]?.obj?.map?.forEach { (aName, aVal) ->
                val p = "scene3d.actions.$aName"
                val obj = aVal.obj ?: return@forEach
                val tl = obj["timeline"]?.str ?: return@forEach
                val sheet = obj["sheetNode"]?.str
                if (tl !in timelines) issues += Issue("$p.timeline", "No timeline named \"$tl\"")
                if (sheet != null && sheet !in nodeNames) issues += Issue("$p.sheetNode", "No node named \"$sheet\"")
                actions[aName] = RawScene3DAction(
                    name = aName,
                    timeline = tl,
                    sheetNode = sheet,
                    target = obj["target"]?.str ?: "pageTurn",
                    progressProp = obj["progressProp"]?.str ?: "x-progress",
                    forward = (obj["forward"] as? Json.Bool)?.value ?: true,
                    rockNode = obj["rockNode"]?.str,
                    rockXProp = obj["rockXProp"]?.str,
                    rockYProp = obj["rockYProp"]?.str,
                    requireState = obj["requireState"]?.str,
                )
            }

            val idle = root["idle"]?.obj?.let { idObj ->
                val tl = idObj["timeline"]?.str ?: return@let null
                if (tl !in timelines) issues += Issue("scene3d.idle.timeline", "No timeline named \"$tl\"")
                RawScene3DIdle(
                    timeline = tl,
                    speed = idObj["speed"],
                    whenState = idObj["whenState"]?.arr?.mapNotNull { it.str },
                )
            }

            var orbit: RawScene3DOrbit? = null
            val tapRules = mutableListOf<RawScene3DTapRule>()
            root["interaction"]?.obj?.let { inter ->
                inter["orbit"]?.obj?.let { o ->
                    val target = o["target"]?.str ?: return@let
                    orbit = RawScene3DOrbit(
                        target = target,
                        yawSensitivity = o["yawSensitivity"],
                        pitchSensitivity = o["pitchSensitivity"],
                        minPitch = o["minPitch"],
                        maxPitch = o["maxPitch"],
                        maxOrbitPitch = o["maxOrbitPitch"],
                    )
                }
                inter["tap"]?.arr?.forEach { item ->
                    val o = item.obj ?: return@forEach
                    tapRules += RawScene3DTapRule(
                        whenState = o["whenState"]?.arr?.mapNotNull { it.str },
                        minX = o["minX"]?.num,
                        maxX = o["maxX"]?.num,
                        transitionTo = o["transitionTo"]?.str,
                        action = o["action"]?.str,
                        emit = o["emit"]?.str,
                    )
                }
            }

            val flight = root["flight"]?.obj?.let { fl ->
                val tl = fl["timeline"]?.str ?: return@let null
                if (tl !in timelines) issues += Issue("scene3d.flight.timeline", "No timeline named \"$tl\"")
                RawScene3DFlight(
                    timeline = tl,
                    target = fl["target"]?.str ?: "transition",
                    progressProp = fl["progressProp"]?.str ?: "x-flight",
                    baseStageSize = fl["baseStageSize"]?.num ?: 224.0,
                    stageWidthScale = fl["stageWidthScale"]?.num ?: 2.15,
                    stageHeightScale = fl["stageHeightScale"]?.num ?: 1.68,
                    openDelayMs = fl["openDelayMs"]?.num ?: 45.0,
                )
            }

            val shadow = root["shadow"]?.obj?.let { sh ->
                RawScene3DShadow(
                    enabled = (sh["enabled"] as? Json.Bool)?.value ?: true,
                    opacity = sh["opacity"],
                    radius = sh["radius"],
                    offsetY = sh["offsetY"],
                    liftScale = sh["liftScale"],
                )
            }

            return RawScene3D(
                lets = lets,
                environment = environment,
                backdrop = root["backdrop"]?.str,
                camera = camera,
                lights = lights,
                materials = materials,
                nodes = nodes,
                initialState = initialState,
                states = states,
                transitions = transitions,
                constraints = constraints,
                actions = actions,
                idle = idle,
                orbit = orbit,
                tapRules = tapRules,
                flight = flight,
                shadow = shadow,
            )
        }

        private fun parseVec3(raw: Json?, path: String, issues: MutableList<Issue>): RawVec3? {
            if (raw == null) return null
            val arr = raw.arr
            if (arr == null || arr.size != 3 || !arr.all { it.isScalar }) {
                issues += Issue(path, "Must be a 3-element vector")
                return null
            }
            return RawVec3(arr[0], arr[1], arr[2])
        }
    }
}

// MARK: - Resolved Scene3D structures

data class Scene3DCamera(val fov: Double, val near: Double, val far: Double, val position: Vec3, val lookAt: Vec3)

data class Scene3DLight(val type: String, val intensity: Double, val color: List<Double>, val colorSlot: String?, val rotation: Vec3)

data class Scene3DMaterial(
    val name: String,
    val color: List<Double>,
    val colorSlot: String?,
    val textureSlot: String?,
    val componentTexture: String?,
    val proceduralTexture: String?,
    val roughness: Double,
    val metalness: Double,
    val emissive: List<Double> = listOf(0.0, 0.0, 0.0, 1.0),
    val emissiveIntensity: Double = 0.0,
    val opacity: Double = 1.0,
    val clearcoat: Double = 0.0,
    val iridescence: Double = 0.0,
    val transmission: Double = 0.0,
    val ior: Double = 1.5,
    val thickness: Double = 0.5,
    val dispersion: Double = 0.0,
    val attenuationColor: List<Double> = listOf(1.0, 1.0, 1.0, 1.0),
    val attenuationDistance: Double = 2.5,
    val wrap: String,
    val doubleSided: Boolean,
)

data class Scene3DNodeTransform(
    var translateX: Double = 0.0,
    var translateY: Double = 0.0,
    var translateZ: Double = 0.0,
    var rotateX: Double = 0.0,
    var rotateY: Double = 0.0,
    var rotateZ: Double = 0.0,
    var scaleX: Double = 1.0,
    var scaleY: Double = 1.0,
    var scaleZ: Double = 1.0,
    var peel: Double = 0.0,
    var arch: Double = 0.0,
    var curl: Double = 0.0,
    var cornerCurl: Double = 0.0,
    var peelForward: Boolean = true,
    var visible: Boolean = true,
) {
    operator fun get(ch: Scene3DChannel): Double = when (ch) {
        Scene3DChannel.TranslateX -> translateX
        Scene3DChannel.TranslateY -> translateY
        Scene3DChannel.TranslateZ -> translateZ
        Scene3DChannel.RotateX -> rotateX
        Scene3DChannel.RotateY -> rotateY
        Scene3DChannel.RotateZ -> rotateZ
        Scene3DChannel.ScaleX -> scaleX
        Scene3DChannel.ScaleY -> scaleY
        Scene3DChannel.ScaleZ -> scaleZ
        Scene3DChannel.Peel -> peel
        Scene3DChannel.Arch -> arch
        Scene3DChannel.Curl -> curl
        Scene3DChannel.CornerCurl -> cornerCurl
    }

    operator fun set(ch: Scene3DChannel, value: Double) {
        when (ch) {
            Scene3DChannel.TranslateX -> translateX = value
            Scene3DChannel.TranslateY -> translateY = value
            Scene3DChannel.TranslateZ -> translateZ = value
            Scene3DChannel.RotateX -> rotateX = value
            Scene3DChannel.RotateY -> rotateY = value
            Scene3DChannel.RotateZ -> rotateZ = value
            Scene3DChannel.ScaleX -> scaleX = value
            Scene3DChannel.ScaleY -> scaleY = value
            Scene3DChannel.ScaleZ -> scaleZ = value
            Scene3DChannel.Peel -> peel = value
            Scene3DChannel.Arch -> arch = value
            Scene3DChannel.Curl -> curl = value
            Scene3DChannel.CornerCurl -> cornerCurl = value
        }
    }
}

data class Scene3DExtrudeShape(
    val outer: List<Vec2>,
    val holes: List<List<Vec2>> = emptyList(),
)

data class Scene3DNode(
    val name: String,
    val type: Scene3DNodeType,
    val base: Scene3DNodeTransform,
    val blendTrack: String,
    val liftTrack: String?,
    val width: Double,
    val height: Double,
    val depth: Double,
    val radius: Double,
    val tubeRadius: Double = 0.12,
    val spineRadius: Double,
    val outerRadius: Double,
    val chamferRadius: Double,
    val segments: Int = 64,
    val tubeSegments: Int = 28,
    val flatShading: Boolean = false,
    val profile: List<Vec2> = emptyList(),
    val points: List<Vec2> = emptyList(),
    val holes: List<List<Vec2>> = emptyList(),
    val shapes: List<Scene3DExtrudeShape> = emptyList(),
    val bevelSegments: Int = 6,
    val curveSegments: Int = 12,
    val center: Boolean = false,
    val flipY: Boolean = false,
    val path: List<Vec3> = emptyList(),
    val closed: Boolean = false,
    val size: Double = 0.24,
    val phase: Double = 0.0,
    val speed: Double = 1.4,
    val vertices: List<Vec3> = emptyList(),
    val faces: List<List<Int>> = emptyList(),
    val cols: Int,
    val rows: Int,
    val maxAngle: Double,
    val curlBoost: Double,
    val materials: List<String>,
    val children: List<Scene3DNode>,
)

data class Scene3DStatePose(
    val nodes: Map<String, Scene3DNodeTransform>,
    val cameraPosition: Vec3,
    val cameraLookAt: Vec3,
    val cameraFov: Double,
)

sealed class Scene3DConstraint {
    data class Clamp(val node: String, val prop: Scene3DChannel, val min: Double?, val max: Double?) : Scene3DConstraint()
    data class FollowMin(val node: String, val prop: Scene3DChannel, val sourceNode: String, val sourceProp: Scene3DChannel, val offset: Double, val max: Double?) : Scene3DConstraint()
    data class Visibility(val node: String, val sourceNode: String, val sourceProp: Scene3DChannel, val absGreaterThan: Double?, val absLessThan: Double?) : Scene3DConstraint()
    data class Drive(val node: String, val prop: Scene3DChannel, val sourceNode: String, val sourceProp: Scene3DChannel, val inputAbsMax: Double, val from: Double, val to: Double) : Scene3DConstraint()
    data class DriveCamera(val sourceNode: String, val sourceProp: Scene3DChannel, val inputAbsMax: Double, val fromPosition: Vec3, val toPosition: Vec3) : Scene3DConstraint()
}

data class Scene3DOrbitConfig(
    val target: String,
    val yawSensitivity: Double,
    val pitchSensitivity: Double,
    val minPitch: Double,
    val maxPitch: Double,
    val maxOrbitPitch: Double,
)

data class Scene3DPeelState(
    val sheetNode: String,
    val active: Boolean,
    val progress: Double,
    val forward: Boolean,
)

data class Scene3DEvaluatedPose(
    val nodes: MutableMap<String, Scene3DNodeTransform>,
    var cameraPosition: Vec3,
    var cameraLookAt: Vec3,
    var cameraFov: Double,
    var peel: Scene3DPeelState? = null,
)

data class PeelingSheetMeshData(
    val cols: Int,
    val rows: Int,
    val positions: DoubleArray,
    val normals: DoubleArray,
    val uvs: DoubleArray,
    val frontIndices: IntArray,
    val backIndices: IntArray,
)

data class Scene3D(
    val scope: Map<String, Double>,
    val environment: String = "studio",
    val backdropSlot: String? = null,
    val backdropComponent: String? = null,
    val backdropProcedural: String? = null,
    val camera: Scene3DCamera,
    val lights: List<Scene3DLight>,
    val materials: Map<String, Scene3DMaterial>,
    val nodes: List<Scene3DNode>,
    val nodeMap: Map<String, Scene3DNode>,
    val initialState: String,
    val states: Map<String, Scene3DStatePose>,
    val transitions: List<RawScene3DTransition>,
    val constraints: List<Scene3DConstraint>,
    val actions: Map<String, RawScene3DAction>,
    val idle: Scene3DIdle? = null,
    val orbit: Scene3DOrbitConfig?,
    val tapRules: List<RawScene3DTapRule>,
    val flight: RawScene3DFlight?,
    val shadow: Scene3DShadow? = null,
)

// MARK: - Evaluator (matches web/src/scene3d.ts)

object Scene3DEvaluator {
    fun prepare(
        document: Document,
        params: Map<String, Double> = emptyMap(),
        resolveColor: ColorResolver? = null,
        colorSlots: Map<String, List<Double>> = emptyMap(),
    ): Scene3D {
        val raw = document.scene3d ?: throw PrepareException(listOf(Issue("scene3d", "Document has no scene3d")))
        val scope = LinkedHashMap<String, Double>()
        scope["unit"] = 1.0
        for ((k, p) in document.params) scope[k] = p.default
        for ((k, v) in params) scope[k] = v
        for ((k, expr) in raw.lets) scope[k] = evalScalar(expr, scope, 0.0)

        val camera = Scene3DCamera(
            fov = evalScalar(raw.camera?.fov, scope, 32.0),
            near = evalScalar(raw.camera?.near, scope, 0.1),
            far = evalScalar(raw.camera?.far, scope, 50.0),
            position = evalVec3(raw.camera?.position, scope, Vec3(0.0, 0.0, 5.0)),
            lookAt = evalVec3(raw.camera?.lookAt, scope, Vec3(0.0, 0.0, 0.0)),
        )

        val lights = raw.lights.map { l ->
            val (rgba, slot) = resolveColorSpec(l.color, resolveColor, colorSlots)
            Scene3DLight(
                type = l.type,
                intensity = evalScalar(l.intensity, scope, if (l.type == "ambient") 400.0 else 1000.0),
                color = rgba,
                colorSlot = slot,
                rotation = evalVec3(l.rotation, scope, Vec3(0.0, 0.0, 0.0)),
            )
        }

        val materials = LinkedHashMap<String, Scene3DMaterial>()
        for ((name, m) in raw.materials) {
            val (rgba, slot) = resolveColorSpec(m.color, resolveColor, colorSlots)
            val emissiveRgba = if (m.emissive != null) resolveColorSpec(m.emissive, resolveColor, colorSlots).first else listOf(0.0, 0.0, 0.0, 1.0)
            val attenRgba = if (m.attenuationColor != null) resolveColorSpec(m.attenuationColor, resolveColor, colorSlots).first else listOf(1.0, 1.0, 1.0, 1.0)
            val texSlot = m.texture?.takeIf { it.startsWith("slot:") }?.removePrefix("slot:")
            val compTex = m.texture?.takeIf { it.startsWith("component:") }?.removePrefix("component:")
            val procTex = m.texture?.takeIf { it.startsWith("procedural:") }?.removePrefix("procedural:")
            materials[name] = Scene3DMaterial(
                name = name,
                color = rgba,
                colorSlot = slot,
                textureSlot = texSlot,
                componentTexture = compTex,
                proceduralTexture = procTex,
                roughness = evalScalar(m.roughness, scope, 0.5),
                metalness = evalScalar(m.metalness, scope, 0.0),
                emissive = emissiveRgba,
                emissiveIntensity = max(0.0, evalScalar(m.emissiveIntensity, scope, if (m.emissive != null) 1.0 else 0.0)),
                opacity = min(1.0, max(0.0, evalScalar(m.opacity, scope, 1.0))),
                clearcoat = min(1.0, max(0.0, evalScalar(m.clearcoat, scope, 0.0))),
                iridescence = min(1.0, max(0.0, evalScalar(m.iridescence, scope, 0.0))),
                transmission = min(1.0, max(0.0, evalScalar(m.transmission, scope, 0.0))),
                ior = min(2.5, max(1.0, evalScalar(m.ior, scope, 1.5))),
                thickness = max(0.0, evalScalar(m.thickness, scope, 0.5)),
                dispersion = max(0.0, evalScalar(m.dispersion, scope, 0.0)),
                attenuationColor = attenRgba,
                attenuationDistance = max(0.01, evalScalar(m.attenuationDistance, scope, 2.5)),
                wrap = m.wrap,
                doubleSided = m.doubleSided,
            )
        }

        val nodeMap = LinkedHashMap<String, Scene3DNode>()
        fun resolveNode(n: RawScene3DNode): Scene3DNode {
            val pos = evalVec3(n.position, scope, Vec3(0.0, 0.0, 0.0))
            val rot = evalVec3(n.rotation, scope, Vec3(0.0, 0.0, 0.0))
            val scl = evalVec3(n.scale, scope, Vec3(1.0, 1.0, 1.0))
            val children = n.children.map(::resolveNode)
            val curveSegs = evalScalar(n.curveSegments, scope, 12.0).roundToInt().coerceIn(4, 96)
            val bevelSegs = evalScalar(n.bevelSegments, scope, 6.0).roundToInt().coerceIn(1, 24)
            val resolvedPoints: List<Vec2>
            val resolvedHoles: List<List<Vec2>>
            val resolvedShapes: List<Scene3DExtrudeShape>
            when {
                n.points != null && n.points.size >= 3 -> {
                    resolvedPoints = n.points.map { Vec2(evalScalar(it.x, scope, 0.0), evalScalar(it.y, scope, 0.0)) }
                    resolvedHoles = n.holes.orEmpty().map { h -> h.map { Vec2(evalScalar(it.x, scope, 0.0), evalScalar(it.y, scope, 0.0)) } }
                    resolvedShapes = listOf(Scene3DExtrudeShape(resolvedPoints, resolvedHoles))
                }
                n.d != null && n.d.isNotBlank() -> {
                    val contours = parseSvgPathContours(n.d, curveSegs)
                    resolvedShapes = classifyExtrudeContours(contours)
                    resolvedPoints = resolvedShapes.firstOrNull()?.outer.orEmpty()
                    resolvedHoles = resolvedShapes.firstOrNull()?.holes.orEmpty()
                }
                else -> {
                    resolvedPoints = emptyList()
                    resolvedHoles = emptyList()
                    resolvedShapes = emptyList()
                }
            }
            val resolved = Scene3DNode(
                name = n.name,
                type = n.type,
                base = Scene3DNodeTransform(
                    translateX = pos.x, translateY = pos.y, translateZ = pos.z,
                    rotateX = rot.x, rotateY = rot.y, rotateZ = rot.z,
                    scaleX = scl.x, scaleY = scl.y, scaleZ = scl.z,
                    peel = evalScalar(n.peel, scope, 0.0),
                    arch = evalScalar(n.arch, scope, 0.0),
                    curl = evalScalar(n.curl, scope, 0.0),
                    cornerCurl = evalScalar(n.cornerCurl, scope, 0.0),
                    visible = n.visible ?: true,
                ),
                blendTrack = n.blendTrack ?: "x-pose",
                liftTrack = n.liftTrack,
                width = evalScalar(n.width, scope, 1.0),
                height = evalScalar(n.height, scope, 1.0),
                depth = evalScalar(n.depth, scope, 1.0),
                radius = evalScalar(n.radius, scope, 0.5),
                tubeRadius = evalScalar(n.tubeRadius, scope, 0.12),
                spineRadius = evalScalar(n.spineRadius, scope, 0.05),
                outerRadius = evalScalar(n.outerRadius, scope, 0.15),
                chamferRadius = evalScalar(n.chamferRadius, scope, 0.0),
                segments = max(
                    3,
                    evalScalar(
                        n.segments,
                        scope,
                        when (n.type) {
                            Scene3DNodeType.Sphere -> 48.0
                            Scene3DNodeType.Torus, Scene3DNodeType.Lathe -> 64.0
                            else -> 72.0
                        },
                    ).roundToInt(),
                ),
                tubeSegments = max(3, evalScalar(n.tubeSegments, scope, 28.0).roundToInt()),
                flatShading = n.flatShading ?: (n.type == Scene3DNodeType.Mesh),
                profile = n.profile.orEmpty().map { Vec2(evalScalar(it.x, scope, 0.0), evalScalar(it.y, scope, 0.0)) },
                points = resolvedPoints,
                holes = resolvedHoles,
                shapes = resolvedShapes,
                bevelSegments = bevelSegs,
                curveSegments = curveSegs,
                center = n.center ?: false,
                flipY = n.flipY ?: false,
                path = n.path.orEmpty().map { evalVec3(it, scope, Vec3(0.0, 0.0, 0.0)) },
                closed = n.closed ?: false,
                size = evalScalar(n.size, scope, 0.24),
                phase = evalScalar(n.phase, scope, 0.0),
                speed = evalScalar(n.speed, scope, 1.4),
                vertices = n.vertices.orEmpty().map { evalVec3(it, scope, Vec3(0.0, 0.0, 0.0)) },
                faces = n.faces.orEmpty(),
                cols = max(1, evalScalar(n.cols, scope, 22.0).roundToInt()),
                rows = max(1, evalScalar(n.rows, scope, 14.0).roundToInt()),
                maxAngle = evalScalar(n.maxAngle, scope, 140.0 * PI / 180.0),
                curlBoost = evalScalar(n.curlBoost, scope, 0.58),
                materials = n.materials,
                children = children,
            )
            nodeMap[resolved.name] = resolved
            return resolved
        }
        val nodes = raw.nodes.map(::resolveNode)

        val states = LinkedHashMap<String, Scene3DStatePose>()
        for ((sName, st) in raw.states) {
            val sNodes = LinkedHashMap<String, Scene3DNodeTransform>()
            for ((nName, node) in nodeMap) {
                val t = node.base.copy()
                st.nodes[nName]?.forEach { (ch, expr) -> t[ch] = evalScalar(expr, scope, t[ch]) }
                st.nodeVisible[nName]?.let { t.visible = it }
                sNodes[nName] = t
            }
            states[sName] = Scene3DStatePose(
                nodes = sNodes,
                cameraPosition = evalVec3(st.cameraPosition, scope, camera.position),
                cameraLookAt = evalVec3(st.cameraLookAt, scope, camera.lookAt),
                cameraFov = evalScalar(st.cameraFov, scope, camera.fov),
            )
        }

        val constraints = raw.constraints.map { c ->
            when (c) {
                is RawScene3DConstraint.Clamp -> Scene3DConstraint.Clamp(
                    c.node, c.prop,
                    c.min?.let { evalScalar(it, scope, Double.NEGATIVE_INFINITY) },
                    c.max?.let { evalScalar(it, scope, Double.POSITIVE_INFINITY) },
                )
                is RawScene3DConstraint.FollowMin -> Scene3DConstraint.FollowMin(
                    c.node, c.prop, c.sourceNode, c.sourceProp,
                    evalScalar(c.offset, scope, 0.0),
                    c.max?.let { evalScalar(it, scope, Double.POSITIVE_INFINITY) },
                )
                is RawScene3DConstraint.Visibility -> Scene3DConstraint.Visibility(
                    c.node, c.sourceNode, c.sourceProp,
                    c.absGreaterThan?.let { evalScalar(it, scope, 0.0) },
                    c.absLessThan?.let { evalScalar(it, scope, 0.0) },
                )
                is RawScene3DConstraint.Drive -> Scene3DConstraint.Drive(
                    c.node, c.prop, c.sourceNode, c.sourceProp,
                    evalScalar(c.inputAbsMax, scope, 1.0),
                    evalScalar(c.from, scope, 0.0),
                    evalScalar(c.to, scope, 0.0),
                )
                is RawScene3DConstraint.DriveCamera -> Scene3DConstraint.DriveCamera(
                    c.sourceNode, c.sourceProp,
                    evalScalar(c.inputAbsMax, scope, 1.0),
                    evalVec3(c.fromPosition, scope, camera.position),
                    evalVec3(c.toPosition, scope, camera.position),
                )
            }
        }

        val orbit = raw.orbit?.let { o ->
            Scene3DOrbitConfig(
                target = o.target,
                yawSensitivity = evalScalar(o.yawSensitivity, scope, 0.65),
                pitchSensitivity = evalScalar(o.pitchSensitivity, scope, 0.35),
                minPitch = evalScalar(o.minPitch, scope, -42.0 * PI / 180.0),
                maxPitch = evalScalar(o.maxPitch, scope, 48.0 * PI / 180.0),
                maxOrbitPitch = evalScalar(o.maxOrbitPitch, scope, 35.0 * PI / 180.0),
            )
        }

        val shadow = raw.shadow?.let { sh ->
            Scene3DShadow(
                enabled = sh.enabled,
                opacity = evalScalar(sh.opacity, scope, 0.28),
                radius = evalScalar(sh.radius, scope, 1.35),
                offsetY = evalScalar(sh.offsetY, scope, -1.22),
                liftScale = evalScalar(sh.liftScale, scope, 0.4),
            )
        }

        val idle = raw.idle?.let { id ->
            Scene3DIdle(
                timeline = id.timeline,
                speed = max(0.05, evalScalar(id.speed, scope, 1.0)),
                whenState = id.whenState,
            )
        }

        val backdropSlot = raw.backdrop?.takeIf { it.startsWith("slot:") }?.removePrefix("slot:")
        val backdropComp = raw.backdrop?.takeIf { it.startsWith("component:") }?.removePrefix("component:")
        val backdropProc = raw.backdrop?.takeIf { it.startsWith("procedural:") }?.removePrefix("procedural:")

        return Scene3D(
            scope = scope,
            environment = raw.environment,
            backdropSlot = backdropSlot,
            backdropComponent = backdropComp,
            backdropProcedural = backdropProc,
            camera = camera,
            lights = lights,
            materials = materials,
            nodes = nodes,
            nodeMap = nodeMap,
            initialState = raw.initialState ?: states.keys.firstOrNull() ?: "",
            states = states,
            transitions = raw.transitions,
            constraints = constraints,
            actions = raw.actions,
            idle = idle,
            orbit = orbit,
            tapRules = raw.tapRules,
            flight = raw.flight,
            shadow = shadow,
        )
    }

    fun evaluateState(scene: Scene3D, state: String, orbitYaw: Double = 0.0, orbitPitch: Double = 0.0): Scene3DEvaluatedPose {
        val st = scene.states[state]
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        if (st != null) {
            for ((k, v) in st.nodes) nodes[k] = v.copy()
        } else {
            for ((k, n) in scene.nodeMap) nodes[k] = n.base.copy()
        }
        val orbit = scene.orbit
        if (orbit != null && (orbitYaw != 0.0 || orbitPitch != 0.0)) {
            nodes[orbit.target]?.let { t ->
                t.rotateY += orbitYaw
                t.rotateX = min(orbit.maxPitch, max(orbit.minPitch, t.rotateX + orbitPitch))
            }
        }
        val pose = Scene3DEvaluatedPose(
            nodes = nodes,
            cameraPosition = st?.cameraPosition ?: scene.camera.position,
            cameraLookAt = st?.cameraLookAt ?: scene.camera.lookAt,
            cameraFov = st?.cameraFov ?: scene.camera.fov,
        )
        return applyConstraints(scene, pose)
    }

    fun findTransition(scene: Scene3D, from: String, to: String): RawScene3DTransition? =
        scene.transitions.firstOrNull { (it.from == from || it.from == "*") && (it.to == to || it.to == "*") }

    fun evaluateTransition(
        scene: Scene3D,
        startPose: Scene3DEvaluatedPose,
        toState: String,
        timeline: Timeline,
        frame: Double,
        targetName: String = "transition",
    ): Scene3DEvaluatedPose = evaluateTransitionFrame(scene, startPose, toState, Sampler.timeline(timeline, frame), targetName)

    fun evaluateTransitionFrame(
        scene: Scene3D,
        startPose: Scene3DEvaluatedPose,
        toState: String,
        frame: Map<String, Map<String, Value>>,
        targetName: String = "transition",
    ): Scene3DEvaluatedPose {
        val endState = scene.states[toState]
        val poseT = frame[targetName]?.get("x-pose")?.scalar ?: 1.0
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        fun lerp(a: Double, b: Double, t: Double) = a + (b - a) * t

        for ((name, node) in scene.nodeMap) {
            val s = startPose.nodes[name] ?: node.base
            val e = endState?.nodes?.get(name) ?: node.base
            val t = frame[targetName]?.get(node.blendTrack)?.scalar ?: poseT
            val lift = node.liftTrack?.let { frame[targetName]?.get(it)?.scalar } ?: 0.0
            nodes[name] = Scene3DNodeTransform(
                translateX = lerp(s.translateX, e.translateX, t),
                translateY = lerp(s.translateY, e.translateY, t) + lift,
                translateZ = lerp(s.translateZ, e.translateZ, t),
                rotateX = lerp(s.rotateX, e.rotateX, t),
                rotateY = lerp(s.rotateY, e.rotateY, t),
                rotateZ = lerp(s.rotateZ, e.rotateZ, t),
                scaleX = lerp(s.scaleX, e.scaleX, t),
                scaleY = lerp(s.scaleY, e.scaleY, t),
                scaleZ = lerp(s.scaleZ, e.scaleZ, t),
                peel = lerp(s.peel, e.peel, t),
                arch = lerp(s.arch, e.arch, t),
                curl = lerp(s.curl, e.curl, t),
                cornerCurl = lerp(s.cornerCurl, e.cornerCurl, t),
                peelForward = e.peel >= s.peel,
                visible = e.visible,
            )
        }
        val endCam = endState?.cameraPosition ?: scene.camera.position
        val endLook = endState?.cameraLookAt ?: scene.camera.lookAt
        val endFov = endState?.cameraFov ?: scene.camera.fov
        val pose = Scene3DEvaluatedPose(
            nodes = nodes,
            cameraPosition = Vec3(
                lerp(startPose.cameraPosition.x, endCam.x, poseT),
                lerp(startPose.cameraPosition.y, endCam.y, poseT),
                lerp(startPose.cameraPosition.z, endCam.z, poseT),
            ),
            cameraLookAt = Vec3(
                lerp(startPose.cameraLookAt.x, endLook.x, poseT),
                lerp(startPose.cameraLookAt.y, endLook.y, poseT),
                lerp(startPose.cameraLookAt.z, endLook.z, poseT),
            ),
            cameraFov = lerp(startPose.cameraFov, endFov, poseT),
        )
        return applyConstraints(scene, pose)
    }

    fun applyTimelineFrame(
        nodes: MutableMap<String, Scene3DNodeTransform>,
        frame: Map<String, Map<String, Value>>,
    ) {
        val scaleChannels = setOf(Scene3DChannel.ScaleX, Scene3DChannel.ScaleY, Scene3DChannel.ScaleZ)
        for ((targetName, props) in frame) {
            val node = nodes[targetName] ?: continue
            for ((propName, value) in props) {
                val ch = Scene3DChannel.fromWire(propName) ?: continue
                val v = value.scalar ?: continue
                if (!v.isFinite()) continue
                if (ch in scaleChannels) node[ch] = node[ch] * v
                else node[ch] = node[ch] + v
            }
        }
    }

    fun evaluateActionFrame(
        scene: Scene3D,
        basePose: Scene3DEvaluatedPose,
        action: RawScene3DAction,
        frame: Map<String, Map<String, Value>>,
    ): Scene3DEvaluatedPose {
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        for ((k, v) in basePose.nodes) nodes[k] = v.copy()
        applyTimelineFrame(nodes, frame)
        action.rockNode?.let { rn ->
            nodes[rn]?.let { rock ->
                action.rockXProp?.let { rock.rotateX += frame[action.target]?.get(it)?.scalar ?: 0.0 }
                action.rockYProp?.let { rock.rotateY += frame[action.target]?.get(it)?.scalar ?: 0.0 }
            }
        }
        var peelState: Scene3DPeelState? = null
        action.sheetNode?.let { sheetName ->
            val progress = frame[action.target]?.get(action.progressProp)?.scalar ?: if (action.forward) 1.0 else 0.0
            nodes[sheetName]?.let { sheet ->
                sheet.visible = true
                sheet.peel = progress
                sheet.peelForward = action.forward
            }
            peelState = Scene3DPeelState(sheetName, true, progress, action.forward)
        }
        val pose = Scene3DEvaluatedPose(
            nodes = nodes,
            cameraPosition = basePose.cameraPosition,
            cameraLookAt = basePose.cameraLookAt,
            cameraFov = basePose.cameraFov,
            peel = peelState,
        )
        return applyConstraints(scene, pose)
    }

    fun evaluateIdleFrame(
        scene: Scene3D,
        basePose: Scene3DEvaluatedPose,
        frame: Map<String, Map<String, Value>>,
    ): Scene3DEvaluatedPose {
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        for ((k, v) in basePose.nodes) nodes[k] = v.copy()
        applyTimelineFrame(nodes, frame)
        val pose = Scene3DEvaluatedPose(
            nodes = nodes,
            cameraPosition = basePose.cameraPosition,
            cameraLookAt = basePose.cameraLookAt,
            cameraFov = basePose.cameraFov,
            peel = basePose.peel,
        )
        return applyConstraints(scene, pose)
    }

    private fun signedArea2D(pts: List<Vec2>): Double {
        var area2 = 0.0
        for (i in pts.indices) {
            val a = pts[i]; val b = pts[(i + 1) % pts.size]
            area2 += a.x * b.y - b.x * a.y
        }
        return area2 * 0.5
    }

    private fun pointInPolygon2D(pt: Vec2, poly: List<Vec2>): Boolean {
        var inside = false
        var j = poly.lastIndex
        for (i in poly.indices) {
            val xi = poly[i].x; val yi = poly[i].y
            val xj = poly[j].x; val yj = poly[j].y
            val dy = yj - yi
            val intersects = ((yi > pt.y) != (yj > pt.y)) && (pt.x < (xj - xi) * (pt.y - yi) / (if (abs(dy) > 1e-12) dy else 1e-12) + xi)
            if (intersects) inside = !inside
            j = i
        }
        return inside
    }

    fun classifyExtrudeContours(contours: List<List<Vec2>>): List<Scene3DExtrudeShape> {
        val valid = contours.filter { it.size >= 3 && abs(signedArea2D(it)) > 1e-9 }
        if (valid.isEmpty()) return emptyList()
        if (valid.size == 1) return listOf(Scene3DExtrudeShape(valid[0]))
        val areas = valid.map { abs(signedArea2D(it)) }
        val parents = IntArray(valid.size) { -1 }
        val depths = IntArray(valid.size)
        for (i in valid.indices) {
            val sample = valid[i][0]
            var depth = 0; var bestParent = -1; var bestArea = Double.POSITIVE_INFINITY
            for (j in valid.indices) {
                if (i == j || areas[j] <= areas[i]) continue
                if (pointInPolygon2D(sample, valid[j])) {
                    depth++
                    if (areas[j] < bestArea) { bestArea = areas[j]; bestParent = j }
                }
            }
            depths[i] = depth; parents[i] = bestParent
        }
        val outers = mutableListOf<Pair<List<Vec2>, MutableList<List<Vec2>>>>()
        val lookup = HashMap<Int, Int>()
        for (i in valid.indices) {
            if ((depths[i] and 1) == 0) {
                lookup[i] = outers.size
                outers += valid[i] to mutableListOf()
            }
        }
        for (i in valid.indices) {
            if ((depths[i] and 1) == 1) {
                val target = lookup[parents[i]] ?: 0
                if (target < outers.size) outers[target].second += valid[i]
            }
        }
        return outers.map { Scene3DExtrudeShape(it.first, it.second) }
    }

    fun parseSvgPathContours(d: String, curveSteps: Int = 12): List<List<Vec2>> {
        val tokens = Regex("[a-zA-Z]|[-+]?(?:\\d+\\.\\d*|\\.\\d+|\\d+)(?:[eE][-+]?\\d+)?")
            .findAll(d).map { it.value }.toList()
        val contours = mutableListOf<List<Vec2>>()
        var pts = mutableListOf<Vec2>()
        var i = 0
        var cmd = ' '
        var cx = 0.0; var cy = 0.0; var sx = 0.0; var sy = 0.0
        var lastCtrlX = 0.0; var lastCtrlY = 0.0; var prevCmd = ' '
        fun nextNum(): Double = if (i < tokens.size) tokens[i++].toDoubleOrNull() ?: 0.0 else 0.0
        fun pushPt(x: Double, y: Double) {
            val prev = pts.lastOrNull()
            if (prev != null && hypot(prev.x - x, prev.y - y) < 1e-5) return
            pts += Vec2(x, y)
        }
        fun flushContour() {
            if (pts.size >= 2 && hypot(pts.first().x - pts.last().x, pts.first().y - pts.last().y) <= 1e-5) {
                pts.removeAt(pts.lastIndex)
            }
            if (pts.size >= 3) contours += pts
            pts = mutableListOf()
        }
        while (i < tokens.size) {
            val tok = tokens[i]
            if (tok.length == 1 && tok[0].isLetter()) { cmd = tok[0]; i++ }
            else if (cmd == 'M') cmd = 'L'
            else if (cmd == 'm') cmd = 'l'
            else if (cmd == ' ') break
            when (cmd) {
                'M', 'm' -> {
                    if (pts.isNotEmpty()) flushContour()
                    val rel = cmd == 'm'
                    cx = nextNum() + if (rel) cx else 0.0
                    cy = nextNum() + if (rel) cy else 0.0
                    sx = cx; sy = cy; pushPt(cx, cy)
                }
                'L', 'l' -> {
                    val rel = cmd == 'l'
                    cx = nextNum() + if (rel) cx else 0.0
                    cy = nextNum() + if (rel) cy else 0.0
                    pushPt(cx, cy)
                }
                'H', 'h' -> { cx = nextNum() + if (cmd == 'h') cx else 0.0; pushPt(cx, cy) }
                'V', 'v' -> { cy = nextNum() + if (cmd == 'v') cy else 0.0; pushPt(cx, cy) }
                'C', 'c' -> {
                    val rel = cmd == 'c'
                    val x1 = nextNum() + if (rel) cx else 0.0; val y1 = nextNum() + if (rel) cy else 0.0
                    val x2 = nextNum() + if (rel) cx else 0.0; val y2 = nextNum() + if (rel) cy else 0.0
                    val x = nextNum() + if (rel) cx else 0.0; val y = nextNum() + if (rel) cy else 0.0
                    for (s in 1..curveSteps) {
                        val t = s.toDouble() / curveSteps; val mt = 1.0 - t
                        pushPt(mt*mt*mt*cx + 3*mt*mt*t*x1 + 3*mt*t*t*x2 + t*t*t*x, mt*mt*mt*cy + 3*mt*mt*t*y1 + 3*mt*t*t*y2 + t*t*t*y)
                    }
                    lastCtrlX = x2; lastCtrlY = y2; cx = x; cy = y
                }
                'S', 's' -> {
                    val rel = cmd == 's'
                    val hasPrev = prevCmd in listOf('C', 'c', 'S', 's')
                    val x1 = if (hasPrev) 2*cx - lastCtrlX else cx; val y1 = if (hasPrev) 2*cy - lastCtrlY else cy
                    val x2 = nextNum() + if (rel) cx else 0.0; val y2 = nextNum() + if (rel) cy else 0.0
                    val x = nextNum() + if (rel) cx else 0.0; val y = nextNum() + if (rel) cy else 0.0
                    for (s in 1..curveSteps) {
                        val t = s.toDouble() / curveSteps; val mt = 1.0 - t
                        pushPt(mt*mt*mt*cx + 3*mt*mt*t*x1 + 3*mt*t*t*x2 + t*t*t*x, mt*mt*mt*cy + 3*mt*mt*t*y1 + 3*mt*t*t*y2 + t*t*t*y)
                    }
                    lastCtrlX = x2; lastCtrlY = y2; cx = x; cy = y
                }
                'Q', 'q' -> {
                    val rel = cmd == 'q'
                    val x1 = nextNum() + if (rel) cx else 0.0; val y1 = nextNum() + if (rel) cy else 0.0
                    val x = nextNum() + if (rel) cx else 0.0; val y = nextNum() + if (rel) cy else 0.0
                    for (s in 1..curveSteps) {
                        val t = s.toDouble() / curveSteps; val mt = 1.0 - t
                        pushPt(mt*mt*cx + 2*mt*t*x1 + t*t*x, mt*mt*cy + 2*mt*t*y1 + t*t*y)
                    }
                    lastCtrlX = x1; lastCtrlY = y1; cx = x; cy = y
                }
                'T', 't' -> {
                    val rel = cmd == 't'
                    val hasPrev = prevCmd in listOf('Q', 'q', 'T', 't')
                    val x1 = if (hasPrev) 2*cx - lastCtrlX else cx; val y1 = if (hasPrev) 2*cy - lastCtrlY else cy
                    val x = nextNum() + if (rel) cx else 0.0; val y = nextNum() + if (rel) cy else 0.0
                    for (s in 1..curveSteps) {
                        val t = s.toDouble() / curveSteps; val mt = 1.0 - t
                        pushPt(mt*mt*cx + 2*mt*t*x1 + t*t*x, mt*mt*cy + 2*mt*t*y1 + t*t*y)
                    }
                    lastCtrlX = x1; lastCtrlY = y1; cx = x; cy = y
                }
                'A', 'a' -> {
                    val rel = cmd == 'a'
                    var rx = abs(nextNum()); var ry = abs(nextNum())
                    val phi = nextNum() * PI / 180.0
                    val largeArc = nextNum() != 0.0
                    val sweep = nextNum() != 0.0
                    val x = nextNum() + if (rel) cx else 0.0; val y = nextNum() + if (rel) cy else 0.0
                    if (rx < 1e-6 || ry < 1e-6) {
                        pushPt(x, y)
                    } else {
                        val cosPhi = cos(phi); val sinPhi = sin(phi)
                        val dx2 = (cx - x) * 0.5; val dy2 = (cy - y) * 0.5
                        val x1p = cosPhi * dx2 + sinPhi * dy2
                        val y1p = -sinPhi * dx2 + cosPhi * dy2
                        val lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
                        if (lambda > 1.0) { val s = sqrt(lambda); rx *= s; ry *= s }
                        val rx2 = rx * rx; val ry2 = ry * ry
                        val num = max(0.0, rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p)
                        val den = max(1e-12, rx2 * y1p * y1p + ry2 * x1p * x1p)
                        val coef = (if (largeArc == sweep) -1.0 else 1.0) * sqrt(num / den)
                        val cxp = coef * ((rx * y1p) / ry)
                        val cyp = coef * (-(ry * x1p) / rx)
                        val arcCx = cosPhi * cxp - sinPhi * cyp + (cx + x) * 0.5
                        val arcCy = sinPhi * cxp + cosPhi * cyp + (cy + y) * 0.5
                        fun vecAng(ux: Double, uy: Double, vx: Double, vy: Double): Double {
                            val dot = ux * vx + uy * vy
                            val mag = max(hypot(ux, uy) * hypot(vx, vy), 1e-8)
                            val a = acos((dot / mag).coerceIn(-1.0, 1.0))
                            return if (ux * vy - uy * vx < 0.0) -a else a
                        }
                        val t1 = vecAng(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry)
                        var dt = vecAng((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
                        if (!sweep && dt > 0.0) dt -= 2.0 * PI
                        if (sweep && dt < 0.0) dt += 2.0 * PI
                        val steps = max(curveSteps, ceil((abs(dt) / (PI * 0.5)) * curveSteps).toInt())
                        for (s in 1..steps) {
                            val ang = t1 + dt * s / steps
                            val ex = rx * cos(ang); val ey = ry * sin(ang)
                            pushPt(cosPhi * ex - sinPhi * ey + arcCx, sinPhi * ex + cosPhi * ey + arcCy)
                        }
                    }
                    cx = x; cy = y
                }
                'Z', 'z' -> { cx = sx; cy = sy; flushContour(); cmd = ' ' }
            }
            prevCmd = cmd
        }
        if (pts.isNotEmpty()) flushContour()
        return contours
    }

    fun parseSvgPathToPolygon(d: String, curveSteps: Int = 12): List<Vec2> =
        parseSvgPathContours(d, curveSteps).firstOrNull().orEmpty()

    fun applyConstraints(scene: Scene3D, pose: Scene3DEvaluatedPose): Scene3DEvaluatedPose {
        for (c in scene.constraints) {
            when (c) {
                is Scene3DConstraint.Clamp -> {
                    val t = pose.nodes[c.node] ?: continue
                    var v = t[c.prop]
                    if (c.min != null) v = max(c.min, v)
                    if (c.max != null) v = min(c.max, v)
                    t[c.prop] = v
                }
                is Scene3DConstraint.FollowMin -> {
                    val t = pose.nodes[c.node] ?: continue
                    val s = pose.nodes[c.sourceNode] ?: continue
                    var v = max(s[c.sourceProp] + c.offset, t[c.prop])
                    if (c.max != null) v = min(c.max, v)
                    t[c.prop] = v
                }
                is Scene3DConstraint.Visibility -> {
                    val t = pose.nodes[c.node] ?: continue
                    val s = pose.nodes[c.sourceNode] ?: continue
                    val mag = abs(s[c.sourceProp])
                    if (c.absGreaterThan != null) t.visible = mag >= c.absGreaterThan
                    else if (c.absLessThan != null) t.visible = mag <= c.absLessThan
                }
                is Scene3DConstraint.Drive -> {
                    val t = pose.nodes[c.node] ?: continue
                    val s = pose.nodes[c.sourceNode] ?: continue
                    if (c.inputAbsMax == 0.0) continue
                    val ratio = min(1.0, max(0.0, abs(s[c.sourceProp]) / c.inputAbsMax))
                    t[c.prop] = c.from + (c.to - c.from) * ratio
                }
                is Scene3DConstraint.DriveCamera -> {
                    val s = pose.nodes[c.sourceNode] ?: continue
                    if (c.inputAbsMax == 0.0) continue
                    val ratio = min(1.0, max(0.0, abs(s[c.sourceProp]) / c.inputAbsMax))
                    pose.cameraPosition = Vec3(
                        c.fromPosition.x + (c.toPosition.x - c.fromPosition.x) * ratio,
                        c.fromPosition.y + (c.toPosition.y - c.fromPosition.y) * ratio,
                        c.fromPosition.z + (c.toPosition.z - c.fromPosition.z) * ratio,
                    )
                }
            }
        }
        return pose
    }

    fun matchTap(scene: Scene3D, currentState: String, normalizedX: Double): RawScene3DTapRule? {
        for (rule in scene.tapRules) {
            if (rule.whenState != null && currentState !in rule.whenState) continue
            if (rule.minX != null && normalizedX < rule.minX) continue
            if (rule.maxX != null && normalizedX >= rule.maxX) continue
            return rule
        }
        return null
    }

    fun peelAngle(
        u: Double, v: Double, progress: Double, isForward: Boolean,
        maxAngle: Double = 140.0 * PI / 180.0, curlBoost: Double = 0.58,
    ): Double {
        val delay = (1.0 - u) * 0.34 + v * 0.14
        val span = 0.52
        return if (isForward) {
            val raw = min(max((progress - delay) / span, 0.0), 1.0)
            val s = raw * raw * (3.0 - 2.0 * raw)
            val curl = curlBoost * sin(s * PI) * u
            maxAngle * s + curl
        } else {
            val rev = 1.0 - progress
            val raw = min(max((rev - delay) / span, 0.0), 1.0)
            val sRev = raw * raw * (3.0 - 2.0 * raw)
            val s = 1.0 - sRev
            val curl = curlBoost * sin(sRev * PI) * u
            max(0.0, maxAngle * s - curl)
        }
    }

    fun evaluatePeelingSheetMesh(
        width: Double,
        height: Double,
        outerRadius: Double,
        cols: Int = 22,
        rows: Int = 14,
        maxAngle: Double = 140.0 * PI / 180.0,
        curlBoost: Double = 0.58,
        progress: Double,
        isForward: Boolean,
        arch: Double = 0.0,
        curl: Double = 0.0,
        cornerCurl: Double = 0.0,
    ): PeelingSheetMeshData {
        val r = min(outerRadius, min(width, height) * 0.45)
        val halfH = height * 0.5
        val stride = cols + 1
        val countPerSide = stride * (rows + 1)
        val t = min(max(progress, 0.0), 1.0)

        val baseX = DoubleArray(countPerSide)
        val baseY = DoubleArray(countPerSide)
        val uvs = DoubleArray(countPerSide * 4)

        for (j in 0..rows) {
            val vNorm = j.toDouble() / rows.toDouble()
            val rawY = (vNorm - 0.5) * height
            for (i in 0..cols) {
                val uNorm = i.toDouble() / cols.toDouble()
                var x = uNorm * width
                var y = rawY
                if (x > width - r && abs(y) > halfH - r) {
                    val cx = width - r
                    val cy = if (y >= 0.0) halfH - r else -(halfH - r)
                    val dx = x - cx
                    val dy = y - cy
                    val dist = hypot(dx, dy)
                    if (dist > r && dist > 0.0001) {
                        val s = r / dist
                        x = cx + dx * s
                        y = cy + dy * s
                    }
                }
                val idx = j * stride + i
                baseX[idx] = x
                baseY[idx] = y
                val uFront = x / width
                val vTex = 1.0 - (y / height + 0.5)
                uvs[idx * 2] = uFront
                uvs[idx * 2 + 1] = vTex
                val backIdx = countPerSide + idx
                uvs[backIdx * 2] = 1.0 - uFront
                uvs[backIdx * 2 + 1] = vTex
            }
        }

        val midX = DoubleArray(countPerSide)
        val midY = DoubleArray(countPerSide)
        val midZ = DoubleArray(countPerSide)

        for (j in 0..rows) {
            val v = j.toDouble() / rows.toDouble()
            val cornerWeight = (1.0 - v) * (1.0 - v)
            var px = 0.0
            var pz = 0.0
            for (i in 0..cols) {
                val idx = j * stride + i
                if (i > 0) {
                    val prev = idx - 1
                    val ds = max(baseX[idx] - baseX[prev], 0.0)
                    val uMid = ((baseX[prev] + baseX[idx]) * 0.5) / width
                    var theta = peelAngle(uMid, v, t, isForward, maxAngle, curlBoost)
                    if (curl != 0.0) theta += curl * uMid * uMid
                    if (cornerCurl != 0.0) theta += cornerCurl * uMid * uMid * cornerWeight
                    px += ds * cos(theta)
                    pz += ds * sin(theta)
                }
                val uCur = if (width > 0.0) min(max(baseX[idx] / width, 0.0), 1.0) else 0.0
                val archZ = if (arch != 0.0) arch * sin(PI * uCur.pow(0.78)) else 0.0
                midX[idx] = px
                midY[idx] = baseY[idx]
                midZ[idx] = pz + archZ
            }
        }

        val positions = DoubleArray(countPerSide * 6)
        val normals = DoubleArray(countPerSide * 6)

        for (j in 0..rows) {
            val jPrev = max(j - 1, 0)
            val jNext = min(j + 1, rows)
            for (i in 0..cols) {
                val iPrev = max(i - 1, 0)
                val iNext = min(i + 1, cols)
                val idx = j * stride + i
                val uA = j * stride + iPrev
                val uB = j * stride + iNext
                val vA = jPrev * stride + i
                val vB = jNext * stride + i

                val tux = midX[uB] - midX[uA]
                val tuy = midY[uB] - midY[uA]
                val tuz = midZ[uB] - midZ[uA]
                val tvx = midX[vB] - midX[vA]
                val tvy = midY[vB] - midY[vA]
                val tvz = midZ[vB] - midZ[vA]

                val rx = tuy * tvz - tuz * tvy
                val ry = tuz * tvx - tux * tvz
                val rz = tux * tvy - tuy * tvx
                val len = sqrt(rx * rx + ry * ry + rz * rz)
                val nx = if (len > 0.00001) rx / len else 0.0
                val ny = if (len > 0.00001) ry / len else 0.0
                val nz = if (len > 0.00001) rz / len else 1.0

                val halfThick = if (i == 0) 0.0004 else 0.0016
                val px = midX[idx]
                val py = midY[idx]
                val pz = midZ[idx]

                val f3 = idx * 3
                positions[f3] = px + nx * halfThick
                positions[f3 + 1] = py + ny * halfThick
                positions[f3 + 2] = pz + nz * halfThick
                normals[f3] = nx
                normals[f3 + 1] = ny
                normals[f3 + 2] = nz

                val b3 = (countPerSide + idx) * 3
                positions[b3] = px - nx * halfThick
                positions[b3 + 1] = py - ny * halfThick
                positions[b3 + 2] = pz - nz * halfThick
                normals[b3] = -nx
                normals[b3 + 1] = -ny
                normals[b3 + 2] = -nz
            }
        }

        val frontIndices = IntArray(cols * rows * 6)
        val backIndices = IntArray(cols * rows * 6)
        var fi = 0
        var bi = 0
        for (j in 0 until rows) {
            for (i in 0 until cols) {
                val a = j * stride + i
                val b = a + 1
                val c = (j + 1) * stride + i
                val d = c + 1
                frontIndices[fi++] = a; frontIndices[fi++] = b; frontIndices[fi++] = c
                frontIndices[fi++] = b; frontIndices[fi++] = d; frontIndices[fi++] = c
                backIndices[bi++] = countPerSide + a; backIndices[bi++] = countPerSide + c; backIndices[bi++] = countPerSide + b
                backIndices[bi++] = countPerSide + b; backIndices[bi++] = countPerSide + c; backIndices[bi++] = countPerSide + d
            }
        }

        return PeelingSheetMeshData(cols, rows, positions, normals, uvs, frontIndices, backIndices)
    }

    private fun evalScalar(raw: Json?, scope: Map<String, Double>, fallback: Double): Double = when (raw) {
        null -> fallback
        is Json.Num -> raw.value
        is Json.Str -> Expression.evaluate(raw.value, scope)
        else -> fallback
    }

    private fun evalVec3(raw: RawVec3?, scope: Map<String, Double>, fallback: Vec3): Vec3 =
        if (raw == null) fallback else Vec3(
            evalScalar(raw.x, scope, fallback.x),
            evalScalar(raw.y, scope, fallback.y),
            evalScalar(raw.z, scope, fallback.z),
        )

    private fun resolveColorSpec(
        raw: String?,
        resolveColor: ColorResolver?,
        colorSlots: Map<String, List<Double>>,
    ): Pair<List<Double>, String?> {
        if (raw == null) return listOf(1.0, 1.0, 1.0, 1.0) to null
        if (raw.startsWith("slot:")) {
            val slot = raw.removePrefix("slot:")
            return (colorSlots[slot] ?: listOf(0.11, 0.10, 0.09, 1.0)) to slot
        }
        if (raw.startsWith("token:") && resolveColor != null) {
            ColorRef.parse(raw)?.let { return it.resolve(resolveColor) to null }
        }
        if (raw.startsWith("#")) {
            val clean = raw.removePrefix("#").trim()
            val v = clean.toLongOrNull(16) ?: 0xFFFFFFL
            return if (clean.length == 8) {
                listOf(((v shr 24) and 0xFF) / 255.0, ((v shr 16) and 0xFF) / 255.0, ((v shr 8) and 0xFF) / 255.0, (v and 0xFF) / 255.0) to null
            } else {
                listOf(((v shr 16) and 0xFF) / 255.0, ((v shr 8) and 0xFF) / 255.0, (v and 0xFF) / 255.0, 1.0) to null
            }
        }
        return listOf(1.0, 1.0, 1.0, 1.0) to null
    }
}
