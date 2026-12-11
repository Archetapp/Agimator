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
  case torus
  case lathe
  case extrude
  case tube
  case sparkle
  case mesh
  case peelingSheet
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
  public let color: String?
  public let texture: String?
  public let roughness: BBANumberOrString?
  public let metalness: BBANumberOrString?
  public let emissive: String?
  public let emissiveIntensity: BBANumberOrString?
  public let opacity: BBANumberOrString?
  public let clearcoat: BBANumberOrString?
  public let iridescence: BBANumberOrString?
  public let transmission: BBANumberOrString?
  public let ior: BBANumberOrString?
  public let thickness: BBANumberOrString?
  public let dispersion: BBANumberOrString?
  public let attenuationColor: String?
  public let attenuationDistance: BBANumberOrString?
  public let wrap: String
  public let doubleSided: Bool
}

public struct BBARawScene3DNode: Sendable, Equatable {
  public let name: String
  public let type: BBAScene3DNodeType
  public let position: BBARawVec3?
  public let rotation: BBARawVec3?
  public let scale: BBARawVec3?
  public let visible: Bool?
  public let blendTrack: String?
  public let liftTrack: String?
  public let width: BBANumberOrString?
  public let height: BBANumberOrString?
  public let depth: BBANumberOrString?
  public let radius: BBANumberOrString?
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
  public let minX: Double?
  public let maxX: Double?
  public let transitionTo: String?
  public let action: String?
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
  public let backdrop: String?
  public let camera: BBARawScene3DCamera?
  public let lights: [BBARawScene3DLight]
  public let materials: [String: BBARawScene3DMaterial]
  public let nodes: [BBARawScene3DNode]
  public let initialState: String?
  public let states: [String: BBARawScene3DState]
  public let stateOrder: [String]
  public let transitions: [BBARawScene3DTransition]
  public let constraints: [BBARawScene3DConstraint]
  public let actions: [String: BBARawScene3DAction]
  public let idle: BBARawScene3DIdle?
  public let orbit: BBARawScene3DOrbit?
  public let tapRules: [BBARawScene3DTapRule]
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
  public let proceduralTexture: String?
  public let roughness: Double
  public let metalness: Double
  public let emissive: BBARGBA
  public let emissiveIntensity: Double
  public let opacity: Double
  public let clearcoat: Double
  public let iridescence: Double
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
      }
    }
  }
}

public struct BBAScene3DExtrudeShape: Sendable {
  public let outer: [BBAVec2]
  public let holes: [[BBAVec2]]
}

public struct BBAScene3DNode: Sendable {
  public let name: String
  public let type: BBAScene3DNodeType
  public let base: BBAScene3DNodeTransform
  public let blendTrack: String
  public let liftTrack: String?
  public let width: Double
  public let height: Double
  public let depth: Double
  public let radius: Double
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
}

public enum BBAScene3DConstraint: Sendable {
  case clamp(node: String, prop: BBAScene3DChannel, min: Double?, max: Double?)
  case followMin(node: String, prop: BBAScene3DChannel, sourceNode: String, sourceProp: BBAScene3DChannel, offset: Double, max: Double?)
  case visibility(node: String, sourceNode: String, sourceProp: BBAScene3DChannel, absGreaterThan: Double?, absLessThan: Double?)
  case drive(node: String, prop: BBAScene3DChannel, sourceNode: String, sourceProp: BBAScene3DChannel, inputAbsMax: Double, from: Double, to: Double)
  case driveCamera(sourceNode: String, sourceProp: BBAScene3DChannel, inputAbsMax: Double, fromPosition: BBAVec3, toPosition: BBAVec3)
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
  public let backdropSlot: String?
  public let backdropComponent: String?
  public let backdropProcedural: String?
  public let camera: BBAScene3DCamera
  public let lights: [BBAScene3DLight]
  public let materials: [String: BBAScene3DMaterial]
  public let nodes: [BBAScene3DNode]
  public let nodeMap: [String: BBAScene3DNode]
  public let initialState: String
  public let states: [String: BBAScene3DStatePose]
  public let stateOrder: [String]
  public let transitions: [BBARawScene3DTransition]
  public let constraints: [BBAScene3DConstraint]
  public let actions: [String: BBARawScene3DAction]
  public let idle: BBAScene3DIdle?
  public let orbit: BBAScene3DOrbitConfig?
  public let tapRules: [BBARawScene3DTapRule]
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
      "doc", "let", "environment", "backdrop", "camera", "lights", "materials", "nodes",
      "initialState", "states", "transitions", "constraints", "actions", "idle", "interaction", "flight", "shadow",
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
          let wrap = obj["wrap"]?.string ?? "clamp"
          if wrap != "clamp" && wrap != "repeat" {
            issues.append(BBAIssue(path: "\(p).wrap", message: "Must be \"clamp\" or \"repeat\""))
          }
          materials[name] = BBARawScene3DMaterial(
            color: obj["color"]?.string,
            texture: obj["texture"]?.string,
            roughness: obj["roughness"]?.numberOrString,
            metalness: obj["metalness"]?.numberOrString,
            emissive: obj["emissive"]?.string,
            emissiveIntensity: obj["emissiveIntensity"]?.numberOrString,
            opacity: obj["opacity"]?.numberOrString,
            clearcoat: obj["clearcoat"]?.numberOrString,
            iridescence: obj["iridescence"]?.numberOrString,
            transmission: obj["transmission"]?.numberOrString,
            ior: obj["ior"]?.numberOrString,
            thickness: obj["thickness"]?.numberOrString,
            dispersion: obj["dispersion"]?.numberOrString,
            attenuationColor: obj["attenuationColor"]?.string,
            attenuationDistance: obj["attenuationDistance"]?.numberOrString,
            wrap: wrap,
            doubleSided: obj["doubleSided"]?.bool ?? false
          )
        }
      } else {
        issues.append(BBAIssue(path: "scene3d.materials", message: "Must be an object"))
      }
    }

    var nodeNames: Set<String> = []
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
        let children = obj["children"] != nil ? parseNodes(obj["children"], path: "\(p).children") : []
        result.append(BBARawScene3DNode(
          name: name,
          type: nodeType,
          position: parseVec3(obj["position"], path: "\(p).position", issues: &issues),
          rotation: parseVec3(obj["rotation"], path: "\(p).rotation", issues: &issues),
          scale: parseVec3(obj["scale"], path: "\(p).scale", issues: &issues),
          visible: obj["visible"]?.bool,
          blendTrack: obj["blendTrack"]?.string,
          liftTrack: obj["liftTrack"]?.string,
          width: obj["width"]?.numberOrString,
          height: obj["height"]?.numberOrString,
          depth: obj["depth"]?.numberOrString,
          radius: obj["radius"]?.numberOrString,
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
          if let rawSNodes = obj["nodes"]?.entries {
            for (nName, nVal) in rawSNodes {
              if !nodeNames.contains(nName) {
                issues.append(BBAIssue(path: "\(p).nodes.\(nName)", message: "No node named \"\(nName)\""))
              }
              guard let nObj = nVal.entries else { continue }
              var chMap: [BBAScene3DChannel: BBANumberOrString] = [:]
              for (chStr, chVal) in nObj {
                if chStr == "visible" {
                  if let b = chVal.bool {
                    nodeVis[nName] = b
                  } else {
                    issues.append(BBAIssue(path: "\(p).nodes.\(nName).visible", message: "Must be a boolean"))
                  }
                  continue
                }
                guard let ch = BBAScene3DChannel(rawValue: chStr) else {
                  issues.append(BBAIssue(path: "\(p).nodes.\(nName).\(chStr)", message: "Unknown channel \"\(chStr)\""))
                  continue
                }
                if let scalar = chVal.numberOrString {
                  chMap[ch] = scalar
                } else {
                  issues.append(BBAIssue(path: "\(p).nodes.\(nName).\(chStr)", message: "Must be a number or expression"))
                }
              }
              nodePoses[nName] = chMap
            }
          }
          let camObj = obj["camera"]?.object
          stateOrder.append(sName)
          states[sName] = BBARawScene3DState(
            nodes: nodePoses,
            nodeVisible: nodeVis,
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
        default:
          issues.append(BBAIssue(path: "\(p).type", message: "Unknown constraint type \"\(cType)\""))
        }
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
          requireState: obj["requireState"]?.string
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
          tapRules.append(BBARawScene3DTapRule(
            whenState: o["whenState"]?.array?.compactMap(\.string),
            minX: o["minX"]?.number,
            maxX: o["maxX"]?.number,
            transitionTo: o["transitionTo"]?.string,
            action: o["action"]?.string,
            emit: o["emit"]?.string
          ))
        }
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
      backdrop: root["backdrop"]?.string,
      camera: camera,
      lights: lights,
      materials: materials,
      nodes: nodes,
      initialState: initialState,
      states: states,
      stateOrder: stateOrder,
      transitions: transitions,
      constraints: constraints,
      actions: actions,
      idle: idle,
      orbit: orbit,
      tapRules: tapRules,
      flight: flight,
      shadow: shadow
    )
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
      resolveColor: resolveColor,
      colorSlots: colorSlots
    )
  }

  public static func prepare(
    _ raw: BBARawScene3D,
    defaultParams: [String: BBAParam] = [:],
    params: [String: Double] = [:],
    resolveColor: BBAColorResolver? = nil,
    colorSlots: [String: BBARGBA] = [:]
  ) throws -> BBAScene3D {
    var scope: [String: Double] = ["unit": 1]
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
      let resolved = resolveSceneColor(m.color, resolveColor: resolveColor, colorSlots: colorSlots)
      let emissiveRes = m.emissive != nil
        ? resolveSceneColor(m.emissive, resolveColor: resolveColor, colorSlots: colorSlots).rgba
        : (0.0, 0.0, 0.0, 1.0)
      let attenRes = m.attenuationColor != nil
        ? resolveSceneColor(m.attenuationColor, resolveColor: resolveColor, colorSlots: colorSlots).rgba
        : (1.0, 1.0, 1.0, 1.0)
      let textureSlot = m.texture?.hasPrefix("slot:") == true ? String(m.texture!.dropFirst(5)) : nil
      let componentTexture = m.texture?.hasPrefix("component:") == true ? String(m.texture!.dropFirst(10)) : nil
      let procedural = m.texture?.hasPrefix("procedural:") == true ? String(m.texture!.dropFirst(11)) : nil
      materials[name] = BBAScene3DMaterial(
        name: name,
        color: resolved.rgba,
        colorSlot: resolved.slot,
        textureSlot: textureSlot,
        componentTexture: componentTexture,
        proceduralTexture: procedural,
        roughness: try evalScalar(m.roughness, scope: scope, fallback: 0.5),
        metalness: try evalScalar(m.metalness, scope: scope, fallback: 0),
        emissive: emissiveRes,
        emissiveIntensity: max(0.0, try evalScalar(m.emissiveIntensity, scope: scope, fallback: m.emissive != nil ? 1.0 : 0.0)),
        opacity: min(1.0, max(0.0, try evalScalar(m.opacity, scope: scope, fallback: 1.0))),
        clearcoat: min(1.0, max(0.0, try evalScalar(m.clearcoat, scope: scope, fallback: 0.0))),
        iridescence: min(1.0, max(0.0, try evalScalar(m.iridescence, scope: scope, fallback: 0.0))),
        transmission: min(1.0, max(0.0, try evalScalar(m.transmission, scope: scope, fallback: 0.0))),
        ior: min(2.5, max(1.0, try evalScalar(m.ior, scope: scope, fallback: 1.5))),
        thickness: max(0.0, try evalScalar(m.thickness, scope: scope, fallback: 0.5)),
        dispersion: max(0.0, try evalScalar(m.dispersion, scope: scope, fallback: 0.0)),
        attenuationColor: attenRes,
        attenuationDistance: max(0.01, try evalScalar(m.attenuationDistance, scope: scope, fallback: 2.5)),
        wrap: m.wrap,
        doubleSided: m.doubleSided
      )
    }

    var nodeMap: [String: BBAScene3DNode] = [:]
    func resolveNode(_ n: BBARawScene3DNode) throws -> BBAScene3DNode {
      let pos = try evalVec3(n.position, scope: scope, fallback: (0, 0, 0))
      let rot = try evalVec3(n.rotation, scope: scope, fallback: (0, 0, 0))
      let scl = try evalVec3(n.scale, scope: scope, fallback: (1, 1, 1))
      let children = try n.children.map(resolveNode)
      let curveSegs = max(4, min(96, Int((try evalScalar(n.curveSegments, scope: scope, fallback: 12)).rounded())))
      let bevelSegs = max(1, min(24, Int((try evalScalar(n.bevelSegments, scope: scope, fallback: 6)).rounded())))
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
      let resolved = BBAScene3DNode(
        name: n.name,
        type: n.type,
        base: BBAScene3DNodeTransform(
          translateX: pos.x, translateY: pos.y, translateZ: pos.z,
          rotateX: rot.x, rotateY: rot.y, rotateZ: rot.z,
          scaleX: scl.x, scaleY: scl.y, scaleZ: scl.z,
          peel: try evalScalar(n.peel, scope: scope, fallback: 0),
          arch: try evalScalar(n.arch, scope: scope, fallback: 0),
          curl: try evalScalar(n.curl, scope: scope, fallback: 0),
          cornerCurl: try evalScalar(n.cornerCurl, scope: scope, fallback: 0),
          visible: n.visible ?? true
        ),
        blendTrack: n.blendTrack ?? "x-pose",
        liftTrack: n.liftTrack,
        width: try evalScalar(n.width, scope: scope, fallback: 1),
        height: try evalScalar(n.height, scope: scope, fallback: 1),
        depth: try evalScalar(n.depth, scope: scope, fallback: 1),
        radius: try evalScalar(n.radius, scope: scope, fallback: 0.5),
        tubeRadius: try evalScalar(n.tubeRadius, scope: scope, fallback: 0.12),
        spineRadius: try evalScalar(n.spineRadius, scope: scope, fallback: 0.05),
        outerRadius: try evalScalar(n.outerRadius, scope: scope, fallback: 0.15),
        chamferRadius: try evalScalar(n.chamferRadius, scope: scope, fallback: 0),
        segments: max(3, Int((try evalScalar(
          n.segments,
          scope: scope,
          fallback: n.type == .sphere ? 48 : (n.type == .torus || n.type == .lathe ? 64 : 72)
        )).rounded())),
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
        cols: max(1, Int((try evalScalar(n.cols, scope: scope, fallback: 22)).rounded())),
        rows: max(1, Int((try evalScalar(n.rows, scope: scope, fallback: 14)).rounded())),
        maxAngle: try evalScalar(n.maxAngle, scope: scope, fallback: 140.0 * .pi / 180.0),
        curlBoost: try evalScalar(n.curlBoost, scope: scope, fallback: 0.58),
        materials: n.materials,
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
        if let vis = st.nodeVisible[nName] {
          t.visible = vis
        }
        sNodes[nName] = t
      }
      states[sName] = BBAScene3DStatePose(
        nodes: sNodes,
        cameraPosition: try evalVec3(st.cameraPosition, scope: scope, fallback: camera.position),
        cameraLookAt: try evalVec3(st.cameraLookAt, scope: scope, fallback: camera.lookAt),
        cameraFov: try evalScalar(st.cameraFov, scope: scope, fallback: camera.fov)
      )
    }

    let constraints: [BBAScene3DConstraint] = try raw.constraints.map { c in
      switch c {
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
      backdropSlot: backdropSlot,
      backdropComponent: backdropComponent,
      backdropProcedural: backdropProcedural,
      camera: camera,
      lights: lights,
      materials: materials,
      nodes: nodes,
      nodeMap: nodeMap,
      initialState: initialState,
      states: states,
      stateOrder: raw.stateOrder,
      transitions: raw.transitions,
      constraints: constraints,
      actions: raw.actions,
      idle: idle,
      orbit: orbit,
      tapRules: raw.tapRules,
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
      peel: nil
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
      nodes[name] = BBAScene3DNodeTransform(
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
        visible: e.visible
      )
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
      peel: nil
    )
    return applyConstraints(scene, pose: pose)
  }

  public static func applyTimelineFrame(
    _ scene: BBAScene3D,
    nodes: inout [String: BBAScene3DNodeTransform],
    frame: BBAFrame
  ) {
    let scaleChannels: Set<BBAScene3DChannel> = [.scaleX, .scaleY, .scaleZ]
    for (targetName, props) in frame {
      guard var node = nodes[targetName] else { continue }
      for (propName, value) in props {
        guard let ch = BBAScene3DChannel(rawValue: propName),
              let v = value.scalar, v.isFinite else { continue }
        if scaleChannels.contains(ch) {
          node[ch] *= v
        } else {
          node[ch] += v
        }
      }
      nodes[targetName] = node
    }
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
      peel: peelState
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
      peel: basePose.peel
    )
    return applyConstraints(scene, pose: pose)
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

  public static func matchTap(
    _ scene: BBAScene3D,
    currentState: String,
    normalizedX: Double
  ) -> BBARawScene3DTapRule? {
    for rule in scene.tapRules {
      if let states = rule.whenState, !states.contains(currentState) { continue }
      if let minX = rule.minX, normalizedX < minX { continue }
      if let maxX = rule.maxX, normalizedX >= maxX { continue }
      return rule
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

  public static func resolveSceneColor(
    _ raw: String?,
    resolveColor: BBAColorResolver?,
    colorSlots: [String: BBARGBA]
  ) -> (rgba: BBARGBA, slot: String?) {
    guard let raw else { return ((1, 1, 1, 1), nil) }
    if raw.hasPrefix("slot:") {
      let slot = String(raw.dropFirst(5))
      return (colorSlots[slot] ?? (0.11, 0.10, 0.09, 1.0), slot)
    }
    if raw.hasPrefix("token:"), let resolveColor {
      if let ref = BBAColorRef.parsed(raw) {
        let parts = ref.resolve(resolveColor)
        return ((parts[0], parts[1], parts[2], parts[3]), nil)
      }
    }
    if raw.hasPrefix("#") {
      return (parseHexRGBA(raw), nil)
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

    func insetContour(_ pts: [BBAVec2], _ miter: [BBAVec2], _ amount: Double) -> [BBAVec2] {
      guard amount > 1e-7 else { return pts }
      return (0..<pts.count).map { (pts[$0].x + miter[$0].x * amount, pts[$0].y + miter[$0].y * amount) }
    }

    func appendSideWall(_ contour: [BBAVec2], _ miter: [BBAVec2]) {
      let n = contour.count
      var rings: [(pts: [BBAVec2], z: Double, nr: Double, nz: Double)] = []
      if bevelSteps > 0 {
        for s in 0...bevelSteps {
          let a = (Double(s) / Double(bevelSteps)) * (.pi * 0.5)
          rings.append((insetContour(contour, miter, bevel * (1 - sin(a))), (hd - bevel) + bevel * cos(a), sin(a), cos(a)))
        }
        for s in 0...bevelSteps {
          let a = (Double(s) / Double(bevelSteps)) * (.pi * 0.5)
          rings.append((insetContour(contour, miter, bevel * (1 - cos(a))), -(hd - bevel) - bevel * sin(a), cos(a), -sin(a)))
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
      let outerCap = insetContour(sh.outer, outerMiter, bevel)
      let holeCaps = zip(sh.holes, holeMiters).map { insetContour($0.0, $0.1, bevel) }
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
      appendSideWall(sh.outer, outerMiter)
      for (h, hm) in zip(sh.holes, holeMiters) { appendSideWall(h, hm) }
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
  public static func evaluateTubeMesh(
    path: [BBAVec3],
    radius: Double = 0.08,
    segments: Int = 48,
    tubeSegments: Int = 18,
    closed: Bool = false
  ) -> IndexedMesh {
    guard path.count >= 2 else {
      return IndexedMesh(positions: [], normals: [], uvs: [], indices: [], materialSlot: 0)
    }
    let steps = max(4, segments)
    let radial = max(3, tubeSegments)
    let r = max(0.001, radius)

    func catmull(_ p0: BBAVec3, _ p1: BBAVec3, _ p2: BBAVec3, _ p3: BBAVec3, _ t: Double) -> BBAVec3 {
      let t2 = t * t, t3 = t2 * t
      func c(_ a: Double, _ b: Double, _ c: Double, _ d: Double) -> Double {
        0.5 * ((2*b) + (-a + c)*t + (2*a - 5*b + 4*c - d)*t2 + (-a + 3*b - 3*c + d)*t3)
      }
      return (c(p0.x, p1.x, p2.x, p3.x), c(p0.y, p1.y, p2.y, p3.y), c(p0.z, p1.z, p2.z, p3.z))
    }

    let n = path.count
    var samples: [BBAVec3] = []
    for s in 0...steps {
      let u = Double(s) / Double(steps)
      let segCount = closed ? Double(n) : Double(n - 1)
      let f = min(u * segCount, segCount - 1e-7)
      let idx = Int(floor(f))
      let lt = f - Double(idx)
      func get(_ k: Int) -> BBAVec3 {
        if closed { return path[((k % n) + n) % n] }
        return path[max(0, min(n - 1, k))]
      }
      samples.append(catmull(get(idx - 1), get(idx), get(idx + 1), get(idx + 2), lt))
    }

    func norm3(_ v: BBAVec3) -> BBAVec3 {
      let l = max(sqrt(v.x*v.x + v.y*v.y + v.z*v.z), 1e-8)
      return (v.x/l, v.y/l, v.z/l)
    }
    func cross3(_ a: BBAVec3, _ b: BBAVec3) -> BBAVec3 {
      (a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x)
    }
    func dot3(_ a: BBAVec3, _ b: BBAVec3) -> Double {
      a.x*b.x + a.y*b.y + a.z*b.z
    }

    var tangents: [BBAVec3] = []
    for i in 0...steps {
      let prev = samples[max(0, i - 1)]
      let next = samples[min(steps, i + 1)]
      tangents.append(norm3((next.x - prev.x, next.y - prev.y, next.z - prev.z)))
    }

    var normals: [BBAVec3] = []
    var binormals: [BBAVec3] = []
    let t0 = tangents[0]
    let ref: BBAVec3 = abs(t0.y) < 0.9 ? (0, 1, 0) : (1, 0, 0)
    var nrm = norm3(cross3(t0, ref))
    var bnm = norm3(cross3(t0, nrm))
    normals.append(nrm); binormals.append(bnm)

    for i in 1...steps {
      let prevT = tangents[i - 1], curT = tangents[i]
      let axis = cross3(prevT, curT)
      let axisLen = sqrt(axis.x*axis.x + axis.y*axis.y + axis.z*axis.z)
      if axisLen > 1e-6 {
        let k: BBAVec3 = (axis.x/axisLen, axis.y/axisLen, axis.z/axisLen)
        let angle = acos(max(-1.0, min(1.0, dot3(prevT, curT))))
        let ca = cos(angle), sa = sin(angle)
        let kxn = cross3(k, nrm)
        let kdn = dot3(k, nrm)
        nrm = norm3((
          nrm.x*ca + kxn.x*sa + k.x*kdn*(1 - ca),
          nrm.y*ca + kxn.y*sa + k.y*kdn*(1 - ca),
          nrm.z*ca + kxn.z*sa + k.z*kdn*(1 - ca)
        ))
      }
      bnm = norm3(cross3(curT, nrm))
      normals.append(nrm); binormals.append(bnm)
    }

    var pos: [Double] = [], norm: [Double] = [], uv: [Double] = [], idx: [Int32] = []
    for i in 0...steps {
      let c = samples[i], N = normals[i], B = binormals[i]
      let v = Double(i) / Double(steps)
      for j in 0...radial {
        let a = (Double(j) / Double(radial)) * .pi * 2.0
        let ca = cos(a), sa = sin(a)
        let nx = N.x*ca + B.x*sa, ny = N.y*ca + B.y*sa, nz = N.z*ca + B.z*sa
        pos.append(contentsOf: [c.x + nx*r, c.y + ny*r, c.z + nz*r])
        norm.append(contentsOf: [nx, ny, nz])
        uv.append(contentsOf: [Double(j) / Double(radial), v])
      }
    }
    let stride = Int32(radial + 1)
    for i in 0..<steps {
      for j in 0..<radial {
        let a = Int32(i) * stride + Int32(j)
        let b = a + stride
        idx.append(contentsOf: [a, b, a + 1, a + 1, b, b + 1])
      }
    }

    if !closed {
      func addCap(_ ci: Int, _ flip: Bool) {
        let c = samples[ci], T = tangents[ci], N = normals[ci], B = binormals[ci]
        let sgn = flip ? 1.0 : -1.0
        let centerIdx = Int32(pos.count / 3)
        pos.append(contentsOf: [c.x, c.y, c.z])
        norm.append(contentsOf: [T.x*sgn, T.y*sgn, T.z*sgn])
        uv.append(contentsOf: [0.5, 0.5])
        for j in 0...radial {
          let a = (Double(j) / Double(radial)) * .pi * 2.0
          let ca = cos(a), sa = sin(a)
          pos.append(contentsOf: [c.x + (N.x*ca + B.x*sa)*r, c.y + (N.y*ca + B.y*sa)*r, c.z + (N.z*ca + B.z*sa)*r])
          norm.append(contentsOf: [T.x*sgn, T.y*sgn, T.z*sgn])
          uv.append(contentsOf: [0.5 + 0.5*ca, 0.5 + 0.5*sa])
        }
        for j in 0..<radial {
          let k0 = centerIdx + 1 + Int32(j)
          let k1 = k0 + 1
          if flip { idx.append(contentsOf: [centerIdx, k0, k1]) }
          else { idx.append(contentsOf: [centerIdx, k1, k0]) }
        }
      }
      addCap(0, false)
      addCap(steps, true)
    }

    return IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
  }
}
