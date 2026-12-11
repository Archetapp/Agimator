import Foundation

// MARK: - Raw Scene3D Structures (parsed from .bba.json)

public typealias BBAVec3 = (x: Double, y: Double, z: Double)

public struct BBARawVec3: Sendable, Equatable {
  public let x: BBANumberOrString
  public let y: BBANumberOrString
  public let z: BBANumberOrString

  public init(_ x: BBANumberOrString, _ y: BBANumberOrString, _ z: BBANumberOrString) {
    self.x = x
    self.y = y
    self.z = z
  }
}

public typealias BBAVec2 = (x: Double, y: Double)

public struct BBARawVec2: Sendable, Equatable {
  public let x: BBANumberOrString
  public let y: BBANumberOrString

  public init(_ x: BBANumberOrString, _ y: BBANumberOrString) {
    self.x = x
    self.y = y
  }
}

public enum BBAScene3DNodeType: String, Sendable, Equatable {
  case group
  case box
  case roundedBoard
  case plane
  case cylinder
  case sphere
  case waveSphere
  case torus
  case lathe
  case extrude
  case tube
  case sparkle
  case mesh
  case peelingSheet
  /// Draws nothing; marks a bone for skinning, IK and springs (spec/scene3d.md §5.5).
  case joint
}

public enum BBAScene3DEnvironment: String, Sendable, Equatable {
  case studio
  case warmJewelry
  case dramaticDark
  case softPastel
}

public enum BBAScene3DChannel: String, Sendable, Equatable, CaseIterable {
  case translateX, translateY, translateZ
  case rotateX, rotateY, rotateZ
  case scaleX, scaleY, scaleZ
  case peel, arch, curl, cornerCurl
  case waveLobes = "wave.lobes"
  case waveAmplitude = "wave.amplitude"
  case wavePhase = "wave.phase"
  case waveSecondaryLobes = "wave.secondaryLobes"
  case waveSecondaryAmplitude = "wave.secondaryAmplitude"
  case waveSecondaryPhase = "wave.secondaryPhase"
}

public struct BBARawScene3DWave: Sendable, Equatable {
  public let lobes: BBANumberOrString?
  public let amplitude: BBANumberOrString?
  public let phase: BBANumberOrString?
  public let secondaryLobes: BBANumberOrString?
  public let secondaryAmplitude: BBANumberOrString?
  public let secondaryPhase: BBANumberOrString?
}

public struct BBAScene3DWave: Sendable, Equatable {
  public var lobes: Double
  public var amplitude: Double
  public var phase: Double
  public var secondaryLobes: Double
  public var secondaryAmplitude: Double
  public var secondaryPhase: Double

  public init(
    lobes: Double = 6,
    amplitude: Double = 0,
    phase: Double = 0,
    secondaryLobes: Double = 0,
    secondaryAmplitude: Double = 0,
    secondaryPhase: Double = 0
  ) {
    self.lobes = lobes
    self.amplitude = amplitude
    self.phase = phase
    self.secondaryLobes = secondaryLobes
    self.secondaryAmplitude = secondaryAmplitude
    self.secondaryPhase = secondaryPhase
  }
}

public struct BBARawScene3DComponentSync: Sendable, Equatable {
  public let syncStateBool: Bool?
  public let syncStateMap: [String: String]?
  public let syncPropsBool: Bool?
  public let syncPropsMap: [String: String]?
  public let syncPointer: Bool
  public let syncTimelineBool: Bool?
  public let syncTimelineMap: [String: String]?
  public let resolution: Int?
}

public struct BBARawScene3DProp: Sendable, Equatable {
  public let type: String
  public let values: [String]?
  public let defaultValue: BBAPropValue?
}

public struct BBARawScene3DNodeOverride: Sendable, Equatable {
  public let channels: [BBAScene3DChannel: BBANumberOrString]
  public let morphWeights: [String: BBANumberOrString]
  public let d: String?
  public let materials: [String]?
  public let visible: Bool?
}

public struct BBARawScene3DVariantOverride: Sendable, Equatable {
  public let nodes: [String: BBARawScene3DNodeOverride]
  public let materials: [String: BBARawScene3DMaterial]
}

public struct BBARawScene3DBinding: Sendable, Equatable {
  public let target: String
  public let prop: String
  public let expr: BBANumberOrString
  public let when: [String: BBAPropValue]?
  public let motionString: String?
  public let motionResponse: Double?
  public let motionDamping: Double?
  public let additive: Bool?
}

public struct BBARawScene3DPressRule: Sendable, Equatable {
  public let whenState: [String]?
  public let node: String?
  public let minX: Double?
  public let maxX: Double?
  public let minY: Double?
  public let maxY: Double?
  public let state: String
}

public struct BBARawScene3DHoverConfig: Sendable, Equatable {
  public let state: String?
}

public struct BBAScene3DRaycastHit: Sendable {
  public let node: String
  public let ancestors: [String]
  public let distance: Double
  public let point: BBAVec3
  public let normal: BBAVec3
}

public struct BBARawScene3DCamera: Sendable, Equatable {
  public let fov: BBANumberOrString?
  public let near: BBANumberOrString?
  public let far: BBANumberOrString?
  public let position: BBARawVec3?
  public let lookAt: BBARawVec3?
}

public struct BBARawScene3DLight: Sendable, Equatable {
  public let type: String
  public let intensity: BBANumberOrString?
  public let color: String?
  public let rotation: BBARawVec3?
}

public struct BBARawScene3DMaterial: Sendable, Equatable {
  /// `token:material.<path>`: start from a theme material and override its fields. See `spec/bundle.md` §1.
  public let use: String?
  public let color: String?
  public let texture: String?
  public let roughness: BBANumberOrString?
  public let metalness: BBANumberOrString?
  public let emissive: String?
  public let emissiveIntensity: BBANumberOrString?
  public let opacity: BBANumberOrString?
  public let clearcoat: BBANumberOrString?
  public let iridescence: BBANumberOrString?
  /// Grazing-angle fuzz layer in [0, 1] (velvet, felt, plush).
  public let sheen: BBANumberOrString?
  public let sheenColor: String?
  public let sheenRoughness: BBANumberOrString?
  /// Fur pile length in scene units (0 = none); the renderer grows shells of strands over the surface.
  public let fur: BBANumberOrString?
  /// Fur strands per scene unit along the surface (default 160).
  public let furDensity: BBANumberOrString?
  /// In [0, 1]: gathers fur strands into tufts (default 0.4).
  public let furClump: BBANumberOrString?
  /// In [0, 1]: how fur resists bending under gravity, wind and motion (default 0.5).
  public let furStiffness: BBANumberOrString?
  /// In [0, 1]: damping of the fur's swing after the object moves (default 0.35).
  public let furDamping: BBANumberOrString?
  /// In [0, 1]: combs the fur along the surface (default 0).
  public let furFlow: BBANumberOrString?
  /// Comb direction around the normal in radians (0 = along the mesh's UV u axis).
  public let furFlowRotation: BBANumberOrString?
  /// In [0, 1]: combs the fur downhill in the scene's starting pose, so it lies flat (default 0).
  public let furComb: BBANumberOrString?
  /// Pile lengths over which fur shortens where another piece cuts into the surface (default 1; 0 = off).
  public let furSeam: BBANumberOrString?
  /// In [0, 1]: winds each strand around its path (default 0.25).
  public let furCurl: BBANumberOrString?
  /// In [0, 1]: soft outline strands around the coat (default 0.5; 0 = none).
  public let furStrands: BBANumberOrString?
  /// Specular stretch along the surface tangent in [0, 1] (brushed metal, satin, hair).
  public let anisotropy: BBANumberOrString?
  /// Anisotropy direction rotation around the normal, radians (0 = along UV u).
  public let anisotropyRotation: BBANumberOrString?
  public let transmission: BBANumberOrString?
  public let ior: BBANumberOrString?
  public let thickness: BBANumberOrString?
  public let dispersion: BBANumberOrString?
  public let attenuationColor: String?
  public let attenuationDistance: BBANumberOrString?
  /// `clamp` or `repeat`; nil inherits (from a theme material, else `clamp`).
  public let wrap: String?
  /// nil inherits (from a theme material, else false).
  public let doubleSided: Bool?
  public let componentSync: BBARawScene3DComponentSync?

  /// Parses a material object's fields; does not check them.
  static func parse(_ obj: [String: JSONValue], componentSync: BBARawScene3DComponentSync? = nil) -> BBARawScene3DMaterial {
    BBARawScene3DMaterial(
      use: obj["use"]?.string,
      color: obj["color"]?.string,
      texture: obj["texture"]?.string,
      roughness: obj["roughness"]?.numberOrString,
      metalness: obj["metalness"]?.numberOrString,
      emissive: obj["emissive"]?.string,
      emissiveIntensity: obj["emissiveIntensity"]?.numberOrString,
      opacity: obj["opacity"]?.numberOrString,
      clearcoat: obj["clearcoat"]?.numberOrString,
      iridescence: obj["iridescence"]?.numberOrString,
      sheen: obj["sheen"]?.numberOrString,
      sheenColor: obj["sheenColor"]?.string,
      sheenRoughness: obj["sheenRoughness"]?.numberOrString,
      fur: obj["fur"]?.numberOrString,
      furDensity: obj["furDensity"]?.numberOrString,
      furClump: obj["furClump"]?.numberOrString,
      furStiffness: obj["furStiffness"]?.numberOrString,
      furDamping: obj["furDamping"]?.numberOrString,
      furFlow: obj["furFlow"]?.numberOrString,
      furFlowRotation: obj["furFlowRotation"]?.numberOrString,
      furComb: obj["furComb"]?.numberOrString,
      furSeam: obj["furSeam"]?.numberOrString,
      furCurl: obj["furCurl"]?.numberOrString,
      furStrands: obj["furStrands"]?.numberOrString,
      anisotropy: obj["anisotropy"]?.numberOrString,
      anisotropyRotation: obj["anisotropyRotation"]?.numberOrString,
      transmission: obj["transmission"]?.numberOrString,
      ior: obj["ior"]?.numberOrString,
      thickness: obj["thickness"]?.numberOrString,
      dispersion: obj["dispersion"]?.numberOrString,
      attenuationColor: obj["attenuationColor"]?.string,
      attenuationDistance: obj["attenuationDistance"]?.numberOrString,
      wrap: obj["wrap"]?.string,
      doubleSided: obj["doubleSided"]?.bool,
      componentSync: componentSync
    )
  }

  /// This material's fields over `base`'s (a theme material), without `use`.
  func applying(over base: BBARawScene3DMaterial) -> BBARawScene3DMaterial {
    BBARawScene3DMaterial(
      use: nil,
      color: color ?? base.color,
      texture: texture ?? base.texture,
      roughness: roughness ?? base.roughness,
      metalness: metalness ?? base.metalness,
      emissive: emissive ?? base.emissive,
      emissiveIntensity: emissiveIntensity ?? base.emissiveIntensity,
      opacity: opacity ?? base.opacity,
      clearcoat: clearcoat ?? base.clearcoat,
      iridescence: iridescence ?? base.iridescence,
      sheen: sheen ?? base.sheen,
      sheenColor: sheenColor ?? base.sheenColor,
      sheenRoughness: sheenRoughness ?? base.sheenRoughness,
      fur: fur ?? base.fur,
      furDensity: furDensity ?? base.furDensity,
      furClump: furClump ?? base.furClump,
      furStiffness: furStiffness ?? base.furStiffness,
      furDamping: furDamping ?? base.furDamping,
      furFlow: furFlow ?? base.furFlow,
      furFlowRotation: furFlowRotation ?? base.furFlowRotation,
      furComb: furComb ?? base.furComb,
      furSeam: furSeam ?? base.furSeam,
      furCurl: furCurl ?? base.furCurl,
      furStrands: furStrands ?? base.furStrands,
      anisotropy: anisotropy ?? base.anisotropy,
      anisotropyRotation: anisotropyRotation ?? base.anisotropyRotation,
      transmission: transmission ?? base.transmission,
      ior: ior ?? base.ior,
      thickness: thickness ?? base.thickness,
      dispersion: dispersion ?? base.dispersion,
      attenuationColor: attenuationColor ?? base.attenuationColor,
      attenuationDistance: attenuationDistance ?? base.attenuationDistance,
      wrap: wrap ?? base.wrap,
      doubleSided: doubleSided ?? base.doubleSided,
      componentSync: componentSync ?? base.componentSync
    )
  }

  /// This material with its `use` applied from `themeMaterials` (flattened theme tokens). Unknown tokens leave it as is.
  func applyingUse(_ themeMaterials: [String: BBARawScene3DMaterial]) -> BBARawScene3DMaterial {
    guard let use, use.hasPrefix("token:"), let base = themeMaterials[String(use.dropFirst(6))] else { return self }
    return applying(over: base)
  }
}

/// One `skin.weights` row as one weight per joint, or nil when it is invalid (spec/scene3d.md §5.5). A row is dense
/// (`jointCount` non-negative numbers) or sparse (`[jointIndex, weight]` pairs, integer indices in `0..<jointCount`,
/// distinct, weights ≥ 0, the form glTF imports write); sparse rows expand with unlisted joints at 0.
func scene3DDenseSkinWeightRow(_ row: JSONValue, jointCount: Int) -> [Double]? {
  guard let items = row.array else { return nil }
  // `[]` stays empty, as on web; it weighs every joint 0, so the all-zero rule binds it to joint slot 0.
  if items.isEmpty { return [] }
  if items.allSatisfy({ $0.number != nil }) {
    let nums = items.compactMap(\.number)
    return nums.count == jointCount && nums.allSatisfy({ $0 >= 0 }) ? nums : nil
  }
  var out = [Double](repeating: 0, count: max(0, jointCount))
  var seen = Set<Int>()
  for pair in items {
    guard let pv = pair.array, pv.count == 2, let j = pv[0].number, let w = pv[1].number else { return nil }
    guard j == j.rounded(), j >= 0, j < Double(jointCount), w >= 0 else { return nil }
    let ji = Int(j)
    guard seen.insert(ji).inserted else { return nil }
    out[ji] = w
  }
  return out
}

/// Linear-blend skin binding (spec/scene3d.md §5.5).
public struct BBARawScene3DSkin: Sendable, Equatable {
  /// Joint (or any node) names whose motion deforms this surface.
  public let joints: [String]
  /// Explicit per-source-vertex weights (`mesh` only), one dense row per vertex (sparse rows are expanded when the
  /// document is read); nil means `"auto"`.
  public let weights: [[Double]]?
  /// Most joints that may move one vertex (1–4, default 4).
  public let influences: Double?
  /// Auto-weight distance falloff exponent (default 4).
  public let falloff: Double?
}

public struct BBARawScene3DNode: Sendable, Equatable {
  public let name: String
  public let type: BBAScene3DNodeType
  public let position: BBARawVec3?
  public let rotation: BBARawVec3?
  public let scale: BBARawVec3?
  /// Local point that rotation and scale turn about (default `[0, 0, 0]`).
  public let pivot: BBARawVec3?
  /// Bone length along local `+Y` from the pivot for a `joint` with no child joint.
  public let length: BBANumberOrString?
  public let skin: BBARawScene3DSkin?
  public let visible: Bool?
  public let blendTrack: String?
  public let liftTrack: String?
  public let width: BBANumberOrString?
  public let height: BBANumberOrString?
  public let depth: BBANumberOrString?
  public let radius: BBANumberOrString?
  public let radiusXY: BBANumberOrString?
  public let radiusZ: BBANumberOrString?
  public let latSegments: BBANumberOrString?
  public let wave: BBARawScene3DWave?
  public let morphTargetsVec3: [String: [BBARawVec3]]?
  public let morphTargetsVec2: [String: [BBARawVec2]]?
  public let morphWeights: [String: BBANumberOrString]?
  public let conformTo: String?
  /// Node this one should stay on (spec/scene3d.md §5.6). A diagnostics hint: runtimes don't change rendering for it.
  public let attachTo: String?
  public let conformOffset: BBANumberOrString?
  public let tap: String?
  public let pressedState: String?
  public let tubeRadius: BBANumberOrString?
  public let spineRadius: BBANumberOrString?
  public let outerRadius: BBANumberOrString?
  public let chamferRadius: BBANumberOrString?
  public let segments: BBANumberOrString?
  public let tubeSegments: BBANumberOrString?
  public let flatShading: Bool?
  public let profile: [BBARawVec2]?
  public let points: [BBARawVec2]?
  public let holes: [[BBARawVec2]]?
  public let d: String?
  public let bevelSegments: BBANumberOrString?
  public let curveSegments: BBANumberOrString?
  public let center: Bool?
  public let flipY: Bool?
  public let path: [BBARawVec3]?
  public let closed: Bool?
  public let size: BBANumberOrString?
  public let phase: BBANumberOrString?
  public let speed: BBANumberOrString?
  public let vertices: [BBARawVec3]?
  public let faces: [[Int]]?
  public let cols: BBANumberOrString?
  public let rows: BBANumberOrString?
  public let maxAngle: BBANumberOrString?
  public let curlBoost: BBANumberOrString?
  public let peel: BBANumberOrString?
  public let arch: BBANumberOrString?
  public let curl: BBANumberOrString?
  public let cornerCurl: BBANumberOrString?
  public let materials: [String]
  public let children: [BBARawScene3DNode]
}

public struct BBARawScene3DState: Sendable, Equatable {
  public let nodes: [String: [BBAScene3DChannel: BBANumberOrString]]
  public let nodeVisible: [String: Bool]
  public let nodeD: [String: String]
  public let nodeMorphWeights: [String: [String: BBANumberOrString]]
  public let nodeMaterials: [String: [String]]
  public let materials: [String: BBARawScene3DMaterial]
  public let timeline: String?
  public let speed: BBANumberOrString?
  public let blendIn: BBABlendSpec?
  public let blendOut: BBABlendSpec?
  public let cameraPosition: BBARawVec3?
  public let cameraLookAt: BBARawVec3?
  public let cameraFov: BBANumberOrString?
}

public struct BBARawScene3DTransition: Sendable, Equatable {
  public let from: String
  public let to: String
  public let timeline: String
  public let target: String?
}

public enum BBARawScene3DConstraint: Sendable, Equatable {
  case clamp(node: String, prop: BBAScene3DChannel, min: BBANumberOrString?, max: BBANumberOrString?)
  case followMin(
    node: String, prop: BBAScene3DChannel, sourceNode: String, sourceProp: BBAScene3DChannel,
    offset: BBANumberOrString?, max: BBANumberOrString?)
  case visibility(
    node: String, sourceNode: String, sourceProp: BBAScene3DChannel,
    absGreaterThan: BBANumberOrString?, absLessThan: BBANumberOrString?)
  case drive(
    node: String, prop: BBAScene3DChannel, sourceNode: String, sourceProp: BBAScene3DChannel,
    inputAbsMax: BBANumberOrString, from: BBANumberOrString, to: BBANumberOrString)
  case driveCamera(
    sourceNode: String, sourceProp: BBAScene3DChannel, inputAbsMax: BBANumberOrString,
    fromPosition: BBARawVec3, toPosition: BBARawVec3)
  /// `ik`, `pin` or `springFollow`, solved once per rendered frame (spec/scene3d.md §6.3.1).
  case rig(BBARawScene3DRigConstraint)
}

public enum BBAScene3DRigConstraintType: String, Sendable, Equatable {
  case ik, pin, springFollow
}

/// A rig constraint as written (spec/scene3d.md §6.3.1).
public struct BBARawScene3DRigConstraint: Sendable, Equatable {
  public let type: BBAScene3DRigConstraintType
  /// `pin` / `springFollow` node; for `ik` the chain's lower node.
  public let node: String
  public let chain: [String]?
  public let target: String?
  public let pole: String?
  public let end: String?
  public let position: BBARawVec3?
  public let axes: String?
  public let weight: BBANumberOrString?
  public let stiffness: BBANumberOrString?
  public let damping: BBANumberOrString?
  public let mass: BBANumberOrString?
  public let mode: String?
  public let tip: BBARawVec3?
  public let maxAngle: BBANumberOrString?
  public let maxDistance: BBANumberOrString?
}

/// An animation layer as written (spec/scene3d.md §6.7).
public struct BBARawScene3DLayer: Sendable, Equatable {
  public let name: String
  public let mask: [String]
  public let timeline: String?
  public let weight: BBANumberOrString?
  public let speed: BBANumberOrString?
  public let mode: String?
  public let whenState: [String]?
}

public struct BBARawScene3DAction: Sendable, Equatable {
  public let name: String
  public let timeline: String
  public let sheetNode: String?
  public let target: String
  public let progressProp: String
  public let forward: Bool
  public let rockNode: String?
  public let rockXProp: String?
  public let rockYProp: String?
  public let requireState: String?
  public let params: [String: BBANumberOrString]?
  public let blendIn: BBABlendSpec?
  public let blendOut: BBABlendSpec?
  public let then: String?
}

public struct BBARawScene3DIdle: Sendable, Equatable {
  public let timeline: String
  public let speed: BBANumberOrString?
  public let whenState: [String]?
}

public struct BBAScene3DIdle: Sendable, Equatable {
  public let timeline: String
  public let speed: Double
  public let whenState: [String]?
}

public struct BBARawScene3DOrbit: Sendable, Equatable {
  public let target: String
  public let yawSensitivity: BBANumberOrString?
  public let pitchSensitivity: BBANumberOrString?
  public let minPitch: BBANumberOrString?
  public let maxPitch: BBANumberOrString?
  public let maxOrbitPitch: BBANumberOrString?
}

public struct BBARawScene3DTapRule: Sendable, Equatable {
  public let whenState: [String]?
  public let node: String?
  public let minX: Double?
  public let maxX: Double?
  public let minY: Double?
  public let maxY: Double?
  public let pressedState: String?
  public let transitionTo: String?
  public let action: String?
  public let params: [String: BBANumberOrString]?
  public let emit: String?
}

public struct BBARawScene3DFlight: Sendable, Equatable {
  public let timeline: String
  public let target: String
  public let progressProp: String
  public let baseStageSize: Double
  public let stageWidthScale: Double
  public let stageHeightScale: Double
  public let openDelayMs: Double
}

public struct BBARawScene3DShadow: Sendable, Equatable {
  public let enabled: Bool
  public let opacity: BBANumberOrString?
  public let radius: BBANumberOrString?
  public let offsetY: BBANumberOrString?
  public let liftScale: BBANumberOrString?
}

public struct BBAScene3DShadow: Sendable, Equatable {
  public let enabled: Bool
  public let opacity: Double
  public let radius: Double
  public let offsetY: Double
  public let liftScale: Double
}

public struct BBARawScene3D: Sendable {
  public let lets: [(String, BBANumberOrString)]
  public let environment: BBAScene3DEnvironment
  /// RFC-11 view transform, `dither` and EDR cap (see `BBAScene3D`).
  public var toneMapping: BBAToneMapping? = nil
  public var dither = true
  public var edrHeadroomMax = 1.0
  /// Wind that bends fur and sends gust ripples across it (spec/scene3d.md §4.1, Fur motion); nil when unset.
  public var wind: BBAScene3DWind? = nil
  public let backdrop: String?
  public let camera: BBARawScene3DCamera?
  public let lights: [BBARawScene3DLight]
  public let materials: [String: BBARawScene3DMaterial]
  public let props: [String: BBARawScene3DProp]
  public let variants: [String: [String: BBARawScene3DVariantOverride]]
  public let nodes: [BBARawScene3DNode]
  public let initialState: String?
  public let states: [String: BBARawScene3DState]
  public let stateOrder: [String]
  public let transitions: [BBARawScene3DTransition]
  public let constraints: [BBARawScene3DConstraint]
  /// Animation layers (spec/scene3d.md §6.7).
  public var layers: [BBARawScene3DLayer] = []
  public let bindings: [BBARawScene3DBinding]
  public let actions: [String: BBARawScene3DAction]
  public let idle: BBARawScene3DIdle?
  public let orbit: BBARawScene3DOrbit?
  public let tapRules: [BBARawScene3DTapRule]
  public let pressRules: [BBARawScene3DPressRule]
  public let hover: BBARawScene3DHoverConfig?
  public let flight: BBARawScene3DFlight?
  public let shadow: BBARawScene3DShadow?
}

// MARK: - Resolved Scene3D Structures

public struct BBAScene3DCamera: Sendable {
  public let fov: Double
  public let near: Double
  public let far: Double
  public let position: BBAVec3
  public let lookAt: BBAVec3
}

public struct BBAScene3DLight: Sendable {
  public let type: String
  public let intensity: Double
  public let color: BBARGBA
  public let colorSlot: String?
  public let rotation: BBAVec3
}

public struct BBAScene3DMaterial: Sendable {
  public let name: String
  public let color: BBARGBA
  public let colorSlot: String?
  public let textureSlot: String?
  public let componentTexture: String?
  public let componentSync: BBARawScene3DComponentSync?
  public let proceduralTexture: String?
  public let roughness: Double
  public let metalness: Double
  public let emissive: BBARGBA
  public let emissiveIntensity: Double
  public let opacity: Double
  public let clearcoat: Double
  public let iridescence: Double
  public let sheen: Double
  public let sheenColor: BBARGBA
  public let sheenRoughness: Double
  public let fur: Double
  public let furDensity: Double
  public let furClump: Double
  public let furStiffness: Double
  public let furDamping: Double
  public let furFlow: Double
  public let furFlowRotation: Double
  public let furComb: Double
  public let furSeam: Double
  public let furCurl: Double
  public let furStrands: Double
  public let anisotropy: Double
  public let anisotropyRotation: Double
  public let transmission: Double
  public let ior: Double
  public let thickness: Double
  public let dispersion: Double
  public let attenuationColor: BBARGBA
  public let attenuationDistance: Double
  public let wrap: String
  public let doubleSided: Bool
}

public struct BBAScene3DNodeTransform: Sendable, Equatable {
  public var translateX: Double
  public var translateY: Double
  public var translateZ: Double
  public var rotateX: Double
  public var rotateY: Double
  public var rotateZ: Double
  public var scaleX: Double
  public var scaleY: Double
  public var scaleZ: Double
  public var peel: Double = 0
  public var arch: Double = 0
  public var curl: Double = 0
  public var cornerCurl: Double = 0
  public var peelForward: Bool = true
  public var waveLobes: Double = 0
  public var waveAmplitude: Double = 0
  public var wavePhase: Double = 0
  public var waveSecondaryLobes: Double = 0
  public var waveSecondaryAmplitude: Double = 0
  public var waveSecondaryPhase: Double = 0
  public var d: String? = nil
  public var morphWeights: [String: Double] = [:]
  public var materials: [String]? = nil
  public var visible: Bool

  public subscript(_ channel: BBAScene3DChannel) -> Double {
    get {
      switch channel {
      case .translateX: return translateX
      case .translateY: return translateY
      case .translateZ: return translateZ
      case .rotateX: return rotateX
      case .rotateY: return rotateY
      case .rotateZ: return rotateZ
      case .scaleX: return scaleX
      case .scaleY: return scaleY
      case .scaleZ: return scaleZ
      case .peel: return peel
      case .arch: return arch
      case .curl: return curl
      case .cornerCurl: return cornerCurl
      case .waveLobes: return waveLobes
      case .waveAmplitude: return waveAmplitude
      case .wavePhase: return wavePhase
      case .waveSecondaryLobes: return waveSecondaryLobes
      case .waveSecondaryAmplitude: return waveSecondaryAmplitude
      case .waveSecondaryPhase: return waveSecondaryPhase
      }
    }
    set {
      switch channel {
      case .translateX: translateX = newValue
      case .translateY: translateY = newValue
      case .translateZ: translateZ = newValue
      case .rotateX: rotateX = newValue
      case .rotateY: rotateY = newValue
      case .rotateZ: rotateZ = newValue
      case .scaleX: scaleX = newValue
      case .scaleY: scaleY = newValue
      case .scaleZ: scaleZ = newValue
      case .peel: peel = newValue
      case .arch: arch = newValue
      case .curl: curl = newValue
      case .cornerCurl: cornerCurl = newValue
      case .waveLobes: waveLobes = newValue
      case .waveAmplitude: waveAmplitude = newValue
      case .wavePhase: wavePhase = newValue
      case .waveSecondaryLobes: waveSecondaryLobes = newValue
      case .waveSecondaryAmplitude: waveSecondaryAmplitude = newValue
      case .waveSecondaryPhase: waveSecondaryPhase = newValue
      }
    }
  }

  public func readChannel(_ name: String) -> Double {
    if let ch = BBAScene3DChannel(rawValue: name) { return self[ch] }
    if name.hasPrefix("morph.") { return morphWeights[String(name.dropFirst(6))] ?? 0 }
    return 0
  }

  public mutating func writeChannel(_ name: String, value: Double) {
    if let ch = BBAScene3DChannel(rawValue: name) {
      self[ch] = value
    } else if name.hasPrefix("morph.") {
      morphWeights[String(name.dropFirst(6))] = value
    }
  }
}

public struct BBAScene3DExtrudeShape: Sendable {
  public let outer: [BBAVec2]
  public let holes: [[BBAVec2]]
}

/// A resolved skin binding (spec/scene3d.md §5.5).
public struct BBAScene3DSkin: Sendable {
  public let joints: [String]
  /// Explicit per-source-vertex weights (`mesh` only), one row per vertex, one column per joint.
  public let weights: [[Double]]?
  public let influences: Int
  public let falloff: Double
}

public struct BBAScene3DNode: Sendable {
  public let name: String
  public let type: BBAScene3DNodeType
  public let base: BBAScene3DNodeTransform
  /// Local rotation/scale center (default `[0, 0, 0]`).
  public let pivot: BBAVec3
  /// Joint bone length along local `+Y` (0 when unset).
  public let length: Double
  /// Linear-blend skin binding; nil for an unskinned node.
  public var skin: BBAScene3DSkin?
  public let blendTrack: String
  public let liftTrack: String?
  public let width: Double
  public let height: Double
  public let depth: Double
  public let radius: Double
  public let radiusXY: Double
  public let radiusZ: Double
  public let latSegments: Int
  public let wave: BBAScene3DWave?
  public let morphTargetsVec3: [String: [BBAVec3]]
  public let morphTargetsVec2: [String: [BBAVec2]]
  public let conformTo: String?
  /// Node this one should stay on (spec/scene3d.md §5.6). A diagnostics hint: runtimes don't change rendering for it.
  public let attachTo: String?
  public let conformOffset: Double
  public let tap: String?
  public let pressedState: String?
  public let d: String?
  public let tubeRadius: Double
  public let spineRadius: Double
  public let outerRadius: Double
  public let chamferRadius: Double
  public let segments: Int
  public let tubeSegments: Int
  public let flatShading: Bool
  public let profile: [BBAVec2]
  public let points: [BBAVec2]
  public let holes: [[BBAVec2]]
  public let shapes: [BBAScene3DExtrudeShape]
  public let bevelSegments: Int
  public let curveSegments: Int
  public let center: Bool
  public let flipY: Bool
  public let path: [BBAVec3]
  public let closed: Bool
  public let size: Double
  public let phase: Double
  public let speed: Double
  public let vertices: [BBAVec3]
  public let faces: [[Int]]
  public let cols: Int
  public let rows: Int
  public let maxAngle: Double
  public let curlBoost: Double
  public let materials: [String]
  public let children: [BBAScene3DNode]
}

public struct BBAScene3DStatePose: Sendable {
  public let nodes: [String: BBAScene3DNodeTransform]
  public let cameraPosition: BBAVec3
  public let cameraLookAt: BBAVec3
  public let cameraFov: Double
  public let timeline: String?
  public let speed: Double
  public let blendIn: BBABlendSpec?
  public let blendOut: BBABlendSpec?
  public let materials: [String: BBAScene3DMaterial]?
}

public enum BBAScene3DConstraint: Sendable {
  case clamp(node: String, prop: BBAScene3DChannel, min: Double?, max: Double?)
  case followMin(node: String, prop: BBAScene3DChannel, sourceNode: String, sourceProp: BBAScene3DChannel, offset: Double, max: Double?)
  case visibility(node: String, sourceNode: String, sourceProp: BBAScene3DChannel, absGreaterThan: Double?, absLessThan: Double?)
  case drive(node: String, prop: BBAScene3DChannel, sourceNode: String, sourceProp: BBAScene3DChannel, inputAbsMax: Double, from: Double, to: Double)
  case driveCamera(sourceNode: String, sourceProp: BBAScene3DChannel, inputAbsMax: Double, fromPosition: BBAVec3, toPosition: BBAVec3)
}

/// A resolved rig constraint (`ik`, `pin`, `springFollow`), solved once per rendered frame (spec/scene3d.md §6.3.1).
public struct BBAScene3DRigConstraint: Sendable {
  public let type: BBAScene3DRigConstraintType
  public let node: String
  public var chain: (String, String)? = nil
  public var target: String? = nil
  public var pole: String? = nil
  public var end: String? = nil
  /// World position a `pin` holds (default: the node's bind-pose world pivot).
  public var position: BBAVec3? = nil
  /// World axes a `pin` holds, any of `x`, `y`, `z`.
  public var axes: String = "xyz"
  public var weight: Double = 1
  public var stiffness: Double = 180
  public var damping: Double = 12
  public var mass: Double = 1
  /// `"rotate"` or `"translate"`.
  public var mode: String = "rotate"
  public var tip: BBAVec3? = nil
  public var maxAngle: Double = 1
  public var maxDistance: Double = 0.25
}

/// A resolved animation layer (spec/scene3d.md §6.7).
public struct BBAScene3DLayer: Sendable {
  public let name: String
  public let mask: [String]
  public let timeline: String?
  public var weight: Double
  public let speed: Double
  /// `"override"` or `"additive"`.
  public var mode: String
  public let whenState: [String]?

  public init(name: String, mask: [String], timeline: String?, weight: Double, speed: Double, mode: String, whenState: [String]?) {
    self.name = name
    self.mask = mask
    self.timeline = timeline
    self.weight = weight
    self.speed = speed
    self.mode = mode
    self.whenState = whenState
  }
}

public struct BBAScene3DOrbitConfig: Sendable {
  public let target: String
  public let yawSensitivity: Double
  public let pitchSensitivity: Double
  public let minPitch: Double
  public let maxPitch: Double
  public let maxOrbitPitch: Double
}

public struct BBAScene3DPeelState: Sendable, Equatable {
  public var sheetNode: String
  public var active: Bool
  public var progress: Double
  public var forward: Bool

  public init(sheetNode: String, active: Bool, progress: Double, forward: Bool) {
    self.sheetNode = sheetNode
    self.active = active
    self.progress = progress
    self.forward = forward
  }
}

public struct BBAScene3DEvaluatedPose: Sendable {
  public var nodes: [String: BBAScene3DNodeTransform]
  public var cameraPosition: BBAVec3
  public var cameraLookAt: BBAVec3
  public var cameraFov: Double
  public var peel: BBAScene3DPeelState?
  public var materials: [String: BBAScene3DMaterial]?
  /// Set by `BBAScene3DRig.solve`: rig constraints already ran on this pose, so another solve leaves it as is.
  public var rigSolved: Bool = false
}

public struct BBAPeelingSheetMeshData: Sendable {
  public let cols: Int
  public let rows: Int
  public let positions: [Double]
  public let normals: [Double]
  public let uvs: [Double]
  public let frontIndices: [UInt32]
  public let backIndices: [UInt32]
}

public struct BBAScene3D: Sendable {
  public let scope: [String: Double]
  public let environment: BBAScene3DEnvironment
  /// RFC-11 view transform; nil renders as `pbrNeutral`.
  public var toneMapping: BBAToneMapping? = nil
  /// Adds ±½ LSB noise before 8-bit output so dark gradients don't band (`dither: false` turns it off).
  public var dither = true
  /// The most EDR headroom (× SDR white) highlights may use; 1 keeps SDR.
  public var edrHeadroomMax = 1.0
  /// The scene's wind (fur motion); nil when it sets none.
  public var wind: BBAScene3DWind? = nil
  public let backdropSlot: String?
  public let backdropComponent: String?
  public let backdropProcedural: String?
  public let camera: BBAScene3DCamera
  public let lights: [BBAScene3DLight]
  public let materials: [String: BBAScene3DMaterial]
  public let propDefs: [String: BBARawScene3DProp]
  public let resolvedProps: [String: BBAPropValue]
  public let nodes: [BBAScene3DNode]
  public let nodeMap: [String: BBAScene3DNode]
  public let initialState: String
  public let states: [String: BBAScene3DStatePose]
  public let stateOrder: [String]
  public let transitions: [BBARawScene3DTransition]
  /// Channel constraints, re-applied after every pose stage.
  public let constraints: [BBAScene3DConstraint]
  /// Rig constraints (`ik`, `pin`, `springFollow`) in document order, solved once per rendered frame.
  public var rigConstraints: [BBAScene3DRigConstraint] = []
  /// Animation layers (spec/scene3d.md §6.7).
  public var layers: [BBAScene3DLayer] = []
  /// Bind-pose (rest) world matrix of every node, column-major (spec/scene3d.md §5.5).
  public var rigBindMatrices: [String: [Double]] = [:]
  /// Parent name of every node (absent for roots).
  public var rigParents: [String: String] = [:]
  /// Lazily computed skin weights, shared by copies of this scene.
  public let rigCache = BBAScene3DRigCache()
  public let bindings: [BBARawScene3DBinding]
  public let actions: [String: BBARawScene3DAction]
  public let idle: BBAScene3DIdle?
  public let orbit: BBAScene3DOrbitConfig?
  public let tapRules: [BBARawScene3DTapRule]
  public let pressRules: [BBARawScene3DPressRule]
  public let hover: BBARawScene3DHoverConfig?
  public let flight: BBARawScene3DFlight?
  public let shadow: BBAScene3DShadow?
}

// MARK: - Loader & Validator

extension BBARawScene3D {
  static func load(
    _ json: JSONValue,
    timelines: Set<String>,
    issues: inout [BBAIssue]
  ) -> BBARawScene3D? {
    guard let root = json.object else {
      issues.append(BBAIssue(path: "scene3d", message: "Must be an object"))
      return nil
    }
    let allowedTop: Set<String> = [
      "doc", "let", "environment", "toneMapping", "dither", "edrHeadroomMax", "wind", "backdrop", "camera", "lights", "materials", "props", "variants", "nodes",
      "initialState", "states", "transitions", "constraints", "layers", "bindings", "actions", "idle", "interaction", "flight", "shadow",
    ]
    for key in root.keys.sorted() where !allowedTop.contains(key) {
      issues.append(BBAIssue(path: "scene3d.\(key)", message: "Unknown field \"\(key)\""))
    }

    var environment: BBAScene3DEnvironment = .studio
    if let envStr = root["environment"]?.string {
      if let parsed = BBAScene3DEnvironment(rawValue: envStr) {
        environment = parsed
      } else {
        issues.append(BBAIssue(path: "scene3d.environment", message: "Unknown environment \"\(envStr)\""))
      }
    }
    let view = Self.loadViewTransform(root, issues: &issues)
    let wind = Self.loadWind(root, issues: &issues)

    var lets: [(String, BBANumberOrString)] = []
    if let rawLet = root["let"] {
      if let entries = rawLet.entries {
        for (k, v) in entries {
          if !BBALoader.isIdentifier(k) || BBAExpression.reservedNames.contains(k) {
            issues.append(BBAIssue(path: "scene3d.let.\(k)", message: "\"\(k)\" can't be a let name"))
          }
          if let val = v.numberOrString {
            lets.append((k, val))
          } else {
            issues.append(BBAIssue(path: "scene3d.let.\(k)", message: "Must be a number or expression"))
          }
        }
      } else {
        issues.append(BBAIssue(path: "scene3d.let", message: "Must be an object"))
      }
    }

    var camera: BBARawScene3DCamera? = nil
    if let rawCam = root["camera"] {
      if let obj = rawCam.object {
        let allowed: Set<String> = ["fov", "near", "far", "position", "lookAt"]
        for k in obj.keys.sorted() where !allowed.contains(k) {
          issues.append(BBAIssue(path: "scene3d.camera.\(k)", message: "Unknown field \"\(k)\""))
        }
        camera = BBARawScene3DCamera(
          fov: obj["fov"]?.numberOrString,
          near: obj["near"]?.numberOrString,
          far: obj["far"]?.numberOrString,
          position: parseVec3(obj["position"], path: "scene3d.camera.position", issues: &issues),
          lookAt: parseVec3(obj["lookAt"], path: "scene3d.camera.lookAt", issues: &issues)
        )
      } else {
        issues.append(BBAIssue(path: "scene3d.camera", message: "Must be an object"))
      }
    }

    var lights: [BBARawScene3DLight] = []
    if let rawLights = root["lights"] {
      if let arr = rawLights.array {
        for (i, item) in arr.enumerated() {
          let p = "scene3d.lights[\(i)]"
          guard let obj = item.object else {
            issues.append(BBAIssue(path: p, message: "Must be an object"))
            continue
          }
          let type = obj["type"]?.string ?? ""
          if type != "directional" && type != "ambient" {
            issues.append(BBAIssue(path: "\(p).type", message: "Must be \"directional\" or \"ambient\""))
          }
          lights.append(BBARawScene3DLight(
            type: type,
            intensity: obj["intensity"]?.numberOrString,
            color: obj["color"]?.string,
            rotation: parseVec3(obj["rotation"], path: "\(p).rotation", issues: &issues)
          ))
        }
      } else {
        issues.append(BBAIssue(path: "scene3d.lights", message: "Must be a list"))
      }
    }

    func parseComponentSync(_ val: JSONValue?) -> BBARawScene3DComponentSync? {
      guard let o = val?.object else { return nil }
      let syncStateBool = o["syncState"]?.bool
      let syncStateMap = o["syncState"]?.object?.compactMapValues(\.string)
      let syncPropsBool = o["syncProps"]?.bool
      let syncPropsMap = o["syncProps"]?.object?.compactMapValues(\.string)
      let syncTimelineBool = o["syncTimeline"]?.bool
      let syncTimelineMap = o["syncTimeline"]?.object?.compactMapValues(\.string)
      return BBARawScene3DComponentSync(
        syncStateBool: syncStateBool,
        syncStateMap: syncStateMap,
        syncPropsBool: syncPropsBool,
        syncPropsMap: syncPropsMap,
        syncPointer: o["syncPointer"]?.bool ?? false,
        syncTimelineBool: syncTimelineBool,
        syncTimelineMap: syncTimelineMap,
        resolution: o["resolution"]?.number.map { Int($0.rounded()) }
      )
    }

    func parseMaterialObj(_ obj: [String: JSONValue], path p: String) -> BBARawScene3DMaterial {
      if let wrap = obj["wrap"]?.string, wrap != "clamp" && wrap != "repeat" {
        issues.append(BBAIssue(path: "\(p).wrap", message: "Must be \"clamp\" or \"repeat\""))
      }
      if let use = obj["use"] {
        let token = use.string.flatMap { $0.hasPrefix("token:") ? String($0.dropFirst(6)) : nil } ?? ""
        if !token.contains(".") || token.hasPrefix(".") || token.hasSuffix(".") {
          issues.append(BBAIssue(path: "\(p).use", message: "Must be \"token:<theme material path>\", e.g. \"token:material.glass.clear\""))
        }
      }
      return BBARawScene3DMaterial.parse(obj, componentSync: parseComponentSync(obj["componentSync"]))
    }

    func parsePropVal(_ j: JSONValue) -> BBAPropValue? {
      if let s = j.string { return .text(s) }
      if let b = j.bool { return .bool(b) }
      if let n = j.number { return .number(n) }
      if let arr = j.array { return .list(arr.compactMap(\.string)) }
      return nil
    }

    var materials: [String: BBARawScene3DMaterial] = [:]
    if let rawMats = root["materials"] {
      if let entries = rawMats.entries {
        for (name, val) in entries {
          let p = "scene3d.materials.\(name)"
          if !BBALoader.isIdentifier(name) {
            issues.append(BBAIssue(path: p, message: "\"\(name)\" must be camelCase"))
          }
          guard let obj = val.object else {
            issues.append(BBAIssue(path: p, message: "Must be an object"))
            continue
          }
          materials[name] = parseMaterialObj(obj, path: p)
        }
      } else {
        issues.append(BBAIssue(path: "scene3d.materials", message: "Must be an object"))
      }
    }

    var nodeNames: Set<String> = []
    /// Skin joint references, checked once every node name is known.
    var deferredSkinJoints: [(path: String, target: String, owner: String)] = []
    /// `attachTo` references, checked once every node name is known.
    var deferredAttachTargets: [(path: String, target: String, owner: String)] = []
    /// Parent of every parsed node, for rig checks (chains, skins).
    var parentOf: [String: String] = [:]
    let skinnableTypes: [BBAScene3DNodeType] = [.sphere, .waveSphere, .lathe, .tube, .mesh, .torus, .extrude]
    func parseNodes(_ value: JSONValue?, path: String) -> [BBARawScene3DNode] {
      guard let arr = value?.array else {
        issues.append(BBAIssue(path: path, message: "Must be a list of nodes"))
        return []
      }
      var result: [BBARawScene3DNode] = []
      for (i, item) in arr.enumerated() {
        let p = "\(path)[\(i)]"
        guard let obj = item.object else {
          issues.append(BBAIssue(path: p, message: "Must be an object"))
          continue
        }
        let name = obj["name"]?.string ?? ""
        if !BBALoader.isIdentifier(name) {
          issues.append(BBAIssue(path: "\(p).name", message: "Needs a camelCase name"))
        } else if nodeNames.contains(name) {
          issues.append(BBAIssue(path: "\(p).name", message: "Duplicate node name \"\(name)\""))
        } else {
          nodeNames.insert(name)
        }
        guard let typeStr = obj["type"]?.string, let nodeType = BBAScene3DNodeType(rawValue: typeStr) else {
          issues.append(BBAIssue(path: "\(p).type", message: "Unknown 3D node type"))
          continue
        }
        var mats: [String] = []
        if let rawM = obj["materials"] {
          if let arrM = rawM.array {
            for m in arrM {
              if let s = m.string, materials[s] != nil {
                mats.append(s)
              } else {
                issues.append(BBAIssue(path: "\(p).materials", message: "No material named \(m.string ?? "?")"))
              }
            }
          } else {
            issues.append(BBAIssue(path: "\(p).materials", message: "Must be a list"))
          }
        }
        func parseVec2List(_ rawVal: JSONValue?, _ fieldPath: String) -> [BBARawVec2]? {
          guard let rawVal else { return nil }
          guard let arr = rawVal.array else {
            issues.append(BBAIssue(path: fieldPath, message: "Must be a list of [x, y] pairs"))
            return nil
          }
          var out: [BBARawVec2] = []
          for item in arr {
            if let pair = item.array, pair.count == 2,
               let a = pair[0].numberOrString, let b = pair[1].numberOrString {
              out.append(BBARawVec2(a, b))
            } else {
              issues.append(BBAIssue(path: fieldPath, message: "Each point must be a 2-element vector"))
              return nil
            }
          }
          return out
        }
        func parseVec3List(_ rawVal: JSONValue?, _ fieldPath: String) -> [BBARawVec3]? {
          guard let rawVal else { return nil }
          guard let arr = rawVal.array else {
            issues.append(BBAIssue(path: fieldPath, message: "Must be a list of [x, y, z] vectors"))
            return nil
          }
          var out: [BBARawVec3] = []
          for item in arr {
            if let v = parseVec3(item, path: fieldPath, issues: &issues) {
              out.append(v)
            }
          }
          return out
        }
        func parseFaces(_ rawVal: JSONValue?, _ fieldPath: String) -> [[Int]]? {
          guard let rawVal else { return nil }
          guard let arr = rawVal.array else {
            issues.append(BBAIssue(path: fieldPath, message: "Must be a list of face index lists"))
            return nil
          }
          var out: [[Int]] = []
          for faceVal in arr {
            if let fArr = faceVal.array {
              let idxs = fArr.compactMap { $0.number.map { Int($0) } }
              if idxs.count >= 3 && idxs.count == fArr.count {
                out.append(idxs)
              } else {
                issues.append(BBAIssue(path: fieldPath, message: "Each face needs >= 3 integer vertex indices"))
                return nil
              }
            }
          }
          return out
        }
        func parseHoles(_ rawVal: JSONValue?, _ fieldPath: String) -> [[BBARawVec2]]? {
          guard let rawVal else { return nil }
          guard let arr = rawVal.array else {
            issues.append(BBAIssue(path: fieldPath, message: "Must be a list of hole polygons"))
            return nil
          }
          var out: [[BBARawVec2]] = []
          for (hi, hVal) in arr.enumerated() {
            if let ring = parseVec2List(hVal, "\(fieldPath)[\(hi)]"), ring.count >= 3 {
              out.append(ring)
            }
          }
          return out
        }
        let waveObj = obj["wave"]?.object
        let rawWave: BBARawScene3DWave? = waveObj.map { w in
          BBARawScene3DWave(
            lobes: w["lobes"]?.numberOrString,
            amplitude: w["amplitude"]?.numberOrString,
            phase: w["phase"]?.numberOrString,
            secondaryLobes: w["secondaryLobes"]?.numberOrString,
            secondaryAmplitude: w["secondaryAmplitude"]?.numberOrString,
            secondaryPhase: w["secondaryPhase"]?.numberOrString
          )
        }
        var morphTargetsVec3: [String: [BBARawVec3]]? = nil
        var morphTargetsVec2: [String: [BBARawVec2]]? = nil
        if let mtEntries = obj["morphTargets"]?.entries {
          if nodeType == .lathe {
            var map: [String: [BBARawVec2]] = [:]
            for (k, v) in mtEntries {
              if let list = parseVec2List(v, "\(p).morphTargets.\(k)") { map[k] = list }
            }
            morphTargetsVec2 = map
          } else {
            var map: [String: [BBARawVec3]] = [:]
            for (k, v) in mtEntries {
              if let list = parseVec3List(v, "\(p).morphTargets.\(k)") { map[k] = list }
            }
            morphTargetsVec3 = map
          }
        }
        if nodeType == .tube, let mtVal = obj["morphTargets"] {
          // One [x, y, z] point per `path` control point (spec/scene3d.md §5.4).
          let cLen = obj["path"]?.array?.count ?? 0
          if let mtEntries = mtVal.entries {
            for (k, v) in mtEntries {
              if !BBALoader.isIdentifier(k) {
                issues.append(BBAIssue(path: "\(p).morphTargets.\(k)", message: "\"\(k)\" must be camelCase"))
              }
              let pts = v.array
              let allVec3 = pts?.allSatisfy { pt in pt.array.map { $0.count == 3 && $0.allSatisfy { $0.numberOrString != nil } } ?? false } ?? false
              if pts?.count != cLen || !allVec3 {
                issues.append(BBAIssue(path: "\(p).morphTargets.\(k)", message: "Must have \(cLen) [x, y, z] points matching path"))
              }
            }
          } else {
            issues.append(BBAIssue(path: "\(p).morphTargets", message: "Must be an object"))
          }
        }
        var attachTo: String? = nil
        if let atVal = obj["attachTo"] {
          if let at = atVal.string, BBALoader.isIdentifier(at) {
            attachTo = at
            if BBALoader.isIdentifier(name) { deferredAttachTargets.append((path: "\(p).attachTo", target: at, owner: name)) }
          } else {
            issues.append(BBAIssue(path: "\(p).attachTo", message: "Must be a node name"))
          }
        }
        var rawMorphWeights: [String: BBANumberOrString]? = nil
        if let mwEntries = obj["morphWeights"]?.entries {
          var map: [String: BBANumberOrString] = [:]
          for (k, v) in mwEntries {
            if let s = v.numberOrString { map[k] = s }
          }
          rawMorphWeights = map
        }
        // Joints, pivots and skins (spec/scene3d.md §5.5).
        var rawLength: BBANumberOrString? = nil
        if let lenVal = obj["length"] {
          if nodeType != .joint {
            issues.append(BBAIssue(path: "\(p).length", message: "length is only for joint nodes"))
          } else if let l = lenVal.numberOrString {
            rawLength = l
          } else {
            issues.append(BBAIssue(path: "\(p).length", message: "Must be a number or expression"))
          }
        }
        if nodeType == .joint, let arrM = obj["materials"]?.array, !arrM.isEmpty {
          issues.append(BBAIssue(path: "\(p).materials", message: "A joint has no surface; put materials on the nodes it moves"))
        }
        var rawSkin: BBARawScene3DSkin? = nil
        if let skinVal = obj["skin"] {
          let sp = "\(p).skin"
          if !skinnableTypes.contains(nodeType) {
            issues.append(BBAIssue(path: sp, message: "skin needs a surface that bends: one of \(skinnableTypes.map(\.rawValue).joined(separator: ", "))"))
          }
          if let skinObj = skinVal.object {
            for k in skinObj.keys.sorted() where !["joints", "weights", "influences", "falloff"].contains(k) {
              issues.append(BBAIssue(path: "\(sp).\(k)", message: "Unknown field \"\(k)\""))
            }
            var joints: [String] = []
            if let arrJ = skinObj["joints"]?.array, !arrJ.isEmpty, arrJ.allSatisfy({ $0.string != nil }) {
              joints = arrJ.compactMap(\.string)
              if Set(joints).count != joints.count { issues.append(BBAIssue(path: "\(sp).joints", message: "Lists a joint twice")) }
              for j in joints { deferredSkinJoints.append((path: "\(sp).joints", target: j, owner: name)) }
            } else {
              issues.append(BBAIssue(path: "\(sp).joints", message: "Needs a non-empty list of joint names"))
            }
            var weights: [[Double]]? = nil
            if let w = skinObj["weights"], w.string != "auto" {
              let vCount = obj["vertices"]?.array?.count ?? -1
              let jCount = joints.count
              let rows = w.array?.map { scene3DDenseSkinWeightRow($0, jointCount: jCount) }
              if nodeType != .mesh {
                issues.append(BBAIssue(path: "\(sp).weights", message: "Only a mesh can list weights; use \"auto\" for generated surfaces"))
              } else if let rows, rows.count == vCount, rows.allSatisfy({ $0 != nil }) {
                weights = rows.compactMap { $0 }
              } else {
                issues.append(BBAIssue(
                  path: "\(sp).weights",
                  message: "Must have \(vCount) rows (one per vertex), each \(jCount) non-negative numbers (one per joint) or [jointIndex, weight] pairs with distinct indices from 0 to \(jCount - 1)"
                ))
              }
            }
            let inf = skinObj["influences"]
            if let inf, !(inf.number.map { $0 == $0.rounded() && $0 >= 1 && $0 <= 4 } ?? false) {
              issues.append(BBAIssue(path: "\(sp).influences", message: "Must be a whole number from 1 to 4"))
            }
            let fo = skinObj["falloff"]
            if let fo, !(fo.number.map { $0 > 0 && $0 <= 16 } ?? false) {
              issues.append(BBAIssue(path: "\(sp).falloff", message: "Must be a number above 0 and at most 16"))
            }
            if !joints.isEmpty {
              rawSkin = BBARawScene3DSkin(joints: joints, weights: weights, influences: inf?.number, falloff: fo?.number)
            }
          } else {
            issues.append(BBAIssue(path: sp, message: "Must be an object"))
          }
        }
        if let childArr = obj["children"]?.array {
          for ch in childArr {
            if let chName = ch.object?["name"]?.string { parentOf[chName] = name }
          }
        }
        let children = obj["children"] != nil ? parseNodes(obj["children"], path: "\(p).children") : []
        result.append(BBARawScene3DNode(
          name: name,
          type: nodeType,
          position: parseVec3(obj["position"], path: "\(p).position", issues: &issues),
          rotation: parseVec3(obj["rotation"], path: "\(p).rotation", issues: &issues),
          scale: parseVec3(obj["scale"], path: "\(p).scale", issues: &issues),
          pivot: parseVec3(obj["pivot"], path: "\(p).pivot", issues: &issues),
          length: rawLength,
          skin: rawSkin,
          visible: obj["visible"]?.bool,
          blendTrack: obj["blendTrack"]?.string,
          liftTrack: obj["liftTrack"]?.string,
          width: obj["width"]?.numberOrString,
          height: obj["height"]?.numberOrString,
          depth: obj["depth"]?.numberOrString,
          radius: obj["radius"]?.numberOrString,
          radiusXY: obj["radiusXY"]?.numberOrString,
          radiusZ: obj["radiusZ"]?.numberOrString,
          latSegments: obj["latSegments"]?.numberOrString,
          wave: rawWave,
          morphTargetsVec3: morphTargetsVec3,
          morphTargetsVec2: morphTargetsVec2,
          morphWeights: rawMorphWeights,
          conformTo: obj["conformTo"]?.string,
          attachTo: attachTo,
          conformOffset: obj["conformOffset"]?.numberOrString,
          tap: obj["tap"]?.string,
          pressedState: obj["pressedState"]?.string,
          tubeRadius: obj["tubeRadius"]?.numberOrString,
          spineRadius: obj["spineRadius"]?.numberOrString,
          outerRadius: obj["outerRadius"]?.numberOrString,
          chamferRadius: obj["chamferRadius"]?.numberOrString,
          segments: obj["segments"]?.numberOrString,
          tubeSegments: obj["tubeSegments"]?.numberOrString,
          flatShading: obj["flatShading"]?.bool,
          profile: parseVec2List(obj["profile"], "\(p).profile"),
          points: parseVec2List(obj["points"], "\(p).points"),
          holes: parseHoles(obj["holes"], "\(p).holes"),
          d: obj["d"]?.string,
          bevelSegments: obj["bevelSegments"]?.numberOrString,
          curveSegments: obj["curveSegments"]?.numberOrString,
          center: obj["center"]?.bool,
          flipY: obj["flipY"]?.bool,
          path: parseVec3List(obj["path"], "\(p).path"),
          closed: obj["closed"]?.bool,
          size: obj["size"]?.numberOrString,
          phase: obj["phase"]?.numberOrString,
          speed: obj["speed"]?.numberOrString,
          vertices: parseVec3List(obj["vertices"], "\(p).vertices"),
          faces: parseFaces(obj["faces"], "\(p).faces"),
          cols: obj["cols"]?.numberOrString,
          rows: obj["rows"]?.numberOrString,
          maxAngle: obj["maxAngle"]?.numberOrString,
          curlBoost: obj["curlBoost"]?.numberOrString,
          peel: obj["peel"]?.numberOrString,
          arch: obj["arch"]?.numberOrString,
          curl: obj["curl"]?.numberOrString,
          cornerCurl: obj["cornerCurl"]?.numberOrString,
          materials: mats,
          children: children
        ))
      }
      return result
    }

    let nodes = parseNodes(root["nodes"], path: "scene3d.nodes")
    if nodes.isEmpty {
      issues.append(BBAIssue(path: "scene3d.nodes", message: "Needs at least one 3D node"))
    }
    func isAncestor(_ anc: String, _ node: String) -> Bool {
      var p = parentOf[node]
      while let cur = p {
        if cur == anc { return true }
        p = parentOf[cur]
      }
      return false
    }
    for ref in deferredSkinJoints {
      if !nodeNames.contains(ref.target) {
        issues.append(BBAIssue(path: ref.path, message: "No node named \"\(ref.target)\""))
      } else if ref.target == ref.owner || isAncestor(ref.owner, ref.target) {
        issues.append(BBAIssue(path: ref.path, message: "\"\(ref.target)\" can't drive the skin of \"\(ref.owner)\", which contains it"))
      }
    }
    for ref in deferredAttachTargets {
      if !nodeNames.contains(ref.target) {
        issues.append(BBAIssue(path: ref.path, message: "No node named \"\(ref.target)\""))
      } else if ref.target == ref.owner || isAncestor(ref.owner, ref.target) {
        issues.append(BBAIssue(path: ref.path, message: "\"\(ref.owner)\" can't attach to \"\(ref.target)\", which it contains"))
      }
    }

    func parseNodeOverride(_ nObj: [(String, JSONValue)], path np: String) -> BBARawScene3DNodeOverride {
      var chMap: [BBAScene3DChannel: BBANumberOrString] = [:]
      var mwMap: [String: BBANumberOrString] = [:]
      var dStr: String? = nil
      var matList: [String]? = nil
      var vis: Bool? = nil
      for (chStr, chVal) in nObj {
        if chStr == "visible" {
          if let b = chVal.bool { vis = b }
          else { issues.append(BBAIssue(path: "\(np).visible", message: "Must be a boolean")) }
          continue
        }
        if chStr == "d" {
          if let s = chVal.string { dStr = s }
          else { issues.append(BBAIssue(path: "\(np).d", message: "Must be an SVG path string")) }
          continue
        }
        if chStr == "materials" {
          if let arr = chVal.array { matList = arr.compactMap(\.string) }
          continue
        }
        if chStr == "morphWeights" {
          if let entries = chVal.entries {
            for (k, v) in entries {
              if let s = v.numberOrString { mwMap[k] = s }
            }
          }
          continue
        }
        if chStr.hasPrefix("morph."), let s = chVal.numberOrString {
          mwMap[String(chStr.dropFirst(6))] = s
          continue
        }
        guard let ch = BBAScene3DChannel(rawValue: chStr) else {
          issues.append(BBAIssue(path: "\(np).\(chStr)", message: "Unknown channel \"\(chStr)\""))
          continue
        }
        if let scalar = chVal.numberOrString {
          chMap[ch] = scalar
        } else {
          issues.append(BBAIssue(path: "\(np).\(chStr)", message: "Must be a number or expression"))
        }
      }
      return BBARawScene3DNodeOverride(channels: chMap, morphWeights: mwMap, d: dStr, materials: matList, visible: vis)
    }

    var propDefs: [String: BBARawScene3DProp] = [:]
    if let propEntries = root["props"]?.entries {
      for (propName, propVal) in propEntries {
        guard let obj = propVal.object else { continue }
        propDefs[propName] = BBARawScene3DProp(
          type: obj["type"]?.string ?? "string",
          values: obj["values"]?.array?.compactMap(\.string),
          defaultValue: obj["default"].flatMap(parsePropVal)
        )
      }
    }

    var variants: [String: [String: BBARawScene3DVariantOverride]] = [:]
    if let varEntries = root["variants"]?.entries {
      for (propName, valMap) in varEntries {
        guard let valEntries = valMap.entries else { continue }
        var bucket: [String: BBARawScene3DVariantOverride] = [:]
        for (propValName, ovVal) in valEntries {
          guard let ovObj = ovVal.object else { continue }
          var ovNodes: [String: BBARawScene3DNodeOverride] = [:]
          if let nEntries = ovObj["nodes"]?.entries {
            for (nName, nVal) in nEntries {
              if let entries = nVal.entries {
                ovNodes[nName] = parseNodeOverride(entries, path: "scene3d.variants.\(propName).\(propValName).nodes.\(nName)")
              }
            }
          }
          var ovMats: [String: BBARawScene3DMaterial] = [:]
          if let mEntries = ovObj["materials"]?.entries {
            for (mName, mVal) in mEntries {
              if let mObj = mVal.object {
                ovMats[mName] = parseMaterialObj(mObj, path: "scene3d.variants.\(propName).\(propValName).materials.\(mName)")
              }
            }
          }
          bucket[propValName] = BBARawScene3DVariantOverride(nodes: ovNodes, materials: ovMats)
        }
        variants[propName] = bucket
      }
    }

    var states: [String: BBARawScene3DState] = [:]
    var stateOrder: [String] = []
    if let rawStates = root["states"] {
      if let entries = rawStates.entries {
        for (sName, val) in entries {
          let p = "scene3d.states.\(sName)"
          if !BBALoader.isIdentifier(sName) {
            issues.append(BBAIssue(path: p, message: "\"\(sName)\" must be camelCase"))
          }
          guard let obj = val.object else {
            issues.append(BBAIssue(path: p, message: "Must be an object"))
            continue
          }
          var nodePoses: [String: [BBAScene3DChannel: BBANumberOrString]] = [:]
          var nodeVis: [String: Bool] = [:]
          var nodeD: [String: String] = [:]
          var nodeMorphWeights: [String: [String: BBANumberOrString]] = [:]
          var nodeMaterials: [String: [String]] = [:]
          if let rawSNodes = obj["nodes"]?.entries {
            for (nName, nVal) in rawSNodes {
              if !nodeNames.contains(nName) {
                issues.append(BBAIssue(path: "\(p).nodes.\(nName)", message: "No node named \"\(nName)\""))
              }
              guard let nObj = nVal.entries else { continue }
              let ov = parseNodeOverride(nObj, path: "\(p).nodes.\(nName)")
              nodePoses[nName] = ov.channels
              if let v = ov.visible { nodeVis[nName] = v }
              if let d = ov.d { nodeD[nName] = d }
              if !ov.morphWeights.isEmpty { nodeMorphWeights[nName] = ov.morphWeights }
              if let m = ov.materials { nodeMaterials[nName] = m }
            }
          }
          var stateMats: [String: BBARawScene3DMaterial] = [:]
          if let mEntries = obj["materials"]?.entries {
            for (mName, mVal) in mEntries {
              if let mObj = mVal.object { stateMats[mName] = parseMaterialObj(mObj, path: "\(p).materials.\(mName)") }
            }
          }
          let stTimeline = obj["timeline"]?.string
          if let stTimeline, !timelines.contains(stTimeline) {
            issues.append(BBAIssue(path: "\(p).timeline", message: "No timeline named \"\(stTimeline)\""))
          }
          let camObj = obj["camera"]?.object
          stateOrder.append(sName)
          states[sName] = BBARawScene3DState(
            nodes: nodePoses,
            nodeVisible: nodeVis,
            nodeD: nodeD,
            nodeMorphWeights: nodeMorphWeights,
            nodeMaterials: nodeMaterials,
            materials: stateMats,
            timeline: stTimeline,
            speed: obj["speed"]?.numberOrString,
            blendIn: BBABlendSpec.from(obj["blendIn"]),
            blendOut: BBABlendSpec.from(obj["blendOut"]),
            cameraPosition: parseVec3(camObj?["position"], path: "\(p).camera.position", issues: &issues),
            cameraLookAt: parseVec3(camObj?["lookAt"], path: "\(p).camera.lookAt", issues: &issues),
            cameraFov: camObj?["fov"]?.numberOrString
          )
        }
      } else {
        issues.append(BBAIssue(path: "scene3d.states", message: "Must be an object"))
      }
    }

    let initialState = root["initialState"]?.string
    if let initialState, !states.isEmpty, states[initialState] == nil {
      issues.append(BBAIssue(path: "scene3d.initialState", message: "Unknown initial state \"\(initialState)\""))
    }

    var transitions: [BBARawScene3DTransition] = []
    if let arr = root["transitions"]?.array {
      for (i, item) in arr.enumerated() {
        let p = "scene3d.transitions[\(i)]"
        guard let obj = item.object,
              let from = obj["from"]?.string,
              let to = obj["to"]?.string,
              let tl = obj["timeline"]?.string else {
          issues.append(BBAIssue(path: p, message: "Needs from, to, and timeline"))
          continue
        }
        if !timelines.contains(tl) {
          issues.append(BBAIssue(path: "\(p).timeline", message: "No timeline named \"\(tl)\""))
        }
        transitions.append(BBARawScene3DTransition(from: from, to: to, timeline: tl, target: obj["target"]?.string))
      }
    }

    var constraints: [BBARawScene3DConstraint] = []
    if let arr = root["constraints"]?.array {
      for (i, item) in arr.enumerated() {
        let p = "scene3d.constraints[\(i)]"
        guard let obj = item.object, let cType = obj["type"]?.string else {
          issues.append(BBAIssue(path: p, message: "Needs constraint type"))
          continue
        }
        switch cType {
        case "clamp":
          if let node = obj["node"]?.string, let propStr = obj["prop"]?.string, let prop = BBAScene3DChannel(rawValue: propStr) {
            constraints.append(.clamp(node: node, prop: prop, min: obj["min"]?.numberOrString, max: obj["max"]?.numberOrString))
          }
        case "followMin":
          if let node = obj["node"]?.string,
             let propStr = obj["prop"]?.string, let prop = BBAScene3DChannel(rawValue: propStr),
             let src = obj["sourceNode"]?.string,
             let srcPropStr = obj["sourceProp"]?.string, let srcProp = BBAScene3DChannel(rawValue: srcPropStr) {
            constraints.append(.followMin(node: node, prop: prop, sourceNode: src, sourceProp: srcProp, offset: obj["offset"]?.numberOrString, max: obj["max"]?.numberOrString))
          }
        case "visibility":
          if let node = obj["node"]?.string,
             let src = obj["sourceNode"]?.string,
             let srcPropStr = obj["sourceProp"]?.string, let srcProp = BBAScene3DChannel(rawValue: srcPropStr) {
            constraints.append(.visibility(node: node, sourceNode: src, sourceProp: srcProp, absGreaterThan: obj["absGreaterThan"]?.numberOrString, absLessThan: obj["absLessThan"]?.numberOrString))
          }
        case "drive":
          if let node = obj["node"]?.string,
             let propStr = obj["prop"]?.string, let prop = BBAScene3DChannel(rawValue: propStr),
             let src = obj["sourceNode"]?.string,
             let srcPropStr = obj["sourceProp"]?.string, let srcProp = BBAScene3DChannel(rawValue: srcPropStr),
             let inMax = obj["inputAbsMax"]?.numberOrString,
             let from = obj["from"]?.numberOrString,
             let to = obj["to"]?.numberOrString {
            constraints.append(.drive(node: node, prop: prop, sourceNode: src, sourceProp: srcProp, inputAbsMax: inMax, from: from, to: to))
          }
        case "driveCamera":
          if let src = obj["sourceNode"]?.string,
             let srcPropStr = obj["sourceProp"]?.string, let srcProp = BBAScene3DChannel(rawValue: srcPropStr),
             let inMax = obj["inputAbsMax"]?.numberOrString,
             let fromPos = parseVec3(obj["fromPosition"], path: "\(p).fromPosition", issues: &issues),
             let toPos = parseVec3(obj["toPosition"], path: "\(p).toPosition", issues: &issues) {
            constraints.append(.driveCamera(sourceNode: src, sourceProp: srcProp, inputAbsMax: inMax, fromPosition: fromPos, toPosition: toPos))
          }
        case "ik", "pin", "springFollow":
          if let rc = parseRigConstraint(obj, type: cType, path: p, nodeNames: nodeNames, isAncestor: isAncestor, issues: &issues) {
            constraints.append(.rig(rc))
          }
        default:
          issues.append(BBAIssue(path: "\(p).type", message: "Unknown constraint type \"\(cType)\""))
        }
      }
    }

    var layers: [BBARawScene3DLayer] = []
    if let rawLayers = root["layers"] {
      if let arr = rawLayers.array {
        var layerNames: Set<String> = []
        for (i, item) in arr.enumerated() {
          let p = "scene3d.layers[\(i)]"
          guard let obj = item.object else {
            issues.append(BBAIssue(path: p, message: "Must be an object"))
            continue
          }
          for k in obj.keys.sorted() where !["name", "mask", "timeline", "weight", "speed", "mode", "whenState", "doc"].contains(k) {
            issues.append(BBAIssue(path: "\(p).\(k)", message: "Unknown field \"\(k)\""))
          }
          let name = obj["name"]?.string ?? ""
          if !BBALoader.isIdentifier(name) {
            issues.append(BBAIssue(path: "\(p).name", message: "Needs a camelCase name"))
          } else if layerNames.contains(name) {
            issues.append(BBAIssue(path: "\(p).name", message: "Duplicate layer name \"\(name)\""))
          } else {
            layerNames.insert(name)
          }
          var mask: [String] = []
          if let arrM = obj["mask"]?.array, !arrM.isEmpty {
            for m in arrM {
              if let s = m.string, nodeNames.contains(s) {
                mask.append(s)
              } else {
                issues.append(BBAIssue(path: "\(p).mask", message: "No node named \(m.string.map { "\"\($0)\"" } ?? "?")"))
              }
            }
          } else {
            issues.append(BBAIssue(path: "\(p).mask", message: "Needs a non-empty list of node names"))
          }
          let tl = obj["timeline"]?.string
          if obj["timeline"] != nil && (tl == nil || !timelines.contains(tl!)) {
            issues.append(BBAIssue(path: "\(p).timeline", message: "No timeline named \(tl.map { "\"\($0)\"" } ?? "?")"))
          }
          for f in ["weight", "speed"] where obj[f] != nil && obj[f]?.numberOrString == nil {
            issues.append(BBAIssue(path: "\(p).\(f)", message: "Must be a number or expression"))
          }
          let mode = obj["mode"]?.string
          if obj["mode"] != nil && mode != "override" && mode != "additive" {
            issues.append(BBAIssue(path: "\(p).mode", message: "Must be \"override\" or \"additive\""))
          }
          var whenState: [String]? = nil
          if let ws = obj["whenState"] {
            if let arrW = ws.array, arrW.allSatisfy({ $0.string != nil }) {
              whenState = arrW.compactMap(\.string)
            } else {
              issues.append(BBAIssue(path: "\(p).whenState", message: "Must be a list of state names"))
            }
          }
          layers.append(BBARawScene3DLayer(
            name: name,
            mask: mask,
            timeline: tl,
            weight: obj["weight"]?.numberOrString,
            speed: obj["speed"]?.numberOrString,
            mode: mode,
            whenState: whenState
          ))
        }
      } else {
        issues.append(BBAIssue(path: "scene3d.layers", message: "Must be a list"))
      }
    }

    var bindings: [BBARawScene3DBinding] = []
    if let arr = root["bindings"]?.array {
      for (i, item) in arr.enumerated() {
        let p = "scene3d.bindings[\(i)]"
        guard let obj = item.object,
              let target = obj["target"]?.string ?? obj["node"]?.string,
              let prop = obj["prop"]?.string ?? obj["field"]?.string,
              let expr = obj["expr"]?.numberOrString else {
          issues.append(BBAIssue(path: p, message: "Binding requires target, prop, and expr"))
          continue
        }
        var whenMap: [String: BBAPropValue]? = nil
        if let wEntries = obj["when"]?.entries {
          var map: [String: BBAPropValue] = [:]
          for (wk, wv) in wEntries {
            if let pv = parsePropVal(wv) { map[wk] = pv }
          }
          whenMap = map
        }
        let motionVal = obj["motion"] ?? obj["spring"]
        let motionString = motionVal?.string
        let motionResponse = motionVal?.object?["response"]?.number
        let motionDamping = motionVal?.object?["damping"]?.number
        bindings.append(BBARawScene3DBinding(
          target: target,
          prop: prop,
          expr: expr,
          when: whenMap,
          motionString: motionString,
          motionResponse: motionResponse,
          motionDamping: motionDamping,
          additive: obj["additive"]?.bool
        ))
      }
    }

    var actions: [String: BBARawScene3DAction] = [:]
    if let entries = root["actions"]?.entries {
      for (aName, val) in entries {
        let p = "scene3d.actions.\(aName)"
        guard let obj = val.object,
              let tl = obj["timeline"]?.string else {
          issues.append(BBAIssue(path: p, message: "Needs timeline"))
          continue
        }
        let sheet = obj["sheetNode"]?.string
        if !timelines.contains(tl) {
          issues.append(BBAIssue(path: "\(p).timeline", message: "No timeline named \"\(tl)\""))
        }
        if let sheet, !nodeNames.contains(sheet) {
          issues.append(BBAIssue(path: "\(p).sheetNode", message: "No node named \"\(sheet)\""))
        }
        var actParams: [String: BBANumberOrString]? = nil
        if let pEntries = obj["params"]?.entries {
          var map: [String: BBANumberOrString] = [:]
          for (pk, pv) in pEntries {
            if let s = pv.numberOrString { map[pk] = s }
          }
          actParams = map
        }
        actions[aName] = BBARawScene3DAction(
          name: aName,
          timeline: tl,
          sheetNode: sheet,
          target: obj["target"]?.string ?? "pageTurn",
          progressProp: obj["progressProp"]?.string ?? "x-progress",
          forward: obj["forward"]?.bool ?? true,
          rockNode: obj["rockNode"]?.string,
          rockXProp: obj["rockXProp"]?.string,
          rockYProp: obj["rockYProp"]?.string,
          requireState: obj["requireState"]?.string,
          params: actParams,
          blendIn: BBABlendSpec.from(obj["blendIn"]),
          blendOut: BBABlendSpec.from(obj["blendOut"]),
          then: obj["then"]?.string
        )
      }
    }

    var idle: BBARawScene3DIdle? = nil
    if let rawIdle = root["idle"]?.object {
      if let tl = rawIdle["timeline"]?.string {
        if !timelines.contains(tl) {
          issues.append(BBAIssue(path: "scene3d.idle.timeline", message: "No timeline named \"\(tl)\""))
        }
        idle = BBARawScene3DIdle(
          timeline: tl,
          speed: rawIdle["speed"]?.numberOrString,
          whenState: rawIdle["whenState"]?.array?.compactMap(\.string)
        )
      } else {
        issues.append(BBAIssue(path: "scene3d.idle.timeline", message: "Idle requires a timeline name"))
      }
    }

    var orbit: BBARawScene3DOrbit? = nil
    var tapRules: [BBARawScene3DTapRule] = []
    var pressRules: [BBARawScene3DPressRule] = []
    var hoverCfg: BBARawScene3DHoverConfig? = nil
    if let inter = root["interaction"]?.object {
      if let o = inter["orbit"]?.object, let target = o["target"]?.string {
        orbit = BBARawScene3DOrbit(
          target: target,
          yawSensitivity: o["yawSensitivity"]?.numberOrString,
          pitchSensitivity: o["pitchSensitivity"]?.numberOrString,
          minPitch: o["minPitch"]?.numberOrString,
          maxPitch: o["maxPitch"]?.numberOrString,
          maxOrbitPitch: o["maxOrbitPitch"]?.numberOrString
        )
      }
      if let arr = inter["tap"]?.array {
        for item in arr {
          guard let o = item.object else { continue }
          var tapParams: [String: BBANumberOrString]? = nil
          if let pEntries = o["params"]?.entries {
            var map: [String: BBANumberOrString] = [:]
            for (pk, pv) in pEntries {
              if let s = pv.numberOrString { map[pk] = s }
            }
            tapParams = map
          }
          tapRules.append(BBARawScene3DTapRule(
            whenState: o["whenState"]?.array?.compactMap(\.string),
            node: o["node"]?.string,
            minX: o["minX"]?.number,
            maxX: o["maxX"]?.number,
            minY: o["minY"]?.number,
            maxY: o["maxY"]?.number,
            pressedState: o["pressedState"]?.string,
            transitionTo: o["transitionTo"]?.string,
            action: o["action"]?.string,
            params: tapParams,
            emit: o["emit"]?.string
          ))
        }
      }
      if let arr = inter["press"]?.array {
        for item in arr {
          guard let o = item.object, let st = o["state"]?.string else { continue }
          pressRules.append(BBARawScene3DPressRule(
            whenState: o["whenState"]?.array?.compactMap(\.string),
            node: o["node"]?.string,
            minX: o["minX"]?.number,
            maxX: o["maxX"]?.number,
            minY: o["minY"]?.number,
            maxY: o["maxY"]?.number,
            state: st
          ))
        }
      }
      if let hObj = inter["hover"]?.object {
        hoverCfg = BBARawScene3DHoverConfig(state: hObj["state"]?.string)
      }
    }

    var flight: BBARawScene3DFlight? = nil
    if let fl = root["flight"]?.object, let tl = fl["timeline"]?.string {
      if !timelines.contains(tl) {
        issues.append(BBAIssue(path: "scene3d.flight.timeline", message: "No timeline named \"\(tl)\""))
      }
      flight = BBARawScene3DFlight(
        timeline: tl,
        target: fl["target"]?.string ?? "transition",
        progressProp: fl["progressProp"]?.string ?? "x-flight",
        baseStageSize: fl["baseStageSize"]?.number ?? 224,
        stageWidthScale: fl["stageWidthScale"]?.number ?? 2.15,
        stageHeightScale: fl["stageHeightScale"]?.number ?? 1.68,
        openDelayMs: fl["openDelayMs"]?.number ?? 45
      )
    }

    var shadow: BBARawScene3DShadow? = nil
    if let sh = root["shadow"]?.object {
      shadow = BBARawScene3DShadow(
        enabled: sh["enabled"]?.bool ?? true,
        opacity: sh["opacity"]?.numberOrString,
        radius: sh["radius"]?.numberOrString,
        offsetY: sh["offsetY"]?.numberOrString,
        liftScale: sh["liftScale"]?.numberOrString
      )
    }

    return BBARawScene3D(
      lets: lets,
      environment: environment,
      toneMapping: view.toneMapping,
      dither: view.dither,
      edrHeadroomMax: view.edrHeadroomMax,
      wind: wind,
      backdrop: root["backdrop"]?.string,
      camera: camera,
      lights: lights,
      materials: materials,
      props: propDefs,
      variants: variants,
      nodes: nodes,
      initialState: initialState,
      states: states,
      stateOrder: stateOrder,
      transitions: transitions,
      constraints: constraints,
      layers: layers,
      bindings: bindings,
      actions: actions,
      idle: idle,
      orbit: orbit,
      tapRules: tapRules,
      pressRules: pressRules,
      hover: hoverCfg,
      flight: flight,
      shadow: shadow
    )
  }

  /// Parses and checks one `ik`, `pin` or `springFollow` constraint (spec/scene3d.md §6.3.1).
  private static func parseRigConstraint(
    _ c: [String: JSONValue],
    type: String,
    path p: String,
    nodeNames: Set<String>,
    isAncestor: (String, String) -> Bool,
    issues: inout [BBAIssue]
  ) -> BBARawScene3DRigConstraint? {
    guard let rigType = BBAScene3DRigConstraintType(rawValue: type) else { return nil }
    let allowed: [String]
    switch rigType {
    case .ik: allowed = ["type", "chain", "target", "pole", "end", "weight", "doc"]
    case .pin: allowed = ["type", "node", "position", "axes", "weight", "doc"]
    case .springFollow: allowed = ["type", "node", "stiffness", "damping", "mass", "mode", "tip", "maxAngle", "maxDistance", "weight", "doc"]
    }
    for k in c.keys.sorted() where !allowed.contains(k) {
      issues.append(BBAIssue(path: "\(p).\(k)", message: "Unknown field \"\(k)\" for \(type)"))
    }
    var ok = true
    func needNode(_ field: String, optional: Bool = false) -> String? {
      let v = c[field]
      if v == nil && optional { return nil }
      guard let s = v?.string, nodeNames.contains(s) else {
        issues.append(BBAIssue(path: "\(p).\(field)", message: "No node named \(v?.string.map { "\"\($0)\"" } ?? "undefined")"))
        ok = false
        return nil
      }
      return s
    }
    func scalar(_ field: String) -> BBANumberOrString? {
      guard let v = c[field] else { return nil }
      if let s = v.numberOrString { return s }
      issues.append(BBAIssue(path: "\(p).\(field)", message: "Must be a number or expression"))
      return nil
    }
    let weight = scalar("weight")
    var node = ""
    var chain: [String]? = nil
    var target: String? = nil
    var pole: String? = nil
    var end: String? = nil
    var position: BBARawVec3? = nil
    var axes: String? = nil
    var mode: String? = nil
    var tip: BBARawVec3? = nil
    switch rigType {
    case .ik:
      guard let arr = c["chain"]?.array, arr.count == 2, arr.allSatisfy({ $0.string != nil }) else {
        issues.append(BBAIssue(path: "\(p).chain", message: "Needs exactly two node names: [upper, lower] (e.g. thigh, shin)"))
        return nil
      }
      let names = arr.compactMap(\.string)
      let upper = names[0], lower = names[1]
      for n in names where !nodeNames.contains(n) {
        issues.append(BBAIssue(path: "\(p).chain", message: "No node named \"\(n)\""))
        ok = false
      }
      if nodeNames.contains(upper) && nodeNames.contains(lower) && !isAncestor(upper, lower) {
        issues.append(BBAIssue(path: "\(p).chain", message: "\"\(lower)\" must be a descendant of \"\(upper)\""))
        ok = false
      }
      end = needNode("end", optional: true)
      if let e = end, nodeNames.contains(lower), !isAncestor(lower, e) {
        issues.append(BBAIssue(path: "\(p).end", message: "\"\(e)\" must be a descendant of \"\(lower)\""))
        ok = false
      }
      target = needNode("target")
      if let t = target, nodeNames.contains(upper), t == upper || isAncestor(upper, t) {
        issues.append(BBAIssue(path: "\(p).target", message: "The IK target \"\(t)\" can't sit inside the chain it moves; parent it outside \"\(upper)\""))
        ok = false
      }
      pole = needNode("pole", optional: true)
      if let pl = pole, nodeNames.contains(upper), pl == upper || isAncestor(upper, pl) {
        issues.append(BBAIssue(path: "\(p).pole", message: "The pole \"\(pl)\" can't sit inside the chain it aims"))
        ok = false
      }
      chain = names
      node = lower
    case .pin:
      node = needNode("node") ?? ""
      if let pv = c["position"] {
        position = parseVec3(pv, path: "\(p).position", issues: &issues)
      }
      if let ax = c["axes"] {
        if let s = ax.string, !s.isEmpty, s.count <= 3, s.allSatisfy({ "xyz".contains($0) }) {
          axes = s
        } else {
          issues.append(BBAIssue(path: "\(p).axes", message: "Must name world axes, e.g. \"xyz\" or \"xz\""))
        }
      }
    case .springFollow:
      node = needNode("node") ?? ""
      if let m = c["mode"] {
        if let s = m.string, s == "rotate" || s == "translate" {
          mode = s
        } else {
          issues.append(BBAIssue(path: "\(p).mode", message: "Must be \"rotate\" or \"translate\""))
        }
      }
      if let tv = c["tip"] {
        tip = parseVec3(tv, path: "\(p).tip", issues: &issues)
      }
    }
    let raw = BBARawScene3DRigConstraint(
      type: rigType,
      node: node,
      chain: chain,
      target: target,
      pole: pole,
      end: end,
      position: position,
      axes: axes,
      weight: weight,
      stiffness: scalar("stiffness"),
      damping: scalar("damping"),
      mass: scalar("mass"),
      mode: mode,
      tip: tip,
      maxAngle: scalar("maxAngle"),
      maxDistance: scalar("maxDistance")
    )
    return ok ? raw : nil
  }

  private static func parseVec3(_ value: JSONValue?, path: String, issues: inout [BBAIssue]) -> BBARawVec3? {
    guard let value else { return nil }
    guard let arr = value.array, arr.count == 3,
          let x = arr[0].numberOrString,
          let y = arr[1].numberOrString,
          let z = arr[2].numberOrString else {
      issues.append(BBAIssue(path: path, message: "Must be a 3-element vector"))
      return nil
    }
    return BBARawVec3(x, y, z)
  }
}

// MARK: - Evaluator

public enum BBAScene3DEvaluator {
  public static func prepare(
    _ document: BBADocument,
    params: [String: Double] = [:],
    props: [String: BBAPropValue] = [:],
    resolveColor: BBAColorResolver? = nil,
    colorSlots: [String: BBARGBA] = [:]
  ) throws -> BBAScene3D {
    guard let raw = document.scene3d else {
      throw BBAPrepareError(issues: [BBAIssue(path: "scene3d", message: "Document has no scene3d")])
    }
    return try prepare(
      raw,
      defaultParams: document.params,
      params: params,
      props: props,
      resolveColor: resolveColor,
      colorSlots: colorSlots,
      themeMaterials: document.theme?.materials ?? [:]
    )
  }

  public static func resolveProps(
    _ propDefs: [String: BBARawScene3DProp],
    supplied: [String: BBAPropValue] = [:]
  ) -> [String: BBAPropValue] {
    var out: [String: BBAPropValue] = [:]
    for (k, def) in propDefs {
      if let v = supplied[k] {
        if def.type == "enum", let vals = def.values, !vals.contains(v.displayText) {
          out[k] = def.defaultValue ?? vals.first.map(BBAPropValue.text) ?? .text("")
        } else {
          out[k] = v
        }
      } else if let d = def.defaultValue {
        out[k] = d
      } else if def.type == "enum" {
        out[k] = def.values?.first.map(BBAPropValue.text) ?? .text("")
      } else if def.type == "bool" {
        out[k] = .bool(false)
      } else if def.type == "number" {
        out[k] = .number(0)
      } else {
        out[k] = .text("")
      }
    }
    return out
  }

  private static func resolveMaterial(
    name: String,
    raw m: BBARawScene3DMaterial,
    base: BBAScene3DMaterial?,
    scope: [String: Double],
    resolveColor: BBAColorResolver?,
    colorSlots: [String: BBARGBA]
  ) throws -> BBAScene3DMaterial {
    let resolved: (rgba: BBARGBA, slot: String?)
    if let cStr = m.color {
      resolved = resolveSceneColor(cStr, resolveColor: resolveColor, colorSlots: colorSlots)
    } else if let base {
      resolved = (rgba: base.color, slot: base.colorSlot)
    } else {
      resolved = (rgba: (red: 1, green: 1, blue: 1, alpha: 1), slot: nil)
    }
    let emissiveRes = m.emissive != nil
      ? resolveSceneColor(m.emissive, resolveColor: resolveColor, colorSlots: colorSlots).rgba
      : (base?.emissive ?? (0.0, 0.0, 0.0, 1.0))
    let attenRes = m.attenuationColor != nil
      ? resolveSceneColor(m.attenuationColor, resolveColor: resolveColor, colorSlots: colorSlots).rgba
      : (base?.attenuationColor ?? (1.0, 1.0, 1.0, 1.0))
    let sheenColorRes = m.sheenColor != nil
      ? resolveSceneColor(m.sheenColor, resolveColor: resolveColor, colorSlots: colorSlots).rgba
      : (base?.sheenColor ?? (1.0, 1.0, 1.0, 1.0))
    let textureSlot = m.texture != nil
      ? (m.texture!.hasPrefix("slot:") ? String(m.texture!.dropFirst(5)) : nil)
      : base?.textureSlot
    let componentTexture = m.texture != nil
      ? (m.texture!.hasPrefix("component:") ? String(m.texture!.dropFirst(10)) : nil)
      : base?.componentTexture
    let procedural = m.texture != nil
      ? (m.texture!.hasPrefix("procedural:") ? String(m.texture!.dropFirst(11)) : nil)
      : base?.proceduralTexture
    return BBAScene3DMaterial(
      name: name,
      color: resolved.rgba,
      colorSlot: resolved.slot,
      textureSlot: textureSlot,
      componentTexture: componentTexture,
      componentSync: m.componentSync ?? base?.componentSync,
      proceduralTexture: procedural,
      roughness: try evalScalar(m.roughness, scope: scope, fallback: base?.roughness ?? 0.5),
      metalness: try evalScalar(m.metalness, scope: scope, fallback: base?.metalness ?? 0),
      emissive: emissiveRes,
      emissiveIntensity: max(0.0, try evalScalar(m.emissiveIntensity, scope: scope, fallback: m.emissive != nil ? 1.0 : (base?.emissiveIntensity ?? 0.0))),
      opacity: min(1.0, max(0.0, try evalScalar(m.opacity, scope: scope, fallback: base?.opacity ?? 1.0))),
      clearcoat: min(1.0, max(0.0, try evalScalar(m.clearcoat, scope: scope, fallback: base?.clearcoat ?? 0.0))),
      iridescence: min(1.0, max(0.0, try evalScalar(m.iridescence, scope: scope, fallback: base?.iridescence ?? 0.0))),
      sheen: min(1.0, max(0.0, try evalScalar(m.sheen, scope: scope, fallback: base?.sheen ?? 0.0))),
      sheenColor: sheenColorRes,
      sheenRoughness: min(1.0, max(0.0, try evalScalar(m.sheenRoughness, scope: scope, fallback: base?.sheenRoughness ?? 0.5))),
      fur: max(0.0, try evalScalar(m.fur, scope: scope, fallback: base?.fur ?? 0.0)),
      furDensity: max(1.0, try evalScalar(m.furDensity, scope: scope, fallback: base?.furDensity ?? 160.0)),
      furClump: min(1.0, max(0.0, try evalScalar(m.furClump, scope: scope, fallback: base?.furClump ?? 0.4))),
      furStiffness: min(1.0, max(0.0, try evalScalar(m.furStiffness, scope: scope, fallback: base?.furStiffness ?? 0.5))),
      furDamping: min(1.0, max(0.0, try evalScalar(m.furDamping, scope: scope, fallback: base?.furDamping ?? 0.35))),
      furFlow: min(1.0, max(0.0, try evalScalar(m.furFlow, scope: scope, fallback: base?.furFlow ?? 0.0))),
      furFlowRotation: try evalScalar(m.furFlowRotation, scope: scope, fallback: base?.furFlowRotation ?? 0.0),
      furComb: min(1.0, max(0.0, try evalScalar(m.furComb, scope: scope, fallback: base?.furComb ?? 0.0))),
      furSeam: max(0.0, try evalScalar(m.furSeam, scope: scope, fallback: base?.furSeam ?? 1.0)),
      furCurl: min(1.0, max(0.0, try evalScalar(m.furCurl, scope: scope, fallback: base?.furCurl ?? 0.25))),
      furStrands: min(1.0, max(0.0, try evalScalar(m.furStrands, scope: scope, fallback: base?.furStrands ?? 0.5))),
      anisotropy: min(1.0, max(0.0, try evalScalar(m.anisotropy, scope: scope, fallback: base?.anisotropy ?? 0.0))),
      anisotropyRotation: try evalScalar(m.anisotropyRotation, scope: scope, fallback: base?.anisotropyRotation ?? 0.0),
      transmission: min(1.0, max(0.0, try evalScalar(m.transmission, scope: scope, fallback: base?.transmission ?? 0.0))),
      ior: min(2.5, max(1.0, try evalScalar(m.ior, scope: scope, fallback: base?.ior ?? 1.5))),
      thickness: max(0.0, try evalScalar(m.thickness, scope: scope, fallback: base?.thickness ?? 0.5)),
      dispersion: max(0.0, try evalScalar(m.dispersion, scope: scope, fallback: base?.dispersion ?? 0.0)),
      attenuationColor: attenRes,
      attenuationDistance: max(0.01, try evalScalar(m.attenuationDistance, scope: scope, fallback: base?.attenuationDistance ?? 2.5)),
      wrap: m.wrap ?? base?.wrap ?? "clamp",
      doubleSided: m.doubleSided ?? base?.doubleSided ?? false
    )
  }

  public static func prepare(
    _ raw: BBARawScene3D,
    defaultParams: [String: BBAParam] = [:],
    params: [String: Double] = [:],
    props: [String: BBAPropValue] = [:],
    resolveColor: BBAColorResolver? = nil,
    colorSlots: [String: BBARGBA] = [:],
    themeMaterials: [String: BBARawScene3DMaterial] = [:]
  ) throws -> BBAScene3D {
    let resolvedProps = resolveProps(raw.props, supplied: props)
    var scope: [String: Double] = ["unit": 1]
    for (k, v) in resolvedProps {
      switch v {
      case .number(let n): scope[k] = n
      case .bool(let b): scope[k] = b ? 1 : 0
      default: break
      }
    }
    for (k, p) in defaultParams { scope[k] = p.defaultValue }
    for (k, v) in params { scope[k] = v }
    for (k, expr) in raw.lets {
      scope[k] = try evalScalar(expr, scope: scope, fallback: 0)
    }

    let camera = BBAScene3DCamera(
      fov: try evalScalar(raw.camera?.fov, scope: scope, fallback: 32),
      near: try evalScalar(raw.camera?.near, scope: scope, fallback: 0.1),
      far: try evalScalar(raw.camera?.far, scope: scope, fallback: 50),
      position: try evalVec3(raw.camera?.position, scope: scope, fallback: (0, 0, 5)),
      lookAt: try evalVec3(raw.camera?.lookAt, scope: scope, fallback: (0, 0, 0))
    )

    let lights: [BBAScene3DLight] = try raw.lights.map { l in
      let resolved = resolveSceneColor(l.color, resolveColor: resolveColor, colorSlots: colorSlots)
      return BBAScene3DLight(
        type: l.type,
        intensity: try evalScalar(l.intensity, scope: scope, fallback: l.type == "ambient" ? 400 : 1000),
        color: resolved.rgba,
        colorSlot: resolved.slot,
        rotation: try evalVec3(l.rotation, scope: scope, fallback: (0, 0, 0))
      )
    }

    var materials: [String: BBAScene3DMaterial] = [:]
    for (name, m) in raw.materials {
      materials[name] = try resolveMaterial(name: name, raw: m.applyingUse(themeMaterials), base: nil, scope: scope, resolveColor: resolveColor, colorSlots: colorSlots)
    }

    var activeVariants: [BBARawScene3DVariantOverride] = []
    for (propName, valMap) in raw.variants {
      guard let propVal = resolvedProps[propName], let ov = valMap[propVal.displayText] else { continue }
      activeVariants.append(ov)
      for (mName, mPatch) in ov.materials {
        if let existing = materials[mName] {
          materials[mName] = try resolveMaterial(name: mName, raw: mPatch, base: existing, scope: scope, resolveColor: resolveColor, colorSlots: colorSlots)
        }
      }
    }

    var nodeMap: [String: BBAScene3DNode] = [:]
    func resolveNode(_ n: BBARawScene3DNode) throws -> BBAScene3DNode {
      let pos = try evalVec3(n.position, scope: scope, fallback: (0, 0, 0))
      let rot = try evalVec3(n.rotation, scope: scope, fallback: (0, 0, 0))
      let scl = try evalVec3(n.scale, scope: scope, fallback: (1, 1, 1))
      let children = try n.children.map(resolveNode)
      let curveSegs = max(4, min(96, Int((try evalScalar(n.curveSegments, scope: scope, fallback: 24)).rounded())))
      let bevelSegs = max(1, min(24, Int((try evalScalar(n.bevelSegments, scope: scope, fallback: 8)).rounded())))
      var resolvedPoints: [BBAVec2] = []
      var resolvedHoles: [[BBAVec2]] = []
      var resolvedShapes: [BBAScene3DExtrudeShape] = []
      if let rawPts = n.points, rawPts.count >= 3 {
        resolvedPoints = try rawPts.map { (try evalScalar($0.x, scope: scope, fallback: 0), try evalScalar($0.y, scope: scope, fallback: 0)) }
        resolvedHoles = try (n.holes ?? []).map { ring in
          try ring.map { (try evalScalar($0.x, scope: scope, fallback: 0), try evalScalar($0.y, scope: scope, fallback: 0)) }
        }
        resolvedShapes = [BBAScene3DExtrudeShape(outer: resolvedPoints, holes: resolvedHoles)]
      } else if let dStr = n.d, !dStr.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        let contours = parseSvgPathContours(dStr, curveSteps: curveSegs)
        resolvedShapes = classifyExtrudeContours(contours)
        if let first = resolvedShapes.first {
          resolvedPoints = first.outer
          resolvedHoles = first.holes
        }
      }
      let radius = try evalScalar(n.radius, scope: scope, fallback: n.type == .waveSphere ? 1.0 : 0.5)
      let radiusXY = try evalScalar(n.radiusXY, scope: scope, fallback: radius)
      let radiusZ = try evalScalar(n.radiusZ, scope: scope, fallback: radiusXY)
      let segs = max(3, Int((try evalScalar(
        n.segments,
        scope: scope,
        fallback: n.type == .waveSphere ? 128 : (n.type == .sphere ? 48 : (n.type == .torus || n.type == .lathe ? 64 : 72))
      )).rounded()))
      let defaultLat = n.type == .waveSphere ? min(64.0, max(24.0, Double(segs) * 0.45)) : Double(segs) * 0.67
      let latSegs = max(6, Int((try evalScalar(n.latSegments, scope: scope, fallback: defaultLat)).rounded()))
      let wave: BBAScene3DWave? = (n.wave != nil || n.type == .waveSphere)
        ? BBAScene3DWave(
            lobes: try evalScalar(n.wave?.lobes, scope: scope, fallback: 6),
            amplitude: try evalScalar(n.wave?.amplitude, scope: scope, fallback: 0),
            phase: try evalScalar(n.wave?.phase, scope: scope, fallback: 0),
            secondaryLobes: try evalScalar(n.wave?.secondaryLobes, scope: scope, fallback: 0),
            secondaryAmplitude: try evalScalar(n.wave?.secondaryAmplitude, scope: scope, fallback: 0),
            secondaryPhase: try evalScalar(n.wave?.secondaryPhase, scope: scope, fallback: 0)
          )
        : nil

      var morphVec3: [String: [BBAVec3]] = [:]
      if let rawM3 = n.morphTargetsVec3 {
        for (k, list) in rawM3 {
          morphVec3[k] = try list.map { try evalVec3($0, scope: scope, fallback: (0, 0, 0)) }
        }
      }
      var morphVec2: [String: [BBAVec2]] = [:]
      if let rawM2 = n.morphTargetsVec2 {
        for (k, list) in rawM2 {
          morphVec2[k] = try list.map { (try evalScalar($0.x, scope: scope, fallback: 0), try evalScalar($0.y, scope: scope, fallback: 0)) }
        }
      }
      var initMorphWeights: [String: Double] = [:]
      for k in morphVec3.keys { initMorphWeights[k] = 0 }
      for k in morphVec2.keys { initMorphWeights[k] = 0 }
      if let rawMW = n.morphWeights {
        for (k, v) in rawMW { initMorphWeights[k] = try evalScalar(v, scope: scope, fallback: 0) }
      }

      var baseTransform = BBAScene3DNodeTransform(
        translateX: pos.x, translateY: pos.y, translateZ: pos.z,
        rotateX: rot.x, rotateY: rot.y, rotateZ: rot.z,
        scaleX: scl.x, scaleY: scl.y, scaleZ: scl.z,
        peel: try evalScalar(n.peel, scope: scope, fallback: 0),
        arch: try evalScalar(n.arch, scope: scope, fallback: 0),
        curl: try evalScalar(n.curl, scope: scope, fallback: 0),
        cornerCurl: try evalScalar(n.cornerCurl, scope: scope, fallback: 0),
        waveLobes: wave?.lobes ?? 0,
        waveAmplitude: wave?.amplitude ?? 0,
        wavePhase: wave?.phase ?? 0,
        waveSecondaryLobes: wave?.secondaryLobes ?? 0,
        waveSecondaryAmplitude: wave?.secondaryAmplitude ?? 0,
        waveSecondaryPhase: wave?.secondaryPhase ?? 0,
        d: n.d,
        morphWeights: initMorphWeights,
        materials: n.materials.isEmpty ? nil : n.materials,
        visible: n.visible ?? true
      )
      var nodeMaterials = n.materials
      for ov in activeVariants {
        if let nOv = ov.nodes[n.name] {
          for (ch, expr) in nOv.channels {
            baseTransform[ch] = try evalScalar(expr, scope: scope, fallback: baseTransform[ch])
          }
          for (mk, mv) in nOv.morphWeights {
            baseTransform.morphWeights[mk] = try evalScalar(mv, scope: scope, fallback: baseTransform.morphWeights[mk] ?? 0)
          }
          if let dStr = nOv.d { baseTransform.d = dStr }
          if let vis = nOv.visible { baseTransform.visible = vis }
          if let mList = nOv.materials {
            baseTransform.materials = mList
            nodeMaterials = mList
          }
        }
      }

      let finalWave: BBAScene3DWave? = n.type == .waveSphere
        ? BBAScene3DWave(
            lobes: baseTransform.waveLobes,
            amplitude: baseTransform.waveAmplitude,
            phase: baseTransform.wavePhase,
            secondaryLobes: baseTransform.waveSecondaryLobes,
            secondaryAmplitude: baseTransform.waveSecondaryAmplitude,
            secondaryPhase: baseTransform.waveSecondaryPhase
          )
        : wave

      let skin: BBAScene3DSkin? = n.skin.flatMap { sk in
        sk.joints.isEmpty ? nil : BBAScene3DSkin(
          joints: sk.joints,
          weights: sk.weights,
          influences: max(1, min(4, Int((sk.influences ?? 4).rounded()))),
          falloff: sk.falloff ?? 4
        )
      }
      let resolved = BBAScene3DNode(
        name: n.name,
        type: n.type,
        base: baseTransform,
        pivot: try evalVec3(n.pivot, scope: scope, fallback: (0, 0, 0)),
        length: max(0, try evalScalar(n.length, scope: scope, fallback: 0)),
        skin: skin,
        blendTrack: n.blendTrack ?? "x-pose",
        liftTrack: n.liftTrack,
        width: try evalScalar(n.width, scope: scope, fallback: 1),
        height: try evalScalar(n.height, scope: scope, fallback: 1),
        depth: try evalScalar(n.depth, scope: scope, fallback: 1),
        radius: radius,
        radiusXY: radiusXY,
        radiusZ: radiusZ,
        latSegments: latSegs,
        wave: finalWave,
        morphTargetsVec3: morphVec3,
        morphTargetsVec2: morphVec2,
        conformTo: n.conformTo,
        attachTo: n.attachTo,
        conformOffset: try evalScalar(n.conformOffset, scope: scope, fallback: 0.005),
        tap: n.tap,
        pressedState: n.pressedState,
        d: n.d,
        tubeRadius: try evalScalar(n.tubeRadius, scope: scope, fallback: 0.12),
        spineRadius: try evalScalar(n.spineRadius, scope: scope, fallback: 0.05),
        outerRadius: try evalScalar(n.outerRadius, scope: scope, fallback: 0.15),
        chamferRadius: try evalScalar(n.chamferRadius, scope: scope, fallback: 0),
        segments: segs,
        tubeSegments: max(3, Int((try evalScalar(n.tubeSegments, scope: scope, fallback: 28)).rounded())),
        flatShading: n.flatShading ?? (n.type == .mesh),
        profile: try (n.profile ?? []).map { (try evalScalar($0.x, scope: scope, fallback: 0), try evalScalar($0.y, scope: scope, fallback: 0)) },
        points: resolvedPoints,
        holes: resolvedHoles,
        shapes: resolvedShapes,
        bevelSegments: bevelSegs,
        curveSegments: curveSegs,
        center: n.center ?? false,
        flipY: n.flipY ?? false,
        path: try (n.path ?? []).map { try evalVec3($0, scope: scope, fallback: (0, 0, 0)) },
        closed: n.closed ?? false,
        size: try evalScalar(n.size, scope: scope, fallback: 0.24),
        phase: try evalScalar(n.phase, scope: scope, fallback: 0),
        speed: try evalScalar(n.speed, scope: scope, fallback: 1.4),
        vertices: try (n.vertices ?? []).map { try evalVec3($0, scope: scope, fallback: (0, 0, 0)) },
        faces: n.faces ?? [],
        cols: max(1, Int((try evalScalar(n.cols, scope: scope, fallback: n.type == .plane ? 16 : 22)).rounded())),
        rows: max(1, Int((try evalScalar(n.rows, scope: scope, fallback: n.type == .plane ? 16 : 14)).rounded())),
        maxAngle: try evalScalar(n.maxAngle, scope: scope, fallback: 140.0 * .pi / 180.0),
        curlBoost: try evalScalar(n.curlBoost, scope: scope, fallback: 0.58),
        materials: nodeMaterials,
        children: children
      )
      nodeMap[resolved.name] = resolved
      return resolved
    }
    let nodes = try raw.nodes.map(resolveNode)

    var states: [String: BBAScene3DStatePose] = [:]
    for (sName, st) in raw.states {
      var sNodes: [String: BBAScene3DNodeTransform] = [:]
      for (nName, node) in nodeMap {
        var t = node.base
        if let ov = st.nodes[nName] {
          for (ch, expr) in ov {
            t[ch] = try evalScalar(expr, scope: scope, fallback: t[ch])
          }
        }
        if let vis = st.nodeVisible[nName] { t.visible = vis }
        if let dStr = st.nodeD[nName] { t.d = dStr }
        if let mw = st.nodeMorphWeights[nName] {
          for (k, v) in mw { t.morphWeights[k] = try evalScalar(v, scope: scope, fallback: t.morphWeights[k] ?? 0) }
        }
        if let mList = st.nodeMaterials[nName] { t.materials = mList }
        sNodes[nName] = t
      }
      var stateMats: [String: BBAScene3DMaterial]? = nil
      if !st.materials.isEmpty {
        var mCopy = materials
        for (mName, mPatch) in st.materials {
          if let existing = materials[mName] {
            mCopy[mName] = try resolveMaterial(name: mName, raw: mPatch, base: existing, scope: scope, resolveColor: resolveColor, colorSlots: colorSlots)
          }
        }
        stateMats = mCopy
      }
      states[sName] = BBAScene3DStatePose(
        nodes: sNodes,
        cameraPosition: try evalVec3(st.cameraPosition, scope: scope, fallback: camera.position),
        cameraLookAt: try evalVec3(st.cameraLookAt, scope: scope, fallback: camera.lookAt),
        cameraFov: try evalScalar(st.cameraFov, scope: scope, fallback: camera.fov),
        timeline: st.timeline,
        speed: max(0.05, try evalScalar(st.speed, scope: scope, fallback: 1.0)),
        blendIn: st.blendIn,
        blendOut: st.blendOut,
        materials: stateMats
      )
    }

    var rigConstraints: [BBAScene3DRigConstraint] = []
    for c in raw.constraints {
      guard case .rig(let r) = c else { continue }
      func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
      var rc = BBAScene3DRigConstraint(type: r.type, node: r.node)
      rc.weight = clamp01(try evalScalar(r.weight, scope: scope, fallback: 1))
      switch r.type {
      case .ik:
        guard let ch = r.chain, ch.count == 2, let target = r.target else { continue }
        rc.chain = (ch[0], ch[1])
        rc.target = target
        rc.pole = r.pole
        rc.end = r.end
      case .pin:
        rc.position = try r.position.map { try evalVec3($0, scope: scope, fallback: (0, 0, 0)) }
        rc.axes = r.axes ?? "xyz"
      case .springFollow:
        rc.stiffness = max(0, try evalScalar(r.stiffness, scope: scope, fallback: 180))
        rc.damping = max(0, try evalScalar(r.damping, scope: scope, fallback: 12))
        rc.mass = max(1e-3, try evalScalar(r.mass, scope: scope, fallback: 1))
        rc.mode = r.mode == "translate" ? "translate" : "rotate"
        rc.tip = try r.tip.map { try evalVec3($0, scope: scope, fallback: (0, 0, 0)) }
        rc.maxAngle = max(0, try evalScalar(r.maxAngle, scope: scope, fallback: 1))
        rc.maxDistance = max(0, try evalScalar(r.maxDistance, scope: scope, fallback: 0.25))
      }
      rigConstraints.append(rc)
    }
    let layers: [BBAScene3DLayer] = try raw.layers.map { l in
      BBAScene3DLayer(
        name: l.name,
        mask: l.mask,
        timeline: l.timeline,
        weight: max(0, min(1, try evalScalar(l.weight, scope: scope, fallback: 1))),
        speed: try evalScalar(l.speed, scope: scope, fallback: 1),
        mode: l.mode == "additive" ? "additive" : "override",
        whenState: l.whenState
      )
    }
    var rigParents: [String: String] = [:]
    func collectParents(_ list: [BBAScene3DNode], _ parent: String?) {
      for n in list {
        if let parent { rigParents[n.name] = parent }
        collectParents(n.children, n.name)
      }
    }
    collectParents(nodes, nil)

    let constraints: [BBAScene3DConstraint] = try raw.constraints.compactMap { c in
      switch c {
      case .rig:
        return nil
      case .clamp(let node, let prop, let minE, let maxE):
        return .clamp(
          node: node, prop: prop,
          min: try minE.map { try evalScalar($0, scope: scope, fallback: -.infinity) },
          max: try maxE.map { try evalScalar($0, scope: scope, fallback: .infinity) }
        )
      case .followMin(let node, let prop, let src, let srcProp, let offsetE, let maxE):
        return .followMin(
          node: node, prop: prop, sourceNode: src, sourceProp: srcProp,
          offset: try evalScalar(offsetE, scope: scope, fallback: 0),
          max: try maxE.map { try evalScalar($0, scope: scope, fallback: .infinity) }
        )
      case .visibility(let node, let src, let srcProp, let gtE, let ltE):
        return .visibility(
          node: node, sourceNode: src, sourceProp: srcProp,
          absGreaterThan: try gtE.map { try evalScalar($0, scope: scope, fallback: 0) },
          absLessThan: try ltE.map { try evalScalar($0, scope: scope, fallback: 0) }
        )
      case .drive(let node, let prop, let src, let srcProp, let inMax, let from, let to):
        return .drive(
          node: node, prop: prop, sourceNode: src, sourceProp: srcProp,
          inputAbsMax: try evalScalar(inMax, scope: scope, fallback: 1),
          from: try evalScalar(from, scope: scope, fallback: 0),
          to: try evalScalar(to, scope: scope, fallback: 0)
        )
      case .driveCamera(let src, let srcProp, let inMax, let fromPos, let toPos):
        return .driveCamera(
          sourceNode: src, sourceProp: srcProp,
          inputAbsMax: try evalScalar(inMax, scope: scope, fallback: 1),
          fromPosition: try evalVec3(fromPos, scope: scope, fallback: camera.position),
          toPosition: try evalVec3(toPos, scope: scope, fallback: camera.position)
        )
      }
    }

    let orbit: BBAScene3DOrbitConfig? = try raw.orbit.map { o in
      BBAScene3DOrbitConfig(
        target: o.target,
        yawSensitivity: try evalScalar(o.yawSensitivity, scope: scope, fallback: 0.65),
        pitchSensitivity: try evalScalar(o.pitchSensitivity, scope: scope, fallback: 0.35),
        minPitch: try evalScalar(o.minPitch, scope: scope, fallback: -42.0 * .pi / 180.0),
        maxPitch: try evalScalar(o.maxPitch, scope: scope, fallback: 48.0 * .pi / 180.0),
        maxOrbitPitch: try evalScalar(o.maxOrbitPitch, scope: scope, fallback: 35.0 * .pi / 180.0)
      )
    }

    let initialState = raw.initialState ?? raw.stateOrder.first ?? ""

    let shadow: BBAScene3DShadow? = try raw.shadow.map { sh in
      BBAScene3DShadow(
        enabled: sh.enabled,
        opacity: try evalScalar(sh.opacity, scope: scope, fallback: 0.28),
        radius: try evalScalar(sh.radius, scope: scope, fallback: 1.35),
        offsetY: try evalScalar(sh.offsetY, scope: scope, fallback: -1.22),
        liftScale: try evalScalar(sh.liftScale, scope: scope, fallback: 0.4)
      )
    }

    let idle: BBAScene3DIdle? = try raw.idle.map { id in
      BBAScene3DIdle(
        timeline: id.timeline,
        speed: max(0.05, try evalScalar(id.speed, scope: scope, fallback: 1.0)),
        whenState: id.whenState
      )
    }

    let backdropSlot = raw.backdrop?.hasPrefix("slot:") == true ? String(raw.backdrop!.dropFirst(5)) : nil
    let backdropComponent = raw.backdrop?.hasPrefix("component:") == true ? String(raw.backdrop!.dropFirst(10)) : nil
    let backdropProcedural = raw.backdrop?.hasPrefix("procedural:") == true ? String(raw.backdrop!.dropFirst(11)) : nil

    return BBAScene3D(
      scope: scope,
      environment: raw.environment,
      toneMapping: raw.toneMapping,
      dither: raw.dither,
      edrHeadroomMax: raw.edrHeadroomMax,
      wind: raw.wind,
      backdropSlot: backdropSlot,
      backdropComponent: backdropComponent,
      backdropProcedural: backdropProcedural,
      camera: camera,
      lights: lights,
      materials: materials,
      propDefs: raw.props,
      resolvedProps: resolvedProps,
      nodes: nodes,
      nodeMap: nodeMap,
      initialState: initialState,
      states: states,
      stateOrder: raw.stateOrder,
      transitions: raw.transitions,
      constraints: constraints,
      rigConstraints: rigConstraints,
      layers: layers,
      rigBindMatrices: BBAScene3DRig.worldMatrices(roots: nodes, nodes: nil),
      rigParents: rigParents,
      bindings: raw.bindings,
      actions: raw.actions,
      idle: idle,
      orbit: orbit,
      tapRules: raw.tapRules,
      pressRules: raw.pressRules,
      hover: raw.hover,
      flight: raw.flight,
      shadow: shadow
    )
  }

  public static func evaluateState(
    _ scene: BBAScene3D,
    state: String,
    orbitYaw: Double = 0,
    orbitPitch: Double = 0
  ) -> BBAScene3DEvaluatedPose {
    let st = scene.states[state]
    var nodes: [String: BBAScene3DNodeTransform]
    if let st {
      nodes = st.nodes
    } else {
      nodes = scene.nodeMap.mapValues(\.base)
    }
    if let orbit = scene.orbit, (orbitYaw != 0 || orbitPitch != 0), var target = nodes[orbit.target] {
      target.rotateY += orbitYaw
      target.rotateX = min(orbit.maxPitch, max(orbit.minPitch, target.rotateX + orbitPitch))
      nodes[orbit.target] = target
    }
    let pose = BBAScene3DEvaluatedPose(
      nodes: nodes,
      cameraPosition: st?.cameraPosition ?? scene.camera.position,
      cameraLookAt: st?.cameraLookAt ?? scene.camera.lookAt,
      cameraFov: st?.cameraFov ?? scene.camera.fov,
      peel: nil,
      materials: st?.materials
    )
    return applyConstraints(scene, pose: pose)
  }

  private static func interpolateTransform(
    _ s: BBAScene3DNodeTransform,
    _ e: BBAScene3DNodeTransform,
    _ t: Double,
    lift: Double = 0
  ) -> BBAScene3DNodeTransform {
    func lerp(_ a: Double, _ b: Double, _ u: Double) -> Double { a + (b - a) * u }
    func lerpPhase2Pi(_ a: Double, _ b: Double, _ u: Double) -> Double {
      let tau = Double.pi * 2.0
      let diff = ((b - a).truncatingRemainder(dividingBy: tau) + Double.pi * 3.0).truncatingRemainder(dividingBy: tau) - Double.pi
      return a + diff * u
    }
    var morphWeights: [String: Double] = [:]
    let allKeys = Set(s.morphWeights.keys).union(e.morphWeights.keys)
    for k in allKeys {
      morphWeights[k] = lerp(s.morphWeights[k] ?? 0, e.morphWeights[k] ?? 0, t)
    }
    let morphedD: String?
    if let sd = s.d, let ed = e.d {
      let dt = min(1.0, max(0.0, t))
      morphedD = sd == ed ? ed : BBAPathData.interpolate(sd, ed, progress: dt)
    } else {
      morphedD = t < 0.5 ? (s.d ?? e.d) : (e.d ?? s.d)
    }
    return BBAScene3DNodeTransform(
      translateX: lerp(s.translateX, e.translateX, t),
      translateY: lerp(s.translateY, e.translateY, t) + lift,
      translateZ: lerp(s.translateZ, e.translateZ, t),
      rotateX: lerp(s.rotateX, e.rotateX, t),
      rotateY: lerp(s.rotateY, e.rotateY, t),
      rotateZ: lerp(s.rotateZ, e.rotateZ, t),
      scaleX: lerp(s.scaleX, e.scaleX, t),
      scaleY: lerp(s.scaleY, e.scaleY, t),
      scaleZ: lerp(s.scaleZ, e.scaleZ, t),
      peel: lerp(s.peel, e.peel, t),
      arch: lerp(s.arch, e.arch, t),
      curl: lerp(s.curl, e.curl, t),
      cornerCurl: lerp(s.cornerCurl, e.cornerCurl, t),
      peelForward: e.peel >= s.peel,
      waveLobes: lerp(s.waveLobes, e.waveLobes, t),
      waveAmplitude: lerp(s.waveAmplitude, e.waveAmplitude, t),
      wavePhase: lerpPhase2Pi(s.wavePhase, e.wavePhase, t),
      waveSecondaryLobes: lerp(s.waveSecondaryLobes, e.waveSecondaryLobes, t),
      waveSecondaryAmplitude: lerp(s.waveSecondaryAmplitude, e.waveSecondaryAmplitude, t),
      waveSecondaryPhase: lerpPhase2Pi(s.waveSecondaryPhase, e.waveSecondaryPhase, t),
      d: morphedD,
      morphWeights: morphWeights,
      materials: t < 0.5 ? (s.materials ?? e.materials) : (e.materials ?? s.materials),
      visible: e.visible
    )
  }

  public static func blendPoses(
    _ scene: BBAScene3D,
    from fromPose: BBAScene3DEvaluatedPose,
    to toPose: BBAScene3DEvaluatedPose,
    weight: Double
  ) -> BBAScene3DEvaluatedPose {
    let t = weight.isFinite ? weight : 1.0
    func lerp(_ a: Double, _ b: Double, _ u: Double) -> Double { a + (b - a) * u }
    func lerpPhase2Pi(_ a: Double, _ b: Double, _ u: Double) -> Double {
      let tau = Double.pi * 2.0
      let diff = ((b - a).truncatingRemainder(dividingBy: tau) + Double.pi * 3.0).truncatingRemainder(dividingBy: tau) - Double.pi
      return a + diff * u
    }
    var nodes: [String: BBAScene3DNodeTransform] = [:]
    for (name, node) in scene.nodeMap {
      let s = fromPose.nodes[name] ?? node.base
      let e = toPose.nodes[name] ?? node.base
      nodes[name] = interpolateTransform(s, e, t)
    }
    let pose = BBAScene3DEvaluatedPose(
      nodes: nodes,
      cameraPosition: (
        lerp(fromPose.cameraPosition.x, toPose.cameraPosition.x, t),
        lerp(fromPose.cameraPosition.y, toPose.cameraPosition.y, t),
        lerp(fromPose.cameraPosition.z, toPose.cameraPosition.z, t)
      ),
      cameraLookAt: (
        lerp(fromPose.cameraLookAt.x, toPose.cameraLookAt.x, t),
        lerp(fromPose.cameraLookAt.y, toPose.cameraLookAt.y, t),
        lerp(fromPose.cameraLookAt.z, toPose.cameraLookAt.z, t)
      ),
      cameraFov: lerp(fromPose.cameraFov, toPose.cameraFov, t),
      peel: toPose.peel ?? fromPose.peel,
      materials: toPose.materials ?? fromPose.materials
    )
    return applyConstraints(scene, pose: pose)
  }

  public static func findTransition(
    _ scene: BBAScene3D,
    from: String,
    to: String
  ) -> BBARawScene3DTransition? {
    scene.transitions.first { ($0.from == from || $0.from == "*") && ($0.to == to || $0.to == "*") }
  }

  public static func evaluateTransition(
    _ scene: BBAScene3D,
    startPose: BBAScene3DEvaluatedPose,
    toState: String,
    timeline: BBATimeline,
    frame: Double,
    targetName: String = "transition"
  ) -> BBAScene3DEvaluatedPose {
    let sampled = timeline.sample(atFrame: frame)
    return evaluateTransitionFrame(scene, startPose: startPose, toState: toState, frame: sampled, targetName: targetName)
  }

  public static func evaluateTransitionToPose(
    _ scene: BBAScene3D,
    startPose: BBAScene3DEvaluatedPose,
    endPose: BBAScene3DEvaluatedPose,
    frame: BBAFrame,
    targetName: String = "transition"
  ) -> BBAScene3DEvaluatedPose {
    let poseT = frame[targetName]?["x-pose"]?.scalar ?? 1.0
    var nodes: [String: BBAScene3DNodeTransform] = [:]
    func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }

    for (name, node) in scene.nodeMap {
      let s = startPose.nodes[name] ?? node.base
      let e = endPose.nodes[name] ?? node.base
      let t = frame[targetName]?[node.blendTrack]?.scalar ?? poseT
      let lift = node.liftTrack.flatMap { frame[targetName]?[$0]?.scalar } ?? 0.0
      nodes[name] = interpolateTransform(s, e, t, lift: lift)
    }

    let pose = BBAScene3DEvaluatedPose(
      nodes: nodes,
      cameraPosition: (
        lerp(startPose.cameraPosition.x, endPose.cameraPosition.x, poseT),
        lerp(startPose.cameraPosition.y, endPose.cameraPosition.y, poseT),
        lerp(startPose.cameraPosition.z, endPose.cameraPosition.z, poseT)
      ),
      cameraLookAt: (
        lerp(startPose.cameraLookAt.x, endPose.cameraLookAt.x, poseT),
        lerp(startPose.cameraLookAt.y, endPose.cameraLookAt.y, poseT),
        lerp(startPose.cameraLookAt.z, endPose.cameraLookAt.z, poseT)
      ),
      cameraFov: lerp(startPose.cameraFov, endPose.cameraFov, poseT),
      peel: nil,
      materials: endPose.materials ?? startPose.materials
    )
    return applyConstraints(scene, pose: pose)
  }

  public static func evaluateTransitionFrame(
    _ scene: BBAScene3D,
    startPose: BBAScene3DEvaluatedPose,
    toState: String,
    frame: BBAFrame,
    targetName: String = "transition"
  ) -> BBAScene3DEvaluatedPose {
    let endState = scene.states[toState]
    let poseT = frame[targetName]?["x-pose"]?.scalar ?? 1.0
    var nodes: [String: BBAScene3DNodeTransform] = [:]
    func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }

    for (name, node) in scene.nodeMap {
      let s = startPose.nodes[name] ?? node.base
      let e = endState?.nodes[name] ?? node.base
      let t = frame[targetName]?[node.blendTrack]?.scalar ?? poseT
      let lift = node.liftTrack.flatMap { frame[targetName]?[$0]?.scalar } ?? 0.0
      nodes[name] = interpolateTransform(s, e, t, lift: lift)
    }

    let endCamPos = endState?.cameraPosition ?? scene.camera.position
    let endCamLook = endState?.cameraLookAt ?? scene.camera.lookAt
    let endFov = endState?.cameraFov ?? scene.camera.fov
    let pose = BBAScene3DEvaluatedPose(
      nodes: nodes,
      cameraPosition: (
        lerp(startPose.cameraPosition.x, endCamPos.x, poseT),
        lerp(startPose.cameraPosition.y, endCamPos.y, poseT),
        lerp(startPose.cameraPosition.z, endCamPos.z, poseT)
      ),
      cameraLookAt: (
        lerp(startPose.cameraLookAt.x, endCamLook.x, poseT),
        lerp(startPose.cameraLookAt.y, endCamLook.y, poseT),
        lerp(startPose.cameraLookAt.z, endCamLook.z, poseT)
      ),
      cameraFov: lerp(startPose.cameraFov, endFov, poseT),
      peel: nil,
      materials: endState?.materials ?? startPose.materials
    )
    return applyConstraints(scene, pose: pose)
  }

  public static func applyTimelineFrame(
    _ scene: BBAScene3D,
    nodes: inout [String: BBAScene3DNodeTransform],
    frame: BBAFrame
  ) {
    for (targetName, props) in frame {
      guard var node = nodes[targetName] else { continue }
      for (propName, value) in props {
        if propName == "d", let dStr = value.pathString {
          node.d = dStr
          continue
        }
        guard let v = value.scalar, v.isFinite else { continue }
        switch propName {
        case "translateX", "x-translateX": node.translateX += v
        case "translateY", "x-translateY": node.translateY += v
        case "translateZ", "x-translateZ": node.translateZ += v
        case "rotateX", "x-rotateX": node.rotateX += v
        case "rotateY", "x-rotateY": node.rotateY += v
        case "rotate", "rotateZ", "x-rotateZ": node.rotateZ += v
        case "scale", "x-scale":
          node.scaleX *= v; node.scaleY *= v; node.scaleZ *= v
        case "scaleX", "x-scaleX": node.scaleX *= v
        case "scaleY", "x-scaleY": node.scaleY *= v
        case "scaleZ", "x-scaleZ": node.scaleZ *= v
        case "peel", "x-peel": node.peel += v
        case "arch", "x-arch": node.arch += v
        case "curl", "x-curl": node.curl += v
        case "cornerCurl", "x-cornerCurl": node.cornerCurl += v
        case "wave.lobes": node.waveLobes = v
        case "wave.amplitude": node.waveAmplitude = v
        case "wave.phase": node.wavePhase = v
        case "wave.secondaryLobes": node.waveSecondaryLobes = v
        case "wave.secondaryAmplitude": node.waveSecondaryAmplitude = v
        case "wave.secondaryPhase": node.waveSecondaryPhase = v
        case "x-wavePhase": node.wavePhase += v
        case "x-waveSecondaryPhase": node.waveSecondaryPhase += v
        case "x-waveAmplitude": node.waveAmplitude += v
        case "x-waveSecondaryAmplitude": node.waveSecondaryAmplitude += v
        default:
          if propName.hasPrefix("morph.") {
            node.morphWeights[String(propName.dropFirst(6))] = v
          }
        }
      }
      nodes[targetName] = node
    }
  }

  public static func resolveActionParams(
    _ scene: BBAScene3D,
    action: BBARawScene3DAction,
    tapParams: [String: BBANumberOrString]? = nil,
    runtimeParams: [String: Double] = [:]
  ) -> [String: Double] {
    var out: [String: Double] = [:]
    if let ap = action.params {
      for (k, v) in ap { out[k] = (try? evalScalar(v, scope: scene.scope, fallback: 0)) ?? 0 }
    }
    if let tp = tapParams {
      for (k, v) in tp { out[k] = (try? evalScalar(v, scope: scene.scope, fallback: 0)) ?? 0 }
    }
    for (k, v) in runtimeParams { out[k] = v }
    return out
  }

  public static func evaluateBindings(
    _ scene: BBAScene3D,
    basePose: BBAScene3DEvaluatedPose,
    hovered: Bool = false,
    pressed: Bool = false,
    pointerX: Double = 0.5,
    pointerY: Double = 0.5,
    state: String? = nil,
    inputs: [String: Bool] = [:],
    dt: Double = 0,
    springStates: inout [Int: BBABindingSpringState],
    theme: BBATheme? = nil
  ) -> (pose: BBAScene3DEvaluatedPose, settled: Bool) {
    guard !scene.bindings.isEmpty else { return (basePose, true) }
    var nodes = basePose.nodes
    let stateName = state ?? scene.initialState
    var allInputs = inputs
    allInputs["hovered"] = hovered
    allInputs["pressed"] = pressed

    var scope = scene.scope
    scope["pointerX"] = min(1, max(0, pointerX))
    scope["pointerY"] = min(1, max(0, pointerY))
    scope["hovered"] = hovered ? 1 : 0
    scope["pressed"] = pressed ? 1 : 0
    for (k, v) in allInputs where scope[k] == nil { scope[k] = v ? 1 : 0 }

    let additiveDefaults: Set<String> = ["translateX", "translateY", "translateZ", "rotateX", "rotateY", "rotateZ"]
    let multDefaults: Set<String> = ["scaleX", "scaleY", "scaleZ"]

    var settled = true
    for (idx, b) in scene.bindings.enumerated() {
      guard var node = nodes[b.target] else { continue }
      var matched = true
      if let when = b.when {
        for (wk, expected) in when {
          if wk == "state" {
            if expected.displayText != stateName { matched = false; break }
          } else if let propVal = scene.resolvedProps[wk] {
            if propVal != expected { matched = false; break }
          } else {
            let inp = allInputs[wk] ?? false
            if expected != .bool(inp) { matched = false; break }
          }
        }
      }
      let mode: String
      if b.additive == true { mode = "add" }
      else if b.additive == false { mode = "replace" }
      else if additiveDefaults.contains(b.prop) { mode = "add" }
      else if multDefaults.contains(b.prop) { mode = "multiply" }
      else { mode = "replace" }

      let baseVal = node.readChannel(b.prop)
      let restVal = mode == "add" ? 0.0 : (mode == "multiply" ? 1.0 : baseVal)
      let rawTarget = matched ? ((try? evalScalar(b.expr, scope: scope, fallback: restVal)) ?? restVal) : restVal

      var springSpec: JSONValue? = nil
      if let ms = b.motionString {
        springSpec = .string(ms)
      } else if b.motionResponse != nil || b.motionDamping != nil {
        var entries: [(String, JSONValue)] = []
        if let r = b.motionResponse { entries.append(("response", .number(r))) }
        if let d = b.motionDamping { entries.append(("damping", .number(d))) }
        springSpec = .object(entries)
      }
      let springParams = BBAComponent.resolveBindingSpring(springSpec, theme: theme)
      var applied = rawTarget
      if let springParams {
        var st = springStates[idx] ?? BBABindingSpringState(value: restVal, velocity: 0, engaging: matched)
        if matched { st.engaging = true }
        if st.engaging {
          let step = BBAComponent.stepSpring(value: st.value, velocity: st.velocity, target: rawTarget, spring: springParams, dt: dt)
          st.value = step.value
          st.velocity = step.velocity
          if !step.settled { settled = false }
          else if !matched { st.engaging = false }
          applied = st.value
        } else {
          applied = restVal
        }
        springStates[idx] = st
      } else if !matched {
        continue
      }

      if mode == "add" {
        node.writeChannel(b.prop, value: baseVal + applied)
      } else if mode == "multiply" {
        node.writeChannel(b.prop, value: baseVal * applied)
      } else if matched || (springParams != nil && springStates[idx]?.engaging == true) {
        node.writeChannel(b.prop, value: applied)
      }
      nodes[b.target] = node
    }

    let pose = BBAScene3DEvaluatedPose(
      nodes: nodes,
      cameraPosition: basePose.cameraPosition,
      cameraLookAt: basePose.cameraLookAt,
      cameraFov: basePose.cameraFov,
      peel: basePose.peel,
      materials: basePose.materials
    )
    return (applyConstraints(scene, pose: pose), settled)
  }

  public static func evaluateActionFrame(
    _ scene: BBAScene3D,
    basePose: BBAScene3DEvaluatedPose,
    action: BBARawScene3DAction,
    frame: BBAFrame
  ) -> BBAScene3DEvaluatedPose {
    var nodes = basePose.nodes
    applyTimelineFrame(scene, nodes: &nodes, frame: frame)
    if let rockName = action.rockNode, var rock = nodes[rockName] {
      if let rxProp = action.rockXProp {
        rock.rotateX += frame[action.target]?[rxProp]?.scalar ?? 0.0
      }
      if let ryProp = action.rockYProp {
        rock.rotateY += frame[action.target]?[ryProp]?.scalar ?? 0.0
      }
      nodes[rockName] = rock
    }
    var peelState: BBAScene3DPeelState? = nil
    if let sheetName = action.sheetNode {
      let progress = frame[action.target]?[action.progressProp]?.scalar ?? (action.forward ? 1.0 : 0.0)
      if var sheet = nodes[sheetName] {
        sheet.visible = true
        sheet.peel = progress
        sheet.peelForward = action.forward
        nodes[sheetName] = sheet
      }
      peelState = BBAScene3DPeelState(
        sheetNode: sheetName,
        active: true,
        progress: progress,
        forward: action.forward
      )
    }
    let pose = BBAScene3DEvaluatedPose(
      nodes: nodes,
      cameraPosition: basePose.cameraPosition,
      cameraLookAt: basePose.cameraLookAt,
      cameraFov: basePose.cameraFov,
      peel: peelState,
      materials: basePose.materials
    )
    return applyConstraints(scene, pose: pose)
  }

  public static func evaluateIdleFrame(
    _ scene: BBAScene3D,
    basePose: BBAScene3DEvaluatedPose,
    frame: BBAFrame
  ) -> BBAScene3DEvaluatedPose {
    var nodes = basePose.nodes
    applyTimelineFrame(scene, nodes: &nodes, frame: frame)
    let pose = BBAScene3DEvaluatedPose(
      nodes: nodes,
      cameraPosition: basePose.cameraPosition,
      cameraLookAt: basePose.cameraLookAt,
      cameraFov: basePose.cameraFov,
      peel: basePose.peel,
      materials: basePose.materials
    )
    return applyConstraints(scene, pose: pose)
  }

  /// Applies one animation layer's sampled timeline `frame` to the masked nodes of `pose` (spec/scene3d.md §6.7).
  /// `override` blends each masked node from its value in `pose` toward its value in `restPose` with the layer's tracks
  /// applied, by `weight`. `additive` applies the layer's tracks on top of `pose`, scaled by `weight` (deltas scale,
  /// multipliers blend from 1, absolute channels blend toward the track value). Nodes outside the mask are untouched.
  public static func applyLayer(
    _ scene: BBAScene3D,
    restPose: BBAScene3DEvaluatedPose,
    pose: BBAScene3DEvaluatedPose,
    layer: BBAScene3DLayer,
    frame: BBAFrame,
    weight: Double? = nil
  ) -> BBAScene3DEvaluatedPose {
    let w = max(0, min(1, weight ?? layer.weight))
    if w <= 0 { return pose }
    var nodes = pose.nodes
    let waveAbsolute: Set<String> = [
      "wave.lobes", "wave.amplitude", "wave.phase", "wave.secondaryLobes", "wave.secondaryAmplitude", "wave.secondaryPhase",
    ]
    let scaleProps: Set<String> = ["scale", "scaleX", "scaleY", "scaleZ", "x-scale", "x-scaleX", "x-scaleY", "x-scaleZ"]
    for name in layer.mask {
      guard let node = scene.nodeMap[name] else { continue }
      let current = pose.nodes[name] ?? node.base
      if layer.mode == "override" {
        var layered: [String: BBAScene3DNodeTransform] = [name: restPose.nodes[name] ?? node.base]
        if let props = frame[name] { applyTimelineFrame(scene, nodes: &layered, frame: [name: props]) }
        var blended = interpolateTransform(current, layered[name]!, w)
        blended.visible = current.visible
        blended.peelForward = current.peelForward
        nodes[name] = blended
      } else {
        var scaled: [String: BBAValue] = [:]
        for (prop, value) in frame[name] ?? [:] {
          guard let v = value.scalar else { continue }
          if scaleProps.contains(prop) {
            scaled[prop] = .scalar(1 + (v - 1) * w)
          } else if prop.hasPrefix("morph.") {
            scaled[prop] = .scalar((current.morphWeights[String(prop.dropFirst(6))] ?? 0) * (1 - w) + v * w)
          } else if waveAbsolute.contains(prop) {
            scaled[prop] = .scalar(current.readChannel(prop) * (1 - w) + v * w)
          } else {
            scaled[prop] = .scalar(v * w)
          }
        }
        var layered: [String: BBAScene3DNodeTransform] = [name: current]
        applyTimelineFrame(scene, nodes: &layered, frame: [name: scaled])
        nodes[name] = layered[name]!
      }
    }
    var out = pose
    out.nodes = nodes
    return applyConstraints(scene, pose: out)
  }

  /// Whether a layer plays in `state` (`whenState` unset means every state).
  public static func layerActive(_ layer: BBAScene3DLayer, state: String) -> Bool {
    layer.whenState == nil || layer.whenState!.contains(state)
  }

  public static func applyConstraints(
    _ scene: BBAScene3D,
    pose input: BBAScene3DEvaluatedPose
  ) -> BBAScene3DEvaluatedPose {
    var pose = input
    for c in scene.constraints {
      switch c {
      case .clamp(let node, let prop, let minVal, let maxVal):
        guard var t = pose.nodes[node] else { continue }
        var v = t[prop]
        if let minVal { v = max(minVal, v) }
        if let maxVal { v = min(maxVal, v) }
        t[prop] = v
        pose.nodes[node] = t
      case .followMin(let node, let prop, let src, let srcProp, let offset, let maxVal):
        guard var t = pose.nodes[node], let s = pose.nodes[src] else { continue }
        var v = max(s[srcProp] + offset, t[prop])
        if let maxVal { v = min(maxVal, v) }
        t[prop] = v
        pose.nodes[node] = t
      case .visibility(let node, let src, let srcProp, let gt, let lt):
        guard var t = pose.nodes[node], let s = pose.nodes[src] else { continue }
        let mag = abs(s[srcProp])
        if let gt { t.visible = mag >= gt }
        else if let lt { t.visible = mag <= lt }
        pose.nodes[node] = t
      case .drive(let node, let prop, let src, let srcProp, let inMax, let from, let to):
        guard var t = pose.nodes[node], let s = pose.nodes[src], inMax != 0 else { continue }
        let ratio = min(1.0, max(0.0, abs(s[srcProp]) / inMax))
        t[prop] = from + (to - from) * ratio
        pose.nodes[node] = t
      case .driveCamera(let src, let srcProp, let inMax, let fromPos, let toPos):
        guard let s = pose.nodes[src], inMax != 0 else { continue }
        let ratio = min(1.0, max(0.0, abs(s[srcProp]) / inMax))
        pose.cameraPosition = (
          fromPos.x + (toPos.x - fromPos.x) * ratio,
          fromPos.y + (toPos.y - fromPos.y) * ratio,
          fromPos.z + (toPos.z - fromPos.z) * ratio
        )
      }
    }
    return pose
  }

  private static func matchesPointerRule(
    whenState: [String]?,
    node: String?,
    minX: Double?, maxX: Double?,
    minY: Double?, maxY: Double?,
    currentState: String,
    normalizedX: Double,
    normalizedY: Double,
    hitChain: [String]
  ) -> Bool {
    if let states = whenState, !states.contains(currentState) { return false }
    if let node, !hitChain.contains(node) { return false }
    if let minX, normalizedX < minX { return false }
    if let maxX, (maxX >= 1.0 ? normalizedX > maxX : normalizedX >= maxX) { return false }
    if let minY, normalizedY < minY { return false }
    if let maxY, (maxY >= 1.0 ? normalizedY > maxY : normalizedY >= maxY) { return false }
    return true
  }

  public static func matchTap(
    _ scene: BBAScene3D,
    currentState: String,
    normalizedX: Double,
    normalizedY: Double = 0.5,
    hitChain: [String] = []
  ) -> BBARawScene3DTapRule? {
    for rule in scene.tapRules {
      if matchesPointerRule(
        whenState: rule.whenState, node: rule.node,
        minX: rule.minX, maxX: rule.maxX, minY: rule.minY, maxY: rule.maxY,
        currentState: currentState, normalizedX: normalizedX, normalizedY: normalizedY, hitChain: hitChain
      ) {
        return rule
      }
    }
    for nName in hitChain {
      if let node = scene.nodeMap[nName], let tapName = node.tap {
        if scene.actions[tapName] != nil {
          return BBARawScene3DTapRule(whenState: nil, node: nName, minX: nil, maxX: nil, minY: nil, maxY: nil, pressedState: nil, transitionTo: nil, action: tapName, params: nil, emit: tapName)
        }
        if scene.states[tapName] != nil {
          return BBARawScene3DTapRule(whenState: nil, node: nName, minX: nil, maxX: nil, minY: nil, maxY: nil, pressedState: nil, transitionTo: tapName, action: nil, params: nil, emit: tapName)
        }
        return BBARawScene3DTapRule(whenState: nil, node: nName, minX: nil, maxX: nil, minY: nil, maxY: nil, pressedState: nil, transitionTo: nil, action: nil, params: nil, emit: tapName)
      }
    }
    return nil
  }

  public static func matchPress(
    _ scene: BBAScene3D,
    currentState: String,
    normalizedX: Double,
    normalizedY: Double = 0.5,
    hitChain: [String] = []
  ) -> String? {
    for rule in scene.pressRules {
      if matchesPointerRule(
        whenState: rule.whenState, node: rule.node,
        minX: rule.minX, maxX: rule.maxX, minY: rule.minY, maxY: rule.maxY,
        currentState: currentState, normalizedX: normalizedX, normalizedY: normalizedY, hitChain: hitChain
      ) {
        return rule.state
      }
    }
    for rule in scene.tapRules {
      if let ps = rule.pressedState, matchesPointerRule(
        whenState: rule.whenState, node: rule.node,
        minX: rule.minX, maxX: rule.maxX, minY: rule.minY, maxY: rule.maxY,
        currentState: currentState, normalizedX: normalizedX, normalizedY: normalizedY, hitChain: hitChain
      ) {
        return ps
      }
    }
    for nName in hitChain {
      if let ps = scene.nodeMap[nName]?.pressedState { return ps }
    }
    return nil
  }

  // MARK: - Peeling Sheet Reference Mesh Math (spec/scene3d.md §5.2)

  public static func peelAngle(
    u: Double,
    v: Double,
    progress: Double,
    isForward: Bool,
    maxAngle: Double = 140.0 * .pi / 180.0,
    curlBoost: Double = 0.58
  ) -> Double {
    let delay = (1.0 - u) * 0.34 + v * 0.14
    let span = 0.52
    if isForward {
      let raw = min(max((progress - delay) / span, 0.0), 1.0)
      let s = raw * raw * (3.0 - 2.0 * raw)
      let curl = curlBoost * sin(s * .pi) * u
      return maxAngle * s + curl
    } else {
      let rev = 1.0 - progress
      let raw = min(max((rev - delay) / span, 0.0), 1.0)
      let sRev = raw * raw * (3.0 - 2.0 * raw)
      let s = 1.0 - sRev
      let curl = curlBoost * sin(sRev * .pi) * u
      return max(0.0, maxAngle * s - curl)
    }
  }

  public static func evaluatePeelingSheetMesh(
    width: Double,
    height: Double,
    outerRadius: Double,
    cols: Int = 22,
    rows: Int = 14,
    maxAngle: Double = 140.0 * .pi / 180.0,
    curlBoost: Double = 0.58,
    progress: Double,
    isForward: Bool,
    arch: Double = 0,
    curl: Double = 0,
    cornerCurl: Double = 0
  ) -> BBAPeelingSheetMeshData {
    let r = min(outerRadius, min(width, height) * 0.45)
    let halfH = height * 0.5
    let stride = cols + 1
    let countPerSide = stride * (rows + 1)
    let t = min(max(progress, 0.0), 1.0)

    var baseX = [Double](repeating: 0, count: countPerSide)
    var baseY = [Double](repeating: 0, count: countPerSide)
    var uvs = [Double](repeating: 0, count: countPerSide * 4)

    for j in 0...rows {
      let vNorm = Double(j) / Double(rows)
      let rawY = (vNorm - 0.5) * height
      for i in 0...cols {
        let uNorm = Double(i) / Double(cols)
        var x = uNorm * width
        var y = rawY
        if x > width - r && abs(y) > halfH - r {
          let cx = width - r
          let cy = y >= 0 ? (halfH - r) : -(halfH - r)
          let dx = x - cx
          let dy = y - cy
          let dist = hypot(dx, dy)
          if dist > r && dist > 0.0001 {
            let s = r / dist
            x = cx + dx * s
            y = cy + dy * s
          }
        }
        let idx = j * stride + i
        baseX[idx] = x
        baseY[idx] = y
        let uFront = x / width
        let vTex = 1.0 - (y / height + 0.5)
        uvs[idx * 2] = uFront
        uvs[idx * 2 + 1] = vTex
        let backIdx = countPerSide + idx
        uvs[backIdx * 2] = 1.0 - uFront
        uvs[backIdx * 2 + 1] = vTex
      }
    }

    var midX = [Double](repeating: 0, count: countPerSide)
    var midY = [Double](repeating: 0, count: countPerSide)
    var midZ = [Double](repeating: 0, count: countPerSide)

    for j in 0...rows {
      let v = Double(j) / Double(rows)
      let cornerWeight = (1.0 - v) * (1.0 - v)
      var px = 0.0
      var pz = 0.0
      for i in 0...cols {
        let idx = j * stride + i
        if i > 0 {
          let prev = idx - 1
          let ds = max(baseX[idx] - baseX[prev], 0.0)
          let uMid = ((baseX[prev] + baseX[idx]) * 0.5) / width
          var theta = peelAngle(u: uMid, v: v, progress: t, isForward: isForward, maxAngle: maxAngle, curlBoost: curlBoost)
          if curl != 0 { theta += curl * uMid * uMid }
          if cornerCurl != 0 { theta += cornerCurl * uMid * uMid * cornerWeight }
          px += ds * cos(theta)
          pz += ds * sin(theta)
        }
        let uCur = width > 0 ? min(max(baseX[idx] / width, 0.0), 1.0) : 0.0
        let archZ = arch != 0 ? arch * sin(.pi * pow(uCur, 0.78)) : 0.0
        midX[idx] = px
        midY[idx] = baseY[idx]
        midZ[idx] = pz + archZ
      }
    }

    var positions = [Double](repeating: 0, count: countPerSide * 6)
    var normals = [Double](repeating: 0, count: countPerSide * 6)

    for j in 0...rows {
      let jPrev = max(j - 1, 0)
      let jNext = min(j + 1, rows)
      for i in 0...cols {
        let iPrev = max(i - 1, 0)
        let iNext = min(i + 1, cols)
        let idx = j * stride + i
        let uA = j * stride + iPrev
        let uB = j * stride + iNext
        let vA = jPrev * stride + i
        let vB = jNext * stride + i

        let tux = midX[uB] - midX[uA]
        let tuy = midY[uB] - midY[uA]
        let tuz = midZ[uB] - midZ[uA]
        let tvx = midX[vB] - midX[vA]
        let tvy = midY[vB] - midY[vA]
        let tvz = midZ[vB] - midZ[vA]

        let rx = tuy * tvz - tuz * tvy
        let ry = tuz * tvx - tux * tvz
        let rz = tux * tvy - tuy * tvx
        let len = sqrt(rx * rx + ry * ry + rz * rz)
        let nx = len > 0.00001 ? rx / len : 0.0
        let ny = len > 0.00001 ? ry / len : 0.0
        let nz = len > 0.00001 ? rz / len : 1.0

        let halfThick = i == 0 ? 0.0004 : 0.0016
        let px = midX[idx]
        let py = midY[idx]
        let pz = midZ[idx]

        let f3 = idx * 3
        positions[f3] = px + nx * halfThick
        positions[f3 + 1] = py + ny * halfThick
        positions[f3 + 2] = pz + nz * halfThick
        normals[f3] = nx
        normals[f3 + 1] = ny
        normals[f3 + 2] = nz

        let b3 = (countPerSide + idx) * 3
        positions[b3] = px - nx * halfThick
        positions[b3 + 1] = py - ny * halfThick
        positions[b3 + 2] = pz - nz * halfThick
        normals[b3] = -nx
        normals[b3 + 1] = -ny
        normals[b3 + 2] = -nz
      }
    }

    var frontIndices: [UInt32] = []
    var backIndices: [UInt32] = []
    frontIndices.reserveCapacity(cols * rows * 6)
    backIndices.reserveCapacity(cols * rows * 6)
    let backOffset = UInt32(countPerSide)
    for j in 0..<rows {
      for i in 0..<cols {
        let a = UInt32(j * stride + i)
        let b = a + 1
        let c = UInt32((j + 1) * stride + i)
        let d = c + 1
        frontIndices.append(contentsOf: [a, b, c, b, d, c])
        backIndices.append(contentsOf: [
          backOffset + a, backOffset + c, backOffset + b,
          backOffset + b, backOffset + c, backOffset + d,
        ])
      }
    }

    return BBAPeelingSheetMeshData(
      cols: cols,
      rows: rows,
      positions: positions,
      normals: normals,
      uvs: uvs,
      frontIndices: frontIndices,
      backIndices: backIndices
    )
  }

  // MARK: - Helpers

  private static func evalScalar(_ raw: BBANumberOrString?, scope: [String: Double], fallback: Double) throws -> Double {
    guard let raw else { return fallback }
    switch raw {
    case .number(let v): return v
    case .string(let s):
      let node = try BBAExpression.parse(s)
      return try BBAExpression.evaluate(node, scope: scope)
    }
  }

  private static func evalVec3(_ raw: BBARawVec3?, scope: [String: Double], fallback: BBAVec3) throws -> BBAVec3 {
    guard let raw else { return fallback }
    return (
      try evalScalar(raw.x, scope: scope, fallback: fallback.x),
      try evalScalar(raw.y, scope: scope, fallback: fallback.y),
      try evalScalar(raw.z, scope: scope, fallback: fallback.z)
    )
  }

  private static func applyColorModifiers(_ base: BBARGBA, modifiers: [Substring]) -> BBARGBA {
    var brightness = 0.0
    var saturation = 0.0
    var alpha = 1.0
    for word in modifiers {
      if word.hasPrefix("brightness("), word.hasSuffix(")"), let v = Double(word.dropFirst(11).dropLast()) {
        brightness += v
      } else if word.hasPrefix("saturation("), word.hasSuffix(")"), let v = Double(word.dropFirst(11).dropLast()) {
        saturation += v
      } else if word.hasPrefix("alpha("), word.hasSuffix(")"), let v = Double(word.dropFirst(6).dropLast()) {
        alpha *= v
      }
    }
    let outA = min(1.0, max(0.0, base.alpha * alpha))
    if brightness == 0 && saturation == 0 {
      return (base.red, base.green, base.blue, outA)
    }
    let (h, s, v) = BBAColorRef.hsb(base.red, base.green, base.blue)
    let (r, g, b) = BBAColorRef.rgb(h, min(1.0, max(0.0, s + saturation)), min(1.0, max(0.0, v + brightness)))
    return (r, g, b, outA)
  }

  public static func resolveSceneColor(
    _ raw: String?,
    resolveColor: BBAColorResolver?,
    colorSlots: [String: BBARGBA]
  ) -> (rgba: BBARGBA, slot: String?) {
    guard let raw else { return ((1, 1, 1, 1), nil) }
    let tokens = raw.split(whereSeparator: { $0.isWhitespace })
    guard let head = tokens.first else { return ((1, 1, 1, 1), nil) }
    let mods = Array(tokens.dropFirst())
    if head.hasPrefix("slot:") {
      let slot = String(head.dropFirst(5))
      let base = colorSlots[slot] ?? (0.11, 0.10, 0.09, 1.0)
      return (mods.isEmpty ? base : applyColorModifiers(base, modifiers: mods), slot)
    }
    if head.hasPrefix("token:"), let resolveColor {
      if let ref = BBAColorRef.parsed(raw) {
        let parts = ref.resolve(resolveColor)
        return ((parts[0], parts[1], parts[2], parts[3]), nil)
      }
    }
    if head.hasPrefix("#") {
      let base = parseHexRGBA(String(head))
      return (mods.isEmpty ? base : applyColorModifiers(base, modifiers: mods), nil)
    }
    return ((1, 1, 1, 1), nil)
  }

  public static func parseHexRGBA(_ hex: String) -> BBARGBA {
    let cleaned = hex.trimmingCharacters(in: CharacterSet(charactersIn: "# "))
    var value: UInt64 = 0
    Scanner(string: cleaned).scanHexInt64(&value)
    if cleaned.count == 8 {
      let r = Double((value >> 24) & 0xFF) / 255.0
      let g = Double((value >> 16) & 0xFF) / 255.0
      let b = Double((value >> 8) & 0xFF) / 255.0
      let a = Double(value & 0xFF) / 255.0
      return (r, g, b, a)
    }
    let r = Double((value >> 16) & 0xFF) / 255.0
    let g = Double((value >> 8) & 0xFF) / 255.0
    let b = Double(value & 0xFF) / 255.0
    return (r, g, b, 1.0)
  }

  // MARK: - Expressive Indexed Mesh Evaluators (torus, lathe, extrude, custom mesh)

  public struct IndexedMesh: Sendable {
    public let positions: [Double]
    public let normals: [Double]
    public let uvs: [Double]
    public let indices: [Int32]
    public let materialSlot: Int
  }

  private static func expandFlatTriangles(_ mesh: IndexedMesh) -> IndexedMesh {
    var pos: [Double] = []
    var norm: [Double] = []
    var uv: [Double] = []
    var idx: [Int32] = []
    var k = 0
    while k + 2 < mesh.indices.count {
      let i0 = Int(mesh.indices[k])
      let i1 = Int(mesh.indices[k + 1])
      let i2 = Int(mesh.indices[k + 2])
      let ax = mesh.positions[i0 * 3], ay = mesh.positions[i0 * 3 + 1], az = mesh.positions[i0 * 3 + 2]
      let bx = mesh.positions[i1 * 3], by = mesh.positions[i1 * 3 + 1], bz = mesh.positions[i1 * 3 + 2]
      let cx = mesh.positions[i2 * 3], cy = mesh.positions[i2 * 3 + 1], cz = mesh.positions[i2 * 3 + 2]
      let e1x = bx - ax, e1y = by - ay, e1z = bz - az
      let e2x = cx - ax, e2y = cy - ay, e2z = cz - az
      var nx = e1y * e2z - e1z * e2y
      var ny = e1z * e2x - e1x * e2z
      var nz = e1x * e2y - e1y * e2x
      let len = sqrt(nx * nx + ny * ny + nz * nz)
      if len >= 1e-9 {
        nx /= len; ny /= len; nz /= len
        let base = Int32(pos.count / 3)
        pos.append(contentsOf: [ax, ay, az, bx, by, bz, cx, cy, cz])
        norm.append(contentsOf: [nx, ny, nz, nx, ny, nz, nx, ny, nz])
        uv.append(contentsOf: [
          mesh.uvs[i0 * 2], mesh.uvs[i0 * 2 + 1],
          mesh.uvs[i1 * 2], mesh.uvs[i1 * 2 + 1],
          mesh.uvs[i2 * 2], mesh.uvs[i2 * 2 + 1],
        ])
        idx.append(contentsOf: [base, base + 1, base + 2])
      }
      k += 3
    }
    return IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: mesh.materialSlot)
  }

  public static func evaluateLatheMesh(
    profile rawProfile: [BBAVec2],
    segments: Int = 64,
    flatShading: Bool = false
  ) -> IndexedMesh {
    var pos: [Double] = []
    var norm: [Double] = []
    var uv: [Double] = []
    var idx: [Int32] = []
    guard rawProfile.count >= 2 else {
      return IndexedMesh(positions: [], normals: [], uvs: [], indices: [], materialSlot: 0)
    }
    let segs = max(3, segments)
    var signedFlux = 0.0
    for j in 0..<(rawProfile.count - 1) {
      let p0 = rawProfile[j], p1 = rawProfile[j + 1]
      signedFlux += (max(0, p0.x) + max(0, p1.x)) * (p1.y - p0.y)
    }
    let ordered = signedFlux < 0 ? Array(rawProfile.reversed()) : rawProfile
    let profile: [BBAVec2] = ordered.map { (max(0, $0.x), $0.y) }
    let m = profile.count
    var arcV: [Double] = [0]
    var totalLen = 0.0
    var segNormals: [BBAVec2] = []
    for j in 0..<(m - 1) {
      let dr = profile[j + 1].x - profile[j].x
      let dy = profile[j + 1].y - profile[j].y
      let len = hypot(dr, dy)
      totalLen += len
      arcV.append(totalLen)
      segNormals.append(len > 1e-8 ? (dy / len, -dr / len) : (1, 0))
    }
    let invLen = totalLen > 1e-8 ? 1.0 / totalLen : 1.0

    if flatShading {
      for j in 0..<(m - 1) {
        let r0 = profile[j].x, y0 = profile[j].y
        let r1 = profile[j + 1].x, y1 = profile[j + 1].y
        if hypot(r1 - r0, y1 - y0) < 1e-8 { continue }
        let v0 = arcV[j] * invLen, v1 = arcV[j + 1] * invLen
        for i in 0..<segs {
          let u0 = Double(i) / Double(segs), u1 = Double(i + 1) / Double(segs)
          let a0 = u0 * .pi * 2.0, a1 = u1 * .pi * 2.0
          let p00: BBAVec3 = (r0 * cos(a0), y0, r0 * sin(a0))
          let p10: BBAVec3 = (r0 * cos(a1), y0, r0 * sin(a1))
          let p01: BBAVec3 = (r1 * cos(a0), y1, r1 * sin(a0))
          let p11: BBAVec3 = (r1 * cos(a1), y1, r1 * sin(a1))
          func pushTri(_ a: BBAVec3, _ b: BBAVec3, _ c: BBAVec3, _ ua: Double, _ va: Double, _ ub: Double, _ vb: Double, _ uc: Double, _ vc: Double) {
            let e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z
            let e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z
            var nx = e1y * e2z - e1z * e2y
            var ny = e1z * e2x - e1x * e2z
            var nz = e1x * e2y - e1y * e2x
            let l = sqrt(nx * nx + ny * ny + nz * nz)
            if l < 1e-9 { return }
            nx /= l; ny /= l; nz /= l
            let base = Int32(pos.count / 3)
            pos.append(contentsOf: [a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z])
            norm.append(contentsOf: [nx, ny, nz, nx, ny, nz, nx, ny, nz])
            uv.append(contentsOf: [ua, va, ub, vb, uc, vc])
            idx.append(contentsOf: [base, base + 1, base + 2])
          }
          if r0 > 1e-6 && r1 > 1e-6 {
            pushTri(p00, p01, p10, u0, v0, u0, v1, u1, v0)
            pushTri(p10, p01, p11, u1, v0, u0, v1, u1, v1)
          } else if r0 <= 1e-6 && r1 > 1e-6 {
            pushTri(p00, p01, p11, (u0 + u1) * 0.5, v0, u0, v1, u1, v1)
          } else if r0 > 1e-6 && r1 <= 1e-6 {
            pushTri(p00, p01, p10, u0, v0, (u0 + u1) * 0.5, v1, u1, v0)
          }
        }
      }
      return IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
    }

    let creaseCos = 0.7
    for j in 0..<(m - 1) {
      let r0 = profile[j].x, y0 = profile[j].y
      let r1 = profile[j + 1].x, y1 = profile[j + 1].y
      if hypot(r1 - r0, y1 - y0) < 1e-8 { continue }
      let sn = segNormals[j]
      var n0 = sn
      if j > 0 {
        let prev = segNormals[j - 1]
        if prev.x * sn.x + prev.y * sn.y >= creaseCos {
          let sx = prev.x + sn.x, sy = prev.y + sn.y
          let l = max(hypot(sx, sy), 1e-8)
          n0 = (sx / l, sy / l)
        }
      }
      var n1 = sn
      if j + 1 < segNormals.count {
        let next = segNormals[j + 1]
        if next.x * sn.x + next.y * sn.y >= creaseCos {
          let sx = next.x + sn.x, sy = next.y + sn.y
          let l = max(hypot(sx, sy), 1e-8)
          n1 = (sx / l, sy / l)
        }
      }
      let v0 = arcV[j] * invLen, v1 = arcV[j + 1] * invLen
      let ringBase = Int32(pos.count / 3)
      for i in 0...segs {
        let u = Double(i) / Double(segs)
        let a = u * .pi * 2.0
        let ca = cos(a), sa = sin(a)
        pos.append(contentsOf: [r0 * ca, y0, r0 * sa, r1 * ca, y1, r1 * sa])
        norm.append(contentsOf: [n0.x * ca, n0.y, n0.x * sa, n1.x * ca, n1.y, n1.x * sa])
        uv.append(contentsOf: [u, v0, u, v1])
        if i < segs {
          let b = ringBase + Int32(i * 2)
          if r0 > 1e-6 { idx.append(contentsOf: [b, b + 1, b + 2]) }
          if r1 > 1e-6 { idx.append(contentsOf: [b + 2, b + 1, b + 3]) }
        }
      }
    }
    return IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
  }

  private static func triangulatePolygon2D(_ pts: [BBAVec2]) -> [Int] {
    let n = pts.count
    guard n >= 3 else { return [] }
    var active = Array(0..<n)
    var out: [Int] = []
    func cross(_ a: BBAVec2, _ b: BBAVec2, _ c: BBAVec2) -> Double {
      (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    }
    func inTri(_ p: BBAVec2, _ a: BBAVec2, _ b: BBAVec2, _ c: BBAVec2) -> Bool {
      cross(a, b, p) >= -1e-9 && cross(b, c, p) >= -1e-9 && cross(c, a, p) >= -1e-9
    }
    var guardCount = n * n
    while active.count > 3 && guardCount > 0 {
      guardCount -= 1
      var clipped = false
      let len = active.count
      for i in 0..<len {
        let iPrev = active[(i + len - 1) % len]
        let iCurr = active[i]
        let iNext = active[(i + 1) % len]
        let a = pts[iPrev], b = pts[iCurr], c = pts[iNext]
        if cross(a, b, c) <= 1e-9 { continue }
        var hasInside = false
        for idx in active where idx != iPrev && idx != iCurr && idx != iNext {
          let p = pts[idx]
          if (abs(p.x - a.x) <= 1e-9 && abs(p.y - a.y) <= 1e-9)
            || (abs(p.x - b.x) <= 1e-9 && abs(p.y - b.y) <= 1e-9)
            || (abs(p.x - c.x) <= 1e-9 && abs(p.y - c.y) <= 1e-9) {
            continue
          }
          if inTri(p, a, b, c) { hasInside = true; break }
        }
        if !hasInside {
          out.append(contentsOf: [iPrev, iCurr, iNext])
          active.remove(at: i)
          clipped = true
          break
        }
      }
      if !clipped {
        for i in 1..<(active.count - 1) { out.append(contentsOf: [active[0], active[i], active[i + 1]]) }
        return out
      }
    }
    if active.count == 3 { out.append(contentsOf: active) }
    return out
  }

  private static func signedArea2D(_ pts: [BBAVec2]) -> Double {
    var area2 = 0.0
    for i in 0..<pts.count {
      let a = pts[i], b = pts[(i + 1) % pts.count]
      area2 += a.x * b.y - b.x * a.y
    }
    return area2 * 0.5
  }

  private static func cleanPolygon2D(_ rawPoints: [BBAVec2]) -> [BBAVec2] {
    var cleaned: [BBAVec2] = []
    for pt in rawPoints {
      if let prev = cleaned.last, hypot(pt.x - prev.x, pt.y - prev.y) <= 1e-6 { continue }
      cleaned.append(pt)
    }
    if cleaned.count >= 2, let first = cleaned.first, let last = cleaned.last, hypot(first.x - last.x, first.y - last.y) <= 1e-6 {
      cleaned.removeLast()
    }
    return cleaned
  }

  private static func pointInPolygon2D(_ pt: BBAVec2, _ poly: [BBAVec2]) -> Bool {
    var inside = false
    var j = poly.count - 1
    for i in 0..<poly.count {
      let xi = poly[i].x, yi = poly[i].y
      let xj = poly[j].x, yj = poly[j].y
      let dy = (yj - yi)
      let intersects = ((yi > pt.y) != (yj > pt.y)) && (pt.x < (xj - xi) * (pt.y - yi) / (abs(dy) > 1e-12 ? dy : 1e-12) + xi)
      if intersects { inside.toggle() }
      j = i
    }
    return inside
  }

  public static func classifyExtrudeContours(_ contours: [[BBAVec2]]) -> [BBAScene3DExtrudeShape] {
    let valid = contours.map(cleanPolygon2D).filter { $0.count >= 3 && abs(signedArea2D($0)) > 1e-9 }
    guard !valid.isEmpty else { return [] }
    if valid.count == 1 { return [BBAScene3DExtrudeShape(outer: valid[0], holes: [])] }
    let areas = valid.map { abs(signedArea2D($0)) }
    var parents = [Int](repeating: -1, count: valid.count)
    var depths = [Int](repeating: 0, count: valid.count)
    for i in 0..<valid.count {
      let sample = valid[i][0]
      var depth = 0, bestParent = -1, bestArea = Double.infinity
      for j in 0..<valid.count where i != j && areas[j] > areas[i] {
        if pointInPolygon2D(sample, valid[j]) {
          depth += 1
          if areas[j] < bestArea { bestArea = areas[j]; bestParent = j }
        }
      }
      depths[i] = depth
      parents[i] = bestParent
    }
    var outers: [(idx: Int, outer: [BBAVec2], holes: [[BBAVec2]])] = []
    var outerLookup: [Int: Int] = [:]
    for i in 0..<valid.count where (depths[i] & 1) == 0 {
      outerLookup[i] = outers.count
      outers.append((i, valid[i], []))
    }
    for i in 0..<valid.count where (depths[i] & 1) == 1 {
      let target = outerLookup[parents[i]] ?? 0
      if target < outers.count { outers[target].holes.append(valid[i]) }
    }
    return outers.map { BBAScene3DExtrudeShape(outer: $0.outer, holes: $0.holes) }
  }

  private static func triangulatePolygonWithHoles(
    outerCCW: [BBAVec2],
    holesCW: [[BBAVec2]]
  ) -> (verts: [BBAVec2], tris: [Int]) {
    var verts = outerCCW
    if holesCW.isEmpty {
      return (verts, triangulatePolygon2D(verts))
    }
    struct HoleInfo { let hole: [BBAVec2]; let base: Int; let maxIdx: Int; let maxX: Double }
    var holeInfos: [HoleInfo] = []
    for hole in holesCW {
      let base = verts.count
      var maxIdx = 0
      for i in 0..<hole.count {
        verts.append(hole[i])
        if hole[i].x > hole[maxIdx].x || (hole[i].x == hole[maxIdx].x && hole[i].y < hole[maxIdx].y) {
          maxIdx = i
        }
      }
      holeInfos.append(HoleInfo(hole: hole, base: base, maxIdx: maxIdx, maxX: hole[maxIdx].x))
    }
    holeInfos.sort { $0.maxX > $1.maxX }
    var ring = Array(0..<outerCCW.count)

    func cross(_ a: BBAVec2, _ b: BBAVec2, _ c: BBAVec2) -> Double {
      (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    }
    func inTri(_ p: BBAVec2, _ a: BBAVec2, _ b: BBAVec2, _ c: BBAVec2) -> Bool {
      let c1 = cross(a, b, p), c2 = cross(b, c, p), c3 = cross(c, a, p)
      let hasNeg = c1 < -1e-9 || c2 < -1e-9 || c3 < -1e-9
      let hasPos = c1 > 1e-9 || c2 > 1e-9 || c3 > 1e-9
      return !(hasNeg && hasPos)
    }

    for info in holeInfos {
      let m = info.hole[info.maxIdx]
      let rLen = ring.count
      var bestHitX = Double.infinity, bestEdgePos = -1, exactVertexPos = -1
      for i in 0..<rLen {
        let a = verts[ring[i]], b = verts[ring[(i + 1) % rLen]]
        if (a.y <= m.y && b.y > m.y) || (b.y <= m.y && a.y > m.y) {
          let t = (m.y - a.y) / (b.y - a.y)
          let ix = a.x + t * (b.x - a.x)
          if ix >= m.x - 1e-9 && ix < bestHitX {
            bestHitX = ix; bestEdgePos = i
            exactVertexPos = abs(a.y - m.y) < 1e-9 && abs(a.x - ix) < 1e-9 ? i : -1
          }
        } else if abs(a.y - m.y) < 1e-9 && a.x >= m.x - 1e-9 && a.x < bestHitX {
          bestHitX = a.x; bestEdgePos = i; exactVertexPos = i
        }
      }
      var bridgePos = exactVertexPos
      if bridgePos < 0 && bestEdgePos >= 0 {
        let i0 = bestEdgePos, i1 = (bestEdgePos + 1) % rLen
        bridgePos = verts[ring[i0]].x >= verts[ring[i1]].x ? i0 : i1
        let hitPt: BBAVec2 = (bestHitX, m.y)
        let pPt = verts[ring[bridgePos]]
        var bestAngle = Double.infinity, bestDistSq = Double.infinity
        for i in 0..<rLen where i != bridgePos {
          let v = verts[ring[i]]
          if v.x < m.x - 1e-9 { continue }
          let prev = verts[ring[(i + rLen - 1) % rLen]]
          let next = verts[ring[(i + 1) % rLen]]
          if cross(prev, v, next) > 1e-9 { continue }
          if inTri(v, m, hitPt, pPt) {
            let dx = v.x - m.x, dy = abs(v.y - m.y)
            let ang = atan2(dy, max(dx, 1e-9))
            let d2 = dx * dx + dy * dy
            if ang < bestAngle - 1e-9 || (abs(ang - bestAngle) <= 1e-9 && d2 < bestDistSq) {
              bestAngle = ang; bestDistSq = d2; bridgePos = i
            }
          }
        }
      }
      if bridgePos < 0 {
        var bestD = Double.infinity
        for i in 0..<rLen {
          let v = verts[ring[i]]
          let d = hypot(v.x - m.x, v.y - m.y)
          if d < bestD { bestD = d; bridgePos = i }
        }
      }
      let hLen = info.hole.count
      var insert: [Int] = []
      for k in 0...hLen { insert.append(info.base + ((info.maxIdx + k) % hLen)) }
      insert.append(ring[bridgePos])
      ring.insert(contentsOf: insert, at: bridgePos + 1)
    }
    let mergedPts = ring.map { verts[$0] }
    let localTris = triangulatePolygon2D(mergedPts)
    return (verts, localTris.map { ring[$0] })
  }

  private static func computeMiterVectors(_ poly: [BBAVec2]) -> [BBAVec2] {
    let n = poly.count
    var miter: [BBAVec2] = []
    for i in 0..<n {
      let prev = poly[(i + n - 1) % n], curr = poly[i], next = poly[(i + 1) % n]
      let e0x = curr.x - prev.x, e0y = curr.y - prev.y, l0 = max(hypot(e0x, e0y), 1e-8)
      let e1x = next.x - curr.x, e1y = next.y - curr.y, l1 = max(hypot(e1x, e1y), 1e-8)
      let n0x = -e0y / l0, n0y = e0x / l0
      let n1x = -e1y / l1, n1y = e1x / l1
      var mx = n0x + n1x, my = n0y + n1y
      let ml = hypot(mx, my)
      if ml < 1e-5 { miter.append((n0x, n0y)) }
      else {
        mx /= ml; my /= ml
        let scale = min(1.6, 1.0 / max(0.55, mx * n0x + my * n0y))
        miter.append((mx * scale, my * scale))
      }
    }
    return miter
  }

  private static func pointToSegmentDistSq2D(_ p: BBAVec2, _ a: BBAVec2, _ b: BBAVec2) -> Double {
    let abx = b.x - a.x, aby = b.y - a.y
    let abLenSq = abx * abx + aby * aby
    if abLenSq <= 1e-14 {
      let dx = p.x - a.x, dy = p.y - a.y
      return dx * dx + dy * dy
    }
    let t = max(0.0, min(1.0, ((p.x - a.x) * abx + (p.y - a.y) * aby) / abLenSq))
    let dx = p.x - (a.x + t * abx), dy = p.y - (a.y + t * aby)
    return dx * dx + dy * dy
  }

  private static func segmentsProperlyIntersect2D(_ a: BBAVec2, _ b: BBAVec2, _ c: BBAVec2, _ d: BBAVec2) -> Bool {
    func cr(_ p: BBAVec2, _ q: BBAVec2, _ r: BBAVec2) -> Double {
      (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
    }
    let d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d)
    return ((d1 > 1e-11 && d2 < -1e-11) || (d1 < -1e-11 && d2 > 1e-11)) &&
      ((d3 > 1e-11 && d4 < -1e-11) || (d3 < -1e-11 && d4 > 1e-11))
  }

  private static func hasPolygonSelfIntersection2D(_ poly: [BBAVec2]) -> Bool {
    let n = poly.count
    guard n >= 4 else { return false }
    for i in 0..<n {
      let a = poly[i], b = poly[(i + 1) % n]
      if i + 2 < n {
        for j in (i + 2)..<n {
          if i == 0 && j == n - 1 { continue }
          if segmentsProperlyIntersect2D(a, b, poly[j], poly[(j + 1) % n]) { return true }
        }
      }
    }
    return false
  }

  private static func computeSafeBevelOffsets(_ contour: [BBAVec2], _ miter: [BBAVec2], _ bevel: Double) -> [BBAVec2] {
    let n = contour.count
    guard bevel > 1e-7, n >= 3 else { return Array(repeating: (0, 0), count: n) }
    var amounts = Array(repeating: bevel, count: n)
    for i in 0..<n {
      let p = contour[i], m = miter[i]
      let mLen = max(hypot(m.x, m.y), 1e-8)
      let mnx = m.x / mLen, mny = m.y / mLen
      var minClearSq = Double.infinity
      for j in 0..<n {
        if j == i || (j + 1) % n == i { continue }
        let a = contour[j], b = contour[(j + 1) % n]
        let edx = b.x - a.x, edy = b.y - a.y
        let el = max(hypot(edx, edy), 1e-6)
        let enx = -edy / el, eny = edx / el
        // Skip same-facing neighboring curve segments; only clamp against opposing walls
        if enx * mnx + eny * mny > -0.15 { continue }
        let dSq = pointToSegmentDistSq2D(p, a, b)
        if dSq < minClearSq { minClearSq = dSq }
      }
      if minClearSq.isFinite {
        let maxSafe = (sqrt(minClearSq) * 0.42) / mLen
        if maxSafe < amounts[i] { amounts[i] = max(0.0, maxSafe) }
      }
    }
    for _ in 0..<2 {
      let prev = amounts
      for i in 0..<n {
        let avg = (prev[(i + n - 1) % n] + 2.0 * prev[i] + prev[(i + 1) % n]) * 0.25
        amounts[i] = min(prev[i], avg)
      }
    }
    let baseOffsets: [BBAVec2] = (0..<n).map { (miter[$0].x * amounts[$0], miter[$0].y * amounts[$0]) }
    let origSign: Double = signedArea2D(contour) >= 0 ? 1.0 : -1.0
    func isValid(_ scale: Double) -> Bool {
      let pts: [BBAVec2] = (0..<n).map { (contour[$0].x + baseOffsets[$0].x * scale, contour[$0].y + baseOffsets[$0].y * scale) }
      if signedArea2D(pts) * origSign <= 1e-10 { return false }
      for i in 0..<n {
        let next = (i + 1) % n
        let ox = contour[next].x - contour[i].x, oy = contour[next].y - contour[i].y
        let nx = pts[next].x - pts[i].x, ny = pts[next].y - pts[i].y
        if ox * nx + oy * ny <= 0 { return false }
      }
      return !hasPolygonSelfIntersection2D(pts)
    }
    if isValid(1.0) { return baseOffsets }
    var lo = 0.0, hi = 1.0
    for _ in 0..<8 {
      let mid = (lo + hi) * 0.5
      if isValid(mid) { lo = mid } else { hi = mid }
    }
    return baseOffsets.map { ($0.x * lo, $0.y * lo) }
  }

  public static func evaluateExtrudeShapes(
    shapes rawShapes: [BBAScene3DExtrudeShape],
    depth: Double,
    chamferRadius: Double = 0,
    flatShading: Bool = false,
    bevelSegments: Int? = nil,
    center: Bool = false,
    flipY: Bool = false
  ) -> [IndexedMesh] {
    var prepared: [(outer: [BBAVec2], holes: [[BBAVec2]])] = []
    var minX = Double.infinity, maxX = -Double.infinity, minY = Double.infinity, maxY = -Double.infinity
    for sh in rawShapes {
      let cleaned = cleanPolygon2D(sh.outer)
      guard cleaned.count >= 3 else { continue }
      let mapped = flipY ? cleaned.map { ($0.x, -$0.y) } : cleaned
      let outerCCW = signedArea2D(mapped) < 0 ? Array(mapped.reversed()) : mapped
      var holesCW: [[BBAVec2]] = []
      for h in sh.holes {
        let ch = cleanPolygon2D(h)
        guard ch.count >= 3 else { continue }
        let mh = flipY ? ch.map { ($0.x, -$0.y) } : ch
        holesCW.append(signedArea2D(mh) > 0 ? Array(mh.reversed()) : mh)
      }
      for p in outerCCW {
        minX = min(minX, p.x); maxX = max(maxX, p.x)
        minY = min(minY, p.y); maxY = max(maxY, p.y)
      }
      prepared.append((outerCCW, holesCW))
    }
    guard !prepared.isEmpty else { return [] }
    if center {
      let cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5
      minX -= cx; maxX -= cx; minY -= cy; maxY -= cy
      prepared = prepared.map { sh in
        (sh.outer.map { ($0.x - cx, $0.y - cy) }, sh.holes.map { h in h.map { ($0.x - cx, $0.y - cy) } })
      }
    }
    let spanX = max(maxX - minX, 1e-5), spanY = max(maxY - minY, 1e-5)
    let hd = max(depth, 0.002) * 0.5
    let bevel = max(0, min(chamferRadius, min(hd * 0.92, min(spanX, spanY) * 0.25)))
    let bevelSteps = bevel > 1e-6 ? (flatShading ? 1 : max(2, min(24, bevelSegments ?? 6))) : 0

    var fPos: [Double] = [], fNorm: [Double] = [], fUv: [Double] = [], fIdx: [Int32] = []
    var bPos: [Double] = [], bNorm: [Double] = [], bUv: [Double] = [], bIdx: [Int32] = []
    var sPos: [Double] = [], sNorm: [Double] = [], sUv: [Double] = [], sIdx: [Int32] = []
    let creaseCos = cos(35.0 * .pi / 180.0)

    func insetContour(_ pts: [BBAVec2], _ offsets: [BBAVec2], _ frac: Double) -> [BBAVec2] {
      guard frac > 1e-7 else { return pts }
      return (0..<pts.count).map { (pts[$0].x + offsets[$0].x * frac, pts[$0].y + offsets[$0].y * frac) }
    }

    func appendSideWall(_ contour: [BBAVec2], _ offsets: [BBAVec2]) {
      let n = contour.count
      var rings: [(pts: [BBAVec2], z: Double, nr: Double, nz: Double)] = []
      if bevelSteps > 0 {
        for s in 0...bevelSteps {
          let a = (Double(s) / Double(bevelSteps)) * (.pi * 0.5)
          rings.append((insetContour(contour, offsets, 1 - sin(a)), (hd - bevel) + bevel * cos(a), sin(a), cos(a)))
        }
        for s in 0...bevelSteps {
          let a = (Double(s) / Double(bevelSteps)) * (.pi * 0.5)
          rings.append((insetContour(contour, offsets, 1 - cos(a)), -(hd - bevel) - bevel * sin(a), cos(a), -sin(a)))
        }
      } else {
        rings.append((contour, hd, 1, 0))
        rings.append((contour, -hd, 1, 0))
      }
      var edgeN: [BBAVec2] = []
      for i in 0..<n {
        let a = contour[i], b = contour[(i + 1) % n]
        let dx = b.x - a.x, dy = b.y - a.y, l = max(hypot(dx, dy), 1e-8)
        edgeN.append((dy / l, -dx / l))
      }
      var vNormStart: [BBAVec2] = []
      var vNormEnd: [BBAVec2] = []
      for i in 0..<n {
        let eCur = edgeN[i], ePrev = edgeN[(i + n - 1) % n], eNext = edgeN[(i + 1) % n]
        if !flatShading && (ePrev.x * eCur.x + ePrev.y * eCur.y) >= creaseCos {
          let sx = ePrev.x + eCur.x, sy = ePrev.y + eCur.y, l = max(hypot(sx, sy), 1e-8)
          vNormStart.append((sx / l, sy / l))
        } else { vNormStart.append(eCur) }
        if !flatShading && (eCur.x * eNext.x + eCur.y * eNext.y) >= creaseCos {
          let sx = eCur.x + eNext.x, sy = eCur.y + eNext.y, l = max(hypot(sx, sy), 1e-8)
          vNormEnd.append((sx / l, sy / l))
        } else { vNormEnd.append(eCur) }
      }
      for r in 0..<(rings.count - 1) {
        let r0 = rings[r], r1 = rings[r + 1]
        let v0 = Double(r) / Double(rings.count - 1), v1 = Double(r + 1) / Double(rings.count - 1)
        for i in 0..<n {
          let next = (i + 1) % n
          let a0 = r0.pts[i], b0 = r0.pts[next], a1 = r1.pts[i], b1 = r1.pts[next]
          let ns = vNormStart[i], ne = vNormEnd[i]
          let base = Int32(sPos.count / 3)
          let u0 = Double(i) / Double(n), u1 = Double(i + 1) / Double(n)
          sPos.append(contentsOf: [a0.x, a0.y, r0.z, b0.x, b0.y, r0.z, b1.x, b1.y, r1.z, a1.x, a1.y, r1.z])
          sNorm.append(contentsOf: [
            ns.x * r0.nr, ns.y * r0.nr, r0.nz,
            ne.x * r0.nr, ne.y * r0.nr, r0.nz,
            ne.x * r1.nr, ne.y * r1.nr, r1.nz,
            ns.x * r1.nr, ns.y * r1.nr, r1.nz,
          ])
          sUv.append(contentsOf: [u0, v0, u1, v0, u1, v1, u0, v1])
          sIdx.append(contentsOf: [base, base + 3, base + 2, base, base + 2, base + 1])
        }
      }
    }

    for sh in prepared {
      let outerMiter = computeMiterVectors(sh.outer)
      let holeMiters = sh.holes.map(computeMiterVectors)
      let outerOffsets = computeSafeBevelOffsets(sh.outer, outerMiter, bevel)
      let holeOffsets = zip(sh.holes, holeMiters).map { computeSafeBevelOffsets($0.0, $0.1, bevel) }
      let outerCap = bevel > 1e-7 ? insetContour(sh.outer, outerOffsets, 1.0) : sh.outer
      let holeCaps = zip(sh.holes, holeOffsets).map { bevel > 1e-7 ? insetContour($0.0, $0.1, 1.0) : $0.0 }
      let (capVerts, capTris) = triangulatePolygonWithHoles(outerCCW: outerCap, holesCW: holeCaps)
      let fBase = Int32(fPos.count / 3), bBase = Int32(bPos.count / 3)
      for pt in capVerts {
        let u = (pt.x - minX) / spanX, v = 1.0 - (pt.y - minY) / spanY
        fPos.append(contentsOf: [pt.x, pt.y, hd]); fNorm.append(contentsOf: [0, 0, 1]); fUv.append(contentsOf: [u, v])
        bPos.append(contentsOf: [pt.x, pt.y, -hd]); bNorm.append(contentsOf: [0, 0, -1]); bUv.append(contentsOf: [1 - u, v])
      }
      var k = 0
      while k + 2 < capTris.count {
        let a = Int32(capTris[k]), b = Int32(capTris[k + 1]), c = Int32(capTris[k + 2])
        fIdx.append(contentsOf: [fBase + a, fBase + b, fBase + c])
        bIdx.append(contentsOf: [bBase + a, bBase + c, bBase + b])
        k += 3
      }
      appendSideWall(sh.outer, outerOffsets)
      for (h, ho) in zip(sh.holes, holeOffsets) { appendSideWall(h, ho) }
    }

    let side = IndexedMesh(positions: sPos, normals: sNorm, uvs: sUv, indices: sIdx, materialSlot: 2)
    return [
      IndexedMesh(positions: fPos, normals: fNorm, uvs: fUv, indices: fIdx, materialSlot: 0),
      IndexedMesh(positions: bPos, normals: bNorm, uvs: bUv, indices: bIdx, materialSlot: 1),
      flatShading ? expandFlatTriangles(side) : side,
    ]
  }

  public static func evaluateExtrudeMesh(
    points rawPoints: [BBAVec2],
    depth: Double,
    chamferRadius: Double = 0,
    flatShading: Bool = false,
    holes rawHoles: [[BBAVec2]] = [],
    bevelSegments: Int? = nil,
    center: Bool = false,
    flipY: Bool = false
  ) -> [IndexedMesh] {
    evaluateExtrudeShapes(
      shapes: [BBAScene3DExtrudeShape(outer: rawPoints, holes: rawHoles)],
      depth: depth,
      chamferRadius: chamferRadius,
      flatShading: flatShading,
      bevelSegments: bevelSegments,
      center: center,
      flipY: flipY
    )
  }

  public static func evaluateCustomMesh(
    vertices: [BBAVec3],
    faces: [[Int]],
    flatShading: Bool = true
  ) -> IndexedMesh {
    guard vertices.count >= 3, !faces.isEmpty else {
      return IndexedMesh(positions: [], normals: [], uvs: [], indices: [], materialSlot: 0)
    }
    var minX = Double.infinity, maxX = -Double.infinity, minY = Double.infinity, maxY = -Double.infinity
    for v in vertices {
      minX = min(minX, v.x); maxX = max(maxX, v.x)
      minY = min(minY, v.y); maxY = max(maxY, v.y)
    }
    let spanX = max(maxX - minX, 1e-5), spanY = max(maxY - minY, 1e-5)
    var pos: [Double] = [], norm: [Double] = [], uv: [Double] = [], idx: [Int32] = []
    if flatShading {
      for face in faces where face.count >= 3 {
        guard face[0] >= 0, face[0] < vertices.count else { continue }
        let v0 = vertices[face[0]]
        for k in 1..<(face.count - 1) {
          guard face[k] >= 0, face[k] < vertices.count, face[k + 1] >= 0, face[k + 1] < vertices.count else { continue }
          let v1 = vertices[face[k]], v2 = vertices[face[k + 1]]
          let e1x = v1.x - v0.x, e1y = v1.y - v0.y, e1z = v1.z - v0.z
          let e2x = v2.x - v0.x, e2y = v2.y - v0.y, e2z = v2.z - v0.z
          var nx = e1y * e2z - e1z * e2y
          var ny = e1z * e2x - e1x * e2z
          var nz = e1x * e2y - e1y * e2x
          let l = sqrt(nx * nx + ny * ny + nz * nz)
          if l < 1e-9 { continue }
          nx /= l; ny /= l; nz /= l
          let base = Int32(pos.count / 3)
          pos.append(contentsOf: [v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z])
          norm.append(contentsOf: [nx, ny, nz, nx, ny, nz, nx, ny, nz])
          uv.append(contentsOf: [
            (v0.x - minX) / spanX, 1.0 - (v0.y - minY) / spanY,
            (v1.x - minX) / spanX, 1.0 - (v1.y - minY) / spanY,
            (v2.x - minX) / spanX, 1.0 - (v2.y - minY) / spanY,
          ])
          idx.append(contentsOf: [base, base + 1, base + 2])
        }
      }
      return IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
    }
    var acc = [Double](repeating: 0, count: vertices.count * 3)
    for face in faces where face.count >= 3 {
      let i0 = face[0]
      guard i0 >= 0, i0 < vertices.count else { continue }
      let v0 = vertices[i0]
      for k in 1..<(face.count - 1) {
        let i1 = face[k], i2 = face[k + 1]
        guard i1 >= 0, i1 < vertices.count, i2 >= 0, i2 < vertices.count else { continue }
        let v1 = vertices[i1], v2 = vertices[i2]
        let e1x = v1.x - v0.x, e1y = v1.y - v0.y, e1z = v1.z - v0.z
        let e2x = v2.x - v0.x, e2y = v2.y - v0.y, e2z = v2.z - v0.z
        let nx = e1y * e2z - e1z * e2y
        let ny = e1z * e2x - e1x * e2z
        let nz = e1x * e2y - e1y * e2x
        for vi in [i0, i1, i2] {
          acc[vi * 3] += nx; acc[vi * 3 + 1] += ny; acc[vi * 3 + 2] += nz
        }
        idx.append(contentsOf: [Int32(i0), Int32(i1), Int32(i2)])
      }
    }
    for (i, v) in vertices.enumerated() {
      pos.append(contentsOf: [v.x, v.y, v.z])
      let nx = acc[i * 3], ny = acc[i * 3 + 1], nz = acc[i * 3 + 2]
      let l = max(sqrt(nx * nx + ny * ny + nz * nz), 1e-8)
      norm.append(contentsOf: [nx / l, ny / l, nz / l])
      uv.append(contentsOf: [(v.x - minX) / spanX, 1.0 - (v.y - minY) / spanY])
    }
    return IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
  }

  /// Parse SVG path `d` commands (M/m, L/l, H/h, V/v, C/c, S/s, Q/q, T/t, A/a, Z/z) into closed 2D contours (supports multi-subpath holes).
  public static func parseSvgPathContours(_ d: String, curveSteps: Int = 12) -> [[BBAVec2]] {
    var tokens: [String] = []
    let chars = Array(d)
    var idx = 0
    while idx < chars.count {
      let c = chars[idx]
      if c.isWhitespace || c == "," { idx += 1; continue }
      if ("A"..."Z").contains(c) || ("a"..."z").contains(c) {
        tokens.append(String(c))
        idx += 1
        continue
      }
      let start = idx
      if c == "+" || c == "-" { idx += 1 }
      var seenDot = false
      while idx < chars.count {
        let ch = chars[idx]
        if ch.isNumber { idx += 1 }
        else if ch == "." && !seenDot { seenDot = true; idx += 1 }
        else { break }
      }
      if idx < chars.count && (chars[idx] == "e" || chars[idx] == "E") {
        idx += 1
        if idx < chars.count && (chars[idx] == "+" || chars[idx] == "-") { idx += 1 }
        while idx < chars.count && chars[idx].isNumber { idx += 1 }
      }
      if idx > start {
        tokens.append(String(chars[start..<idx]))
      } else {
        idx += 1
      }
    }

    var contours: [[BBAVec2]] = []
    var pts: [BBAVec2] = []
    var i = 0
    var cmd: Character = " "
    var cx = 0.0, cy = 0.0, sx = 0.0, sy = 0.0
    var lastCtrlX = 0.0, lastCtrlY = 0.0
    var prevCmd: Character = " "

    func isCommand(_ s: String) -> Bool {
      s.count == 1 && s.first!.isLetter
    }
    func nextNum() -> Double {
      guard i < tokens.count else { return 0 }
      let v = Double(tokens[i]) ?? 0
      i += 1
      return v
    }
    func pushPt(_ x: Double, _ y: Double) {
      if let prev = pts.last, hypot(prev.x - x, prev.y - y) < 1e-5 { return }
      pts.append((x, y))
    }
    func flushContour() {
      if pts.count >= 2, hypot(pts.first!.x - pts.last!.x, pts.first!.y - pts.last!.y) <= 1e-5 {
        pts.removeLast()
      }
      if pts.count >= 3 { contours.append(pts) }
      pts = []
    }

    while i < tokens.count {
      if isCommand(tokens[i]) {
        cmd = tokens[i].first!
        i += 1
      } else if cmd == "M" { cmd = "L" }
      else if cmd == "m" { cmd = "l" }
      else if cmd == " " { break }

      switch cmd {
      case "M", "m":
        if !pts.isEmpty { flushContour() }
        let rel = cmd == "m"
        let x = nextNum() + (rel ? cx : 0), y = nextNum() + (rel ? cy : 0)
        cx = x; cy = y; sx = x; sy = y
        pushPt(cx, cy)
      case "L", "l":
        let rel = cmd == "l"
        cx = nextNum() + (rel ? cx : 0); cy = nextNum() + (rel ? cy : 0)
        pushPt(cx, cy)
      case "H", "h":
        cx = nextNum() + (cmd == "h" ? cx : 0)
        pushPt(cx, cy)
      case "V", "v":
        cy = nextNum() + (cmd == "v" ? cy : 0)
        pushPt(cx, cy)
      case "C", "c":
        let rel = cmd == "c"
        let x1 = nextNum() + (rel ? cx : 0), y1 = nextNum() + (rel ? cy : 0)
        let x2 = nextNum() + (rel ? cx : 0), y2 = nextNum() + (rel ? cy : 0)
        let x = nextNum() + (rel ? cx : 0), y = nextNum() + (rel ? cy : 0)
        for s in 1...curveSteps {
          let t = Double(s) / Double(curveSteps), mt = 1 - t
          let px = mt*mt*mt*cx + 3*mt*mt*t*x1 + 3*mt*t*t*x2 + t*t*t*x
          let py = mt*mt*mt*cy + 3*mt*mt*t*y1 + 3*mt*t*t*y2 + t*t*t*y
          pushPt(px, py)
        }
        lastCtrlX = x2; lastCtrlY = y2; cx = x; cy = y
      case "S", "s":
        let rel = cmd == "s"
        let hasPrev = ["C", "c", "S", "s"].contains(prevCmd)
        let x1 = hasPrev ? 2*cx - lastCtrlX : cx
        let y1 = hasPrev ? 2*cy - lastCtrlY : cy
        let x2 = nextNum() + (rel ? cx : 0), y2 = nextNum() + (rel ? cy : 0)
        let x = nextNum() + (rel ? cx : 0), y = nextNum() + (rel ? cy : 0)
        for s in 1...curveSteps {
          let t = Double(s) / Double(curveSteps), mt = 1 - t
          let px = mt*mt*mt*cx + 3*mt*mt*t*x1 + 3*mt*t*t*x2 + t*t*t*x
          let py = mt*mt*mt*cy + 3*mt*mt*t*y1 + 3*mt*t*t*y2 + t*t*t*y
          pushPt(px, py)
        }
        lastCtrlX = x2; lastCtrlY = y2; cx = x; cy = y
      case "Q", "q":
        let rel = cmd == "q"
        let x1 = nextNum() + (rel ? cx : 0), y1 = nextNum() + (rel ? cy : 0)
        let x = nextNum() + (rel ? cx : 0), y = nextNum() + (rel ? cy : 0)
        for s in 1...curveSteps {
          let t = Double(s) / Double(curveSteps), mt = 1 - t
          pushPt(mt*mt*cx + 2*mt*t*x1 + t*t*x, mt*mt*cy + 2*mt*t*y1 + t*t*y)
        }
        lastCtrlX = x1; lastCtrlY = y1; cx = x; cy = y
      case "T", "t":
        let rel = cmd == "t"
        let hasPrev = ["Q", "q", "T", "t"].contains(prevCmd)
        let x1 = hasPrev ? 2*cx - lastCtrlX : cx
        let y1 = hasPrev ? 2*cy - lastCtrlY : cy
        let x = nextNum() + (rel ? cx : 0), y = nextNum() + (rel ? cy : 0)
        for s in 1...curveSteps {
          let t = Double(s) / Double(curveSteps), mt = 1 - t
          pushPt(mt*mt*cx + 2*mt*t*x1 + t*t*x, mt*mt*cy + 2*mt*t*y1 + t*t*y)
        }
        lastCtrlX = x1; lastCtrlY = y1; cx = x; cy = y
      case "A", "a":
        let rel = cmd == "a"
        var rx = abs(nextNum()), ry = abs(nextNum())
        let phi = nextNum() * .pi / 180.0
        let largeArc = nextNum() != 0
        let sweep = nextNum() != 0
        let x = nextNum() + (rel ? cx : 0), y = nextNum() + (rel ? cy : 0)
        if rx < 1e-6 || ry < 1e-6 {
          pushPt(x, y)
        } else {
          let cosPhi = cos(phi), sinPhi = sin(phi)
          let dx2 = (cx - x) * 0.5, dy2 = (cy - y) * 0.5
          let x1p = cosPhi * dx2 + sinPhi * dy2
          let y1p = -sinPhi * dx2 + cosPhi * dy2
          let lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
          if lambda > 1 { let s = sqrt(lambda); rx *= s; ry *= s }
          let rx2 = rx * rx, ry2 = ry * ry
          let num = max(0, rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p)
          let den = max(1e-12, rx2 * y1p * y1p + ry2 * x1p * x1p)
          let coef = (largeArc == sweep ? -1.0 : 1.0) * sqrt(num / den)
          let cxp = coef * ((rx * y1p) / ry)
          let cyp = coef * (-(ry * x1p) / rx)
          let arcCx = cosPhi * cxp - sinPhi * cyp + (cx + x) * 0.5
          let arcCy = sinPhi * cxp + cosPhi * cyp + (cy + y) * 0.5
          func vecAng(_ ux: Double, _ uy: Double, _ vx: Double, _ vy: Double) -> Double {
            let dot = ux * vx + uy * vy
            let mag = max(hypot(ux, uy) * hypot(vx, vy), 1e-8)
            let a = acos(max(-1.0, min(1.0, dot / mag)))
            return (ux * vy - uy * vx) < 0 ? -a : a
          }
          let t1 = vecAng(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
          var dt = vecAng((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
          if !sweep && dt > 0 { dt -= 2 * .pi }
          if sweep && dt < 0 { dt += 2 * .pi }
          let steps = max(curveSteps, Int(ceil((abs(dt) / (.pi * 0.5)) * Double(curveSteps))))
          for s in 1...steps {
            let ang = t1 + dt * Double(s) / Double(steps)
            let ex = rx * cos(ang), ey = ry * sin(ang)
            pushPt(cosPhi * ex - sinPhi * ey + arcCx, sinPhi * ex + cosPhi * ey + arcCy)
          }
        }
        cx = x; cy = y
      case "Z", "z":
        cx = sx; cy = sy
        flushContour()
        cmd = " "
      default:
        break
      }
      prevCmd = cmd
    }
    if !pts.isEmpty { flushContour() }
    return contours
  }

  public static func parseSvgPathToPolygon(_ d: String, curveSteps: Int = 12) -> [BBAVec2] {
    parseSvgPathContours(d, curveSteps: curveSteps).first ?? []
  }

  /// Swept 3D Catmull-Rom tube mesh with twist-free parallel-transport framing.
  /// Mirrors web `evaluateTubeMesh` exactly (frames, UVs, single-centre caps that reuse the end rings).
  public static func evaluateTubeMesh(
    path: [BBAVec3],
    radius: Double = 0.06,
    segments: Int = 48,
    tubeSegments: Int = 20,
    closed: Bool = false,
    flatShading: Bool = false
  ) -> IndexedMesh {
    guard path.count >= 2 else {
      return IndexedMesh(positions: [], normals: [], uvs: [], indices: [], materialSlot: 0)
    }
    let segs = max(4, segments)
    let tSegs = max(3, tubeSegments)
    let n = path.count

    func getPt(_ k: Int) -> BBAVec3 {
      if closed { return path[((k % n) + n) % n] }
      return path[max(0, min(n - 1, k))]
    }
    let spanCount = Double(closed ? n : n - 1)
    func sampleSpline(_ u: Double) -> BBAVec3 {
      let scaled = max(0, min(0.999999, u)) * spanCount
      let seg = Int(floor(scaled))
      let t = scaled - Double(seg)
      let p0 = getPt(seg - 1), p1 = getPt(seg), p2 = getPt(seg + 1), p3 = getPt(seg + 2)
      let t2 = t * t, t3 = t2 * t
      func cr(_ a: Double, _ b: Double, _ c: Double, _ d: Double) -> Double {
        0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
      }
      return (cr(p0.x, p1.x, p2.x, p3.x), cr(p0.y, p1.y, p2.y, p3.y), cr(p0.z, p1.z, p2.z, p3.z))
    }

    var centers: [BBAVec3] = []
    centers.reserveCapacity(segs + 1)
    for i in 0...segs {
      centers.append(closed && i == segs ? centers[0] : sampleSpline(Double(i) / Double(segs)))
    }

    func norm3(_ v: BBAVec3) -> BBAVec3 {
      var l = sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
      if l == 0 { l = 1 }
      return (v.x / l, v.y / l, v.z / l)
    }
    func cross3(_ a: BBAVec3, _ b: BBAVec3) -> BBAVec3 {
      (a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
    }
    func dot3(_ a: BBAVec3, _ b: BBAVec3) -> Double {
      a.x * b.x + a.y * b.y + a.z * b.z
    }

    var tangents: [BBAVec3] = []
    tangents.reserveCapacity(segs + 1)
    for i in 0...segs {
      let prev = centers[i == 0 ? (closed ? segs - 1 : 0) : i - 1]
      let next = centers[i == segs ? (closed ? 1 : segs) : i + 1]
      tangents.append(norm3((next.x - prev.x, next.y - prev.y, next.z - prev.z)))
    }

    let t0 = tangents[0]
    let upRef: BBAVec3 = abs(t0.y) < 0.9 ? (0, 1, 0) : (1, 0, 0)
    var nrm = norm3(cross3(upRef, t0))
    var bnm = norm3(cross3(t0, nrm))
    var framesN: [BBAVec3] = [nrm]
    var framesB: [BBAVec3] = [bnm]
    for i in 1...segs {
      let tPrev = tangents[i - 1], tCurr = tangents[i]
      let axis = cross3(tPrev, tCurr)
      let axisLen = sqrt(axis.x * axis.x + axis.y * axis.y + axis.z * axis.z)
      if axisLen > 1e-6 {
        let k: BBAVec3 = (axis.x / axisLen, axis.y / axisLen, axis.z / axisLen)
        let angle = acos(max(-1.0, min(1.0, dot3(tPrev, tCurr))))
        let c = cos(angle), s = sin(angle)
        let kv = cross3(k, nrm)
        let dk = dot3(k, nrm)
        nrm = norm3((
          nrm.x * c + kv.x * s + k.x * dk * (1 - c),
          nrm.y * c + kv.y * s + k.y * dk * (1 - c),
          nrm.z * c + kv.z * s + k.z * dk * (1 - c)
        ))
      }
      bnm = norm3(cross3(tCurr, nrm))
      nrm = norm3(cross3(bnm, tCurr))
      framesN.append(nrm)
      framesB.append(bnm)
    }

    var pos: [Double] = [], norm: [Double] = [], uv: [Double] = [], idx: [Int32] = []
    let vertCount = (segs + 1) * (tSegs + 1) + 2
    pos.reserveCapacity(vertCount * 3); norm.reserveCapacity(vertCount * 3); uv.reserveCapacity(vertCount * 2)
    for i in 0...segs {
      let c = centers[i], N = framesN[i], B = framesB[i]
      let u = Double(i) / Double(segs)
      for j in 0...tSegs {
        let v = Double(j) / Double(tSegs)
        let a = v * .pi * 2
        let ca = cos(a), sa = sin(a)
        let nx = N.x * ca + B.x * sa, ny = N.y * ca + B.y * sa, nz = N.z * ca + B.z * sa
        pos.append(contentsOf: [c.x + nx * radius, c.y + ny * radius, c.z + nz * radius])
        norm.append(contentsOf: [nx, ny, nz])
        uv.append(contentsOf: [u, v])
      }
    }

    let stride = Int32(tSegs + 1)
    for i in 0..<segs {
      for j in 0..<tSegs {
        let a = Int32(i) * stride + Int32(j)
        let b = a + stride
        let c = a + 1
        let d = b + 1
        // Counter-clockwise around the outward normal (N, B, T is right-handed): SceneKit culls clockwise faces.
        idx.append(contentsOf: [a, c, b, c, d, b])
      }
    }

    if !closed {
      func addCap(_ center: BBAVec3, _ capNorm: BBAVec3, _ ringStart: Int32, _ flip: Bool) {
        let cIdx = Int32(pos.count / 3)
        pos.append(contentsOf: [center.x, center.y, center.z])
        norm.append(contentsOf: [capNorm.x, capNorm.y, capNorm.z])
        uv.append(contentsOf: [0.5, 0.5])
        for j in 0..<tSegs {
          let a = ringStart + Int32(j)
          let b = a + 1
          if flip { idx.append(contentsOf: [cIdx, b, a]) } else { idx.append(contentsOf: [cIdx, a, b]) }
        }
      }
      addCap(centers[0], (-t0.x, -t0.y, -t0.z), 0, true)
      addCap(centers[segs], tangents[segs], Int32(segs) * stride, false)
    }

    let smooth = IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
    return flatShading ? expandFlatTriangles(smooth) : smooth
  }

  // MARK: - Procedural 3D Wave Sphere, Morph Targets, Surface Conforming & Raycasting

  public static func evaluateWaveSphereMesh(
    radiusXY: Double,
    radiusZ: Double,
    wave: BBAScene3DWave,
    segments: Int = 48,
    latSegments: Int? = nil,
    flatShading: Bool = false
  ) -> IndexedMesh {
    let lon = max(8, segments)
    let lat = max(6, latSegments ?? Int((Double(lon) * 0.67).rounded()))
    let stride = lon + 1
    let vertCount = (lat + 1) * stride
    var pos = [Double](repeating: 0, count: vertCount * 3)
    var norm = [Double](repeating: 0, count: vertCount * 3)
    var uv = [Double](repeating: 0, count: vertCount * 2)
    var idx: [Int32] = []
    idx.reserveCapacity(lat * lon * 6)

    let rxyBase = max(0.001, radiusXY)
    let rzBase = max(0.001, radiusZ)
    let k1 = wave.lobes, a1 = wave.amplitude, p1 = wave.phase
    let k2 = wave.secondaryLobes, a2 = wave.secondaryAmplitude, p2 = wave.secondaryPhase

    func evalPos(_ theta: Double, _ phi: Double) -> BBAVec3 {
      let st = sin(theta), ct = cos(theta)
      let waveOff = a1 * cos(k1 * phi + p1) + a2 * cos(k2 * phi + p2)
      let r = max(0.001, rxyBase + waveOff * st) * st
      return (r * cos(phi), r * sin(phi), rzBase * ct)
    }

    for j in 0...lat {
      let v = Double(j) / Double(lat)
      let theta = v * .pi
      for i in 0...lon {
        let u = Double(i) / Double(lon)
        let phi = u * .pi * 2.0
        let vi = j * stride + i
        let p = evalPos(theta, phi)
        pos[vi * 3] = p.x; pos[vi * 3 + 1] = p.y; pos[vi * 3 + 2] = p.z
        uv[vi * 2] = u; uv[vi * 2 + 1] = v
        if j == 0 {
          norm[vi * 3] = 0; norm[vi * 3 + 1] = 0; norm[vi * 3 + 2] = 1
        } else if j == lat {
          norm[vi * 3] = 0; norm[vi * 3 + 1] = 0; norm[vi * 3 + 2] = -1
        } else {
          let eps = 1e-4
          let pThA = evalPos(max(0, theta - eps), phi)
          let pThB = evalPos(min(.pi, theta + eps), phi)
          let pPhA = evalPos(theta, phi - eps)
          let pPhB = evalPos(theta, phi + eps)
          let tx = pThB.x - pThA.x, ty = pThB.y - pThA.y, tz = pThB.z - pThA.z
          let bx = pPhB.x - pPhA.x, by = pPhB.y - pPhA.y, bz = pPhB.z - pPhA.z
          var nx = ty * bz - tz * by
          var ny = tz * bx - tx * bz
          var nz = tx * by - ty * bx
          let len = sqrt(nx * nx + ny * ny + nz * nz)
          if len > 1e-9 { nx /= len; ny /= len; nz /= len } else { nz = 1 }
          norm[vi * 3] = nx; norm[vi * 3 + 1] = ny; norm[vi * 3 + 2] = nz
        }
      }
    }

    for j in 0..<lat {
      for i in 0..<lon {
        let a = Int32(j * stride + i)
        let b = a + 1
        let c = a + Int32(stride)
        let d = c + 1
        idx.append(contentsOf: [a, c, b, b, c, d])
      }
    }
    let smooth = IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
    return flatShading ? expandFlatTriangles(smooth) : smooth
  }

  public static func sampleWaveSphereSurface(
    radiusXY: Double,
    radiusZ: Double,
    wave: BBAScene3DWave,
    x: Double,
    y: Double
  ) -> (z: Double, normal: BBAVec3) {
    let rxyBase = max(0.001, radiusXY)
    let rzBase = max(0.001, radiusZ)
    let rho = hypot(x, y)
    let phi = rho > 1e-7 ? atan2(y, x) : 0.0
    let waveOff = wave.amplitude * cos(wave.lobes * phi + wave.phase) + wave.secondaryAmplitude * cos(wave.secondaryLobes * phi + wave.secondaryPhase)
    var s: Double
    if abs(waveOff) < 1e-6 {
      s = min(0.999, rho / rxyBase)
    } else {
      let disc = rxyBase * rxyBase + 4.0 * waveOff * rho
      s = disc >= 0 ? (-rxyBase + sqrt(disc)) / (2.0 * waveOff) : rho / max(0.001, rxyBase + waveOff)
      s = min(0.999, max(0.0, s))
    }
    let ct = sqrt(max(0.0, 1.0 - s * s))
    let z = rzBase * ct
    let rEq = max(0.001, rxyBase + waveOff * s)
    var nx = x / (rEq * rEq)
    var ny = y / (rEq * rEq)
    var nz = ct / rzBase
    let len = sqrt(nx * nx + ny * ny + nz * nz)
    if len > 1e-9 { nx /= len; ny /= len; nz /= len } else { nz = 1 }
    return (z, (nx, ny, nz))
  }

  public static func evaluateMorphedCustomMesh(
    vertices: [BBAVec3],
    faces: [[Int]],
    morphTargets: [String: [BBAVec3]],
    morphWeights: [String: Double],
    flatShading: Bool = true
  ) -> IndexedMesh {
    let active = morphWeights.compactMap { (k, w) -> ([BBAVec3], Double)? in
      guard w.isFinite, abs(w) >= 1e-6, let t = morphTargets[k], t.count == vertices.count else { return nil }
      return (t, w)
    }
    if active.isEmpty { return evaluateCustomMesh(vertices: vertices, faces: faces, flatShading: flatShading) }
    let blended: [BBAVec3] = vertices.enumerated().map { (i, v) in
      var x = v.x, y = v.y, z = v.z
      for (t, w) in active {
        x += (t[i].x - v.x) * w
        y += (t[i].y - v.y) * w
        z += (t[i].z - v.z) * w
      }
      return (x, y, z)
    }
    return evaluateCustomMesh(vertices: blended, faces: faces, flatShading: flatShading)
  }

  /// A `tube` with active blendshape `morphWeights` (spec/scene3d.md §5.4): each `path` control point moves by the
  /// weighted sum of its target deltas before the spline and its frames are built. Mirrors web `evaluateMorphedTubeMesh`.
  public static func evaluateMorphedTubeMesh(
    path: [BBAVec3],
    morphTargets: [String: [BBAVec3]],
    morphWeights: [String: Double],
    radius: Double = 0.06,
    segments: Int = 48,
    tubeSegments: Int = 20,
    closed: Bool = false,
    flatShading: Bool = false
  ) -> IndexedMesh {
    evaluateTubeMesh(
      path: morphTubePath(path, morphTargets: morphTargets, morphWeights: morphWeights),
      radius: radius, segments: segments, tubeSegments: tubeSegments, closed: closed, flatShading: flatShading
    )
  }

  /// A tube's control points with active `morphWeights` applied (the base `path` when none are active); no clamping.
  /// Mirrors web `morphScene3DTubePath`.
  public static func morphTubePath(_ path: [BBAVec3], morphTargets: [String: [BBAVec3]], morphWeights: [String: Double]) -> [BBAVec3] {
    let active = morphWeights.sorted { $0.key < $1.key }.compactMap { (k, w) -> ([BBAVec3], Double)? in
      guard w.isFinite, abs(w) >= 1e-6, let t = morphTargets[k], t.count == path.count else { return nil }
      return (t, w)
    }
    if active.isEmpty { return path }
    return path.enumerated().map { (i, v) in
      var x = v.x, y = v.y, z = v.z
      for (t, w) in active {
        x += (t[i].x - v.x) * w
        y += (t[i].y - v.y) * w
        z += (t[i].z - v.z) * w
      }
      return (x, y, z)
    }
  }

  public static func evaluateMorphedLatheMesh(
    profile: [BBAVec2],
    morphTargets: [String: [BBAVec2]],
    morphWeights: [String: Double],
    segments: Int = 64,
    flatShading: Bool = false
  ) -> IndexedMesh {
    let active = morphWeights.compactMap { (k, w) -> ([BBAVec2], Double)? in
      guard w.isFinite, abs(w) >= 1e-6, let t = morphTargets[k], t.count == profile.count else { return nil }
      return (t, w)
    }
    if active.isEmpty { return evaluateLatheMesh(profile: profile, segments: segments, flatShading: flatShading) }
    let blended: [BBAVec2] = profile.enumerated().map { (i, p) in
      var r = p.x, y = p.y
      for (t, w) in active {
        r += (t[i].x - p.x) * w
        y += (t[i].y - p.y) * w
      }
      return (max(0, r), y)
    }
    return evaluateLatheMesh(profile: blended, segments: segments, flatShading: flatShading)
  }

  public static func evaluateSubdividedPlaneMesh(width: Double, height: Double, cols: Int = 16, rows: Int = 16) -> IndexedMesh {
    let c = max(1, cols), r = max(1, rows)
    let hw = width * 0.5
    var pos: [Double] = [], norm: [Double] = [], uv: [Double] = [], idx: [Int32] = []
    let stride = Int32(c + 1)
    for j in 0...r {
      let v = Double(j) / Double(r)
      let y = (0.5 - v) * height
      for i in 0...c {
        let u = Double(i) / Double(c)
        pos.append(contentsOf: [-hw + u * width, y, 0])
        norm.append(contentsOf: [0, 0, 1])
        uv.append(contentsOf: [u, v])
      }
    }
    for j in 0..<r {
      for i in 0..<c {
        let a = Int32(j) * stride + Int32(i)
        let b = a + 1
        let d = a + stride
        let e = d + 1
        idx.append(contentsOf: [a, d, b, b, d, e])
      }
    }
    return IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
  }

  public static func evaluateConformedMesh(
    _ mesh: IndexedMesh,
    offsetXY: BBAVec2,
    targetNode: BBAScene3DNode,
    targetTransform: BBAScene3DNodeTransform,
    conformOffset: Double = 0.005
  ) -> IndexedMesh {
    var pos = mesh.positions
    var norm = mesh.normals
    let vCount = pos.count / 3
    let sxScale = targetTransform.scaleX != 0 ? targetTransform.scaleX : 1
    let syScale = targetTransform.scaleY != 0 ? targetTransform.scaleY : 1
    let wave = BBAScene3DWave(
      lobes: targetTransform.waveLobes, amplitude: targetTransform.waveAmplitude, phase: targetTransform.wavePhase,
      secondaryLobes: targetTransform.waveSecondaryLobes, secondaryAmplitude: targetTransform.waveSecondaryAmplitude, secondaryPhase: targetTransform.waveSecondaryPhase
    )

    for i in 0..<vCount {
      let i3 = i * 3
      let vx = pos[i3], vy = pos[i3 + 1], vz = pos[i3 + 2]
      let sx = (vx + offsetXY.x) / sxScale
      let sy = (vy + offsetXY.y) / syScale
      let surfZ: Double
      let surfN: BBAVec3
      if targetNode.type == .waveSphere {
        let s = sampleWaveSphereSurface(radiusXY: targetNode.radiusXY, radiusZ: targetNode.radiusZ, wave: wave, x: sx, y: sy)
        surfZ = s.z * targetTransform.scaleZ
        surfN = s.normal
      } else if targetNode.type == .sphere {
        let r = max(0.001, targetNode.radius)
        let r2 = sx * sx + sy * sy
        let z = r2 < r * r ? sqrt(r * r - r2) : 0
        let l = max(1e-9, sqrt(sx * sx + sy * sy + z * z))
        surfZ = z * targetTransform.scaleZ
        surfN = (sx / l, sy / l, z / l)
      } else {
        surfZ = 0; surfN = (0, 0, 1)
      }
      let lift = vz + conformOffset
      pos[i3] = vx + surfN.x * lift
      pos[i3 + 1] = vy + surfN.y * lift
      pos[i3 + 2] = surfZ + surfN.z * lift
      // Front/back faces take the surface normal; side faces (a tube's ring, an extrude's walls) lean a quarter of
      // the way toward it, as web does.
      let lnx = norm[i3], lny = norm[i3 + 1], lnz = norm[i3 + 2]
      if abs(lnz) > 0.85 {
        let sign = lnz >= 0 ? 1.0 : -1.0
        norm[i3] = surfN.x * sign; norm[i3 + 1] = surfN.y * sign; norm[i3 + 2] = surfN.z * sign
      } else {
        let bx = lnx + surfN.x * 0.25, by = lny + surfN.y * 0.25, bz = lnz + surfN.z * 0.25
        var bl = sqrt(bx * bx + by * by + bz * bz)
        if bl == 0 { bl = 1 }
        norm[i3] = bx / bl; norm[i3 + 1] = by / bl; norm[i3 + 2] = bz / bl
      }
    }
    return IndexedMesh(positions: pos, normals: norm, uvs: mesh.uvs, indices: mesh.indices, materialSlot: mesh.materialSlot)
  }

  public static func evaluateNodeMeshes(
    _ scene: BBAScene3D,
    node: BBAScene3DNode,
    pose: BBAScene3DEvaluatedPose,
    conform: Bool = true
  ) -> [IndexedMesh] {
    let t = pose.nodes[node.name] ?? node.base
    var meshes: [IndexedMesh] = []
    switch node.type {
    case .waveSphere:
      let w = BBAScene3DWave(
        lobes: t.waveLobes, amplitude: t.waveAmplitude, phase: t.wavePhase,
        secondaryLobes: t.waveSecondaryLobes, secondaryAmplitude: t.waveSecondaryAmplitude, secondaryPhase: t.waveSecondaryPhase
      )
      meshes = [evaluateWaveSphereMesh(radiusXY: node.radiusXY, radiusZ: node.radiusZ, wave: w, segments: node.segments, latSegments: node.latSegments, flatShading: node.flatShading)]
    case .sphere:
      meshes = [evaluateWaveSphereMesh(radiusXY: node.radius, radiusZ: node.radius, wave: BBAScene3DWave(lobes: 0, amplitude: 0), segments: node.segments, flatShading: node.flatShading)]
    case .plane:
      meshes = [node.conformTo != nil ? evaluateSubdividedPlaneMesh(width: node.width, height: node.height, cols: node.cols, rows: node.rows) : evaluateSubdividedPlaneMesh(width: node.width, height: node.height, cols: 1, rows: 1)]
    case .box, .roundedBoard:
      let hw = node.width * 0.5, hh = node.height * 0.5, hd = node.depth * 0.5
      meshes = [evaluateCustomMesh(
        vertices: [(-hw, -hh, hd), (hw, -hh, hd), (hw, hh, hd), (-hw, hh, hd), (-hw, -hh, -hd), (hw, -hh, -hd), (hw, hh, -hd), (-hw, hh, -hd)],
        faces: [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]],
        flatShading: true
      )]
    case .cylinder:
      let r = node.radius, hh = node.height * 0.5
      meshes = [evaluateLatheMesh(profile: [(0, -hh), (r, -hh), (r, hh), (0, hh)], segments: node.segments, flatShading: node.flatShading)]
    case .torus:
      let r = node.radius + node.tubeRadius
      meshes = [evaluateWaveSphereMesh(radiusXY: r, radiusZ: node.tubeRadius, wave: BBAScene3DWave(lobes: 0, amplitude: 0), segments: max(12, min(24, node.segments)), flatShading: false)]
    case .lathe:
      let m = evaluateMorphedLatheMesh(profile: node.profile, morphTargets: node.morphTargetsVec2, morphWeights: t.morphWeights, segments: node.segments, flatShading: node.flatShading)
      if !m.indices.isEmpty { meshes = [m] }
    case .extrude:
      var shapes = node.shapes
      if let td = t.d, !td.isEmpty, td != node.d {
        shapes = classifyExtrudeContours(parseSvgPathContours(td, curveSteps: node.curveSegments))
      }
      if !shapes.isEmpty {
        meshes = evaluateExtrudeShapes(shapes: shapes, depth: node.depth, chamferRadius: node.chamferRadius, flatShading: node.flatShading, bevelSegments: node.bevelSegments, center: node.center, flipY: node.flipY).filter { !$0.indices.isEmpty }
      }
    case .tube:
      let m = evaluateMorphedTubeMesh(path: node.path, morphTargets: node.morphTargetsVec3, morphWeights: t.morphWeights, radius: node.tubeRadius, segments: node.segments, tubeSegments: node.tubeSegments, closed: node.closed, flatShading: node.flatShading)
      if !m.indices.isEmpty { meshes = [m] }
    case .mesh:
      let m = evaluateMorphedCustomMesh(vertices: node.vertices, faces: node.faces, morphTargets: node.morphTargetsVec3, morphWeights: t.morphWeights, flatShading: node.flatShading)
      if !m.indices.isEmpty { meshes = [m] }
    case .group, .sparkle, .peelingSheet, .joint:
      break
    }

    if let skin = node.skin, !skin.joints.isEmpty, !meshes.isEmpty {
      // Skinned (spec/scene3d.md §5.5): weights come from the bind-pose mesh; skinned nodes skip `conformTo`.
      var restPose = pose
      restPose.nodes = [:]
      var bare = node
      bare.skin = nil
      return BBAScene3DRig.skinMeshes(scene, node: node, pose: pose, meshes: meshes) {
        evaluateNodeMeshes(scene, node: bare, pose: restPose, conform: false)
      }
    }

    if conform, let targetName = node.conformTo, let targetNode = scene.nodeMap[targetName], targetNode.name != node.name, !meshes.isEmpty {
      let targetT = pose.nodes[targetName] ?? targetNode.base
      let offXY: BBAVec2 = (t.translateX - targetT.translateX, t.translateY - targetT.translateY)
      meshes = meshes.map { evaluateConformedMesh($0, offsetXY: offXY, targetNode: targetNode, targetTransform: targetT, conformOffset: node.conformOffset) }
    }
    return meshes
  }

  public static func raycast(
    _ scene: BBAScene3D,
    pose: BBAScene3DEvaluatedPose,
    normalizedX: Double,
    normalizedY: Double,
    aspect: Double = 1.0
  ) -> BBAScene3DRaycastHit? {
    let pose = BBAScene3DRig.solve(scene, pose: pose)
    let cam = pose.cameraPosition, look = pose.cameraLookAt
    let tanHalf = tan((pose.cameraFov * .pi / 180.0) * 0.5)
    var fx = look.x - cam.x, fy = look.y - cam.y, fz = look.z - cam.z
    var fl = sqrt(fx * fx + fy * fy + fz * fz); if fl < 1e-9 { fl = 1 }
    fx /= fl; fy /= fl; fz /= fl
    var rx = -fz, ry = 0.0, rz = fx
    let rl = sqrt(rx * rx + ry * ry + rz * rz)
    if rl < 1e-6 { rx = 1; ry = 0; rz = 0 } else { rx /= rl; ry /= rl; rz /= rl }
    let ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx

    let ndcX = normalizedX * 2.0 - 1.0
    let ndcY = 1.0 - normalizedY * 2.0
    let dx0 = fx + rx * (ndcX * aspect * tanHalf) + ux * (ndcY * tanHalf)
    let dy0 = fy + ry * (ndcX * aspect * tanHalf) + uy * (ndcY * tanHalf)
    let dz0 = fz + rz * (ndcX * aspect * tanHalf) + uz * (ndcY * tanHalf)
    let dl = max(1e-9, sqrt(dx0 * dx0 + dy0 * dy0 + dz0 * dz0))
    let dir: BBAVec3 = (dx0 / dl, dy0 / dl, dz0 / dl)

    func mul(_ a: [Double], _ b: [Double]) -> [Double] {
      var o = [Double](repeating: 0, count: 16)
      for c in 0..<4 {
        for r in 0..<4 {
          o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
        }
      }
      return o
    }
    func xform(_ m: [Double], _ x: Double, _ y: Double, _ z: Double) -> BBAVec3 {
      (m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14])
    }

    var best: BBAScene3DRaycastHit? = nil
    let ident: [Double] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

    func walk(_ node: BBAScene3DNode, _ parentMat: [Double], _ chain: [String]) {
      let t = pose.nodes[node.name] ?? node.base
      guard t.visible else { return }
      let world = mul(parentMat, BBAScene3DRig.localMatrix(node: node, t))
      let nextChain = [node.name] + chain
      if node.type != .group && node.type != .sparkle && node.type != .joint {
        for m in evaluateNodeMeshes(scene, node: node, pose: pose) {
          let vCount = m.positions.count / 3
          if vCount == 0 || m.indices.count < 3 { continue }
          var wPts: [BBAVec3] = []
          wPts.reserveCapacity(vCount)
          for i in 0..<vCount {
            wPts.append(xform(world, m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]))
          }
          var k = 0
          while k + 2 < m.indices.count {
            let v0 = wPts[Int(m.indices[k])], v1 = wPts[Int(m.indices[k + 1])], v2 = wPts[Int(m.indices[k + 2])]
            k += 3
            let e1x = v1.x - v0.x, e1y = v1.y - v0.y, e1z = v1.z - v0.z
            let e2x = v2.x - v0.x, e2y = v2.y - v0.y, e2z = v2.z - v0.z
            let hx = dir.y * e2z - dir.z * e2y
            let hy = dir.z * e2x - dir.x * e2z
            let hz = dir.x * e2y - dir.y * e2x
            let a = e1x * hx + e1y * hy + e1z * hz
            if abs(a) < 1e-8 { continue }
            let f = 1.0 / a
            let sx = cam.x - v0.x, sy = cam.y - v0.y, sz = cam.z - v0.z
            let u = f * (sx * hx + sy * hy + sz * hz)
            if u < 0 || u > 1 { continue }
            let qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x
            let v = f * (dir.x * qx + dir.y * qy + dir.z * qz)
            if v < 0 || u + v > 1 { continue }
            let dist = f * (e2x * qx + e2y * qy + e2z * qz)
            if dist <= 1e-5 { continue }
            if best == nil || dist < best!.distance {
              var nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x
              let nl = max(1e-9, sqrt(nx * nx + ny * ny + nz * nz))
              nx /= nl; ny /= nl; nz /= nl
              best = BBAScene3DRaycastHit(
                node: node.name,
                ancestors: nextChain,
                distance: dist,
                point: (cam.x + dir.x * dist, cam.y + dir.y * dist, cam.z + dir.z * dist),
                normal: (nx, ny, nz)
              )
            }
          }
        }
      }
      for child in node.children { walk(child, world, nextChain) }
    }
    for root in scene.nodes { walk(root, ident, []) }
    return best
  }
}
