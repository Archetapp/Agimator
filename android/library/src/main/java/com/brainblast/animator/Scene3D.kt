package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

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
    WaveSphere("waveSphere"),
    Torus("torus"),
    Lathe("lathe"),
    Extrude("extrude"),
    Tube("tube"),
    Sparkle("sparkle"),
    Mesh("mesh"),
    PeelingSheet("peelingSheet"),
    /** A rig bone (spec/scene3d.md §5.5): draws nothing; its pivot is the bone's head. */
    Joint("joint");

    companion object {
        fun fromWire(value: String?): Scene3DNodeType? = entries.firstOrNull { it.wire == value }
    }
}

enum class Scene3DChannel(val wire: String) {
    TranslateX("translateX"), TranslateY("translateY"), TranslateZ("translateZ"),
    RotateX("rotateX"), RotateY("rotateY"), RotateZ("rotateZ"),
    ScaleX("scaleX"), ScaleY("scaleY"), ScaleZ("scaleZ"),
    Peel("peel"), Arch("arch"), Curl("curl"), CornerCurl("cornerCurl"),
    WaveLobes("wave.lobes"), WaveAmplitude("wave.amplitude"), WavePhase("wave.phase"),
    WaveSecondaryLobes("wave.secondaryLobes"), WaveSecondaryAmplitude("wave.secondaryAmplitude"), WaveSecondaryPhase("wave.secondaryPhase");

    companion object {
        fun fromWire(value: String?): Scene3DChannel? = entries.firstOrNull { it.wire == value }
    }
}

data class RawScene3DWave(
    val lobes: Json? = null,
    val amplitude: Json? = null,
    val phase: Json? = null,
    val secondaryLobes: Json? = null,
    val secondaryAmplitude: Json? = null,
    val secondaryPhase: Json? = null,
)

data class Scene3DWave(
    val lobes: Double = 6.0,
    val amplitude: Double = 0.0,
    val phase: Double = 0.0,
    val secondaryLobes: Double = 0.0,
    val secondaryAmplitude: Double = 0.0,
    val secondaryPhase: Double = 0.0,
)

data class RawScene3DComponentSync(
    val syncState: Json? = null,
    val syncProps: Json? = null,
    val syncPointer: Boolean = false,
    val syncTimeline: Json? = null,
    val resolution: Int? = null,
)

data class RawScene3DMaterialOverride(
    val color: String? = null,
    val roughness: Json? = null,
    val metalness: Json? = null,
    val emissive: String? = null,
    val emissiveIntensity: Json? = null,
    val opacity: Json? = null,
    val clearcoat: Json? = null,
    val iridescence: Json? = null,
    val transmission: Json? = null,
    val sheen: Json? = null,
    val sheenColor: String? = null,
    val sheenRoughness: Json? = null,
    val fur: Json? = null,
    val furDensity: Json? = null,
    val anisotropy: Json? = null,
    val anisotropyRotation: Json? = null,
)

data class RawScene3DMorphTarget(
    val vertices: List<RawVec3>? = null,
    val profile: List<RawVec2>? = null,
)

data class Scene3DMorphTarget(
    val vertices: List<Vec3>? = null,
    val profile: List<Vec2>? = null,
)

data class RawScene3DProp(
    val type: String,
    val defaultValue: Json,
    val values: List<String>? = null,
    val min: Double? = null,
    val max: Double? = null,
)

data class RawScene3DVariantNodeOverride(
    val channels: Map<Scene3DChannel, Json> = emptyMap(),
    val visible: Boolean? = null,
    val d: String? = null,
    val morphWeights: Map<String, Json> = emptyMap(),
    val materials: List<String>? = null,
)

data class RawScene3DVariantOverride(
    val nodes: Map<String, RawScene3DVariantNodeOverride> = emptyMap(),
    val materials: Map<String, RawScene3DMaterialOverride> = emptyMap(),
)

data class RawScene3DBinding(
    val target: String,
    val prop: String,
    val value: Json,
    val additive: Boolean? = null,
    val motion: Json? = null,
    val spring: Json? = null,
    val whenConditions: Map<String, Json>? = null,
)

data class RawScene3DPressRule(
    val whenState: List<String>? = null,
    val node: String? = null,
    val minX: Double? = null,
    val maxX: Double? = null,
    val minY: Double? = null,
    val maxY: Double? = null,
    val pressedState: String? = null,
    val emit: String? = null,
)

data class RawScene3DHoverConfig(
    val enabled: Boolean = true,
    val state: String? = null,
    val enterAction: String? = null,
    val leaveAction: String? = null,
)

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
    val color: String? = null,
    val texture: String? = null,
    val roughness: Json? = null,
    val metalness: Json? = null,
    val emissive: String? = null,
    val emissiveIntensity: Json? = null,
    val opacity: Json? = null,
    val clearcoat: Json? = null,
    val iridescence: Json? = null,
    /** Grazing-angle fuzz layer in [0, 1] (velvet, felt, plush). */
    val sheen: Json? = null,
    val sheenColor: String? = null,
    val sheenRoughness: Json? = null,
    /** Fur pile length in scene units (0 = none); the renderer grows shells of strands over the surface. */
    val fur: Json? = null,
    /** Fur strands per scene unit along the surface (default 160). */
    val furDensity: Json? = null,
    /** In [0, 1]: gathers fur strands into tufts (default 0.4). */
    val furClump: Json? = null,
    /** In [0, 1]: how fur resists bending under gravity, wind and motion (default 0.5). */
    val furStiffness: Json? = null,
    /** In [0, 1]: damping of the fur's swing after the object moves (default 0.35). */
    val furDamping: Json? = null,
    /** In [0, 1]: combs the fur along the surface (default 0). */
    val furFlow: Json? = null,
    /** Comb direction around the normal in radians (0 = along the mesh's UV u axis). */
    val furFlowRotation: Json? = null,
    /** In [0, 1]: combs the fur downhill in the scene's starting pose, so it lies flat (default 0). */
    val furComb: Json? = null,
    /** Pile lengths over which fur shortens where another piece cuts into the surface (default 1; 0 = off). */
    val furSeam: Json? = null,
    /** In [0, 1]: winds each strand around its path (default 0.25). */
    val furCurl: Json? = null,
    /** In [0, 1]: soft outline strands around the coat (default 0.5; 0 = none). */
    val furStrands: Json? = null,
    /** Specular stretch along the surface tangent in [0, 1] (brushed metal, satin, hair). */
    val anisotropy: Json? = null,
    /** Anisotropy direction rotation around the normal, radians (0 = along UV u). */
    val anisotropyRotation: Json? = null,
    val transmission: Json? = null,
    val ior: Json? = null,
    val thickness: Json? = null,
    val dispersion: Json? = null,
    val attenuationColor: String? = null,
    val attenuationDistance: Json? = null,
    /** `clamp` or `repeat`; null inherits (from a theme material, else `clamp`). */
    val wrap: String? = null,
    /** Null inherits (from a theme material, else false). */
    val doubleSided: Boolean? = null,
    val componentSync: RawScene3DComponentSync? = null,
    /** `token:material.<path>`: start from a theme material and override its fields. See `spec/bundle.md` §1. */
    val use: String? = null,
) {
    /** This material's fields over [base]'s (a theme material), without `use`. */
    fun applying(base: RawScene3DMaterial): RawScene3DMaterial = RawScene3DMaterial(
        color = color ?: base.color,
        texture = texture ?: base.texture,
        roughness = roughness ?: base.roughness,
        metalness = metalness ?: base.metalness,
        emissive = emissive ?: base.emissive,
        emissiveIntensity = emissiveIntensity ?: base.emissiveIntensity,
        opacity = opacity ?: base.opacity,
        clearcoat = clearcoat ?: base.clearcoat,
        iridescence = iridescence ?: base.iridescence,
        sheen = sheen ?: base.sheen,
        sheenColor = sheenColor ?: base.sheenColor,
        sheenRoughness = sheenRoughness ?: base.sheenRoughness,
        fur = fur ?: base.fur,
        furDensity = furDensity ?: base.furDensity,
        furClump = furClump ?: base.furClump,
        furStiffness = furStiffness ?: base.furStiffness,
        furDamping = furDamping ?: base.furDamping,
        furFlow = furFlow ?: base.furFlow,
        furFlowRotation = furFlowRotation ?: base.furFlowRotation,
        furComb = furComb ?: base.furComb,
        furSeam = furSeam ?: base.furSeam,
        furCurl = furCurl ?: base.furCurl,
        furStrands = furStrands ?: base.furStrands,
        anisotropy = anisotropy ?: base.anisotropy,
        anisotropyRotation = anisotropyRotation ?: base.anisotropyRotation,
        transmission = transmission ?: base.transmission,
        ior = ior ?: base.ior,
        thickness = thickness ?: base.thickness,
        dispersion = dispersion ?: base.dispersion,
        attenuationColor = attenuationColor ?: base.attenuationColor,
        attenuationDistance = attenuationDistance ?: base.attenuationDistance,
        wrap = wrap ?: base.wrap,
        doubleSided = doubleSided ?: base.doubleSided,
        componentSync = componentSync ?: base.componentSync,
    )

    /** This material with its `use` applied from [themeMaterials] (flattened theme tokens). Unknown tokens leave it as is. */
    fun applyingUse(themeMaterials: Map<String, RawScene3DMaterial>): RawScene3DMaterial {
        val token = use?.takeIf { it.startsWith("token:") }?.removePrefix("token:") ?: return this
        val base = themeMaterials[token] ?: return this
        return applying(base)
    }

    companion object {
        /** Parses a material object's fields; does not check them. */
        fun parse(obj: Json.Obj, componentSync: RawScene3DComponentSync? = null): RawScene3DMaterial = RawScene3DMaterial(
            color = obj["color"]?.str,
            texture = obj["texture"]?.str,
            roughness = obj["roughness"],
            metalness = obj["metalness"],
            emissive = obj["emissive"]?.str,
            emissiveIntensity = obj["emissiveIntensity"],
            opacity = obj["opacity"],
            clearcoat = obj["clearcoat"],
            iridescence = obj["iridescence"],
            sheen = obj["sheen"],
            sheenColor = obj["sheenColor"]?.str,
            sheenRoughness = obj["sheenRoughness"],
            fur = obj["fur"],
            furDensity = obj["furDensity"],
            furClump = obj["furClump"],
            furStiffness = obj["furStiffness"],
            furDamping = obj["furDamping"],
            furFlow = obj["furFlow"],
            furFlowRotation = obj["furFlowRotation"],
            furComb = obj["furComb"],
            furSeam = obj["furSeam"],
            furCurl = obj["furCurl"],
            furStrands = obj["furStrands"],
            anisotropy = obj["anisotropy"],
            anisotropyRotation = obj["anisotropyRotation"],
            transmission = obj["transmission"],
            ior = obj["ior"],
            thickness = obj["thickness"],
            dispersion = obj["dispersion"],
            attenuationColor = obj["attenuationColor"]?.str,
            attenuationDistance = obj["attenuationDistance"],
            wrap = obj["wrap"]?.str,
            doubleSided = (obj["doubleSided"] as? Json.Bool)?.value,
            componentSync = componentSync,
            use = obj["use"]?.str,
        )
    }
}

/**
 * One skin weight row as one weight per joint, or null when invalid (spec/scene3d.md §5.5, §5.7). A row is either
 * dense (`jointCount` non-negative numbers) or sparse (`[jointIndex, weight]` pairs with distinct whole indices in
 * `0 until jointCount` and non-negative weights); sparse rows expand with unlisted joints at 0, and `[]` is all zero.
 */
fun denseScene3DSkinWeightRow(row: Json, jointCount: Int): List<Double>? {
    val items = row.arr ?: return null
    if (items.isNotEmpty() && items.all { it.num != null }) {
        val nums = items.map { it.num!! }
        return if (nums.size == jointCount && nums.all { it >= 0.0 }) nums else null
    }
    val out = MutableList(jointCount) { 0.0 }
    val seen = HashSet<Int>()
    for (pair in items) {
        val pv = pair.arr ?: return null
        if (pv.size != 2) return null
        val j = pv[0].num ?: return null
        val w = pv[1].num ?: return null
        if (j != kotlin.math.floor(j) || j < 0.0 || j >= jointCount) return null
        if (!seen.add(j.toInt())) return null
        if (!(w >= 0.0)) return null
        out[j.toInt()] = w
    }
    return out
}

/** Linear-blend skin binding (spec/scene3d.md §5.5). */
data class RawScene3DSkin(
    val joints: List<String>,
    /** Explicit per-vertex weights (`mesh` only), dense (sparse rows expand at parse); null means `"auto"`. */
    val weights: List<List<Double>>? = null,
    val influences: Double? = null,
    val falloff: Double? = null,
)

data class RawScene3DNode(
    val name: String,
    val type: Scene3DNodeType,
    val position: RawVec3?,
    val rotation: RawVec3?,
    val scale: RawVec3?,
    /** Local point that rotation and scale turn about (default `[0, 0, 0]`). */
    val pivot: RawVec3? = null,
    /** Bone length along local `+Y` from the pivot (`joint` only). */
    val length: Json? = null,
    val skin: RawScene3DSkin? = null,
    val visible: Boolean?,
    val blendTrack: String?,
    val liftTrack: String?,
    val width: Json?,
    val height: Json?,
    val depth: Json?,
    val radius: Json?,
    val radiusXY: Json? = null,
    val radiusZ: Json? = null,
    val wave: RawScene3DWave? = null,
    val tubeRadius: Json? = null,
    val spineRadius: Json?,
    val outerRadius: Json?,
    val chamferRadius: Json?,
    val segments: Json? = null,
    val latSegments: Json? = null,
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
    val morphTargets: Map<String, RawScene3DMorphTarget> = emptyMap(),
    val morphWeights: Map<String, Json> = emptyMap(),
    val conformTo: String? = null,
    val conformOffset: Json? = null,
    /** Node this part must stay touching (web `attachTo`): an authoring hint for diagnostics; rendering ignores it. */
    val attachTo: String? = null,
    val cols: Json?,
    val rows: Json?,
    val maxAngle: Json?,
    val curlBoost: Json?,
    val peel: Json? = null,
    val arch: Json? = null,
    val curl: Json? = null,
    val cornerCurl: Json? = null,
    val materials: List<String>,
    val tap: RawScene3DTapRule? = null,
    val pressedState: String? = null,
    val children: List<RawScene3DNode>,
)

data class RawScene3DState(
    val nodes: Map<String, Map<Scene3DChannel, Json>>,
    val nodeVisible: Map<String, Boolean> = emptyMap(),
    val nodeD: Map<String, String> = emptyMap(),
    val nodeMorphWeights: Map<String, Map<String, Json>> = emptyMap(),
    val nodeMaterials: Map<String, List<String>> = emptyMap(),
    val materials: Map<String, RawScene3DMaterialOverride> = emptyMap(),
    val timeline: String? = null,
    val speed: Json? = null,
    val blendIn: BlendSpec? = null,
    val blendOut: BlendSpec? = null,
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
    /** Two-bone analytic IK (spec/scene3d.md §6.3.1). */
    data class IK(
        val upper: String, val lower: String, val target: String,
        val pole: String?, val end: String?, val weight: Json?,
    ) : RawScene3DConstraint()
    /** Holds a node at a world-space position while its parents move. */
    data class Pin(val node: String, val position: RawVec3?, val axes: String?, val weight: Json?) : RawScene3DConstraint()
    /** Damped-spring secondary motion. */
    data class SpringFollow(
        val node: String,
        val stiffness: Json?, val damping: Json?, val mass: Json?,
        val mode: String?, val tip: RawVec3?,
        val maxAngle: Json?, val maxDistance: Json?, val weight: Json?,
    ) : RawScene3DConstraint()
}

/** An animation layer (spec/scene3d.md §6.7): a timeline that drives only the masked nodes, with a weight. */
data class RawScene3DLayer(
    val name: String,
    val mask: List<String>,
    val timeline: String?,
    val weight: Json?,
    val speed: Json?,
    val mode: String?,
    val whenState: List<String>?,
)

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
    val params: Map<String, Json> = emptyMap(),
    val blendIn: BlendSpec? = null,
    val blendOut: BlendSpec? = null,
    val then: String? = null,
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
    val minY: Double? = null,
    val maxY: Double? = null,
    val node: String? = null,
    val transitionTo: String?,
    val action: String?,
    val params: Map<String, Json> = emptyMap(),
    val pressedState: String? = null,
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
    /** RFC-11 view transform; null renders as `pbrNeutral`. */
    val toneMapping: String? = null,
    val dither: Boolean = true,
    val edrHeadroomMax: Double = 1.0,
    /** Wind that bends fur and sends gust ripples across it (spec/scene3d.md §4.1, Fur motion); null when unset. */
    val wind: Scene3DWind? = null,
    val backdrop: String? = null,
    val camera: RawScene3DCamera?,
    val lights: List<RawScene3DLight>,
    val materials: Map<String, RawScene3DMaterial>,
    val props: Map<String, RawScene3DProp> = emptyMap(),
    val variants: Map<String, Map<String, RawScene3DVariantOverride>> = emptyMap(),
    val bindings: List<RawScene3DBinding> = emptyList(),
    val nodes: List<RawScene3DNode>,
    val initialState: String?,
    val states: Map<String, RawScene3DState>,
    val transitions: List<RawScene3DTransition>,
    val constraints: List<RawScene3DConstraint>,
    /** Animation layers (spec/scene3d.md §6.7). */
    val layers: List<RawScene3DLayer> = emptyList(),
    val actions: Map<String, RawScene3DAction>,
    val idle: RawScene3DIdle? = null,
    val orbit: RawScene3DOrbit?,
    val tapRules: List<RawScene3DTapRule>,
    val pressRules: List<RawScene3DPressRule> = emptyList(),
    val hover: RawScene3DHoverConfig? = null,
    val flight: RawScene3DFlight?,
    val shadow: RawScene3DShadow? = null,
) {
    companion object {
        private val identifier = Regex("^[a-z][A-Za-z0-9]*$")
        private val allowedTop = setOf(
            "doc", "let", "environment", "toneMapping", "dither", "edrHeadroomMax", "wind", "backdrop", "camera", "lights", "materials", "props", "variants", "bindings", "nodes",
            "initialState", "states", "transitions", "constraints", "layers", "actions", "idle", "interaction", "flight", "shadow",
        )
        /** Node types whose surface may carry a `skin` (spec/scene3d.md §5.5). */
        private val skinnableTypes = listOf(
            Scene3DNodeType.Sphere, Scene3DNodeType.WaveSphere, Scene3DNodeType.Lathe, Scene3DNodeType.Tube,
            Scene3DNodeType.Mesh, Scene3DNodeType.Torus, Scene3DNodeType.Extrude,
        )
        private val axesPattern = Regex("^[xyz]{1,3}$")
        private val allowedEnvironments = setOf("studio", "warmJewelry", "dramaticDark", "softPastel")

        /**
         * `scene3d.wind` (literal numbers, like web `checkScene3D` / `prepareScene3D`): direction [x, y, z] (default
         * [1, 0, 0]), strength >= 0 (default 0), gust in [0, 1] (default 0.5). Null when absent or not an object.
         */
        private fun parseWind(raw: Json?, issues: MutableList<Issue>): Scene3DWind? {
            if (raw == null) return null
            val w = raw.obj ?: run {
                issues += Issue("scene3d.wind", "Must be an object")
                return null
            }
            for (k in w.keys) if (k != "direction" && k != "strength" && k != "gust") issues += Issue("scene3d.wind.$k", "Unknown field \"$k\"")
            val dirArr = w["direction"]?.let { d ->
                val nums = d.arr?.map { it.num }
                if (nums == null || nums.size != 3 || nums.any { it == null || !it.isFinite() }) {
                    issues += Issue("scene3d.wind.direction", "Must be [x, y, z] numbers")
                    null
                } else Vec3(nums[0]!!, nums[1]!!, nums[2]!!)
            }
            val strength = w["strength"]?.let { s ->
                val n = s.num
                if (n == null || !(n >= 0.0)) { issues += Issue("scene3d.wind.strength", "Must be a number >= 0"); null } else n
            }
            val gust = w["gust"]?.let { g ->
                val n = g.num
                if (n == null || !(n >= 0.0 && n <= 1.0)) { issues += Issue("scene3d.wind.gust", "Must be a number from 0 to 1"); null } else n
            }
            return Scene3DWind(
                direction = dirArr ?: Vec3(1.0, 0.0, 0.0),
                strength = max(0.0, strength ?: 0.0),
                gust = (gust ?: 0.5).coerceIn(0.0, 1.0),
            )
        }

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
            val toneMapping = root["toneMapping"]
            if (toneMapping != null && !ToneMapping.isToneMapping(toneMapping.str)) {
                issues += Issue("scene3d.toneMapping", "Must be ${ToneMapping.TONE_MAPPINGS.joinToString(", ") { "\"$it\"" }}")
            }
            val dither = root["dither"]
            if (dither != null && dither !is Json.Bool) issues += Issue("scene3d.dither", "Must be true or false")
            val edrHeadroomMax = root["edrHeadroomMax"]
            if (edrHeadroomMax != null && (edrHeadroomMax.num == null || !(edrHeadroomMax.num!! >= 1 && edrHeadroomMax.num!! <= 16))) {
                issues += Issue("scene3d.edrHeadroomMax", "Must be a number from 1 to 16 (times SDR white)")
            }
            val wind = parseWind(root["wind"], issues)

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
                    val wrap = mObj["wrap"]?.str
                    if (wrap != null && wrap != "clamp" && wrap != "repeat") issues += Issue("$p.wrap", "Must be \"clamp\" or \"repeat\"")
                    mObj["use"]?.let { use ->
                        val token = use.str?.takeIf { it.startsWith("token:") }?.removePrefix("token:") ?: ""
                        if (!token.contains('.') || token.startsWith('.') || token.endsWith('.')) {
                            issues += Issue("$p.use", "Must be \"token:<theme material path>\", e.g. \"token:material.glass.clear\"")
                        }
                    }
                    val compSync = mObj["componentSync"]?.obj?.let { cs ->
                        RawScene3DComponentSync(
                            syncState = cs["syncState"],
                            syncProps = cs["syncProps"],
                            syncPointer = (cs["syncPointer"] as? Json.Bool)?.value ?: false,
                            syncTimeline = cs["syncTimeline"],
                            resolution = cs["resolution"]?.num?.roundToInt(),
                        )
                    }
                    materials[mName] = RawScene3DMaterial.parse(mObj, compSync)
                }
            }

            val nodeNames = mutableSetOf<String>()
            /** Parent of every parsed node, for rig checks (chains, skins). */
            val parentOf = HashMap<String, String>()
            val deferredSkinJoints = mutableListOf<Triple<String, String, String>>() // path, joint, owner
            val deferredAttachTargets = mutableListOf<Triple<String, String, String>>() // path, target, owner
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
                    val rawWave = obj["wave"]?.obj?.let { w ->
                        RawScene3DWave(
                            lobes = w["lobes"],
                            amplitude = w["amplitude"],
                            phase = w["phase"],
                            secondaryLobes = w["secondaryLobes"],
                            secondaryAmplitude = w["secondaryAmplitude"],
                            secondaryPhase = w["secondaryPhase"],
                        )
                    }
                    val rawMorphTargets = LinkedHashMap<String, RawScene3DMorphTarget>()
                    obj["morphTargets"]?.obj?.map?.forEach { (mtName, mtVal) ->
                        val mtObj = mtVal.obj
                        if (mtObj != null) {
                            rawMorphTargets[mtName] = RawScene3DMorphTarget(
                                vertices = parseVec3List(mtObj["vertices"]),
                                profile = parseVec2List(mtObj["profile"]),
                            )
                        } else if (mtVal is Json.Arr) {
                            if (nType == Scene3DNodeType.Lathe) {
                                rawMorphTargets[mtName] = RawScene3DMorphTarget(profile = parseVec2List(mtVal))
                            } else {
                                rawMorphTargets[mtName] = RawScene3DMorphTarget(vertices = parseVec3List(mtVal))
                            }
                        }
                    }
                    val rawMorphWeights = LinkedHashMap<String, Json>()
                    obj["morphWeights"]?.obj?.map?.forEach { (mwName, mwVal) ->
                        if (mwVal.isScalar) rawMorphWeights[mwName] = mwVal
                    }
                    val nodeTap = when (val rawTap = obj["tap"]) {
                        is Json.Str -> RawScene3DTapRule(
                            whenState = null,
                            minX = null,
                            maxX = null,
                            node = name,
                            transitionTo = null,
                            action = rawTap.value,
                            emit = rawTap.value,
                        )
                        is Json.Obj -> RawScene3DTapRule(
                            whenState = rawTap["whenState"]?.arr?.mapNotNull { it.str },
                            minX = rawTap["minX"]?.num,
                            maxX = rawTap["maxX"]?.num,
                            minY = rawTap["minY"]?.num,
                            maxY = rawTap["maxY"]?.num,
                            node = name,
                            transitionTo = rawTap["transitionTo"]?.str,
                            action = rawTap["action"]?.str,
                            params = rawTap["params"]?.obj?.map ?: emptyMap(),
                            pressedState = rawTap["pressedState"]?.str,
                            emit = rawTap["emit"]?.str,
                        )
                        else -> null
                    }
                    if (nType == Scene3DNodeType.Tube) obj["morphTargets"]?.let { rawMts ->
                        val cLen = obj["path"]?.arr?.size ?: 0
                        val mtObj = rawMts.obj
                        if (mtObj == null) issues += Issue("$p.morphTargets", "Must be an object")
                        else for ((mtName, mtPts) in mtObj.map) {
                            if (!identifier.matches(mtName)) issues += Issue("$p.morphTargets.$mtName", "\"$mtName\" must be camelCase")
                            val pts = mtPts.arr
                            if (pts == null || pts.size != cLen || !pts.all { pt -> pt.arr?.let { it.size == 3 && it.all { c -> c.isScalar } } == true }) {
                                issues += Issue("$p.morphTargets.$mtName", "Must have $cLen [x, y, z] points matching path")
                            }
                        }
                    }
                    obj["attachTo"]?.let { rawAttach ->
                        val target = rawAttach.str
                        if (target == null || !identifier.matches(target)) issues += Issue("$p.attachTo", "Must be a node name")
                        else if (name.isNotEmpty()) deferredAttachTargets += Triple("$p.attachTo", target, name)
                    }
                    val rawLength = obj["length"]
                    if (rawLength != null) {
                        if (nType != Scene3DNodeType.Joint) issues += Issue("$p.length", "length is only for joint nodes")
                        else if (!rawLength.isScalar) issues += Issue("$p.length", "Must be a number or expression")
                    }
                    if (nType == Scene3DNodeType.Joint && (obj["materials"]?.arr?.size ?: 0) > 0) {
                        issues += Issue("$p.materials", "A joint has no surface; put materials on the nodes it moves")
                    }
                    val rawSkin = obj["skin"]?.let { sk -> parseSkin(sk, "$p.skin", nType, name, obj, issues, deferredSkinJoints) }
                    obj["children"]?.arr?.forEach { ch -> ch.obj?.get("name")?.str?.let { cn -> if (name.isNotEmpty()) parentOf[cn] = name } }
                    val children = if (obj["children"] != null) parseNodes(obj["children"], "$p.children") else emptyList()
                    out += RawScene3DNode(
                        name = name,
                        type = nType,
                        position = parseVec3(obj["position"], "$p.position", issues),
                        rotation = parseVec3(obj["rotation"], "$p.rotation", issues),
                        scale = parseVec3(obj["scale"], "$p.scale", issues),
                        pivot = parseVec3(obj["pivot"], "$p.pivot", issues),
                        length = rawLength?.takeIf { nType == Scene3DNodeType.Joint && it.isScalar },
                        skin = rawSkin,
                        visible = (obj["visible"] as? Json.Bool)?.value,
                        blendTrack = obj["blendTrack"]?.str,
                        liftTrack = obj["liftTrack"]?.str,
                        width = obj["width"],
                        height = obj["height"],
                        depth = obj["depth"],
                        radius = obj["radius"],
                        radiusXY = obj["radiusXY"],
                        radiusZ = obj["radiusZ"],
                        wave = rawWave,
                        tubeRadius = obj["tubeRadius"],
                        spineRadius = obj["spineRadius"],
                        outerRadius = obj["outerRadius"],
                        chamferRadius = obj["chamferRadius"],
                        segments = obj["segments"],
                        latSegments = obj["latSegments"],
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
                        morphTargets = rawMorphTargets,
                        morphWeights = rawMorphWeights,
                        conformTo = obj["conformTo"]?.str,
                        conformOffset = obj["conformOffset"],
                        attachTo = obj["attachTo"]?.str?.takeIf { identifier.matches(it) },
                        cols = obj["cols"],
                        rows = obj["rows"],
                        maxAngle = obj["maxAngle"],
                        curlBoost = obj["curlBoost"],
                        peel = obj["peel"],
                        arch = obj["arch"],
                        curl = obj["curl"],
                        cornerCurl = obj["cornerCurl"],
                        materials = mats,
                        tap = nodeTap,
                        pressedState = obj["pressedState"]?.str,
                        children = children,
                    )
                }
                return out
            }

            val nodes = parseNodes(root["nodes"], "scene3d.nodes")
            if (nodes.isEmpty()) issues += Issue("scene3d.nodes", "Needs at least one 3D node")
            fun isAncestor(anc: String, node: String): Boolean {
                var cur = parentOf[node]
                while (cur != null) {
                    if (cur == anc) return true
                    cur = parentOf[cur]
                }
                return false
            }
            for ((path, target, owner) in deferredAttachTargets) {
                if (target !in nodeNames) issues += Issue(path, "No node named \"$target\"")
                else if (target == owner || isAncestor(owner, target)) {
                    issues += Issue(path, "\"$owner\" can't attach to \"$target\", which it contains")
                }
            }
            for ((path, joint, owner) in deferredSkinJoints) {
                if (joint !in nodeNames) issues += Issue(path, "No node named \"$joint\"")
                else if (joint == owner || isAncestor(owner, joint)) {
                    issues += Issue(path, "\"$joint\" can't drive the skin of \"$owner\", which contains it")
                }
            }

            fun parseMaterialOverride(obj: Json.Obj): RawScene3DMaterialOverride = RawScene3DMaterialOverride(
                color = obj["color"]?.str,
                roughness = obj["roughness"],
                metalness = obj["metalness"],
                emissive = obj["emissive"]?.str,
                emissiveIntensity = obj["emissiveIntensity"],
                opacity = obj["opacity"],
                clearcoat = obj["clearcoat"],
                iridescence = obj["iridescence"],
                transmission = obj["transmission"],
                sheen = obj["sheen"],
                sheenColor = obj["sheenColor"]?.str,
                sheenRoughness = obj["sheenRoughness"],
                fur = obj["fur"],
                furDensity = obj["furDensity"],
                anisotropy = obj["anisotropy"],
                anisotropyRotation = obj["anisotropyRotation"],
            )

            val props = LinkedHashMap<String, RawScene3DProp>()
            root["props"]?.obj?.map?.forEach { (propName, propVal) ->
                val p = "scene3d.props.$propName"
                if (!identifier.matches(propName)) issues += Issue(p, "\"$propName\" must be camelCase")
                val pObj = propVal.obj ?: return@forEach
                val pType = pObj["type"]?.str ?: ""
                val defVal = pObj["default"]
                if (defVal == null) { issues += Issue("$p.default", "Needs a default value"); return@forEach }
                val values = pObj["values"]?.arr?.mapNotNull { it.str }
                props[propName] = RawScene3DProp(
                    type = pType,
                    defaultValue = defVal,
                    values = values,
                    min = pObj["min"]?.num,
                    max = pObj["max"]?.num,
                )
            }

            val variants = LinkedHashMap<String, Map<String, RawScene3DVariantOverride>>()
            root["variants"]?.obj?.map?.forEach { (propName, byValJson) ->
                val byValMap = LinkedHashMap<String, RawScene3DVariantOverride>()
                byValJson.obj?.map?.forEach { (valName, vJson) ->
                    val vObj = vJson.obj ?: return@forEach
                    val vNodes = LinkedHashMap<String, RawScene3DVariantNodeOverride>()
                    vObj["nodes"]?.obj?.map?.forEach { (nName, nJson) ->
                        val nObj = nJson.obj ?: return@forEach
                        val chMap = LinkedHashMap<Scene3DChannel, Json>()
                        var vis: Boolean? = null
                        var dStr: String? = null
                        val mWeights = LinkedHashMap<String, Json>()
                        var nMats: List<String>? = null
                        nObj.map.forEach { (k, v) ->
                            when {
                                k == "visible" -> vis = (v as? Json.Bool)?.value
                                k == "d" -> dStr = v.str
                                k == "materials" -> nMats = v.arr?.mapNotNull { it.str }
                                k.startsWith("morph.") && v.isScalar -> mWeights[k.removePrefix("morph.")] = v
                                k == "morphWeights" -> v.obj?.map?.forEach { (mk, mv) -> if (mv.isScalar) mWeights[mk] = mv }
                                else -> Scene3DChannel.fromWire(k)?.let { if (v.isScalar) chMap[it] = v }
                            }
                        }
                        vNodes[nName] = RawScene3DVariantNodeOverride(chMap, vis, dStr, mWeights, nMats)
                    }
                    val vMats = LinkedHashMap<String, RawScene3DMaterialOverride>()
                    vObj["materials"]?.obj?.map?.forEach { (mName, mJson) ->
                        mJson.obj?.let { vMats[mName] = parseMaterialOverride(it) }
                    }
                    byValMap[valName] = RawScene3DVariantOverride(vNodes, vMats)
                }
                variants[propName] = byValMap
            }

            val bindings = mutableListOf<RawScene3DBinding>()
            root["bindings"]?.arr?.forEachIndexed { i, item ->
                val p = "scene3d.bindings[$i]"
                val bObj = item.obj ?: return@forEachIndexed
                val target = bObj["target"]?.str ?: return@forEachIndexed
                val prop = bObj["prop"]?.str ?: return@forEachIndexed
                val value = bObj["expr"] ?: bObj["value"] ?: return@forEachIndexed
                if (target !in nodeNames) issues += Issue("$p.target", "No node named \"$target\"")
                bindings += RawScene3DBinding(
                    target = target,
                    prop = prop,
                    value = value,
                    additive = (bObj["additive"] as? Json.Bool)?.value,
                    motion = bObj["motion"],
                    spring = bObj["spring"],
                    whenConditions = bObj["when"]?.obj?.map,
                )
            }

            val states = LinkedHashMap<String, RawScene3DState>()
            root["states"]?.obj?.map?.forEach { (sName, sVal) ->
                val p = "scene3d.states.$sName"
                if (!identifier.matches(sName)) issues += Issue(p, "\"$sName\" must be camelCase")
                val sObj = sVal.obj ?: return@forEach
                val nodePoses = LinkedHashMap<String, Map<Scene3DChannel, Json>>()
                val nodeVisible = LinkedHashMap<String, Boolean>()
                val nodeD = LinkedHashMap<String, String>()
                val nodeMorphWeights = LinkedHashMap<String, Map<String, Json>>()
                val nodeMaterials = LinkedHashMap<String, List<String>>()
                sObj["nodes"]?.obj?.map?.forEach { (nName, nVal) ->
                    if (nName !in nodeNames) issues += Issue("$p.nodes.$nName", "No node named \"$nName\"")
                    val chMap = LinkedHashMap<Scene3DChannel, Json>()
                    val mwMap = LinkedHashMap<String, Json>()
                    nVal.obj?.map?.forEach { (chStr, chVal) ->
                        when {
                            chStr == "visible" -> {
                                val bv = (chVal as? Json.Bool)?.value
                                if (bv != null) nodeVisible[nName] = bv
                                else issues += Issue("$p.nodes.$nName.visible", "Must be a boolean")
                            }
                            chStr == "d" -> {
                                val sv = chVal.str
                                if (sv != null) nodeD[nName] = sv
                                else issues += Issue("$p.nodes.$nName.d", "Must be a path string")
                            }
                            chStr == "materials" -> {
                                val arr = chVal.arr?.mapNotNull { it.str }
                                if (arr != null) nodeMaterials[nName] = arr
                                else issues += Issue("$p.nodes.$nName.materials", "Must be a list of material names")
                            }
                            chStr == "morphWeights" -> {
                                chVal.obj?.map?.forEach { (mk, mv) -> if (mv.isScalar) mwMap[mk] = mv }
                            }
                            chStr.startsWith("morph.") -> {
                                if (chVal.isScalar) mwMap[chStr.removePrefix("morph.")] = chVal
                                else issues += Issue("$p.nodes.$nName.$chStr", "Must be a number or expression")
                            }
                            else -> {
                                val ch = Scene3DChannel.fromWire(chStr)
                                if (ch == null) issues += Issue("$p.nodes.$nName.$chStr", "Unknown channel \"$chStr\"")
                                else if (chVal.isScalar) chMap[ch] = chVal
                                else issues += Issue("$p.nodes.$nName.$chStr", "Must be a number or expression")
                            }
                        }
                    }
                    nodePoses[nName] = chMap
                    if (mwMap.isNotEmpty()) nodeMorphWeights[nName] = mwMap
                }
                val sMats = LinkedHashMap<String, RawScene3DMaterialOverride>()
                sObj["materials"]?.obj?.map?.forEach { (mName, mJson) ->
                    mJson.obj?.let { sMats[mName] = parseMaterialOverride(it) }
                }
                val sTimeline = sObj["timeline"]?.str
                if (sTimeline != null && sTimeline !in timelines) {
                    issues += Issue("$p.timeline", "No timeline named \"$sTimeline\"")
                }
                val camObj = sObj["camera"]?.obj
                states[sName] = RawScene3DState(
                    nodes = nodePoses,
                    nodeVisible = nodeVisible,
                    nodeD = nodeD,
                    nodeMorphWeights = nodeMorphWeights,
                    nodeMaterials = nodeMaterials,
                    materials = sMats,
                    timeline = sTimeline,
                    speed = sObj["speed"],
                    blendIn = BlendSpec.from(sObj["blendIn"]),
                    blendOut = BlendSpec.from(sObj["blendOut"]),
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
                    "ik", "pin", "springFollow" -> parseRigConstraint(obj, cType, p, nodeNames, ::isAncestor, issues)?.let { constraints += it }
                    else -> issues += Issue("$p.type", "Unknown constraint type \"$cType\"")
                }
            }

            val layers = mutableListOf<RawScene3DLayer>()
            root["layers"]?.let { rawLayers ->
                val arr = rawLayers.arr
                if (arr == null) issues += Issue("scene3d.layers", "Must be a list")
                else {
                    val layerNames = HashSet<String>()
                    arr.forEachIndexed { i, item ->
                        val p = "scene3d.layers[$i]"
                        val obj = item.obj ?: run { issues += Issue(p, "Must be an object"); return@forEachIndexed }
                        for (k in obj.keys) {
                            if (k !in listOf("name", "mask", "timeline", "weight", "speed", "mode", "whenState", "doc")) {
                                issues += Issue("$p.$k", "Unknown field \"$k\"")
                            }
                        }
                        val lName = obj["name"]?.str
                        if (lName == null || !identifier.matches(lName)) issues += Issue("$p.name", "Needs a camelCase name")
                        else if (!layerNames.add(lName)) issues += Issue("$p.name", "Duplicate layer name \"$lName\"")
                        val maskArr = obj["mask"]?.arr
                        val mask = mutableListOf<String>()
                        if (maskArr == null || maskArr.isEmpty()) issues += Issue("$p.mask", "Needs a non-empty list of node names")
                        else for (m in maskArr) {
                            val mn = m.str
                            if (mn == null || mn !in nodeNames) issues += Issue("$p.mask", "No node named ${if (mn != null) "\"$mn\"" else m.toString()}")
                            else mask += mn
                        }
                        val tl = obj["timeline"]
                        if (tl != null && (tl.str == null || tl.str!! !in timelines)) {
                            issues += Issue("$p.timeline", "No timeline named ${tl.str?.let { "\"$it\"" } ?: tl.toString()}")
                        }
                        for (f in listOf("weight", "speed")) {
                            val v = obj[f]
                            if (v != null && !v.isScalar) issues += Issue("$p.$f", "Must be a number or expression")
                        }
                        val mode = obj["mode"]
                        if (mode != null && mode.str != "override" && mode.str != "additive") {
                            issues += Issue("$p.mode", "Must be \"override\" or \"additive\"")
                        }
                        val ws = obj["whenState"]
                        if (ws != null && (ws.arr == null || ws.arr!!.any { it.str == null })) {
                            issues += Issue("$p.whenState", "Must be a list of state names")
                        }
                        if (lName != null && mask.isNotEmpty()) {
                            layers += RawScene3DLayer(
                                name = lName,
                                mask = mask,
                                timeline = tl?.str?.takeIf { it in timelines },
                                weight = obj["weight"]?.takeIf { it.isScalar },
                                speed = obj["speed"]?.takeIf { it.isScalar },
                                mode = mode?.str,
                                whenState = ws?.arr?.mapNotNull { it.str },
                            )
                        }
                    }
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
                    params = obj["params"]?.obj?.map ?: emptyMap(),
                    blendIn = BlendSpec.from(obj["blendIn"]),
                    blendOut = BlendSpec.from(obj["blendOut"]),
                    then = obj["then"]?.str,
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
            val pressRules = mutableListOf<RawScene3DPressRule>()
            var hoverConfig: RawScene3DHoverConfig? = null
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
                        minY = o["minY"]?.num,
                        maxY = o["maxY"]?.num,
                        node = o["node"]?.str,
                        transitionTo = o["transitionTo"]?.str,
                        action = o["action"]?.str,
                        params = o["params"]?.obj?.map ?: emptyMap(),
                        pressedState = o["pressedState"]?.str,
                        emit = o["emit"]?.str,
                    )
                }
                inter["press"]?.arr?.forEach { item ->
                    val o = item.obj ?: return@forEach
                    pressRules += RawScene3DPressRule(
                        whenState = o["whenState"]?.arr?.mapNotNull { it.str },
                        node = o["node"]?.str,
                        minX = o["minX"]?.num,
                        maxX = o["maxX"]?.num,
                        minY = o["minY"]?.num,
                        maxY = o["maxY"]?.num,
                        pressedState = o["state"]?.str ?: o["pressedState"]?.str,
                        emit = o["emit"]?.str,
                    )
                }
                inter["hover"]?.let { hVal ->
                    when (hVal) {
                        is Json.Bool -> hoverConfig = RawScene3DHoverConfig(enabled = hVal.value)
                        is Json.Obj -> hoverConfig = RawScene3DHoverConfig(
                            enabled = (hVal["enabled"] as? Json.Bool)?.value ?: true,
                            state = hVal["state"]?.str,
                            enterAction = hVal["enterAction"]?.str,
                            leaveAction = hVal["leaveAction"]?.str,
                        )
                        else -> Unit
                    }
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
                toneMapping = toneMapping?.str?.takeIf { ToneMapping.isToneMapping(it) },
                dither = (dither as? Json.Bool)?.value != false,
                edrHeadroomMax = edrHeadroomMax?.num?.takeIf { it in 1.0..16.0 } ?: 1.0,
                wind = wind,
                backdrop = root["backdrop"]?.str,
                camera = camera,
                lights = lights,
                materials = materials,
                props = props,
                variants = variants,
                bindings = bindings,
                nodes = nodes,
                initialState = initialState,
                states = states,
                transitions = transitions,
                constraints = constraints,
                layers = layers,
                actions = actions,
                idle = idle,
                orbit = orbit,
                tapRules = tapRules,
                pressRules = pressRules,
                hover = hoverConfig,
                flight = flight,
                shadow = shadow,
            )
        }

        private fun parseSkin(
            raw: Json,
            sp: String,
            nType: Scene3DNodeType,
            owner: String,
            nodeObj: Json.Obj,
            issues: MutableList<Issue>,
            deferredJoints: MutableList<Triple<String, String, String>>,
        ): RawScene3DSkin? {
            if (nType !in skinnableTypes) {
                issues += Issue(sp, "skin needs a surface that bends: one of ${skinnableTypes.joinToString(", ") { it.wire }}")
            }
            val sk = raw.obj ?: run { issues += Issue(sp, "Must be an object"); return null }
            for (k in sk.keys) if (k !in listOf("joints", "weights", "influences", "falloff")) issues += Issue("$sp.$k", "Unknown field \"$k\"")
            val jointsArr = sk["joints"]?.arr
            val joints = jointsArr?.mapNotNull { it.str }
            if (jointsArr == null || jointsArr.isEmpty() || joints!!.size != jointsArr.size) {
                issues += Issue("$sp.joints", "Needs a non-empty list of joint names")
            } else {
                if (joints.toSet().size != joints.size) issues += Issue("$sp.joints", "Lists a joint twice")
                for (j in joints) deferredJoints += Triple("$sp.joints", j, owner)
            }
            var weights: List<List<Double>>? = null
            val w = sk["weights"]
            if (w != null && w.str != "auto") {
                val vCount = nodeObj["vertices"]?.arr?.size ?: -1
                val jCount = joints?.size ?: 0
                val rows = w.arr?.map { row -> denseScene3DSkinWeightRow(row, jCount) }
                val valid = rows != null && rows.size == vCount && rows.all { it != null }
                if (nType != Scene3DNodeType.Mesh) {
                    issues += Issue("$sp.weights", "Only a mesh can list weights; use \"auto\" for generated surfaces")
                } else if (!valid) {
                    issues += Issue(
                        "$sp.weights",
                        "Must have $vCount rows (one per vertex), each $jCount non-negative numbers (one per joint) or " +
                            "[jointIndex, weight] pairs with distinct indices from 0 to ${jCount - 1}",
                    )
                } else {
                    weights = rows!!.map { it!! }
                }
            }
            val inf = sk["influences"]
            val infNum = inf?.num
            if (inf != null && !(infNum != null && infNum == kotlin.math.floor(infNum) && infNum >= 1.0 && infNum <= 4.0)) {
                issues += Issue("$sp.influences", "Must be a whole number from 1 to 4")
            }
            val fo = sk["falloff"]
            val foNum = fo?.num
            if (fo != null && !(foNum != null && foNum > 0.0 && foNum <= 16.0)) {
                issues += Issue("$sp.falloff", "Must be a number above 0 and at most 16")
            }
            if (joints.isNullOrEmpty()) return null
            return RawScene3DSkin(joints = joints, weights = weights, influences = infNum, falloff = foNum)
        }

        private fun parseRigConstraint(
            c: Json.Obj,
            type: String,
            p: String,
            nodeNames: Set<String>,
            isAncestor: (String, String) -> Boolean,
            issues: MutableList<Issue>,
        ): RawScene3DConstraint? {
            val allowed = when (type) {
                "ik" -> listOf("type", "chain", "target", "pole", "end", "weight", "doc")
                "pin" -> listOf("type", "node", "position", "axes", "weight", "doc")
                else -> listOf("type", "node", "stiffness", "damping", "mass", "mode", "tip", "maxAngle", "maxDistance", "weight", "doc")
            }
            for (k in c.keys) if (k !in allowed) issues += Issue("$p.$k", "Unknown field \"$k\" for $type")
            fun needNode(field: String, optional: Boolean = false): String? {
                val v = c[field]
                if (v == null && optional) return null
                val s = v?.str
                if (s == null || s !in nodeNames) {
                    issues += Issue("$p.$field", "No node named ${if (s != null) "\"$s\"" else (v?.toString() ?: "undefined")}")
                    return null
                }
                return s
            }
            val weight = c["weight"]
            if (weight != null && !weight.isScalar) issues += Issue("$p.weight", "Must be a number or expression")
            val scalarWeight = weight?.takeIf { it.isScalar }
            when (type) {
                "ik" -> {
                    val chain = c["chain"]?.arr?.mapNotNull { it.str }
                    if (chain == null || chain.size != 2 || c["chain"]?.arr?.size != 2) {
                        issues += Issue("$p.chain", "Needs exactly two node names: [upper, lower] (e.g. thigh, shin)")
                        return null
                    }
                    val (upper, lower) = chain
                    for (n in chain) if (n !in nodeNames) issues += Issue("$p.chain", "No node named \"$n\"")
                    var ok = upper in nodeNames && lower in nodeNames
                    if (ok && !isAncestor(upper, lower)) {
                        issues += Issue("$p.chain", "\"$lower\" must be a descendant of \"$upper\"")
                        ok = false
                    }
                    val end = needNode("end", optional = true)
                    if (end != null && lower in nodeNames && !isAncestor(lower, end)) {
                        issues += Issue("$p.end", "\"$end\" must be a descendant of \"$lower\"")
                        ok = false
                    }
                    val target = needNode("target")
                    if (target != null && upper in nodeNames && (target == upper || isAncestor(upper, target))) {
                        issues += Issue("$p.target", "The IK target \"$target\" can't sit inside the chain it moves; parent it outside \"$upper\"")
                        ok = false
                    }
                    val pole = needNode("pole", optional = true)
                    if (pole != null && upper in nodeNames && (pole == upper || isAncestor(upper, pole))) {
                        issues += Issue("$p.pole", "The pole \"$pole\" can't sit inside the chain it aims")
                        ok = false
                    }
                    if (!ok || target == null) return null
                    return RawScene3DConstraint.IK(upper, lower, target, pole, end, scalarWeight)
                }
                "pin" -> {
                    val node = needNode("node")
                    val position = c["position"]?.let { parseVec3(it, "$p.position", issues) }
                    val axes = c["axes"]
                    if (axes != null && (axes.str == null || !axesPattern.matches(axes.str!!))) {
                        issues += Issue("$p.axes", "Must name world axes, e.g. \"xyz\" or \"xz\"")
                    }
                    if (node == null) return null
                    return RawScene3DConstraint.Pin(node, position, axes?.str?.takeIf { axesPattern.matches(it) }, scalarWeight)
                }
                else -> {
                    val node = needNode("node")
                    for (f in listOf("stiffness", "damping", "mass", "maxAngle", "maxDistance")) {
                        val v = c[f]
                        if (v != null && !v.isScalar) issues += Issue("$p.$f", "Must be a number or expression")
                    }
                    val mode = c["mode"]
                    if (mode != null && mode.str != "rotate" && mode.str != "translate") {
                        issues += Issue("$p.mode", "Must be \"rotate\" or \"translate\"")
                    }
                    val tip = c["tip"]?.let { parseVec3(it, "$p.tip", issues) }
                    if (node == null) return null
                    fun sc(f: String) = c[f]?.takeIf { it.isScalar }
                    return RawScene3DConstraint.SpringFollow(
                        node, sc("stiffness"), sc("damping"), sc("mass"), mode?.str, tip, sc("maxAngle"), sc("maxDistance"), scalarWeight,
                    )
                }
            }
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
    val sheen: Double = 0.0,
    val sheenColor: List<Double> = listOf(1.0, 1.0, 1.0, 1.0),
    val sheenRoughness: Double = 0.5,
    val fur: Double = 0.0,
    val furDensity: Double = 160.0,
    val furClump: Double = 0.4,
    val furStiffness: Double = 0.5,
    val furDamping: Double = 0.35,
    val furFlow: Double = 0.0,
    val furFlowRotation: Double = 0.0,
    val furComb: Double = 0.0,
    val furSeam: Double = 1.0,
    val furCurl: Double = 0.25,
    val furStrands: Double = 0.5,
    val anisotropy: Double = 0.0,
    val anisotropyRotation: Double = 0.0,
    val transmission: Double = 0.0,
    val ior: Double = 1.5,
    val thickness: Double = 0.5,
    val dispersion: Double = 0.0,
    val attenuationColor: List<Double> = listOf(1.0, 1.0, 1.0, 1.0),
    val attenuationDistance: Double = 2.5,
    val wrap: String,
    val doubleSided: Boolean,
    val componentSync: RawScene3DComponentSync? = null,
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
    var waveLobes: Double = 6.0,
    var waveAmplitude: Double = 0.0,
    var wavePhase: Double = 0.0,
    var waveSecondaryLobes: Double = 0.0,
    var waveSecondaryAmplitude: Double = 0.0,
    var waveSecondaryPhase: Double = 0.0,
    var d: String? = null,
    var morphWeights: MutableMap<String, Double> = LinkedHashMap(),
    var materials: List<String>? = null,
    var peelForward: Boolean = true,
    var visible: Boolean = true,
) {
    fun deepCopy(): Scene3DNodeTransform = copy(
        morphWeights = LinkedHashMap(morphWeights),
        materials = materials?.toList(),
    )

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
        Scene3DChannel.WaveLobes -> waveLobes
        Scene3DChannel.WaveAmplitude -> waveAmplitude
        Scene3DChannel.WavePhase -> wavePhase
        Scene3DChannel.WaveSecondaryLobes -> waveSecondaryLobes
        Scene3DChannel.WaveSecondaryAmplitude -> waveSecondaryAmplitude
        Scene3DChannel.WaveSecondaryPhase -> waveSecondaryPhase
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
            Scene3DChannel.WaveLobes -> waveLobes = value
            Scene3DChannel.WaveAmplitude -> waveAmplitude = value
            Scene3DChannel.WavePhase -> wavePhase = value
            Scene3DChannel.WaveSecondaryLobes -> waveSecondaryLobes = value
            Scene3DChannel.WaveSecondaryAmplitude -> waveSecondaryAmplitude = value
            Scene3DChannel.WaveSecondaryPhase -> waveSecondaryPhase = value
        }
    }

    fun getChannel(prop: String): Double? {
        if (prop.startsWith("morph.")) return morphWeights[prop.removePrefix("morph.")] ?: 0.0
        val ch = Scene3DChannel.fromWire(prop) ?: return null
        return get(ch)
    }

    fun setChannel(prop: String, value: Double): Boolean {
        if (prop.startsWith("morph.")) {
            morphWeights[prop.removePrefix("morph.")] = value
            return true
        }
        val ch = Scene3DChannel.fromWire(prop) ?: return false
        set(ch, value)
        return true
    }
}

data class Scene3DExtrudeShape(
    val outer: List<Vec2>,
    val holes: List<List<Vec2>> = emptyList(),
)

/** Resolved linear-blend skin binding (spec/scene3d.md §5.5). */
data class Scene3DSkin(
    val joints: List<String>,
    /** Explicit per-source-vertex weights (`mesh` only), one row per vertex, one column per joint. */
    val weights: List<List<Double>>? = null,
    val influences: Int = 4,
    val falloff: Double = 4.0,
)

data class Scene3DNode(
    val name: String,
    val type: Scene3DNodeType,
    val base: Scene3DNodeTransform,
    /** Local rotation/scale center (default `[0, 0, 0]`). */
    val pivot: Vec3 = Vec3(0.0, 0.0, 0.0),
    /** Joint bone length along local `+Y` (0 when unset). */
    val length: Double = 0.0,
    val skin: Scene3DSkin? = null,
    val blendTrack: String,
    val liftTrack: String?,
    val width: Double,
    val height: Double,
    val depth: Double,
    val radius: Double,
    val radiusXY: Double = 0.5,
    val radiusZ: Double = 0.5,
    val wave: Scene3DWave = Scene3DWave(),
    val tubeRadius: Double = 0.12,
    val spineRadius: Double,
    val outerRadius: Double,
    val chamferRadius: Double,
    val segments: Int = 64,
    val latSegments: Int = 56,
    val tubeSegments: Int = 28,
    val flatShading: Boolean = false,
    val profile: List<Vec2> = emptyList(),
    val points: List<Vec2> = emptyList(),
    val holes: List<List<Vec2>> = emptyList(),
    val shapes: List<Scene3DExtrudeShape> = emptyList(),
    val d: String? = null,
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
    val morphTargets: Map<String, Scene3DMorphTarget> = emptyMap(),
    val conformTo: String? = null,
    val conformOffset: Double = 0.0,
    /** Node whose geometry this one must stay touching (diagnostics only; spec/scene3d.md §5.6). */
    val attachTo: String? = null,
    val cols: Int,
    val rows: Int,
    val maxAngle: Double,
    val curlBoost: Double,
    val materials: List<String>,
    val tap: RawScene3DTapRule? = null,
    val pressedState: String? = null,
    val parentName: String? = null,
    val children: List<Scene3DNode>,
) {
    /** Skin weights per submesh (Scene3DRig), cached on this node instance. */
    internal val skinWeightCache = java.util.concurrent.ConcurrentHashMap<String, Scene3DSkinWeights>()
}

data class Scene3DStatePose(
    val nodes: Map<String, Scene3DNodeTransform>,
    val materials: Map<String, Scene3DMaterial> = emptyMap(),
    val timeline: String? = null,
    val speed: Double = 1.0,
    val blendIn: BlendSpec? = null,
    val blendOut: BlendSpec? = null,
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

/** Rig constraints (spec/scene3d.md §6.3.1), solved once per rendered frame on the final pose by [Scene3DRig.solve]. */
sealed class Scene3DRigConstraint {
    abstract val node: String

    data class IK(
        val upper: String,
        val lower: String,
        val target: String,
        val pole: String? = null,
        val end: String? = null,
        val weight: Double = 1.0,
    ) : Scene3DRigConstraint() {
        override val node: String get() = lower
    }

    data class Pin(
        override val node: String,
        /** World position held (default: the node's bind-pose world pivot). */
        val position: Vec3? = null,
        val axes: String = "xyz",
        val weight: Double = 1.0,
    ) : Scene3DRigConstraint()

    data class SpringFollow(
        override val node: String,
        val stiffness: Double = 180.0,
        val damping: Double = 12.0,
        val mass: Double = 1.0,
        /** `rotate` (default) or `translate`. */
        val mode: String = "rotate",
        val tip: Vec3? = null,
        val maxAngle: Double = 1.0,
        val maxDistance: Double = 0.25,
        val weight: Double = 1.0,
    ) : Scene3DRigConstraint()
}

/** An animation layer (spec/scene3d.md §6.7). */
data class Scene3DLayer(
    val name: String,
    val mask: List<String>,
    val timeline: String? = null,
    val weight: Double = 1.0,
    val speed: Double = 1.0,
    /** `override` (default) or `additive`. */
    val mode: String = "override",
    val whenState: List<String>? = null,
) {
    /** Whether the layer plays in [state] (`whenState` unset means every state). */
    fun activeIn(state: String): Boolean = whenState == null || state in whenState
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
    var materials: MutableMap<String, Scene3DMaterial>? = null,
    /** Set by [Scene3DRig.solve]: rig constraints already ran on this pose, so another solve leaves it as is. */
    var rigSolved: Boolean = false,
)

data class Scene3DMeshData(
    val positions: DoubleArray,
    val normals: DoubleArray,
    val uvs: DoubleArray,
    val indices: IntArray,
    val materialSlot: Int = 0,
)

data class Scene3DRaycastHit(
    val node: String,
    val distance: Double,
    val point: Vec3,
    val chain: List<String>,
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
    /** RFC-11 view transform (`pbrNeutral`, `agx`, `aces2`, `none`); null renders as `pbrNeutral`. */
    val toneMapping: String? = null,
    val dither: Boolean = true,
    /** How far above SDR white highlights may go on an EDR display; Android renders SDR (headroom 1) whatever this says. */
    val edrHeadroomMax: Double = 1.0,
    /** The scene's wind (spec/scene3d.md §4.1, Fur motion); null when it sets none. */
    val wind: Scene3DWind? = null,
    val backdropSlot: String? = null,
    val backdropComponent: String? = null,
    val backdropProcedural: String? = null,
    val camera: Scene3DCamera,
    val lights: List<Scene3DLight>,
    val materials: Map<String, Scene3DMaterial>,
    val props: Map<String, RawScene3DProp> = emptyMap(),
    val resolvedProps: Map<String, Json> = emptyMap(),
    val variants: Map<String, Map<String, RawScene3DVariantOverride>> = emptyMap(),
    val bindings: List<RawScene3DBinding> = emptyList(),
    val nodes: List<Scene3DNode>,
    val nodeMap: Map<String, Scene3DNode>,
    val initialState: String,
    val states: Map<String, Scene3DStatePose>,
    val transitions: List<RawScene3DTransition>,
    /** Channel constraints, re-applied after every pose stage. */
    val constraints: List<Scene3DConstraint>,
    val actions: Map<String, RawScene3DAction>,
    val idle: Scene3DIdle? = null,
    val orbit: Scene3DOrbitConfig?,
    val tapRules: List<RawScene3DTapRule>,
    val pressRules: List<RawScene3DPressRule> = emptyList(),
    val hover: RawScene3DHoverConfig? = null,
    val flight: RawScene3DFlight?,
    val shadow: Scene3DShadow? = null,
    /** Rig constraints (`ik`, `pin`, `springFollow`) in document order, solved once per rendered frame. */
    val rigConstraints: List<Scene3DRigConstraint> = emptyList(),
    /** Animation layers (spec/scene3d.md §6.7). */
    val layers: List<Scene3DLayer> = emptyList(),
) {
    /** Bind matrices and parents (Scene3DRig), cached on this scene instance. */
    @Volatile internal var rigBindCache: Map<String, DoubleArray>? = null
}

// MARK: - Evaluator (matches web/src/scene3d.ts)

object Scene3DEvaluator {
    fun resolveProps(raw: RawScene3D, overrides: Map<String, Json> = emptyMap()): Map<String, Json> {
        val out = LinkedHashMap<String, Json>()
        for ((name, decl) in raw.props) {
            val cand = overrides[name] ?: decl.defaultValue
            val resolved = when (decl.type) {
                "enum" -> if (cand is Json.Str && (decl.values == null || cand.value in decl.values)) cand else decl.defaultValue
                "boolean" -> if (cand is Json.Bool) cand else decl.defaultValue
                "number" -> {
                    val v = cand.num ?: decl.defaultValue.num ?: 0.0
                    val clamped = v.let { x -> decl.min?.let { max(it, x) } ?: x }
                        .let { x -> decl.max?.let { min(it, x) } ?: x }
                    Json.Num(clamped)
                }
                else -> cand
            }
            out[name] = resolved
        }
        return out
    }

    private fun applyMaterialOverride(
        base: Scene3DMaterial,
        ov: RawScene3DMaterialOverride,
        scope: Map<String, Double>,
        resolveColor: ColorResolver?,
        colorSlots: Map<String, List<Double>>,
    ): Scene3DMaterial {
        val colorRes = ov.color?.let { resolveColorSpec(it, resolveColor, colorSlots) }
        val emRes = ov.emissive?.let { resolveColorSpec(it, resolveColor, colorSlots).first }
        return base.copy(
            color = colorRes?.first ?: base.color,
            colorSlot = if (ov.color != null) colorRes?.second else base.colorSlot,
            roughness = ov.roughness?.let { evalScalar(it, scope, base.roughness) } ?: base.roughness,
            metalness = ov.metalness?.let { evalScalar(it, scope, base.metalness) } ?: base.metalness,
            emissive = emRes ?: base.emissive,
            emissiveIntensity = ov.emissiveIntensity?.let { max(0.0, evalScalar(it, scope, base.emissiveIntensity)) } ?: base.emissiveIntensity,
            opacity = ov.opacity?.let { evalScalar(it, scope, base.opacity).coerceIn(0.0, 1.0) } ?: base.opacity,
            clearcoat = ov.clearcoat?.let { evalScalar(it, scope, base.clearcoat).coerceIn(0.0, 1.0) } ?: base.clearcoat,
            iridescence = ov.iridescence?.let { evalScalar(it, scope, base.iridescence).coerceIn(0.0, 1.0) } ?: base.iridescence,
            transmission = ov.transmission?.let { evalScalar(it, scope, base.transmission).coerceIn(0.0, 1.0) } ?: base.transmission,
            sheen = ov.sheen?.let { evalScalar(it, scope, base.sheen).coerceIn(0.0, 1.0) } ?: base.sheen,
            sheenColor = ov.sheenColor?.let { resolveColorSpec(it, resolveColor, colorSlots).first } ?: base.sheenColor,
            sheenRoughness = ov.sheenRoughness?.let { evalScalar(it, scope, base.sheenRoughness).coerceIn(0.0, 1.0) } ?: base.sheenRoughness,
            fur = ov.fur?.let { max(0.0, evalScalar(it, scope, base.fur)) } ?: base.fur,
            furDensity = ov.furDensity?.let { max(1.0, evalScalar(it, scope, base.furDensity)) } ?: base.furDensity,
            anisotropy = ov.anisotropy?.let { evalScalar(it, scope, base.anisotropy).coerceIn(0.0, 1.0) } ?: base.anisotropy,
            anisotropyRotation = ov.anisotropyRotation?.let { evalScalar(it, scope, base.anisotropyRotation) } ?: base.anisotropyRotation,
        )
    }

    fun prepare(
        document: Document,
        params: Map<String, Double> = emptyMap(),
        resolveColor: ColorResolver? = null,
        colorSlots: Map<String, List<Double>> = emptyMap(),
        props: Map<String, Json> = emptyMap(),
    ): Scene3D {
        val raw = document.scene3d ?: throw PrepareException(listOf(Issue("scene3d", "Document has no scene3d")))
        val resolvedProps = resolveProps(raw, props)
        val scope = LinkedHashMap<String, Double>()
        scope["unit"] = 1.0
        for ((k, p) in document.params) scope[k] = p.default
        for ((k, v) in params) scope[k] = v
        for ((k, v) in resolvedProps) {
            when (v) {
                is Json.Num -> scope[k] = v.value
                is Json.Bool -> scope[k] = if (v.value) 1.0 else 0.0
                else -> Unit
            }
        }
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
        val themeMaterials = document.theme?.materials ?: emptyMap()
        for ((name, declared) in raw.materials) {
            val m = declared.applyingUse(themeMaterials)
            val (rgba, slot) = resolveColorSpec(m.color, resolveColor, colorSlots)
            val emissiveRgba = if (m.emissive != null) resolveColorSpec(m.emissive, resolveColor, colorSlots).first else listOf(0.0, 0.0, 0.0, 1.0)
            val attenRgba = if (m.attenuationColor != null) resolveColorSpec(m.attenuationColor, resolveColor, colorSlots).first else listOf(1.0, 1.0, 1.0, 1.0)
            val sheenRgba = if (m.sheenColor != null) resolveColorSpec(m.sheenColor, resolveColor, colorSlots).first else listOf(1.0, 1.0, 1.0, 1.0)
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
                sheen = min(1.0, max(0.0, evalScalar(m.sheen, scope, 0.0))),
                sheenColor = sheenRgba,
                sheenRoughness = min(1.0, max(0.0, evalScalar(m.sheenRoughness, scope, 0.5))),
                fur = max(0.0, evalScalar(m.fur, scope, 0.0)),
                furDensity = max(1.0, evalScalar(m.furDensity, scope, 160.0)),
                furClump = evalScalar(m.furClump, scope, 0.4).coerceIn(0.0, 1.0),
                furStiffness = evalScalar(m.furStiffness, scope, 0.5).coerceIn(0.0, 1.0),
                furDamping = evalScalar(m.furDamping, scope, 0.35).coerceIn(0.0, 1.0),
                furFlow = evalScalar(m.furFlow, scope, 0.0).coerceIn(0.0, 1.0),
                furFlowRotation = evalScalar(m.furFlowRotation, scope, 0.0),
                furComb = evalScalar(m.furComb, scope, 0.0).coerceIn(0.0, 1.0),
                furSeam = max(0.0, evalScalar(m.furSeam, scope, 1.0)),
                furCurl = evalScalar(m.furCurl, scope, 0.25).coerceIn(0.0, 1.0),
                furStrands = evalScalar(m.furStrands, scope, 0.5).coerceIn(0.0, 1.0),
                anisotropy = min(1.0, max(0.0, evalScalar(m.anisotropy, scope, 0.0))),
                anisotropyRotation = evalScalar(m.anisotropyRotation, scope, 0.0),
                transmission = min(1.0, max(0.0, evalScalar(m.transmission, scope, 0.0))),
                ior = min(2.5, max(1.0, evalScalar(m.ior, scope, 1.5))),
                thickness = max(0.0, evalScalar(m.thickness, scope, 0.5)),
                dispersion = max(0.0, evalScalar(m.dispersion, scope, 0.0)),
                attenuationColor = attenRgba,
                attenuationDistance = max(0.01, evalScalar(m.attenuationDistance, scope, 2.5)),
                wrap = m.wrap ?: "clamp",
                doubleSided = m.doubleSided ?: false,
                componentSync = m.componentSync,
            )
        }

        // Apply active variant material overrides
        val activeVariants = mutableListOf<RawScene3DVariantOverride>()
        for ((propName, byVal) in raw.variants) {
            val pVal = resolvedProps[propName] ?: continue
            val key = when (pVal) {
                is Json.Str -> pVal.value
                is Json.Bool -> if (pVal.value) "true" else "false"
                is Json.Num -> if (pVal.value == pVal.value.toLong().toDouble()) pVal.value.toLong().toString() else pVal.value.toString()
                else -> continue
            }
            byVal[key]?.let { ov ->
                activeVariants += ov
                for ((mName, mOv) in ov.materials) {
                    materials[mName]?.let { baseMat ->
                        materials[mName] = applyMaterialOverride(baseMat, mOv, scope, resolveColor, colorSlots)
                    }
                }
            }
        }

        val nodeMap = LinkedHashMap<String, Scene3DNode>()
        fun resolveNode(n: RawScene3DNode, parentName: String?): Scene3DNode {
            val pos = evalVec3(n.position, scope, Vec3(0.0, 0.0, 0.0))
            val rot = evalVec3(n.rotation, scope, Vec3(0.0, 0.0, 0.0))
            val scl = evalVec3(n.scale, scope, Vec3(1.0, 1.0, 1.0))
            val children = n.children.map { resolveNode(it, n.name) }
            val curveSegs = evalScalar(n.curveSegments, scope, 24.0).roundToInt().coerceIn(4, 96)
            val bevelSegs = evalScalar(n.bevelSegments, scope, 8.0).roundToInt().coerceIn(1, 24)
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
            val radiusVal = evalScalar(n.radius, scope, 0.5)
            val radiusXYVal = evalScalar(n.radiusXY, scope, radiusVal)
            val radiusZVal = evalScalar(n.radiusZ, scope, radiusXYVal)
            val waveVal = Scene3DWave(
                lobes = evalScalar(n.wave?.lobes, scope, 6.0),
                amplitude = evalScalar(n.wave?.amplitude, scope, 0.0),
                phase = evalScalar(n.wave?.phase, scope, 0.0),
                secondaryLobes = evalScalar(n.wave?.secondaryLobes, scope, 0.0),
                secondaryAmplitude = evalScalar(n.wave?.secondaryAmplitude, scope, 0.0),
                secondaryPhase = evalScalar(n.wave?.secondaryPhase, scope, 0.0),
            )
            val resolvedMorphTargets = LinkedHashMap<String, Scene3DMorphTarget>()
            for ((mtName, mtRaw) in n.morphTargets) {
                resolvedMorphTargets[mtName] = Scene3DMorphTarget(
                    vertices = mtRaw.vertices?.map { evalVec3(it, scope, Vec3(0.0, 0.0, 0.0)) },
                    profile = mtRaw.profile?.map { Vec2(evalScalar(it.x, scope, 0.0), evalScalar(it.y, scope, 0.0)) },
                )
            }
            val baseMorphWeights = LinkedHashMap<String, Double>()
            for ((mwName, mwRaw) in n.morphWeights) baseMorphWeights[mwName] = evalScalar(mwRaw, scope, 0.0)
            val baseTransform = Scene3DNodeTransform(
                translateX = pos.x, translateY = pos.y, translateZ = pos.z,
                rotateX = rot.x, rotateY = rot.y, rotateZ = rot.z,
                scaleX = scl.x, scaleY = scl.y, scaleZ = scl.z,
                peel = evalScalar(n.peel, scope, 0.0),
                arch = evalScalar(n.arch, scope, 0.0),
                curl = evalScalar(n.curl, scope, 0.0),
                cornerCurl = evalScalar(n.cornerCurl, scope, 0.0),
                waveLobes = waveVal.lobes,
                waveAmplitude = waveVal.amplitude,
                wavePhase = waveVal.phase,
                waveSecondaryLobes = waveVal.secondaryLobes,
                waveSecondaryAmplitude = waveVal.secondaryAmplitude,
                waveSecondaryPhase = waveVal.secondaryPhase,
                d = n.d,
                morphWeights = baseMorphWeights,
                visible = n.visible ?: true,
            )
            var resolvedNodeMaterials = n.materials
            for (ov in activeVariants) {
                ov.nodes[n.name]?.let { nOv ->
                    nOv.channels.forEach { (ch, expr) -> baseTransform[ch] = evalScalar(expr, scope, baseTransform[ch]) }
                    nOv.visible?.let { baseTransform.visible = it }
                    nOv.d?.let { baseTransform.d = it }
                    nOv.morphWeights.forEach { (mk, mv) -> baseTransform.morphWeights[mk] = evalScalar(mv, scope, 0.0) }
                    nOv.materials?.let {
                        resolvedNodeMaterials = it
                        baseTransform.materials = it
                    }
                }
            }
            val finalWave = if (n.type == Scene3DNodeType.WaveSphere) {
                Scene3DWave(
                    lobes = baseTransform.waveLobes,
                    amplitude = baseTransform.waveAmplitude,
                    phase = baseTransform.wavePhase,
                    secondaryLobes = baseTransform.waveSecondaryLobes,
                    secondaryAmplitude = baseTransform.waveSecondaryAmplitude,
                    secondaryPhase = baseTransform.waveSecondaryPhase,
                )
            } else waveVal
            val defaultCols = if (n.type == Scene3DNodeType.Plane) 1.0 else 22.0
            val defaultRows = if (n.type == Scene3DNodeType.Plane) 1.0 else 14.0
            val resolved = Scene3DNode(
                name = n.name,
                type = n.type,
                base = baseTransform,
                pivot = evalVec3(n.pivot, scope, Vec3(0.0, 0.0, 0.0)),
                length = max(0.0, evalScalar(n.length, scope, 0.0)),
                skin = n.skin?.takeIf { it.joints.isNotEmpty() }?.let { sk ->
                    Scene3DSkin(
                        joints = sk.joints.toList(),
                        weights = sk.weights?.map { it.toList() },
                        influences = max(1, min(4, jsRound(sk.influences ?: 4.0))),
                        falloff = sk.falloff ?: 4.0,
                    )
                },
                blendTrack = n.blendTrack ?: "x-pose",
                liftTrack = n.liftTrack,
                width = evalScalar(n.width, scope, 1.0),
                height = evalScalar(n.height, scope, 1.0),
                depth = evalScalar(n.depth, scope, 1.0),
                radius = radiusVal,
                radiusXY = radiusXYVal,
                radiusZ = radiusZVal,
                wave = finalWave,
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
                            Scene3DNodeType.WaveSphere -> 128.0
                            Scene3DNodeType.Sphere -> 48.0
                            Scene3DNodeType.Torus, Scene3DNodeType.Lathe -> 64.0
                            else -> 72.0
                        },
                    ).roundToInt(),
                ),
                latSegments = max(
                    6,
                    evalScalar(
                        n.latSegments,
                        scope,
                        if (n.type == Scene3DNodeType.WaveSphere) 56.0 else 32.0,
                    ).roundToInt(),
                ),
                tubeSegments = max(3, evalScalar(n.tubeSegments, scope, 28.0).roundToInt()),
                flatShading = n.flatShading ?: (n.type == Scene3DNodeType.Mesh),
                profile = n.profile.orEmpty().map { Vec2(evalScalar(it.x, scope, 0.0), evalScalar(it.y, scope, 0.0)) },
                points = resolvedPoints,
                holes = resolvedHoles,
                shapes = resolvedShapes,
                d = n.d,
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
                morphTargets = resolvedMorphTargets,
                conformTo = n.conformTo,
                conformOffset = evalScalar(n.conformOffset, scope, 0.005),
                attachTo = n.attachTo,
                cols = max(1, evalScalar(n.cols, scope, defaultCols).roundToInt()),
                rows = max(1, evalScalar(n.rows, scope, defaultRows).roundToInt()),
                maxAngle = evalScalar(n.maxAngle, scope, 140.0 * PI / 180.0),
                curlBoost = evalScalar(n.curlBoost, scope, 0.58),
                materials = resolvedNodeMaterials,
                tap = n.tap,
                pressedState = n.pressedState,
                parentName = parentName,
                children = children,
            )
            nodeMap[resolved.name] = resolved
            return resolved
        }
        val nodes = raw.nodes.map { resolveNode(it, null) }

        val states = LinkedHashMap<String, Scene3DStatePose>()
        for ((sName, st) in raw.states) {
            val sNodes = LinkedHashMap<String, Scene3DNodeTransform>()
            for ((nName, node) in nodeMap) {
                val t = node.base.deepCopy()
                st.nodes[nName]?.forEach { (ch, expr) -> t[ch] = evalScalar(expr, scope, t[ch]) }
                st.nodeVisible[nName]?.let { t.visible = it }
                st.nodeD[nName]?.let { t.d = it }
                st.nodeMorphWeights[nName]?.forEach { (mk, mv) -> t.morphWeights[mk] = evalScalar(mv, scope, 0.0) }
                st.nodeMaterials[nName]?.let { t.materials = it }
                sNodes[nName] = t
            }
            val sMats = LinkedHashMap<String, Scene3DMaterial>()
            for ((mName, mOv) in st.materials) {
                materials[mName]?.let { baseMat ->
                    sMats[mName] = applyMaterialOverride(baseMat, mOv, scope, resolveColor, colorSlots)
                }
            }
            states[sName] = Scene3DStatePose(
                nodes = sNodes,
                materials = sMats,
                timeline = st.timeline,
                speed = max(0.05, evalScalar(st.speed, scope, 1.0)),
                blendIn = st.blendIn,
                blendOut = st.blendOut,
                cameraPosition = evalVec3(st.cameraPosition, scope, camera.position),
                cameraLookAt = evalVec3(st.cameraLookAt, scope, camera.lookAt),
                cameraFov = evalScalar(st.cameraFov, scope, camera.fov),
            )
        }

        val rigConstraints = raw.constraints.mapNotNull { c ->
            when (c) {
                is RawScene3DConstraint.IK -> Scene3DRigConstraint.IK(
                    upper = c.upper,
                    lower = c.lower,
                    target = c.target,
                    pole = c.pole,
                    end = c.end,
                    weight = evalScalar(c.weight, scope, 1.0).coerceIn(0.0, 1.0),
                )
                is RawScene3DConstraint.Pin -> Scene3DRigConstraint.Pin(
                    node = c.node,
                    position = c.position?.let { evalVec3(it, scope, Vec3(0.0, 0.0, 0.0)) },
                    axes = c.axes ?: "xyz",
                    weight = evalScalar(c.weight, scope, 1.0).coerceIn(0.0, 1.0),
                )
                is RawScene3DConstraint.SpringFollow -> Scene3DRigConstraint.SpringFollow(
                    node = c.node,
                    stiffness = max(0.0, evalScalar(c.stiffness, scope, 180.0)),
                    damping = max(0.0, evalScalar(c.damping, scope, 12.0)),
                    mass = max(1e-3, evalScalar(c.mass, scope, 1.0)),
                    mode = if (c.mode == "translate") "translate" else "rotate",
                    tip = c.tip?.let { evalVec3(it, scope, Vec3(0.0, 0.0, 0.0)) },
                    maxAngle = max(0.0, evalScalar(c.maxAngle, scope, 1.0)),
                    maxDistance = max(0.0, evalScalar(c.maxDistance, scope, 0.25)),
                    weight = evalScalar(c.weight, scope, 1.0).coerceIn(0.0, 1.0),
                )
                else -> null
            }
        }
        val layers = raw.layers.map { l ->
            Scene3DLayer(
                name = l.name,
                mask = l.mask.toList(),
                timeline = l.timeline,
                weight = evalScalar(l.weight, scope, 1.0).coerceIn(0.0, 1.0),
                speed = evalScalar(l.speed, scope, 1.0),
                mode = if (l.mode == "additive") "additive" else "override",
                whenState = l.whenState?.toList(),
            )
        }

        val constraints = raw.constraints.mapNotNull { c ->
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
                is RawScene3DConstraint.IK, is RawScene3DConstraint.Pin, is RawScene3DConstraint.SpringFollow -> null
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
            toneMapping = raw.toneMapping,
            dither = raw.dither,
            edrHeadroomMax = raw.edrHeadroomMax,
            wind = raw.wind,
            backdropSlot = backdropSlot,
            backdropComponent = backdropComp,
            backdropProcedural = backdropProc,
            camera = camera,
            lights = lights,
            materials = materials,
            props = raw.props,
            resolvedProps = resolvedProps,
            variants = raw.variants,
            bindings = raw.bindings,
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
            pressRules = raw.pressRules,
            hover = raw.hover,
            flight = raw.flight,
            shadow = shadow,
            rigConstraints = rigConstraints,
            layers = layers,
        )
    }

    /** JavaScript `Math.round` (halves round up), so prepared integers match the web reference. */
    private fun jsRound(x: Double): Int = kotlin.math.floor(x + 0.5).toInt()

    fun evaluateState(scene: Scene3D, state: String, orbitYaw: Double = 0.0, orbitPitch: Double = 0.0): Scene3DEvaluatedPose {
        val st = scene.states[state]
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        if (st != null) {
            for ((k, v) in st.nodes) nodes[k] = v.deepCopy()
        } else {
            for ((k, n) in scene.nodeMap) nodes[k] = n.base.deepCopy()
        }
        val orbit = scene.orbit
        if (orbit != null && (orbitYaw != 0.0 || orbitPitch != 0.0)) {
            nodes[orbit.target]?.let { t ->
                t.rotateY += orbitYaw
                t.rotateX = min(orbit.maxPitch, max(orbit.minPitch, t.rotateX + orbitPitch))
            }
        }
        val stateMats = st?.materials?.takeIf { it.isNotEmpty() }?.let { LinkedHashMap(it) }
        val pose = Scene3DEvaluatedPose(
            nodes = nodes,
            cameraPosition = st?.cameraPosition ?: scene.camera.position,
            cameraLookAt = st?.cameraLookAt ?: scene.camera.lookAt,
            cameraFov = st?.cameraFov ?: scene.camera.fov,
            materials = stateMats,
        )
        return applyConstraints(scene, pose)
    }

    fun blendPoses(
        scene: Scene3D,
        from: Scene3DEvaluatedPose,
        to: Scene3DEvaluatedPose,
        weight: Double,
    ): Scene3DEvaluatedPose {
        val t = weight.coerceIn(0.0, 1.0)
        fun lerp(a: Double, b: Double) = a + (b - a) * t
        fun lerpPhase2Pi(a: Double, b: Double): Double {
            val tau = PI * 2.0
            val diff = ((((b - a) % tau) + PI * 3.0) % tau) - PI
            return a + diff * t
        }
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        for ((name, node) in scene.nodeMap) {
            val s = from.nodes[name] ?: node.base
            val e = to.nodes[name] ?: node.base
            val mw = LinkedHashMap<String, Double>()
            val allKeys = LinkedHashSet<String>()
            allKeys.addAll(s.morphWeights.keys)
            allKeys.addAll(e.morphWeights.keys)
            for (k in allKeys) mw[k] = lerp(s.morphWeights[k] ?: 0.0, e.morphWeights[k] ?: 0.0)
            val dt = t.coerceIn(0.0, 1.0)
            val blendedD = when {
                s.d != null && e.d != null && s.d != e.d -> PathData.interpolate(s.d!!, e.d!!, dt)
                dt >= 0.5 -> e.d ?: s.d
                else -> s.d ?: e.d
            }
            nodes[name] = Scene3DNodeTransform(
                translateX = lerp(s.translateX, e.translateX),
                translateY = lerp(s.translateY, e.translateY),
                translateZ = lerp(s.translateZ, e.translateZ),
                rotateX = lerp(s.rotateX, e.rotateX),
                rotateY = lerp(s.rotateY, e.rotateY),
                rotateZ = lerp(s.rotateZ, e.rotateZ),
                scaleX = lerp(s.scaleX, e.scaleX),
                scaleY = lerp(s.scaleY, e.scaleY),
                scaleZ = lerp(s.scaleZ, e.scaleZ),
                peel = lerp(s.peel, e.peel),
                arch = lerp(s.arch, e.arch),
                curl = lerp(s.curl, e.curl),
                cornerCurl = lerp(s.cornerCurl, e.cornerCurl),
                waveLobes = lerp(s.waveLobes, e.waveLobes),
                waveAmplitude = lerp(s.waveAmplitude, e.waveAmplitude),
                wavePhase = lerpPhase2Pi(s.wavePhase, e.wavePhase),
                waveSecondaryLobes = lerp(s.waveSecondaryLobes, e.waveSecondaryLobes),
                waveSecondaryAmplitude = lerp(s.waveSecondaryAmplitude, e.waveSecondaryAmplitude),
                waveSecondaryPhase = lerpPhase2Pi(s.waveSecondaryPhase, e.waveSecondaryPhase),
                d = blendedD,
                morphWeights = mw,
                materials = if (t >= 0.5) (e.materials ?: s.materials) else (s.materials ?: e.materials),
                peelForward = e.peelForward,
                visible = if (t >= 0.5) e.visible else s.visible,
            )
        }
        val mats = if (t >= 0.5) to.materials?.let { LinkedHashMap(it) } else from.materials?.let { LinkedHashMap(it) }
        val pose = Scene3DEvaluatedPose(
            nodes = nodes,
            cameraPosition = Vec3(
                lerp(from.cameraPosition.x, to.cameraPosition.x),
                lerp(from.cameraPosition.y, to.cameraPosition.y),
                lerp(from.cameraPosition.z, to.cameraPosition.z),
            ),
            cameraLookAt = Vec3(
                lerp(from.cameraLookAt.x, to.cameraLookAt.x),
                lerp(from.cameraLookAt.y, to.cameraLookAt.y),
                lerp(from.cameraLookAt.z, to.cameraLookAt.z),
            ),
            cameraFov = lerp(from.cameraFov, to.cameraFov),
            peel = if (t >= 0.5) to.peel else from.peel,
            materials = mats,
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

    fun evaluateTransitionToPose(
        scene: Scene3D,
        startPose: Scene3DEvaluatedPose,
        endPose: Scene3DEvaluatedPose,
        frame: Map<String, Map<String, Value>>,
        targetName: String = "transition",
    ): Scene3DEvaluatedPose {
        val poseT = frame[targetName]?.get("x-pose")?.scalar ?: 1.0
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        fun lerp(a: Double, b: Double, t: Double) = a + (b - a) * t
        fun lerpPhase2Pi(a: Double, b: Double, t: Double): Double {
            val tau = PI * 2.0
            val diff = ((((b - a) % tau) + PI * 3.0) % tau) - PI
            return a + diff * t
        }

        for ((name, node) in scene.nodeMap) {
            val s = startPose.nodes[name] ?: node.base
            val e = endPose.nodes[name] ?: node.base
            val t = frame[targetName]?.get(node.blendTrack)?.scalar ?: poseT
            val lift = node.liftTrack?.let { frame[targetName]?.get(it)?.scalar } ?: 0.0
            val mw = LinkedHashMap<String, Double>()
            val allKeys = LinkedHashSet<String>()
            allKeys.addAll(s.morphWeights.keys)
            allKeys.addAll(e.morphWeights.keys)
            for (k in allKeys) mw[k] = lerp(s.morphWeights[k] ?: 0.0, e.morphWeights[k] ?: 0.0, t)
            val dt = t.coerceIn(0.0, 1.0)
            val blendedD = when {
                s.d != null && e.d != null && s.d != e.d -> PathData.interpolate(s.d!!, e.d!!, dt)
                dt >= 0.5 -> e.d ?: s.d
                else -> s.d ?: e.d
            }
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
                waveLobes = lerp(s.waveLobes, e.waveLobes, t),
                waveAmplitude = lerp(s.waveAmplitude, e.waveAmplitude, t),
                wavePhase = lerpPhase2Pi(s.wavePhase, e.wavePhase, t),
                waveSecondaryLobes = lerp(s.waveSecondaryLobes, e.waveSecondaryLobes, t),
                waveSecondaryAmplitude = lerp(s.waveSecondaryAmplitude, e.waveSecondaryAmplitude, t),
                waveSecondaryPhase = lerpPhase2Pi(s.waveSecondaryPhase, e.waveSecondaryPhase, t),
                d = blendedD,
                morphWeights = mw,
                materials = if (t >= 0.5) (e.materials ?: s.materials) else (s.materials ?: e.materials),
                peelForward = e.peel >= s.peel,
                visible = e.visible,
            )
        }
        val mats = if (poseT >= 0.5) endPose.materials?.let { LinkedHashMap(it) } else startPose.materials?.let { LinkedHashMap(it) }
        val pose = Scene3DEvaluatedPose(
            nodes = nodes,
            cameraPosition = Vec3(
                lerp(startPose.cameraPosition.x, endPose.cameraPosition.x, poseT),
                lerp(startPose.cameraPosition.y, endPose.cameraPosition.y, poseT),
                lerp(startPose.cameraPosition.z, endPose.cameraPosition.z, poseT),
            ),
            cameraLookAt = Vec3(
                lerp(startPose.cameraLookAt.x, endPose.cameraLookAt.x, poseT),
                lerp(startPose.cameraLookAt.y, endPose.cameraLookAt.y, poseT),
                lerp(startPose.cameraLookAt.z, endPose.cameraLookAt.z, poseT),
            ),
            cameraFov = lerp(startPose.cameraFov, endPose.cameraFov, poseT),
            materials = mats,
        )
        return applyConstraints(scene, pose)
    }

    fun evaluateTransitionFrame(
        scene: Scene3D,
        startPose: Scene3DEvaluatedPose,
        toState: String,
        frame: Map<String, Map<String, Value>>,
        targetName: String = "transition",
    ): Scene3DEvaluatedPose {
        val endPose = evaluateState(scene, toState)
        return evaluateTransitionToPose(scene, startPose, endPose, frame, targetName)
    }

    fun applyTimelineFrame(
        nodes: MutableMap<String, Scene3DNodeTransform>,
        frame: Map<String, Map<String, Value>>,
    ) {
        for ((targetName, props) in frame) {
            val node = nodes[targetName] ?: continue
            for ((propName, value) in props) {
                if (propName == "d") {
                    value.pathString?.let { node.d = it }
                    continue
                }
                val v = value.scalar ?: continue
                if (!v.isFinite()) continue
                when (propName) {
                    "translateX", "x-translateX" -> node.translateX += v
                    "translateY", "x-translateY" -> node.translateY += v
                    "translateZ", "x-translateZ" -> node.translateZ += v
                    "rotateX", "x-rotateX" -> node.rotateX += v
                    "rotateY", "x-rotateY" -> node.rotateY += v
                    "rotate", "rotateZ", "x-rotateZ" -> node.rotateZ += v
                    "scale", "x-scale" -> {
                        node.scaleX *= v
                        node.scaleY *= v
                        node.scaleZ *= v
                    }
                    "scaleX", "x-scaleX" -> node.scaleX *= v
                    "scaleY", "x-scaleY" -> node.scaleY *= v
                    "scaleZ", "x-scaleZ" -> node.scaleZ *= v
                    "peel", "x-peel" -> node.peel += v
                    "arch", "x-arch" -> node.arch += v
                    "curl", "x-curl" -> node.curl += v
                    "cornerCurl", "x-cornerCurl" -> node.cornerCurl += v
                    "wave.lobes" -> node.waveLobes = v
                    "wave.amplitude" -> node.waveAmplitude = v
                    "wave.phase" -> node.wavePhase = v
                    "wave.secondaryLobes" -> node.waveSecondaryLobes = v
                    "wave.secondaryAmplitude" -> node.waveSecondaryAmplitude = v
                    "wave.secondaryPhase" -> node.waveSecondaryPhase = v
                    "x-wavePhase" -> node.wavePhase += v
                    "x-waveSecondaryPhase" -> node.waveSecondaryPhase += v
                    "x-waveAmplitude" -> node.waveAmplitude += v
                    "x-waveSecondaryAmplitude" -> node.waveSecondaryAmplitude += v
                    else -> {
                        if (propName.startsWith("morph.")) {
                            node.morphWeights[propName.removePrefix("morph.")] = v
                        }
                    }
                }
            }
        }
    }

    fun resolveActionParams(
        scene: Scene3D,
        action: RawScene3DAction,
        callParams: Map<String, Double> = emptyMap(),
    ): Map<String, Double> {
        val out = LinkedHashMap<String, Double>()
        for ((k, rawVal) in action.params) {
            out[k] = evalScalar(rawVal, scene.scope, 0.0)
        }
        for ((k, v) in callParams) {
            if (v.isFinite()) out[k] = v
        }
        return out
    }

    fun evaluateBindings(
        scene: Scene3D,
        basePose: Scene3DEvaluatedPose,
        state: String,
        pointer: PointerLocation = PointerLocation(0.5, 0.5),
        hovered: Boolean = false,
        pressed: Boolean = false,
        dtSeconds: Double = 0.0,
        springStates: MutableMap<Int, BindingSpringState>? = null,
        theme: AnimatorTheme? = null,
    ): Pair<Scene3DEvaluatedPose, Boolean> {
        if (scene.bindings.isEmpty()) return basePose to true
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        for ((k, v) in basePose.nodes) nodes[k] = v.deepCopy()

        val scope = LinkedHashMap(scene.scope)
        scope["pointerX"] = if (pointer.x.isFinite()) pointer.x.coerceIn(0.0, 1.0) else 0.5
        scope["pointerY"] = if (pointer.y.isFinite()) pointer.y.coerceIn(0.0, 1.0) else 0.5
        scope["hovered"] = if (hovered) 1.0 else 0.0
        scope["pressed"] = if (pressed) 1.0 else 0.0

        val additiveDefault = setOf("translateX", "translateY", "translateZ", "rotateX", "rotateY", "rotateZ", "wave.phase", "wave.secondaryPhase")
        val multDefault = setOf("scaleX", "scaleY", "scaleZ")
        var allSettled = true

        scene.bindings.forEachIndexed { idx, binding ->
            val node = nodes[binding.target] ?: return@forEachIndexed
            val matches = binding.whenConditions?.all { (k, expected) ->
                when (k) {
                    "state" -> expected.str == state
                    "hovered" -> (expected as? Json.Bool)?.value == hovered
                    "pressed" -> (expected as? Json.Bool)?.value == pressed
                    else -> {
                        val actual = scene.resolvedProps[k]
                        when {
                            actual is Json.Str && expected is Json.Str -> actual.value == expected.value
                            actual is Json.Bool && expected is Json.Bool -> actual.value == expected.value
                            actual is Json.Num && expected is Json.Num -> actual.value == expected.value
                            else -> false
                        }
                    }
                }
            } ?: true

            val mode = when {
                binding.additive == true -> "add"
                binding.additive == false -> "replace"
                binding.prop in additiveDefault -> "add"
                binding.prop in multDefault -> "multiply"
                else -> "replace"
            }

            val restTarget = when (mode) {
                "add" -> 0.0
                "multiply" -> 1.0
                else -> node.getChannel(binding.prop) ?: 0.0
            }
            val rawTarget = if (matches) evalScalar(binding.value, scope, restTarget) else restTarget
            val springSpec = binding.spring ?: binding.motion
            val springParams = ComponentBindings.resolveBindingSpring(springSpec, theme)
            val finalVal: Double
            if (springParams != null && springStates != null) {
                val st = springStates.getOrPut(idx) { BindingSpringState(value = restTarget, velocity = 0.0, engaging = false) }
                val (nv, nvel, settled) = ComponentBindings.stepSpring(st.value, st.velocity, rawTarget, springParams, dtSeconds)
                st.value = nv
                st.velocity = nvel
                st.engaging = matches
                if (!settled) allSettled = false
                finalVal = nv
            } else {
                finalVal = rawTarget
            }

            if (matches || (springParams != null && springStates != null)) {
                val cur = node.getChannel(binding.prop) ?: 0.0
                val updated = when (mode) {
                    "add" -> cur + finalVal
                    "multiply" -> cur * finalVal
                    else -> finalVal
                }
                node.setChannel(binding.prop, updated)
            }
        }

        val pose = Scene3DEvaluatedPose(
            nodes = nodes,
            cameraPosition = basePose.cameraPosition,
            cameraLookAt = basePose.cameraLookAt,
            cameraFov = basePose.cameraFov,
            peel = basePose.peel,
            materials = basePose.materials?.let { LinkedHashMap(it) },
        )
        return applyConstraints(scene, pose) to allSettled
    }

    fun evaluateActionFrame(
        scene: Scene3D,
        basePose: Scene3DEvaluatedPose,
        action: RawScene3DAction,
        frame: Map<String, Map<String, Value>>,
    ): Scene3DEvaluatedPose {
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        for ((k, v) in basePose.nodes) nodes[k] = v.deepCopy()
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
            materials = basePose.materials?.let { LinkedHashMap(it) },
        )
        return applyConstraints(scene, pose)
    }

    fun evaluateIdleFrame(
        scene: Scene3D,
        basePose: Scene3DEvaluatedPose,
        frame: Map<String, Map<String, Value>>,
    ): Scene3DEvaluatedPose {
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>()
        for ((k, v) in basePose.nodes) nodes[k] = v.deepCopy()
        applyTimelineFrame(nodes, frame)
        val pose = Scene3DEvaluatedPose(
            nodes = nodes,
            cameraPosition = basePose.cameraPosition,
            cameraLookAt = basePose.cameraLookAt,
            cameraFov = basePose.cameraFov,
            peel = basePose.peel,
            materials = basePose.materials?.let { LinkedHashMap(it) },
        )
        return applyConstraints(scene, pose)
    }

    /**
     * Applies one animation layer's sampled timeline [frame] to the masked nodes of [pose] (spec/scene3d.md §6.7),
     * as web `applyScene3DLayer`. `override` blends each masked node from its value in [pose] toward its value in
     * [restPose] with the layer's tracks applied, by [weight]; `additive` applies the layer's tracks on top of [pose],
     * scaled by [weight]. Nodes outside the mask are untouched.
     */
    fun applyLayer(
        scene: Scene3D,
        restPose: Scene3DEvaluatedPose,
        pose: Scene3DEvaluatedPose,
        layer: Scene3DLayer,
        frame: Map<String, Map<String, Value>>,
        weight: Double = layer.weight,
    ): Scene3DEvaluatedPose {
        val w = max(0.0, min(1.0, weight))
        if (w <= 0.0) return pose
        val nodes = LinkedHashMap<String, Scene3DNodeTransform>(pose.nodes)
        val scaleProp = Regex("^(x-)?scale[XYZ]?$")
        val waveProp = Regex("^wave\\.(lobes|amplitude|phase|secondaryLobes|secondaryAmplitude|secondaryPhase)$")
        for (name in layer.mask) {
            val node = scene.nodeMap[name] ?: continue
            val current = pose.nodes[name] ?: node.base
            val nodeFrame = frame[name]
            if (layer.mode == "override") {
                val layered = linkedMapOf(name to (restPose.nodes[name] ?: node.base).deepCopy())
                applyTimelineFrame(layered, if (nodeFrame != null) mapOf(name to nodeFrame) else emptyMap())
                val blended = interpolateNodeTransform(current, layered[name]!!, w)
                blended.visible = current.visible
                blended.peelForward = current.peelForward
                nodes[name] = blended
            } else {
                val scaled = LinkedHashMap<String, Value>()
                for ((prop, value) in nodeFrame ?: emptyMap()) {
                    val v = value.scalar ?: continue
                    scaled[prop] = Value.Scalar(
                        when {
                            scaleProp.matches(prop) -> 1.0 + (v - 1.0) * w
                            prop.startsWith("morph.") -> (current.morphWeights[prop.removePrefix("morph.")] ?: 0.0) * (1.0 - w) + v * w
                            waveProp.matches(prop) -> (current.getChannel(prop) ?: 0.0) * (1.0 - w) + v * w
                            else -> v * w
                        },
                    )
                }
                val layered = linkedMapOf(name to current.deepCopy())
                applyTimelineFrame(layered, mapOf(name to scaled))
                nodes[name] = layered[name]!!
            }
        }
        val cloned = LinkedHashMap<String, Scene3DNodeTransform>()
        for ((k, v) in nodes) cloned[k] = v.deepCopy()
        return applyConstraints(scene, pose.copy(nodes = cloned, materials = pose.materials?.let { LinkedHashMap(it) }))
    }

    /** Whether [layer] plays in [state] (`whenState` unset means every state). */
    fun layerActive(layer: Scene3DLayer, state: String): Boolean = layer.activeIn(state)

    /** Web `interpolateNodeTransform` (no lift): every channel lerped by [t], phases the short way round. */
    private fun interpolateNodeTransform(s: Scene3DNodeTransform, e: Scene3DNodeTransform, t: Double): Scene3DNodeTransform {
        fun lerp(a: Double, b: Double) = a + (b - a) * t
        fun lerpPhase2Pi(a: Double, b: Double): Double {
            val tau = PI * 2.0
            val diff = ((((b - a) % tau) + PI * 3.0) % tau) - PI
            return a + diff * t
        }
        val mw = LinkedHashMap<String, Double>()
        val keys = LinkedHashSet<String>()
        keys.addAll(s.morphWeights.keys)
        keys.addAll(e.morphWeights.keys)
        for (k in keys) mw[k] = lerp(s.morphWeights[k] ?: 0.0, e.morphWeights[k] ?: 0.0)
        val d = if (s.d != null && e.d != null) {
            val dt = t.coerceIn(0.0, 1.0)
            if (s.d == e.d) e.d else PathData.interpolate(s.d!!, e.d!!, dt)
        } else if (t < 0.5) (s.d ?: e.d) else (e.d ?: s.d)
        val materials = if (t < 0.5) (s.materials ?: e.materials) else (e.materials ?: s.materials)
        return Scene3DNodeTransform(
            translateX = lerp(s.translateX, e.translateX),
            translateY = lerp(s.translateY, e.translateY),
            translateZ = lerp(s.translateZ, e.translateZ),
            rotateX = lerp(s.rotateX, e.rotateX),
            rotateY = lerp(s.rotateY, e.rotateY),
            rotateZ = lerp(s.rotateZ, e.rotateZ),
            scaleX = lerp(s.scaleX, e.scaleX),
            scaleY = lerp(s.scaleY, e.scaleY),
            scaleZ = lerp(s.scaleZ, e.scaleZ),
            peel = lerp(s.peel, e.peel),
            arch = lerp(s.arch, e.arch),
            curl = lerp(s.curl, e.curl),
            cornerCurl = lerp(s.cornerCurl, e.cornerCurl),
            waveLobes = lerp(s.waveLobes, e.waveLobes),
            waveAmplitude = lerp(s.waveAmplitude, e.waveAmplitude),
            wavePhase = lerpPhase2Pi(s.wavePhase, e.wavePhase),
            waveSecondaryLobes = lerp(s.waveSecondaryLobes, e.waveSecondaryLobes),
            waveSecondaryAmplitude = lerp(s.waveSecondaryAmplitude, e.waveSecondaryAmplitude),
            waveSecondaryPhase = lerpPhase2Pi(s.waveSecondaryPhase, e.waveSecondaryPhase),
            d = d,
            morphWeights = mw,
            materials = materials?.toList(),
            peelForward = e.peel >= s.peel,
            visible = e.visible,
        )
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

    private fun matchesPointerRule(
        whenState: List<String>?,
        node: String?,
        minX: Double?,
        maxX: Double?,
        minY: Double?,
        maxY: Double?,
        currentState: String,
        normalizedX: Double,
        normalizedY: Double?,
        hitNodeOrChain: List<String>,
    ): Boolean {
        if (whenState != null && currentState !in whenState) return false
        if (node != null && node !in hitNodeOrChain) return false
        if (minX != null && normalizedX < minX) return false
        if (maxX != null && (if (maxX >= 1.0) normalizedX > maxX else normalizedX >= maxX)) return false
        if (normalizedY != null) {
            if (minY != null && normalizedY < minY) return false
            if (maxY != null && (if (maxY >= 1.0) normalizedY > maxY else normalizedY >= maxY)) return false
        }
        return true
    }

    fun matchTap(
        scene: Scene3D,
        currentState: String,
        normalizedX: Double,
        normalizedY: Double? = null,
        hitNodeOrChain: List<String> = emptyList(),
    ): RawScene3DTapRule? {
        for (rule in scene.tapRules) {
            if (matchesPointerRule(
                    rule.whenState, rule.node, rule.minX, rule.maxX, rule.minY, rule.maxY,
                    currentState, normalizedX, normalizedY, hitNodeOrChain,
                )
            ) {
                return rule
            }
        }
        // Fallback: node-level shorthand `tap` along the hit ancestor chain (closest node first)
        for (nodeName in hitNodeOrChain) {
            val tap = scene.nodeMap[nodeName]?.tap ?: continue
            if (tap.whenState != null && currentState !in tap.whenState) continue
            return tap
        }
        return null
    }

    fun matchPress(
        scene: Scene3D,
        currentState: String,
        normalizedX: Double,
        normalizedY: Double? = null,
        hitNodeOrChain: List<String> = emptyList(),
    ): RawScene3DPressRule? {
        for (rule in scene.pressRules) {
            if (matchesPointerRule(
                    rule.whenState, rule.node, rule.minX, rule.maxX, rule.minY, rule.maxY,
                    currentState, normalizedX, normalizedY, hitNodeOrChain,
                )
            ) {
                return rule
            }
        }
        // Fallback: pressedState from matching tap rule or node
        val tap = matchTap(scene, currentState, normalizedX, normalizedY, hitNodeOrChain)
        if (tap?.pressedState != null) {
            return RawScene3DPressRule(
                whenState = tap.whenState,
                node = tap.node,
                minX = tap.minX,
                maxX = tap.maxX,
                minY = tap.minY,
                maxY = tap.maxY,
                pressedState = tap.pressedState,
            )
        }
        for (nodeName in hitNodeOrChain) {
            val ps = scene.nodeMap[nodeName]?.pressedState
            if (ps != null) return RawScene3DPressRule(node = nodeName, pressedState = ps)
        }
        return null
    }

    // MARK: - WaveSphere, Morphs, ConformTo & Raycast

    fun sampleWaveSphereSurface(
        radiusXY: Double,
        radiusZ: Double,
        wave: Scene3DWave,
        theta: Double,
        phi: Double,
    ): Pair<Vec3, Vec3> {
        val sinT = sin(theta)
        val cosT = cos(theta)
        val cosP = cos(phi)
        val sinP = sin(phi)

        val waveOff = wave.amplitude * cos(wave.lobes * phi + wave.phase) +
            wave.secondaryAmplitude * cos(wave.secondaryLobes * phi + wave.secondaryPhase)
        val rBase = max(0.001, radiusXY + waveOff * sinT)
        val rXY = rBase * sinT
        val pos = Vec3(rXY * cosP, rXY * sinP, radiusZ * cosT)

        val dWaveDPhi = -wave.amplitude * wave.lobes * sin(wave.lobes * phi + wave.phase) -
            wave.secondaryAmplitude * wave.secondaryLobes * sin(wave.secondaryLobes * phi + wave.secondaryPhase)
        val drXYDTheta = radiusXY * cosT + 2.0 * waveOff * sinT * cosT
        val drXYDPhi = dWaveDPhi * sinT * sinT

        val tx = drXYDTheta * cosP
        val ty = drXYDTheta * sinP
        val tz = -radiusZ * sinT

        val px = drXYDPhi * cosP - rXY * sinP
        val py = drXYDPhi * sinP + rXY * cosP
        val pz = 0.0

        val nx = ty * pz - tz * py
        val ny = tz * px - tx * pz
        val nz = tx * py - ty * px
        val nLen = sqrt(nx * nx + ny * ny + nz * nz)
        val normal = if (nLen > 1e-8) Vec3(nx / nLen, ny / nLen, nz / nLen)
        else Vec3(0.0, 0.0, if (cosT >= 0.0) 1.0 else -1.0)
        return pos to normal
    }

    fun writeWaveSpherePosNorm(
        radiusXY: Double,
        radiusZ: Double,
        wave: Scene3DWave,
        segments: Int,
        rings: Int,
        outPos: FloatArray,
        outNorm: FloatArray,
    ) {
        val segs = max(6, segments)
        val ringCount = max(4, rings)
        val stride = segs + 1
        val rxyBase = max(0.001, radiusXY)
        val rzBase = max(0.001, radiusZ)
        val k1 = wave.lobes; val a1 = wave.amplitude; val p1 = wave.phase
        val k2 = wave.secondaryLobes; val a2 = wave.secondaryAmplitude; val p2 = wave.secondaryPhase

        val cosPhi = DoubleArray(stride)
        val sinPhi = DoubleArray(stride)
        val waveVal = DoubleArray(stride)
        val dWaveDPhi = DoubleArray(stride)
        val invSegs = (2.0 * PI) / segs.toDouble()
        for (i in 0..segs) {
            val phi = i * invSegs
            cosPhi[i] = cos(phi)
            sinPhi[i] = sin(phi)
            val arg1 = k1 * phi + p1
            val arg2 = k2 * phi + p2
            waveVal[i] = a1 * cos(arg1) + a2 * cos(arg2)
            dWaveDPhi[i] = -a1 * k1 * sin(arg1) - a2 * k2 * sin(arg2)
        }

        val invRings = PI / ringCount.toDouble()
        for (j in 0..ringCount) {
            val theta = j * invRings
            val st = sin(theta)
            val ct = cos(theta)
            val st2 = st * st
            val pz = (rzBase * ct).toFloat()
            val tz = -rzBase * st
            val rowOff = j * stride

            for (i in 0..segs) {
                val cp = cosPhi[i]
                val sp = sinPhi[i]
                val w = waveVal[i]
                val r = max(0.001, rxyBase + w * st) * st
                val i3 = (rowOff + i) * 3
                outPos[i3] = (r * cp).toFloat()
                outPos[i3 + 1] = (r * sp).toFloat()
                outPos[i3 + 2] = pz

                if (j == 0) {
                    outNorm[i3] = 0f; outNorm[i3 + 1] = 0f; outNorm[i3 + 2] = 1f
                } else if (j == ringCount) {
                    outNorm[i3] = 0f; outNorm[i3 + 1] = 0f; outNorm[i3 + 2] = -1f
                } else {
                    val drDTheta = (rxyBase + 2.0 * w * st) * ct
                    val drDPhi = dWaveDPhi[i] * st2
                    val tx = drDTheta * cp
                    val ty = drDTheta * sp
                    val bx = drDPhi * cp - r * sp
                    val by = drDPhi * sp + r * cp
                    var nx = -tz * by
                    var ny = tz * bx
                    var nz = tx * by - ty * bx
                    val nLen = sqrt(nx * nx + ny * ny + nz * nz)
                    if (nLen > 1e-8) {
                        val inv = (1.0 / nLen).toFloat()
                        outNorm[i3] = (nx * inv).toFloat()
                        outNorm[i3 + 1] = (ny * inv).toFloat()
                        outNorm[i3 + 2] = (nz * inv).toFloat()
                    } else {
                        outNorm[i3] = 0f; outNorm[i3 + 1] = 0f; outNorm[i3 + 2] = if (ct >= 0.0) 1f else -1f
                    }
                }
            }
        }
    }

    fun evaluateWaveSphereMesh(
        radiusXY: Double,
        radiusZ: Double,
        wave: Scene3DWave,
        segments: Int = 48,
        rings: Int = 32,
    ): Scene3DMeshData {
        val segs = max(6, segments)
        val ringCount = max(4, rings)
        val stride = segs + 1
        val vCount = (ringCount + 1) * stride
        val positions = DoubleArray(vCount * 3)
        val normals = DoubleArray(vCount * 3)
        val uvs = DoubleArray(vCount * 2)

        val rxyBase = max(0.001, radiusXY)
        val rzBase = max(0.001, radiusZ)
        val k1 = wave.lobes; val a1 = wave.amplitude; val p1 = wave.phase
        val k2 = wave.secondaryLobes; val a2 = wave.secondaryAmplitude; val p2 = wave.secondaryPhase

        val cosPhi = DoubleArray(stride)
        val sinPhi = DoubleArray(stride)
        val waveVal = DoubleArray(stride)
        val dWaveDPhi = DoubleArray(stride)
        for (i in 0..segs) {
            val phi = (i.toDouble() / segs.toDouble()) * 2.0 * PI
            cosPhi[i] = cos(phi)
            sinPhi[i] = sin(phi)
            val arg1 = k1 * phi + p1
            val arg2 = k2 * phi + p2
            waveVal[i] = a1 * cos(arg1) + a2 * cos(arg2)
            dWaveDPhi[i] = -a1 * k1 * sin(arg1) - a2 * k2 * sin(arg2)
        }

        for (j in 0..ringCount) {
            val v = j.toDouble() / ringCount.toDouble()
            val theta = v * PI
            val st = sin(theta)
            val ct = cos(theta)
            val st2 = st * st
            val pz = rzBase * ct
            val tz = -rzBase * st
            val rowOff = j * stride
            for (i in 0..segs) {
                val u = i.toDouble() / segs.toDouble()
                val cp = cosPhi[i]
                val sp = sinPhi[i]
                val w = waveVal[i]
                val r = max(0.001, rxyBase + w * st) * st
                val idx = rowOff + i
                val i3 = idx * 3
                positions[i3] = r * cp
                positions[i3 + 1] = r * sp
                positions[i3 + 2] = pz
                uvs[idx * 2] = u
                uvs[idx * 2 + 1] = v
                if (j == 0) {
                    normals[i3] = 0.0; normals[i3 + 1] = 0.0; normals[i3 + 2] = 1.0
                } else if (j == ringCount) {
                    normals[i3] = 0.0; normals[i3 + 1] = 0.0; normals[i3 + 2] = -1.0
                } else {
                    val drDTheta = (rxyBase + 2.0 * w * st) * ct
                    val drDPhi = dWaveDPhi[i] * st2
                    val tx = drDTheta * cp
                    val ty = drDTheta * sp
                    val bx = drDPhi * cp - r * sp
                    val by = drDPhi * sp + r * cp
                    val nx = -tz * by
                    val ny = tz * bx
                    val nz = tx * by - ty * bx
                    val nLen = sqrt(nx * nx + ny * ny + nz * nz)
                    if (nLen > 1e-8) {
                        normals[i3] = nx / nLen; normals[i3 + 1] = ny / nLen; normals[i3 + 2] = nz / nLen
                    } else {
                        normals[i3] = 0.0; normals[i3 + 1] = 0.0; normals[i3 + 2] = if (ct >= 0.0) 1.0 else -1.0
                    }
                }
            }
        }

        val indices = IntArray(ringCount * segs * 6)
        var k = 0
        for (j in 0 until ringCount) {
            for (i in 0 until segs) {
                val a = j * stride + i
                val b = a + 1
                val c = (j + 1) * stride + i
                val d = c + 1
                indices[k++] = a; indices[k++] = c; indices[k++] = b
                indices[k++] = b; indices[k++] = c; indices[k++] = d
            }
        }
        return Scene3DMeshData(positions, normals, uvs, indices, 0)
    }

    /**
     * The plain `sphere` primitive as web (buildSphereSubMeshes) and SceneKit (SCNSphere) build it: poles on local Y,
     * texture u growing around Y from +X toward +Z, v from the top pole down. Its UVs drive texture lookups and the
     * per-vertex tangents the anisotropy lobe follows, so the layout must match the other runtimes exactly.
     */
    fun evaluateUvSphereMesh(radius: Double, lon: Int, lat: Int): Scene3DMeshData {
        val stride = lon + 1
        val vCount = (lat + 1) * stride
        val positions = DoubleArray(vCount * 3)
        val normals = DoubleArray(vCount * 3)
        val uvs = DoubleArray(vCount * 2)
        for (j in 0..lat) {
            val v = j.toDouble() / lat
            val theta = v * PI
            val st = sin(theta); val ct = cos(theta)
            for (i in 0..lon) {
                val u = i.toDouble() / lon
                val phi = u * PI * 2.0
                val nx = st * cos(phi); val ny = ct; val nz = st * sin(phi)
                val idx = j * stride + i
                positions[idx * 3] = nx * radius; positions[idx * 3 + 1] = ny * radius; positions[idx * 3 + 2] = nz * radius
                normals[idx * 3] = nx; normals[idx * 3 + 1] = ny; normals[idx * 3 + 2] = nz
                uvs[idx * 2] = u; uvs[idx * 2 + 1] = v
            }
        }
        val indices = IntArray(lat * lon * 6)
        var k = 0
        for (j in 0 until lat) {
            for (i in 0 until lon) {
                val a = j * stride + i; val b = a + 1; val c = a + stride; val d = c + 1
                // Counter-clockwise around the outward normal, as on web.
                indices[k++] = a; indices[k++] = b; indices[k++] = c
                indices[k++] = b; indices[k++] = d; indices[k++] = c
            }
        }
        return Scene3DMeshData(positions, normals, uvs, indices, 0)
    }

    fun evaluateMorphedCustomMesh(
        baseVertices: List<Vec3>,
        faces: List<List<Int>>,
        morphTargets: Map<String, Scene3DMorphTarget> = emptyMap(),
        morphWeights: Map<String, Double> = emptyMap(),
        flatShading: Boolean = true,
    ): Scene3DMeshData {
        // Smooth shading keeps shared vertices in source order with area-weighted normals, as on web.
        if (!flatShading) return evaluateSmoothCustomMesh(baseVertices, faces, morphTargets, morphWeights)
        val blended = baseVertices.mapIndexed { idx, base ->
            var x = base.x; var y = base.y; var z = base.z
            for ((name, weight) in morphWeights) {
                if (weight == 0.0) continue
                val tv = morphTargets[name]?.vertices?.getOrNull(idx) ?: continue
                x += (tv.x - base.x) * weight
                y += (tv.y - base.y) * weight
                z += (tv.z - base.z) * weight
            }
            Vec3(x, y, z)
        }
        val posList = ArrayList<Double>()
        val normList = ArrayList<Double>()
        val uvList = ArrayList<Double>()
        val idxList = ArrayList<Int>()
        for (face in faces) {
            if (face.size < 3) continue
            val v0 = blended.getOrNull(face[0]) ?: continue
            for (k in 1 until face.size - 1) {
                val v1 = blended.getOrNull(face[k]) ?: continue
                val v2 = blended.getOrNull(face[k + 1]) ?: continue
                val e1x = v1.x - v0.x; val e1y = v1.y - v0.y; val e1z = v1.z - v0.z
                val e2x = v2.x - v0.x; val e2y = v2.y - v0.y; val e2z = v2.z - v0.z
                var nx = e1y * e2z - e1z * e2y
                var ny = e1z * e2x - e1x * e2z
                var nz = e1x * e2y - e1y * e2x
                val len = sqrt(nx * nx + ny * ny + nz * nz).coerceAtLeast(1e-6)
                nx /= len; ny /= len; nz /= len
                val baseIdx = posList.size / 3
                for (v in listOf(v0, v1, v2)) {
                    posList += v.x; posList += v.y; posList += v.z
                    normList += nx; normList += ny; normList += nz
                    uvList += 0.0; uvList += 0.0
                }
                idxList += baseIdx; idxList += baseIdx + 1; idxList += baseIdx + 2
            }
        }
        return Scene3DMeshData(posList.toDoubleArray(), normList.toDoubleArray(), uvList.toDoubleArray(), idxList.toIntArray(), 0)
    }

    fun evaluateMorphedLatheMesh(
        baseProfile: List<Vec2>,
        morphTargets: Map<String, Scene3DMorphTarget> = emptyMap(),
        morphWeights: Map<String, Double> = emptyMap(),
        segments: Int = 64,
    ): Scene3DMeshData {
        if (baseProfile.size < 2) return Scene3DMeshData(DoubleArray(0), DoubleArray(0), DoubleArray(0), IntArray(0), 0)
        val blended = baseProfile.mapIndexed { idx, base ->
            var x = base.x; var y = base.y
            for ((name, weight) in morphWeights) {
                if (weight == 0.0) continue
                val tp = morphTargets[name]?.profile?.getOrNull(idx) ?: continue
                x += (tp.x - base.x) * weight
                y += (tp.y - base.y) * weight
            }
            Vec2(max(0.0, x), y)
        }
        val segs = max(3, segments)
        val rings = blended.size
        val stride = segs + 1
        val vCount = rings * stride
        val positions = DoubleArray(vCount * 3)
        val normals = DoubleArray(vCount * 3)
        val uvs = DoubleArray(vCount * 2)
        for (j in 0 until rings) {
            val r = blended[j].x
            val y = blended[j].y
            val prev = blended[max(0, j - 1)]
            val next = blended[min(rings - 1, j + 1)]
            val dr = next.x - prev.x
            val dy = next.y - prev.y
            val l = hypot(dr, dy).coerceAtLeast(1e-6)
            val nr = dy / l
            val ny = -dr / l
            val v = j.toDouble() / max(1, rings - 1).toDouble()
            for (i in 0..segs) {
                val u = i.toDouble() / segs.toDouble()
                val a = u * 2.0 * PI
                val c = cos(a); val s = sin(a)
                val idx = j * stride + i
                positions[idx * 3] = r * c
                positions[idx * 3 + 1] = y
                positions[idx * 3 + 2] = r * s
                normals[idx * 3] = nr * c
                normals[idx * 3 + 1] = ny
                normals[idx * 3 + 2] = nr * s
                uvs[idx * 2] = u
                uvs[idx * 2 + 1] = v
            }
        }
        val indices = IntArray((rings - 1) * segs * 6)
        var k = 0
        for (j in 0 until rings - 1) {
            for (i in 0 until segs) {
                val a = j * stride + i
                val b = a + 1
                val c = (j + 1) * stride + i
                val d = c + 1
                indices[k++] = a; indices[k++] = c; indices[k++] = b
                indices[k++] = b; indices[k++] = c; indices[k++] = d
            }
        }
        return Scene3DMeshData(positions, normals, uvs, indices, 0)
    }

    fun evaluateSubdividedPlaneMesh(width: Double, height: Double, cols: Int = 1, rows: Int = 1): Scene3DMeshData {
        val c = max(1, cols)
        val r = max(1, rows)
        val stride = c + 1
        val vCount = (r + 1) * stride
        val positions = DoubleArray(vCount * 3)
        val normals = DoubleArray(vCount * 3)
        val uvs = DoubleArray(vCount * 2)
        for (j in 0..r) {
            val v = j.toDouble() / r.toDouble()
            val y = (v - 0.5) * height
            for (i in 0..c) {
                val u = i.toDouble() / c.toDouble()
                val x = (u - 0.5) * width
                val idx = j * stride + i
                positions[idx * 3] = x
                positions[idx * 3 + 1] = y
                positions[idx * 3 + 2] = 0.0
                normals[idx * 3] = 0.0
                normals[idx * 3 + 1] = 0.0
                normals[idx * 3 + 2] = 1.0
                uvs[idx * 2] = u
                uvs[idx * 2 + 1] = 1.0 - v
            }
        }
        val indices = IntArray(c * r * 6)
        var k = 0
        for (j in 0 until r) {
            for (i in 0 until c) {
                val a = j * stride + i
                val b = a + 1
                val cc = (j + 1) * stride + i
                val d = cc + 1
                indices[k++] = a; indices[k++] = b; indices[k++] = cc
                indices[k++] = b; indices[k++] = d; indices[k++] = cc
            }
        }
        return Scene3DMeshData(positions, normals, uvs, indices, 0)
    }

    fun evaluateConformedMesh(
        source: Scene3DMeshData,
        hostNode: Scene3DNode,
        hostTransform: Scene3DNodeTransform,
        conformOffset: Double,
        nodeOffsetXY: Vec2 = Vec2(0.0, 0.0),
    ): Scene3DMeshData {
        val nVerts = source.positions.size / 3
        val outPos = DoubleArray(source.positions.size)
        val outNorm = DoubleArray(source.normals.size)

        val wave = Scene3DWave(
            lobes = hostTransform.waveLobes,
            amplitude = hostTransform.waveAmplitude,
            phase = hostTransform.wavePhase,
            secondaryLobes = hostTransform.waveSecondaryLobes,
            secondaryAmplitude = hostTransform.waveSecondaryAmplitude,
            secondaryPhase = hostTransform.waveSecondaryPhase,
        )
        val rx = max(0.001, if (hostNode.type == Scene3DNodeType.WaveSphere) hostNode.radiusXY else hostNode.radius)
        val rz = max(0.001, if (hostNode.type == Scene3DNodeType.WaveSphere) hostNode.radiusZ else hostNode.radius)
        val hsx = if (abs(hostTransform.scaleX) > 1e-6) hostTransform.scaleX else 1.0
        val hsy = if (abs(hostTransform.scaleY) > 1e-6) hostTransform.scaleY else 1.0
        val hsz = hostTransform.scaleZ
        val ox = nodeOffsetXY.x
        val oy = nodeOffsetXY.y

        for (i in 0 until nVerts) {
            val vx = source.positions[i * 3]
            val vy = source.positions[i * 3 + 1]
            val vz = source.positions[i * 3 + 2]
            val lnx = source.normals[i * 3]
            val lny = source.normals[i * 3 + 1]
            val lnz = source.normals[i * 3 + 2]

            val sx = (vx + ox) / hsx
            val sy = (vy + oy) / hsy

            val (surfZ, surfNorm) = when (hostNode.type) {
                Scene3DNodeType.WaveSphere -> {
                    val rho = hypot(sx, sy)
                    val phi = if (rho > 1e-7) atan2(sy, sx) else 0.0
                    val waveOff = wave.amplitude * cos(wave.lobes * phi + wave.phase) +
                        wave.secondaryAmplitude * cos(wave.secondaryLobes * phi + wave.secondaryPhase)
                    // Solve (rx + waveOff * s) * s = rho for s = sin(theta) in [0, 1]
                    val s = if (abs(waveOff) < 1e-6) {
                        min(0.999, rho / rx)
                    } else {
                        val disc = rx * rx + 4.0 * waveOff * rho
                        val rawS = if (disc >= 0.0) (-rx + sqrt(disc)) / (2.0 * waveOff) else rho / max(0.001, rx + waveOff)
                        rawS.coerceIn(0.0, 0.999)
                    }
                    val ct = sqrt(max(0.0, 1.0 - s * s))
                    val z = rz * ct * hsz
                    val rEq = max(0.001, rx + waveOff * s)
                    var nx = sx / (rEq * rEq)
                    var ny = sy / (rEq * rEq)
                    var nz = ct / rz
                    val nl = sqrt(nx * nx + ny * ny + nz * nz).coerceAtLeast(1e-6)
                    nx /= nl; ny /= nl; nz /= nl
                    z to Vec3(nx, ny, nz)
                }
                Scene3DNodeType.Sphere -> {
                    val r2 = sx * sx + sy * sy
                    val z = if (r2 < rx * rx) sqrt(rx * rx - r2) else 0.0
                    val nl = sqrt(sx * sx + sy * sy + z * z).coerceAtLeast(1e-6)
                    (z * hsz) to Vec3(sx / nl, sy / nl, z / nl)
                }
                Scene3DNodeType.Cylinder -> {
                    val angle = sx / rx
                    (rx * cos(angle) * hsz) to Vec3(sin(angle), 0.0, cos(angle))
                }
                else -> 0.0 to Vec3(0.0, 0.0, 1.0)
            }

            val lift = vz + conformOffset
            outPos[i * 3] = vx + surfNorm.x * lift
            outPos[i * 3 + 1] = vy + surfNorm.y * lift
            outPos[i * 3 + 2] = surfZ + surfNorm.z * lift

            // Align front/back face normals with curved surface normal, blend side bevels
            if (abs(lnz) > 0.85) {
                val sign = if (lnz >= 0.0) 1.0 else -1.0
                outNorm[i * 3] = surfNorm.x * sign
                outNorm[i * 3 + 1] = surfNorm.y * sign
                outNorm[i * 3 + 2] = surfNorm.z * sign
            } else {
                val bx = lnx + surfNorm.x * 0.25
                val by = lny + surfNorm.y * 0.25
                val bz = lnz + surfNorm.z * 0.25
                val bl = sqrt(bx * bx + by * by + bz * bz).coerceAtLeast(1e-6)
                outNorm[i * 3] = bx / bl
                outNorm[i * 3 + 1] = by / bl
                outNorm[i * 3 + 2] = bz / bl
            }
        }
        return Scene3DMeshData(outPos, outNorm, source.uvs.copyOf(), source.indices.copyOf(), source.materialSlot)
    }

    fun writeConformedPosNorm(
        source: Scene3DMeshData,
        hostNode: Scene3DNode,
        hostTransform: Scene3DNodeTransform,
        conformOffset: Double,
        nodeOffsetXY: Vec2,
        outPos: FloatArray,
        outNorm: FloatArray,
    ) {
        val nVerts = source.positions.size / 3
        val k1 = hostTransform.waveLobes
        val a1 = hostTransform.waveAmplitude
        val p1 = hostTransform.wavePhase
        val k2 = hostTransform.waveSecondaryLobes
        val a2 = hostTransform.waveSecondaryAmplitude
        val p2 = hostTransform.waveSecondaryPhase
        val rx = max(0.001, if (hostNode.type == Scene3DNodeType.WaveSphere) hostNode.radiusXY else hostNode.radius)
        val rz = max(0.001, if (hostNode.type == Scene3DNodeType.WaveSphere) hostNode.radiusZ else hostNode.radius)
        val invHsx = if (abs(hostTransform.scaleX) > 1e-6) 1.0 / hostTransform.scaleX else 1.0
        val invHsy = if (abs(hostTransform.scaleY) > 1e-6) 1.0 / hostTransform.scaleY else 1.0
        val hsz = hostTransform.scaleZ
        val ox = nodeOffsetXY.x
        val oy = nodeOffsetXY.y
        val hostType = hostNode.type
        val srcPos = source.positions
        val srcNorm = source.normals

        for (i in 0 until nVerts) {
            val i3 = i * 3
            val vx = srcPos[i3]
            val vy = srcPos[i3 + 1]
            val vz = srcPos[i3 + 2]
            val lnx = srcNorm[i3]
            val lny = srcNorm[i3 + 1]
            val lnz = srcNorm[i3 + 2]

            val sx = (vx + ox) * invHsx
            val sy = (vy + oy) * invHsy

            var surfZ = 0.0
            var snx = 0.0; var sny = 0.0; var snz = 1.0
            when (hostType) {
                Scene3DNodeType.WaveSphere -> {
                    val rho = hypot(sx, sy)
                    val phi = if (rho > 1e-7) atan2(sy, sx) else 0.0
                    val waveOff = a1 * cos(k1 * phi + p1) + a2 * cos(k2 * phi + p2)
                    val s = if (abs(waveOff) < 1e-6) {
                        min(0.999, rho / rx)
                    } else {
                        val disc = rx * rx + 4.0 * waveOff * rho
                        val rawS = if (disc >= 0.0) (-rx + sqrt(disc)) / (2.0 * waveOff) else rho / max(0.001, rx + waveOff)
                        rawS.coerceIn(0.0, 0.999)
                    }
                    val ct = sqrt(max(0.0, 1.0 - s * s))
                    surfZ = rz * ct * hsz
                    val rEq = max(0.001, rx + waveOff * s)
                    val invREq2 = 1.0 / (rEq * rEq)
                    var nx = sx * invREq2
                    var ny = sy * invREq2
                    var nz = ct / rz
                    val nl = sqrt(nx * nx + ny * ny + nz * nz).coerceAtLeast(1e-6)
                    snx = nx / nl; sny = ny / nl; snz = nz / nl
                }
                Scene3DNodeType.Sphere -> {
                    val r2 = sx * sx + sy * sy
                    val z = if (r2 < rx * rx) sqrt(rx * rx - r2) else 0.0
                    val nl = sqrt(sx * sx + sy * sy + z * z).coerceAtLeast(1e-6)
                    surfZ = z * hsz
                    snx = sx / nl; sny = sy / nl; snz = z / nl
                }
                Scene3DNodeType.Cylinder -> {
                    val angle = sx / rx
                    surfZ = rx * cos(angle) * hsz
                    snx = sin(angle); sny = 0.0; snz = cos(angle)
                }
                else -> {}
            }

            val lift = vz + conformOffset
            outPos[i3] = (vx + snx * lift).toFloat()
            outPos[i3 + 1] = (vy + sny * lift).toFloat()
            outPos[i3 + 2] = (surfZ + snz * lift).toFloat()

            if (abs(lnz) > 0.85) {
                val sign = if (lnz >= 0.0) 1f else -1f
                outNorm[i3] = snx.toFloat() * sign
                outNorm[i3 + 1] = sny.toFloat() * sign
                outNorm[i3 + 2] = snz.toFloat() * sign
            } else {
                val bx = lnx + snx * 0.25
                val by = lny + sny * 0.25
                val bz = lnz + snz * 0.25
                val bl = sqrt(bx * bx + by * by + bz * bz).coerceAtLeast(1e-6)
                outNorm[i3] = (bx / bl).toFloat()
                outNorm[i3 + 1] = (by / bl).toFloat()
                outNorm[i3 + 2] = (bz / bl).toFloat()
            }
        }
    }

    fun evaluateUnconformedNodeMeshes(scene: Scene3D, pose: Scene3DEvaluatedPose, nodeName: String): List<Scene3DMeshData> {
        val node = scene.nodeMap[nodeName] ?: return emptyList()
        return evaluateUnconformedNodeMeshesFor(scene, node, pose)
    }

    private fun evaluateUnconformedNodeMeshesFor(scene: Scene3D, node: Scene3DNode, pose: Scene3DEvaluatedPose): List<Scene3DMeshData> {
        val t = pose.nodes[node.name] ?: node.base
        return when (node.type) {
            Scene3DNodeType.WaveSphere -> {
                val wave = Scene3DWave(
                    lobes = t.waveLobes, amplitude = t.waveAmplitude, phase = t.wavePhase,
                    secondaryLobes = t.waveSecondaryLobes, secondaryAmplitude = t.waveSecondaryAmplitude, secondaryPhase = t.waveSecondaryPhase,
                )
                listOf(evaluateWaveSphereMesh(node.radiusXY, node.radiusZ, wave, node.segments, node.latSegments))
            }
            Scene3DNodeType.Sphere -> {
                listOf(evaluateWaveSphereMesh(node.radius, node.radius, Scene3DWave(), min(node.segments, 32), max(8, min(node.segments, 32) * 2 / 3)))
            }
            Scene3DNodeType.Plane -> {
                listOf(evaluateSubdividedPlaneMesh(node.width, node.height, node.cols, node.rows))
            }
            Scene3DNodeType.Box, Scene3DNodeType.RoundedBoard -> {
                val hw = node.width * 0.5; val hh = node.height * 0.5; val hd = node.depth * 0.5
                val verts = listOf(
                    Vec3(-hw, -hh, hd), Vec3(hw, -hh, hd), Vec3(hw, hh, hd), Vec3(-hw, hh, hd),
                    Vec3(-hw, -hh, -hd), Vec3(hw, -hh, -hd), Vec3(hw, hh, -hd), Vec3(-hw, hh, -hd),
                )
                val faces = listOf(
                    listOf(0, 1, 2, 3), listOf(5, 4, 7, 6), listOf(1, 5, 6, 2),
                    listOf(4, 0, 3, 7), listOf(3, 2, 6, 7), listOf(4, 5, 1, 0),
                )
                listOf(evaluateMorphedCustomMesh(verts, faces))
            }
            Scene3DNodeType.Cylinder -> {
                val hh = node.height * 0.5
                val prof = listOf(Vec2(0.0, -hh), Vec2(node.radius, -hh), Vec2(node.radius, hh), Vec2(0.0, hh))
                listOf(evaluateMorphedLatheMesh(prof, segments = min(node.segments, 32)))
            }
            Scene3DNodeType.Torus -> {
                listOf(evaluateTorusMesh(node.radius, node.tubeRadius, node.segments, node.tubeSegments))
            }
            Scene3DNodeType.Lathe -> {
                listOf(evaluateMorphedLatheMesh(node.profile, node.morphTargets, t.morphWeights, min(node.segments, 48)))
            }
            Scene3DNodeType.Mesh -> {
                listOf(evaluateMorphedCustomMesh(node.vertices, node.faces, node.morphTargets, t.morphWeights, node.flatShading))
            }
            Scene3DNodeType.Tube -> {
                val m = evaluateMorphedTubeMesh(
                    node.path, node.morphTargets, t.morphWeights, node.tubeRadius, node.segments, node.tubeSegments, node.closed, node.flatShading,
                )
                if (m.indices.isNotEmpty()) listOf(m) else emptyList()
            }
            Scene3DNodeType.Extrude -> {
                val activeD = t.d ?: node.d
                val shapes = if (activeD != null && activeD.isNotBlank() && activeD != node.d) {
                    classifyExtrudeContours(parseSvgPathContours(activeD, node.curveSegments))
                } else if (node.shapes.isNotEmpty()) node.shapes
                else listOf(Scene3DExtrudeShape(node.points, node.holes))
                evaluateExtrudeShapes(
                    shapes = shapes,
                    depth = node.depth,
                    chamferRadius = node.chamferRadius,
                    flatShading = node.flatShading,
                    bevelSegments = node.bevelSegments,
                    center = node.center,
                    flipY = node.flipY,
                )
            }
            Scene3DNodeType.PeelingSheet -> {
                val peel = pose.peel
                val isActive = peel != null && peel.active && peel.sheetNode == node.name
                val mesh = evaluatePeelingSheetMesh(
                    node.width, node.height, node.outerRadius,
                    min(node.cols, 12), min(node.rows, 8),
                    node.maxAngle, node.curlBoost,
                    if (isActive) peel.progress else t.peel,
                    if (isActive) peel.forward else t.peelForward,
                    t.arch, t.curl, t.cornerCurl,
                )
                listOf(Scene3DMeshData(mesh.positions, mesh.normals, mesh.uvs, mesh.frontIndices, 0))
            }
            else -> emptyList()
        }
    }

    fun evaluateNodeMeshes(scene: Scene3D, pose: Scene3DEvaluatedPose, nodeName: String): List<Scene3DMeshData> {
        val node = scene.nodeMap[nodeName] ?: return emptyList()
        if (node.skin != null) {
            // Skinned (spec/scene3d.md §5.5): the web-tessellated surface deformed by its joints; conform is skipped.
            val meshes = evaluateSkinSourceMeshes(scene, node, pose)
            if (meshes.isEmpty()) return meshes
            val restPose = pose.copy(nodes = LinkedHashMap())
            return Scene3DRig.skinMeshes(scene, node, pose, meshes) { evaluateSkinSourceMeshes(scene, node, restPose) }
        }
        val t = pose.nodes[nodeName] ?: node.base
        val baseMeshes = evaluateUnconformedNodeMeshes(scene, pose, nodeName)
        val hostName = node.conformTo ?: return baseMeshes
        val hostNode = scene.nodeMap[hostName] ?: return baseMeshes
        val hostTransform = pose.nodes[hostName] ?: hostNode.base
        val offsetXY = Vec2(t.translateX - hostTransform.translateX, t.translateY - hostTransform.translateY)
        return baseMeshes.map { evaluateConformedMesh(it, hostNode, hostTransform, node.conformOffset, offsetXY) }
    }

    /**
     * A skinnable node's undeformed surface at [pose], tessellated exactly as web `evaluateScene3DNodeMeshes` does
     * (so skinned vertices match the cross-platform rig fixture index for index). `lathe` and `extrude` use this
     * runtime's own tessellation.
     */
    fun evaluateSkinSourceMeshes(scene: Scene3D, node: Scene3DNode, pose: Scene3DEvaluatedPose): List<Scene3DMeshData> {
        val t = pose.nodes[node.name] ?: node.base
        val meshes: List<Scene3DMeshData> = when (node.type) {
            Scene3DNodeType.WaveSphere -> {
                val wave = Scene3DWave(
                    lobes = t.waveLobes, amplitude = t.waveAmplitude, phase = t.wavePhase,
                    secondaryLobes = t.waveSecondaryLobes, secondaryAmplitude = t.waveSecondaryAmplitude, secondaryPhase = t.waveSecondaryPhase,
                )
                val m = evaluateWaveSphereMesh(node.radiusXY, node.radiusZ, wave, max(8, node.segments), max(6, node.latSegments))
                listOf(if (node.flatShading) expandFlatTriangles(m) else m)
            }
            Scene3DNodeType.Sphere -> {
                val lon = max(8, node.segments)
                val lat = max(6, jsRound(node.segments * 0.67))
                val m = evaluateWaveSphereMesh(node.radius, node.radius, Scene3DWave(lobes = 0.0), lon, lat)
                listOf(if (node.flatShading) expandFlatTriangles(m) else m)
            }
            Scene3DNodeType.Torus -> {
                val m = evaluateTorusMesh(node.radius, node.tubeRadius, node.segments, node.tubeSegments)
                listOf(if (node.flatShading) expandFlatTriangles(m) else m)
            }
            Scene3DNodeType.Mesh -> {
                val m = if (node.flatShading) {
                    evaluateMorphedCustomMesh(node.vertices, node.faces, node.morphTargets, t.morphWeights, true)
                } else {
                    evaluateSmoothCustomMesh(node.vertices, node.faces, node.morphTargets, t.morphWeights)
                }
                if (m.indices.isNotEmpty()) listOf(m) else emptyList()
            }
            Scene3DNodeType.Tube -> listOf(
                evaluateMorphedTubeMesh(
                    node.path, node.morphTargets, t.morphWeights, node.tubeRadius, node.segments, node.tubeSegments, node.closed, node.flatShading,
                ),
            )
            Scene3DNodeType.Lathe -> listOf(evaluateMorphedLatheMesh(node.profile, node.morphTargets, t.morphWeights, node.segments))
            Scene3DNodeType.Extrude -> evaluateUnconformedNodeMeshesFor(scene, node, pose)
            else -> emptyList()
        }
        return meshes.filter { it.indices.isNotEmpty() }
    }

    /** Web `evaluateCustomMesh` smooth path: shared vertices with area-weighted normals and planar UVs. */
    private fun evaluateSmoothCustomMesh(
        baseVertices: List<Vec3>,
        faces: List<List<Int>>,
        morphTargets: Map<String, Scene3DMorphTarget>,
        morphWeights: Map<String, Double>,
    ): Scene3DMeshData {
        val vertices = baseVertices.mapIndexed { idx, base ->
            var x = base.x; var y = base.y; var z = base.z
            for ((name, weight) in morphWeights) {
                if (!weight.isFinite() || abs(weight) < 1e-6) continue
                val target = morphTargets[name]?.vertices ?: continue
                if (target.size != baseVertices.size) continue
                val tv = target[idx]
                x += (tv.x - base.x) * weight
                y += (tv.y - base.y) * weight
                z += (tv.z - base.z) * weight
            }
            Vec3(x, y, z)
        }
        if (vertices.size < 3 || faces.isEmpty()) return Scene3DMeshData(DoubleArray(0), DoubleArray(0), DoubleArray(0), IntArray(0), 0)
        var minX = Double.POSITIVE_INFINITY; var maxX = Double.NEGATIVE_INFINITY
        var minY = Double.POSITIVE_INFINITY; var maxY = Double.NEGATIVE_INFINITY
        for (v in vertices) {
            if (v.x < minX) minX = v.x
            if (v.x > maxX) maxX = v.x
            if (v.y < minY) minY = v.y
            if (v.y > maxY) maxY = v.y
        }
        val spanX = max(maxX - minX, 1e-5)
        val spanY = max(maxY - minY, 1e-5)
        val acc = DoubleArray(vertices.size * 3)
        val indices = ArrayList<Int>()
        for (face in faces) {
            if (face.size < 3) continue
            val i0 = face[0]
            val v0 = vertices.getOrNull(i0) ?: continue
            for (k in 1 until face.size - 1) {
                val i1 = face[k]; val i2 = face[k + 1]
                val v1 = vertices.getOrNull(i1) ?: continue
                val v2 = vertices.getOrNull(i2) ?: continue
                val e1x = v1.x - v0.x; val e1y = v1.y - v0.y; val e1z = v1.z - v0.z
                val e2x = v2.x - v0.x; val e2y = v2.y - v0.y; val e2z = v2.z - v0.z
                val nx = e1y * e2z - e1z * e2y
                val ny = e1z * e2x - e1x * e2z
                val nz = e1x * e2y - e1y * e2x
                for (idx in intArrayOf(i0, i1, i2)) {
                    acc[idx * 3] += nx; acc[idx * 3 + 1] += ny; acc[idx * 3 + 2] += nz
                }
                indices += i0; indices += i1; indices += i2
            }
        }
        val positions = DoubleArray(vertices.size * 3)
        val normals = DoubleArray(vertices.size * 3)
        val uvs = DoubleArray(vertices.size * 2)
        for (i in vertices.indices) {
            val v = vertices[i]
            positions[i * 3] = v.x; positions[i * 3 + 1] = v.y; positions[i * 3 + 2] = v.z
            val nx = acc[i * 3]; val ny = acc[i * 3 + 1]; val nz = acc[i * 3 + 2]
            val len = sqrt(nx * nx + ny * ny + nz * nz).let { if (it == 0.0) 1.0 else it }
            normals[i * 3] = nx / len; normals[i * 3 + 1] = ny / len; normals[i * 3 + 2] = nz / len
            uvs[i * 2] = (v.x - minX) / spanX; uvs[i * 2 + 1] = 1.0 - (v.y - minY) / spanY
        }
        return Scene3DMeshData(positions, normals, uvs, indices.toIntArray(), 0)
    }

    /** Web `expandFlatTriangles`: one vertex per triangle corner with the face normal (degenerate triangles dropped). */
    fun expandFlatTriangles(mesh: Scene3DMeshData): Scene3DMeshData {
        val positions = ArrayList<Double>()
        val normals = ArrayList<Double>()
        val uvs = ArrayList<Double>()
        val indices = ArrayList<Int>()
        var k = 0
        while (k + 2 < mesh.indices.size) {
            val i0 = mesh.indices[k]; val i1 = mesh.indices[k + 1]; val i2 = mesh.indices[k + 2]
            k += 3
            val ax = mesh.positions[i0 * 3]; val ay = mesh.positions[i0 * 3 + 1]; val az = mesh.positions[i0 * 3 + 2]
            val bx = mesh.positions[i1 * 3]; val by = mesh.positions[i1 * 3 + 1]; val bz = mesh.positions[i1 * 3 + 2]
            val cx = mesh.positions[i2 * 3]; val cy = mesh.positions[i2 * 3 + 1]; val cz = mesh.positions[i2 * 3 + 2]
            val e1x = bx - ax; val e1y = by - ay; val e1z = bz - az
            val e2x = cx - ax; val e2y = cy - ay; val e2z = cz - az
            var nx = e1y * e2z - e1z * e2y
            var ny = e1z * e2x - e1x * e2z
            var nz = e1x * e2y - e1y * e2x
            val len = sqrt(nx * nx + ny * ny + nz * nz)
            if (len < 1e-9) continue
            nx /= len; ny /= len; nz /= len
            val base = positions.size / 3
            positions.addAll(listOf(ax, ay, az, bx, by, bz, cx, cy, cz))
            repeat(3) { normals += nx; normals += ny; normals += nz }
            for (i in intArrayOf(i0, i1, i2)) {
                uvs += mesh.uvs.getOrElse(i * 2) { 0.0 }
                uvs += mesh.uvs.getOrElse(i * 2 + 1) { 0.0 }
            }
            indices += base; indices += base + 1; indices += base + 2
        }
        return Scene3DMeshData(positions.toDoubleArray(), normals.toDoubleArray(), uvs.toDoubleArray(), indices.toIntArray(), mesh.materialSlot)
    }

    /**
     * Web `evaluateMorphedTubeMesh`: a `tube` with active blendshape [morphWeights]. Each `path` control point moves by
     * the weighted sum of its target deltas before the spline and its frames are built (spec/scene3d.md §5.4).
     */
    fun evaluateMorphedTubeMesh(
        controlPoints: List<Vec3>,
        morphTargets: Map<String, Scene3DMorphTarget> = emptyMap(),
        morphWeights: Map<String, Double> = emptyMap(),
        tubeRadius: Double = 0.06,
        segments: Int = 48,
        tubeSegments: Int = 20,
        closed: Boolean = false,
        flatShading: Boolean = false,
    ): Scene3DMeshData = evaluateTubeMesh(
        morphTubePath(controlPoints, morphTargets, morphWeights), tubeRadius, segments, tubeSegments, closed, flatShading,
    )

    /**
     * Web `morphScene3DTubePath`: a tube's control points with active [morphWeights] applied (the base path when none
     * are). Weights that are non-finite or below 1e-6 are skipped, as is a target whose length differs from the path's.
     */
    fun morphTubePath(
        controlPoints: List<Vec3>,
        morphTargets: Map<String, Scene3DMorphTarget>,
        morphWeights: Map<String, Double>,
    ): List<Vec3> {
        val active = ArrayList<Pair<List<Vec3>, Double>>()
        for ((name, w) in morphWeights) {
            if (!w.isFinite() || abs(w) < 1e-6) continue
            val target = morphTargets[name]?.vertices ?: continue
            if (target.size == controlPoints.size) active += target to w
        }
        if (active.isEmpty()) return controlPoints
        return controlPoints.mapIndexed { i, v ->
            var x = v.x; var y = v.y; var z = v.z
            for ((target, w) in active) {
                val tv = target[i]
                x += (tv.x - v.x) * w
                y += (tv.y - v.y) * w
                z += (tv.z - v.z) * w
            }
            Vec3(x, y, z)
        }
    }

    /**
     * Web `evaluateTubeMesh`: a Catmull-Rom spline through [controlPoints] swept by a circle of [tubeRadius] with
     * parallel-transport frames, plus end caps when open.
     */
    fun evaluateTubeMesh(
        controlPoints: List<Vec3>,
        tubeRadius: Double = 0.06,
        segments: Int = 48,
        tubeSegments: Int = 20,
        closed: Boolean = false,
        flatShading: Boolean = false,
    ): Scene3DMeshData {
        val positions = ArrayList<Double>()
        val normals = ArrayList<Double>()
        val uvs = ArrayList<Double>()
        val indices = ArrayList<Int>()
        if (controlPoints.size < 2) return Scene3DMeshData(DoubleArray(0), DoubleArray(0), DoubleArray(0), IntArray(0), 0)
        val segs = max(4, segments)
        val tSegs = max(3, tubeSegments)
        val n = controlPoints.size
        fun getPt(idx: Int): Vec3 =
            if (closed) controlPoints[((idx % n) + n) % n] else controlPoints[max(0, min(n - 1, idx))]
        val spanCount = if (closed) n else n - 1
        fun sampleSpline(u: Double): Vec3 {
            val scaled = max(0.0, min(0.999999, u)) * spanCount
            val seg = kotlin.math.floor(scaled).toInt()
            val t = scaled - seg
            val p0 = getPt(seg - 1); val p1 = getPt(seg); val p2 = getPt(seg + 1); val p3 = getPt(seg + 2)
            val t2 = t * t; val t3 = t2 * t
            fun cr(a: Double, b: Double, c: Double, d: Double) =
                0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
            return Vec3(cr(p0.x, p1.x, p2.x, p3.x), cr(p0.y, p1.y, p2.y, p3.y), cr(p0.z, p1.z, p2.z, p3.z))
        }
        val centers = ArrayList<Vec3>()
        for (i in 0..segs) centers += if (closed && i == segs) centers[0] else sampleSpline(i.toDouble() / segs)
        fun norm3(v: Vec3): Vec3 {
            val l = sqrt(v.x * v.x + v.y * v.y + v.z * v.z).let { if (it == 0.0) 1.0 else it }
            return Vec3(v.x / l, v.y / l, v.z / l)
        }
        fun cross3(a: Vec3, b: Vec3) = Vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
        fun dot3(a: Vec3, b: Vec3) = a.x * b.x + a.y * b.y + a.z * b.z
        val tangents = ArrayList<Vec3>()
        for (i in 0..segs) {
            val prev = centers[if (i == 0) (if (closed) segs - 1 else 0) else i - 1]
            val next = centers[if (i == segs) (if (closed) 1 else segs) else i + 1]
            tangents += norm3(Vec3(next.x - prev.x, next.y - prev.y, next.z - prev.z))
        }
        val t0 = tangents[0]
        val upRef = if (abs(t0.y) < 0.9) Vec3(0.0, 1.0, 0.0) else Vec3(1.0, 0.0, 0.0)
        var nV = norm3(cross3(upRef, t0))
        var bV = norm3(cross3(t0, nV))
        val framesN = arrayListOf(nV)
        val framesB = arrayListOf(bV)
        for (i in 1..segs) {
            val tPrev = tangents[i - 1]
            val tCurr = tangents[i]
            val axis = cross3(tPrev, tCurr)
            val axisLen = sqrt(axis.x * axis.x + axis.y * axis.y + axis.z * axis.z)
            if (axisLen > 1e-6) {
                val k = Vec3(axis.x / axisLen, axis.y / axisLen, axis.z / axisLen)
                val angle = acos(max(-1.0, min(1.0, dot3(tPrev, tCurr))))
                val c = cos(angle); val s = sin(angle)
                val v = nV
                val kv = cross3(k, v)
                val dk = dot3(k, v)
                nV = norm3(
                    Vec3(
                        v.x * c + kv.x * s + k.x * dk * (1 - c),
                        v.y * c + kv.y * s + k.y * dk * (1 - c),
                        v.z * c + kv.z * s + k.z * dk * (1 - c),
                    ),
                )
            }
            bV = norm3(cross3(tCurr, nV))
            nV = norm3(cross3(bV, tCurr))
            framesN += nV
            framesB += bV
        }
        for (i in 0..segs) {
            val c = centers[i]
            val fn = framesN[i]
            val fb = framesB[i]
            val u = i.toDouble() / segs
            for (j in 0..tSegs) {
                val v = j.toDouble() / tSegs
                val a = v * PI * 2
                val ca = cos(a); val sa = sin(a)
                val nx = fn.x * ca + fb.x * sa
                val ny = fn.y * ca + fb.y * sa
                val nz = fn.z * ca + fb.z * sa
                positions += c.x + nx * tubeRadius; positions += c.y + ny * tubeRadius; positions += c.z + nz * tubeRadius
                normals += nx; normals += ny; normals += nz
                uvs += u; uvs += v
            }
        }
        val stride = tSegs + 1
        for (i in 0 until segs) {
            for (j in 0 until tSegs) {
                val a = i * stride + j
                val b = a + stride
                val c = a + 1
                val d = b + 1
                indices += a; indices += c; indices += b; indices += c; indices += d; indices += b
            }
        }
        if (!closed) {
            fun addCap(center: Vec3, capNorm: Vec3, ringStart: Int, flip: Boolean) {
                val cIdx = positions.size / 3
                positions += center.x; positions += center.y; positions += center.z
                normals += capNorm.x; normals += capNorm.y; normals += capNorm.z
                uvs += 0.5; uvs += 0.5
                for (j in 0 until tSegs) {
                    val a = ringStart + j
                    val b = ringStart + j + 1
                    if (flip) { indices += cIdx; indices += b; indices += a } else { indices += cIdx; indices += a; indices += b }
                }
            }
            addCap(centers[0], Vec3(-t0.x, -t0.y, -t0.z), 0, true)
            addCap(centers[segs], tangents[segs], segs * stride, false)
        }
        val smooth = Scene3DMeshData(positions.toDoubleArray(), normals.toDoubleArray(), uvs.toDoubleArray(), indices.toIntArray(), 0)
        return if (flatShading) expandFlatTriangles(smooth) else smooth
    }

    fun evaluateTorusMesh(
        radius: Double,
        tubeRadius: Double,
        segments: Int = 64,
        tubeSegments: Int = 16,
    ): Scene3DMeshData {
        val segs = segments.coerceIn(6, 128)
        val tSegs = tubeSegments.coerceIn(4, 32)
        val positions = ArrayList<Double>()
        val normals = ArrayList<Double>()
        val uvs = ArrayList<Double>()
        val indices = ArrayList<Int>()
        for (i in 0..segs) {
            val u = i.toDouble() / segs.toDouble()
            val phi = u * 2.0 * PI
            val cPhi = cos(phi)
            val sPhi = sin(phi)
            for (j in 0..tSegs) {
                val v = j.toDouble() / tSegs.toDouble()
                val th = v * 2.0 * PI
                val cTh = cos(th)
                val sTh = sin(th)
                val rr = radius + tubeRadius * cTh
                positions += rr * cPhi
                positions += tubeRadius * sTh
                positions += rr * sPhi
                normals += cTh * cPhi
                normals += sTh
                normals += cTh * sPhi
                uvs += u
                uvs += v
            }
        }
        val stride = tSegs + 1
        for (i in 0 until segs) {
            for (j in 0 until tSegs) {
                // Same quad split as web `evaluateTorusMesh` (diagonal a+1 → b): fur fins stand on every edge.
                val a = i * stride + j
                val b = (i + 1) * stride + j
                val c = a + 1
                val d = b + 1
                indices += a; indices += c; indices += b
                indices += b; indices += c; indices += d
            }
        }
        return Scene3DMeshData(positions.toDoubleArray(), normals.toDoubleArray(), uvs.toDoubleArray(), indices.toIntArray(), 0)
    }

    private fun cleanContour2D(pts: List<Vec2>): List<Vec2> {
        val out = ArrayList<Vec2>()
        for (p in pts) {
            if (out.isEmpty() || hypot(p.x - out.last().x, p.y - out.last().y) > 1e-5) {
                out += p
            }
        }
        if (out.size > 1 && hypot(out.first().x - out.last().x, out.first().y - out.last().y) < 1e-5) {
            out.removeAt(out.lastIndex)
        }
        return out
    }

    private fun pointToSegmentDistSq2D(p: Vec2, a: Vec2, b: Vec2): Double {
        val abx = b.x - a.x; val aby = b.y - a.y
        val abLenSq = abx * abx + aby * aby
        if (abLenSq <= 1e-14) {
            val dx = p.x - a.x; val dy = p.y - a.y
            return dx * dx + dy * dy
        }
        val t = (((p.x - a.x) * abx + (p.y - a.y) * aby) / abLenSq).coerceIn(0.0, 1.0)
        val dx = p.x - (a.x + t * abx); val dy = p.y - (a.y + t * aby)
        return dx * dx + dy * dy
    }

    private fun segmentsProperlyIntersect2D(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Boolean {
        fun cr(p: Vec2, q: Vec2, r: Vec2) = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
        val d1 = cr(c, d, a); val d2 = cr(c, d, b); val d3 = cr(a, b, c); val d4 = cr(a, b, d)
        return ((d1 > 1e-11 && d2 < -1e-11) || (d1 < -1e-11 && d2 > 1e-11)) &&
            ((d3 > 1e-11 && d4 < -1e-11) || (d3 < -1e-11 && d4 > 1e-11))
    }

    private fun hasPolygonSelfIntersection2D(poly: List<Vec2>): Boolean {
        val n = poly.size
        if (n < 4) return false
        for (i in 0 until n) {
            val a = poly[i]; val b = poly[(i + 1) % n]
            for (j in (i + 2) until n) {
                if (i == 0 && j == n - 1) continue
                if (segmentsProperlyIntersect2D(a, b, poly[j], poly[(j + 1) % n])) return true
            }
        }
        return false
    }

    private fun computeSafeBevelOffsets(pts: List<Vec2>, bevel: Double): List<Vec2> {
        val n = pts.size
        if (n < 3 || bevel <= 1e-7) return List(n) { Vec2(0.0, 0.0) }
        val miters = ArrayList<Vec2>(n)
        for (i in 0 until n) {
            val prev = pts[(i - 1 + n) % n]
            val curr = pts[i]
            val next = pts[(i + 1) % n]
            val e1x = curr.x - prev.x; val e1y = curr.y - prev.y
            val l1 = hypot(e1x, e1y).coerceAtLeast(1e-6)
            val e2x = next.x - curr.x; val e2y = next.y - curr.y
            val l2 = hypot(e2x, e2y).coerceAtLeast(1e-6)
            val n1x = -e1y / l1; val n1y = e1x / l1
            val n2x = -e2y / l2; val n2y = e2x / l2
            var bx = n1x + n2x; var by = n1y + n2y
            val bl = hypot(bx, by)
            if (bl < 1e-5) {
                miters += Vec2(n1x, n1y)
            } else {
                bx /= bl; by /= bl
                val dot = (bx * n1x + by * n1y).coerceAtLeast(0.55)
                val sc = (1.0 / dot).coerceAtMost(1.6)
                miters += Vec2(bx * sc, by * sc)
            }
        }
        val amounts = DoubleArray(n) { bevel }
        for (i in 0 until n) {
            val p = pts[i]; val m = miters[i]
            val mLen = hypot(m.x, m.y).coerceAtLeast(1e-8)
            val mnx = m.x / mLen; val mny = m.y / mLen
            var minClearSq = Double.POSITIVE_INFINITY
            for (j in 0 until n) {
                if (j == i || (j + 1) % n == i) continue
                val ejA = pts[j]; val ejB = pts[(j + 1) % n]
                val edx = ejB.x - ejA.x; val edy = ejB.y - ejA.y
                val el = hypot(edx, edy).coerceAtLeast(1e-6)
                // Only clamp against opposing walls, not neighboring segments along the same smooth curve
                val enx = -edy / el; val eny = edx / el
                if (enx * mnx + eny * mny > -0.15) continue
                val dSq = pointToSegmentDistSq2D(p, ejA, ejB)
                if (dSq < minClearSq) minClearSq = dSq
            }
            if (minClearSq.isFinite()) {
                val maxSafe = (sqrt(minClearSq) * 0.42) / mLen
                if (maxSafe < amounts[i]) amounts[i] = max(0.0, maxSafe)
            }
        }
        repeat(2) {
            val prev = amounts.copyOf()
            for (i in 0 until n) {
                val avg = (prev[(i - 1 + n) % n] + 2.0 * prev[i] + prev[(i + 1) % n]) * 0.25
                amounts[i] = min(prev[i], avg)
            }
        }
        val baseOffsets = List(n) { i -> Vec2(miters[i].x * amounts[i], miters[i].y * amounts[i]) }
        val origSign = if (signedArea2D(pts) >= 0.0) 1.0 else -1.0
        fun isValid(scale: Double): Boolean {
            val cand = List(n) { i -> Vec2(pts[i].x + baseOffsets[i].x * scale, pts[i].y + baseOffsets[i].y * scale) }
            if (signedArea2D(cand) * origSign <= 1e-10) return false
            for (i in 0 until n) {
                val next = (i + 1) % n
                val ox = pts[next].x - pts[i].x; val oy = pts[next].y - pts[i].y
                val nx = cand[next].x - cand[i].x; val ny = cand[next].y - cand[i].y
                if (ox * nx + oy * ny <= 0.0) return false
            }
            return !hasPolygonSelfIntersection2D(cand)
        }
        if (isValid(1.0)) return baseOffsets
        var lo = 0.0; var hi = 1.0
        repeat(8) {
            val mid = (lo + hi) * 0.5
            if (isValid(mid)) lo = mid else hi = mid
        }
        return baseOffsets.map { Vec2(it.x * lo, it.y * lo) }
    }

    private fun applyBevelOffsets(pts: List<Vec2>, offsets: List<Vec2>, frac: Double): List<Vec2> {
        if (frac <= 1e-7) return pts
        return List(pts.size) { i -> Vec2(pts[i].x + offsets[i].x * frac, pts[i].y + offsets[i].y * frac) }
    }

    private fun offsetContour2D(pts: List<Vec2>, inset: Double): List<Vec2> {
        val n = pts.size
        if (n < 3 || abs(inset) < 1e-7) return pts
        val out = ArrayList<Vec2>(n)
        for (i in 0 until n) {
            val prev = pts[(i - 1 + n) % n]
            val curr = pts[i]
            val next = pts[(i + 1) % n]
            val e1x = curr.x - prev.x; val e1y = curr.y - prev.y
            val l1 = hypot(e1x, e1y).coerceAtLeast(1e-6)
            val e2x = next.x - curr.x; val e2y = next.y - curr.y
            val l2 = hypot(e2x, e2y).coerceAtLeast(1e-6)
            // Leftward inward normal for CCW polygon (outward for CW hole)
            val n1x = -e1y / l1; val n1y = e1x / l1
            val n2x = -e2y / l2; val n2y = e2x / l2
            var bx = n1x + n2x; var by = n1y + n2y
            val bl = hypot(bx, by)
            if (bl < 1e-5) {
                out += Vec2(curr.x + n1x * inset, curr.y + n1y * inset)
            } else {
                bx /= bl; by /= bl
                val dot = (bx * n1x + by * n1y).coerceAtLeast(0.35)
                val miter = (inset / dot).coerceIn(-abs(inset) * 2.5, abs(inset) * 2.5)
                out += Vec2(curr.x + bx * miter, curr.y + by * miter)
            }
        }
        return out
    }

    private fun bridgePolygonWithHoles(outerCCW: List<Vec2>, holesCW: List<List<Vec2>>): List<Vec2> {
        var poly = outerCCW.toMutableList()
        if (holesCW.isEmpty()) return poly
        val sortedHoles = holesCW.filter { it.size >= 3 }.sortedByDescending { h -> h.maxOf { it.x } }
        for (hole in sortedHoles) {
            var hIdx = 0
            for (i in 1 until hole.size) {
                if (hole[i].x > hole[hIdx].x) hIdx = i
            }
            val hp = hole[hIdx]
            var bestX = Double.POSITIVE_INFINITY
            var bestEdge = -1
            for (i in poly.indices) {
                val a = poly[i]
                val b = poly[(i + 1) % poly.size]
                if ((a.y > hp.y) != (b.y > hp.y)) {
                    val t = (hp.y - a.y) / (b.y - a.y)
                    val ix = a.x + t * (b.x - a.x)
                    if (ix >= hp.x - 1e-7 && ix < bestX) {
                        bestX = ix
                        bestEdge = i
                    }
                }
            }
            var attachIdx = 0
            if (bestEdge >= 0) {
                val a = poly[bestEdge]
                val b = poly[(bestEdge + 1) % poly.size]
                attachIdx = if (a.x >= b.x) bestEdge else (bestEdge + 1) % poly.size
            } else {
                var minD = Double.POSITIVE_INFINITY
                for (i in poly.indices) {
                    val d = hypot(poly[i].x - hp.x, poly[i].y - hp.y)
                    if (d < minD) { minD = d; attachIdx = i }
                }
            }
            val merged = ArrayList<Vec2>(poly.size + hole.size + 2)
            for (i in 0..attachIdx) merged += poly[i]
            for (k in hole.indices) merged += hole[(hIdx + k) % hole.size]
            merged += hp
            merged += poly[attachIdx]
            for (i in (attachIdx + 1) until poly.size) merged += poly[i]
            poly = merged
        }
        return poly
    }

    private fun triangulatePolygon2D(pts: List<Vec2>): IntArray {
        val n = pts.size
        if (n < 3) return IntArray(0)
        val idx = MutableList(n) { it }
        val tris = ArrayList<Int>((n - 2) * 3)
        fun cross(a: Vec2, b: Vec2, c: Vec2) = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
        fun samePt(p: Vec2, q: Vec2) = abs(p.x - q.x) < 1e-7 && abs(p.y - q.y) < 1e-7
        fun inTri(p: Vec2, a: Vec2, b: Vec2, c: Vec2): Boolean {
            if (samePt(p, a) || samePt(p, b) || samePt(p, c)) return false
            val c1 = cross(a, b, p)
            val c2 = cross(b, c, p)
            val c3 = cross(c, a, p)
            return c1 >= -1e-7 && c2 >= -1e-7 && c3 >= -1e-7
        }
        var guard = n * n + 64
        while (idx.size > 3 && guard-- > 0) {
            var clipped = false
            val m = idx.size
            for (i in 0 until m) {
                val iPrev = idx[(i - 1 + m) % m]
                val iCurr = idx[i]
                val iNext = idx[(i + 1) % m]
                val a = pts[iPrev]; val b = pts[iCurr]; val c = pts[iNext]
                if (cross(a, b, c) <= 1e-9) continue
                var hasInside = false
                for (j in 0 until m) {
                    val k = idx[j]
                    if (k == iPrev || k == iCurr || k == iNext) continue
                    if (inTri(pts[k], a, b, c)) { hasInside = true; break }
                }
                if (!hasInside) {
                    tris += iPrev; tris += iCurr; tris += iNext
                    idx.removeAt(i)
                    clipped = true
                    break
                }
            }
            if (!clipped) break
        }
        if (idx.size == 3) {
            tris += idx[0]; tris += idx[1]; tris += idx[2]
        }
        return tris.toIntArray()
    }

    fun evaluateExtrudeShapes(
        shapes: List<Scene3DExtrudeShape>,
        depth: Double,
        chamferRadius: Double,
        flatShading: Boolean = false,
        bevelSegments: Int = 6,
        center: Boolean = false,
        flipY: Boolean = false,
    ): List<Scene3DMeshData> {
        val nonEmpty = shapes.filter { it.outer.size >= 3 }
        if (nonEmpty.isEmpty()) return emptyList()
        fun mapPt(p: Vec2) = if (flipY) Vec2(p.x, -p.y) else p
        var minX = Double.POSITIVE_INFINITY; var maxX = Double.NEGATIVE_INFINITY
        var minY = Double.POSITIVE_INFINITY; var maxY = Double.NEGATIVE_INFINITY
        for (sh in nonEmpty) for (raw in sh.outer) {
            val p = mapPt(raw)
            minX = min(minX, p.x); maxX = max(maxX, p.x)
            minY = min(minY, p.y); maxY = max(maxY, p.y)
        }
        val cx = if (center) (minX + maxX) * 0.5 else 0.0
        val cy = if (center) (minY + maxY) * 0.5 else 0.0
        val spanX = max(maxX - minX, 1e-5)
        val spanY = max(maxY - minY, 1e-5)
        val hd = max(depth, 0.002) * 0.5
        val bevel = min(max(chamferRadius, 0.0), min(hd * 0.92, min(spanX, spanY) * 0.22))
        val bSegs = if (bevel > 1e-5) bevelSegments.coerceIn(1, 20) else 0
        val zFlat = hd - bevel

        val fPos = ArrayList<Double>(); val fNorm = ArrayList<Double>(); val fUv = ArrayList<Double>(); val fIdx = ArrayList<Int>()
        val bPos = ArrayList<Double>(); val bNorm = ArrayList<Double>(); val bUv = ArrayList<Double>(); val bIdx = ArrayList<Int>()
        val sPos = ArrayList<Double>(); val sNorm = ArrayList<Double>(); val sUv = ArrayList<Double>(); val sIdx = ArrayList<Int>()

        fun emitQuad(
            pos: ArrayList<Double>, norm: ArrayList<Double>, uv: ArrayList<Double>, idx: ArrayList<Int>,
            p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3,
            n0: Vec3, n1: Vec3, n2: Vec3, n3: Vec3,
            u0: Double, v0: Double, u1: Double, v1: Double,
        ) {
            val bi = pos.size / 3
            pos += p0.x; pos += p0.y; pos += p0.z; norm += n0.x; norm += n0.y; norm += n0.z; uv += u0; uv += v0
            pos += p1.x; pos += p1.y; pos += p1.z; norm += n1.x; norm += n1.y; norm += n1.z; uv += u1; uv += v0
            pos += p2.x; pos += p2.y; pos += p2.z; norm += n2.x; norm += n2.y; norm += n2.z; uv += u1; uv += v1
            pos += p3.x; pos += p3.y; pos += p3.z; norm += n3.x; norm += n3.y; norm += n3.z; uv += u0; uv += v1
            idx += bi; idx += bi + 1; idx += bi + 2
            idx += bi; idx += bi + 2; idx += bi + 3
        }

        val creaseCos = cos(35.0 * PI / 180.0)

        fun emitBeveledRing(ringCCWOrCW: List<Vec2>, safeOffsets: List<Vec2>) {
            val n = ringCCWOrCW.size
            if (n < 3) return
            val edgeOut = ArrayList<Vec2>(n)
            for (i in 0 until n) {
                val a = ringCCWOrCW[i]; val b = ringCCWOrCW[(i + 1) % n]
                val dx = b.x - a.x; val dy = b.y - a.y
                val l = hypot(dx, dy).coerceAtLeast(1e-6)
                // Outward for CCW outer, inward-facing-into-hole for CW hole
                edgeOut += Vec2(dy / l, -dx / l)
            }

            // Build radial profile from front cap (+hd) through bevels to back cap (-hd)
            val rings = ArrayList<Pair<Double, Double>>() // (insetFrac, z)
            if (bSegs > 0) {
                for (s in 0..bSegs) {
                    val ang = (s.toDouble() / bSegs.toDouble()) * (PI * 0.5)
                    rings += Pair(1.0 - sin(ang), zFlat + bevel * cos(ang))
                }
                for (s in 0..bSegs) {
                    val ang = (s.toDouble() / bSegs.toDouble()) * (PI * 0.5)
                    rings += Pair(1.0 - cos(ang), -zFlat - bevel * sin(ang))
                }
            } else {
                rings += Pair(0.0, hd)
                rings += Pair(0.0, -hd)
            }
            val offsetContours = rings.map { (frac, _) -> applyBevelOffsets(ringCCWOrCW, safeOffsets, frac) }
            val ringNormZ = ArrayList<Double>(rings.size)
            val ringNormR = ArrayList<Double>(rings.size)
            if (bSegs > 0) {
                for (s in 0..bSegs) {
                    val ang = (s.toDouble() / bSegs.toDouble()) * (PI * 0.5)
                    ringNormR += sin(ang); ringNormZ += cos(ang)
                }
                for (s in 0..bSegs) {
                    val ang = (s.toDouble() / bSegs.toDouble()) * (PI * 0.5)
                    ringNormR += cos(ang); ringNormZ += -sin(ang)
                }
            } else {
                ringNormR += 1.0; ringNormZ += 0.0
                ringNormR += 1.0; ringNormZ += 0.0
            }

            for (i in 0 until n) {
                val iNext = (i + 1) % n
                val iPrev = (i - 1 + n) % n
                val eCur = edgeOut[i]
                val ePrev = edgeOut[iPrev]
                val eNext = edgeOut[iNext]

                fun smoothOut(a: Vec2, b: Vec2): Vec2 {
                    if (flatShading || (a.x * b.x + a.y * b.y) < creaseCos) return a
                    val sx = a.x + b.x; val sy = a.y + b.y
                    val sl = hypot(sx, sy).coerceAtLeast(1e-6)
                    return Vec2(sx / sl, sy / sl)
                }
                val nA = smoothOut(eCur, ePrev)
                val nB = smoothOut(eCur, eNext)

                val u0 = i.toDouble() / n.toDouble()
                val u1 = (i + 1).toDouble() / n.toDouble()
                for (r in 0 until rings.size - 1) {
                    val p00 = offsetContours[r][i]; val p10 = offsetContours[r][iNext]
                    val p01 = offsetContours[r + 1][i]; val p11 = offsetContours[r + 1][iNext]
                    val z0 = rings[r].second; val z1 = rings[r + 1].second
                    val nr0 = ringNormR[r]; val nz0 = ringNormZ[r]
                    val nr1 = ringNormR[r + 1]; val nz1 = ringNormZ[r + 1]
                    val v0 = r.toDouble() / (rings.size - 1).toDouble()
                    val v1 = (r + 1).toDouble() / (rings.size - 1).toDouble()
                    emitQuad(
                        sPos, sNorm, sUv, sIdx,
                        Vec3(p00.x, p00.y, z0), Vec3(p01.x, p01.y, z1),
                        Vec3(p11.x, p11.y, z1), Vec3(p10.x, p10.y, z0),
                        Vec3(nA.x * nr0, nA.y * nr0, nz0), Vec3(nA.x * nr1, nA.y * nr1, nz1),
                        Vec3(nB.x * nr1, nB.y * nr1, nz1), Vec3(nB.x * nr0, nB.y * nr0, nz0),
                        u0, v0, u1, v1,
                    )
                }
            }
        }

        for (sh in nonEmpty) {
            var outer = cleanContour2D(sh.outer.map { val m = mapPt(it); Vec2(m.x - cx, m.y - cy) })
            if (outer.size < 3) continue
            if (signedArea2D(outer) < 0.0) outer = outer.reversed()
            val holesCW = sh.holes.mapNotNull { h ->
                var ch = cleanContour2D(h.map { val m = mapPt(it); Vec2(m.x - cx, m.y - cy) })
                if (ch.size < 3) null else {
                    if (signedArea2D(ch) > 0.0) ch = ch.reversed()
                    ch
                }
            }

            val outerOffsets = computeSafeBevelOffsets(outer, bevel)
            val holeOffsets = holesCW.map { computeSafeBevelOffsets(it, bevel) }

            emitBeveledRing(outer, outerOffsets)
            for (hi in holesCW.indices) emitBeveledRing(holesCW[hi], holeOffsets[hi])

            val capOuter = if (bevel > 1e-5) applyBevelOffsets(outer, outerOffsets, 1.0) else outer
            val capHoles = if (bevel > 1e-5) holesCW.indices.map { applyBevelOffsets(holesCW[it], holeOffsets[it], 1.0) } else holesCW
            val bridged = bridgePolygonWithHoles(capOuter, capHoles)
            val capTris = triangulatePolygon2D(bridged)

            val fBase = fPos.size / 3
            val bBase = bPos.size / 3
            for (p in bridged) {
                val u = (p.x + cx - minX) / spanX
                val v = 1.0 - (p.y + cy - minY) / spanY
                fPos += p.x; fPos += p.y; fPos += hd; fNorm += 0.0; fNorm += 0.0; fNorm += 1.0; fUv += u; fUv += v
                bPos += p.x; bPos += p.y; bPos += -hd; bNorm += 0.0; bNorm += 0.0; bNorm += -1.0; bUv += 1.0 - u; bUv += v
            }
            var k = 0
            while (k + 2 < capTris.size) {
                val i0 = capTris[k]; val i1 = capTris[k + 1]; val i2 = capTris[k + 2]
                fIdx += fBase + i0; fIdx += fBase + i1; fIdx += fBase + i2
                bIdx += bBase + i0; bIdx += bBase + i2; bIdx += bBase + i1
                k += 3
            }
        }

        val out = ArrayList<Scene3DMeshData>(3)
        if (fIdx.isNotEmpty()) out += Scene3DMeshData(fPos.toDoubleArray(), fNorm.toDoubleArray(), fUv.toDoubleArray(), fIdx.toIntArray(), 0)
        if (bIdx.isNotEmpty()) out += Scene3DMeshData(bPos.toDoubleArray(), bNorm.toDoubleArray(), bUv.toDoubleArray(), bIdx.toIntArray(), 1)
        if (sIdx.isNotEmpty()) out += Scene3DMeshData(sPos.toDoubleArray(), sNorm.toDoubleArray(), sUv.toDoubleArray(), sIdx.toIntArray(), 2)
        return out
    }

    private fun evalMulMat4(a: DoubleArray, b: DoubleArray): DoubleArray {
        val out = DoubleArray(16)
        for (c in 0..3) {
            for (r in 0..3) {
                out[c * 4 + r] =
                    a[0 * 4 + r] * b[c * 4 + 0] +
                    a[1 * 4 + r] * b[c * 4 + 1] +
                    a[2 * 4 + r] * b[c * 4 + 2] +
                    a[3 * 4 + r] * b[c * 4 + 3]
            }
        }
        return out
    }

    private fun evalXformPt(m: DoubleArray, x: Double, y: Double, z: Double): Vec3 = Vec3(
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
    )

    private fun rayTriangleIntersect(
        ro: Vec3, rd: Vec3,
        v0: Vec3, v1: Vec3, v2: Vec3,
    ): Double? {
        val e1x = v1.x - v0.x; val e1y = v1.y - v0.y; val e1z = v1.z - v0.z
        val e2x = v2.x - v0.x; val e2y = v2.y - v0.y; val e2z = v2.z - v0.z
        val hx = rd.y * e2z - rd.z * e2y
        val hy = rd.z * e2x - rd.x * e2z
        val hz = rd.x * e2y - rd.y * e2x
        val a = e1x * hx + e1y * hy + e1z * hz
        if (abs(a) < 1e-8) return null
        val f = 1.0 / a
        val sx = ro.x - v0.x; val sy = ro.y - v0.y; val sz = ro.z - v0.z
        val u = f * (sx * hx + sy * hy + sz * hz)
        if (u < 0.0 || u > 1.0) return null
        val qx = sy * e1z - sz * e1y
        val qy = sz * e1x - sx * e1z
        val qz = sx * e1y - sy * e1x
        val v = f * (rd.x * qx + rd.y * qy + rd.z * qz)
        if (v < 0.0 || u + v > 1.0) return null
        val t = f * (e2x * qx + e2y * qy + e2z * qz)
        return if (t > 1e-4) t else null
    }

    fun raycast(
        scene: Scene3D,
        pose: Scene3DEvaluatedPose,
        normalizedX: Double,
        normalizedY: Double,
        aspect: Double = 1.0,
    ): Scene3DRaycastHit? {
        val pose = Scene3DRig.solve(scene, pose)
        val cam = pose.cameraPosition
        val look = pose.cameraLookAt
        val fx = look.x - cam.x; val fy = look.y - cam.y; val fz = look.z - cam.z
        val fl = sqrt(fx * fx + fy * fy + fz * fz).coerceAtLeast(1e-6)
        val fdx = fx / fl; val fdy = fy / fl; val fdz = fz / fl
        // right = normalize(forward x up)
        val rx0 = fdy * 0.0 - fdz * 1.0
        val ry0 = fdz * 0.0 - fdx * 0.0
        val rz0 = fdx * 1.0 - fdy * 0.0
        val rl = sqrt(rx0 * rx0 + ry0 * ry0 + rz0 * rz0).coerceAtLeast(1e-6)
        val rdx = rx0 / rl; val rdy = ry0 / rl; val rdz = rz0 / rl
        // true up = right x forward
        val udx = rdy * fdz - rdz * fdy
        val udy = rdz * fdx - rdx * fdz
        val udz = rdx * fdy - rdy * fdx

        val tanHalf = tan((pose.cameraFov * PI / 180.0) * 0.5)
        val ndcX = normalizedX * 2.0 - 1.0
        val ndcY = 1.0 - normalizedY * 2.0
        val dx0 = fdx + rdx * (ndcX * aspect * tanHalf) + udx * (ndcY * tanHalf)
        val dy0 = fdy + rdy * (ndcX * aspect * tanHalf) + udy * (ndcY * tanHalf)
        val dz0 = fdz + rdz * (ndcX * aspect * tanHalf) + udz * (ndcY * tanHalf)
        val dl = sqrt(dx0 * dx0 + dy0 * dy0 + dz0 * dz0).coerceAtLeast(1e-6)
        val rd = Vec3(dx0 / dl, dy0 / dl, dz0 / dl)

        var bestDist = Double.POSITIVE_INFINITY
        var bestNode: String? = null
        var bestChain: List<String> = emptyList()

        fun walk(node: Scene3DNode, parentMat: DoubleArray, ancestors: List<String>) {
            val t = pose.nodes[node.name] ?: node.base
            if (!t.visible) return
            val world = evalMulMat4(parentMat, Scene3DRig.localMatrix(node, t))
            val chain = listOf(node.name) + ancestors
            val meshes = if (node.type == Scene3DNodeType.Joint) emptyList() else evaluateNodeMeshes(scene, pose, node.name)
            for (mesh in meshes) {
                var k = 0
                while (k + 2 < mesh.indices.size) {
                    val i0 = mesh.indices[k] * 3
                    val i1 = mesh.indices[k + 1] * 3
                    val i2 = mesh.indices[k + 2] * 3
                    val v0 = evalXformPt(world, mesh.positions[i0], mesh.positions[i0 + 1], mesh.positions[i0 + 2])
                    val v1 = evalXformPt(world, mesh.positions[i1], mesh.positions[i1 + 1], mesh.positions[i1 + 2])
                    val v2 = evalXformPt(world, mesh.positions[i2], mesh.positions[i2 + 1], mesh.positions[i2 + 2])
                    val hitT = rayTriangleIntersect(cam, rd, v0, v1, v2)
                    if (hitT != null && hitT < bestDist) {
                        bestDist = hitT
                        bestNode = node.name
                        bestChain = chain
                    }
                    k += 3
                }
            }
            for (child in node.children) walk(child, world, chain)
        }

        val identity = doubleArrayOf(1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0)
        for (root in scene.nodes) walk(root, identity, emptyList())

        val hitName = bestNode ?: return null
        val pt = Vec3(cam.x + rd.x * bestDist, cam.y + rd.y * bestDist, cam.z + rd.z * bestDist)
        return Scene3DRaycastHit(hitName, bestDist, pt, bestChain)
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

    private val colorModifierRegex = Regex("^(brightness|saturation|alpha)\\(([-+]?(?:\\d+\\.\\d*|\\.\\d+|\\d+))\\)$")

    private fun applyColorModifiers(rgba: List<Double>, modifiers: List<String>): List<Double> {
        if (modifiers.isEmpty()) return rgba
        var bright = 0.0; var sat = 0.0; var alphaMul = 1.0
        for (mod in modifiers) {
            val m = colorModifierRegex.matchEntire(mod) ?: continue
            val v = m.groupValues[2].toDoubleOrNull() ?: continue
            when (m.groupValues[1]) {
                "brightness" -> bright += v
                "saturation" -> sat += v
                "alpha" -> alphaMul *= v
            }
        }
        val baseA = rgba.getOrElse(3) { 1.0 }
        if (bright == 0.0 && sat == 0.0) return listOf(rgba[0], rgba[1], rgba[2], (baseA * alphaMul).coerceIn(0.0, 1.0))
        val (h, s, b) = ColorRef.hsb(rgba[0], rgba[1], rgba[2])
        val (r, g, bl) = ColorRef.rgb(h, (s + sat).coerceIn(0.0, 1.0), (b + bright).coerceIn(0.0, 1.0))
        return listOf(r, g, bl, (baseA * alphaMul).coerceIn(0.0, 1.0))
    }

    fun resolveColorSpec(
        raw: String?,
        resolveColor: ColorResolver?,
        colorSlots: Map<String, List<Double>>,
    ): Pair<List<Double>, String?> {
        if (raw == null) return listOf(1.0, 1.0, 1.0, 1.0) to null
        val parts = raw.trim().split(Regex("\\s+"))
        val head = parts.firstOrNull() ?: return listOf(1.0, 1.0, 1.0, 1.0) to null
        val mods = parts.drop(1)
        if (head.startsWith("slot:")) {
            val slot = head.removePrefix("slot:")
            val base = colorSlots[slot] ?: listOf(0.11, 0.10, 0.09, 1.0)
            return applyColorModifiers(base, mods) to slot
        }
        if (head.startsWith("token:") && resolveColor != null) {
            ColorRef.parse(raw)?.let { return it.resolve(resolveColor) to null }
        }
        if (head.startsWith("#")) {
            val clean = head.removePrefix("#").trim()
            val v = clean.toLongOrNull(16) ?: 0xFFFFFFL
            val base = if (clean.length == 8) {
                listOf(((v shr 24) and 0xFF) / 255.0, ((v shr 16) and 0xFF) / 255.0, ((v shr 8) and 0xFF) / 255.0, (v and 0xFF) / 255.0)
            } else {
                listOf(((v shr 16) and 0xFF) / 255.0, ((v shr 8) and 0xFF) / 255.0, (v and 0xFF) / 255.0, 1.0)
            }
            return applyColorModifiers(base, mods) to null
        }
        return listOf(1.0, 1.0, 1.0, 1.0) to null
    }
}
