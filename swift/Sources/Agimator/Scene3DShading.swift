import Foundation
#if canImport(SceneKit)
import SceneKit

/// Light uniforms for the canonical Scene3D shading model (spec/scene3d.md §4.1), packed exactly like the web
/// `scene3dLightUniforms` and Android `scene3dLightUniforms`.
public struct BBAScene3DLightUniforms: Equatable, Sendable {
  public static let maxDirectionalLights = 4

  /// Linear ambient color × intensity / 1000.
  public var ambient: BBAVec3Value
  /// Direction each light travels, in world space.
  public var directions: [BBAVec3Value]
  /// Linear light color (decoded from sRGB) × intensity / 1000 (zero for unused slots).
  public var colors: [BBAVec3Value]

  public struct BBAVec3Value: Equatable, Sendable {
    public var x: Double, y: Double, z: Double
    public init(_ x: Double, _ y: Double, _ z: Double) { self.x = x; self.y = y; self.z = z }
  }

  /// The last ambient light wins; the first four directional lights in document order fill the slots, each
  /// traveling along its rotated local -Z axis (SceneKit Rz·Ry·Rx order). No ambient light → 0.35 (linear) gray;
  /// no directional light → the default key/fill pair.
  public static func pack(_ lights: [BBAScene3DLight]) -> BBAScene3DLightUniforms {
    var ambient = BBAVec3Value(0.35, 0.35, 0.35)
    var dirs = [BBAVec3Value](repeating: BBAVec3Value(0, 0, 0), count: maxDirectionalLights)
    var cols = dirs
    var n = 0
    for light in lights {
      let s = light.intensity / 1000.0
      let lin = BBAScene3DShading.srgbToLinear
      let rgb = BBAVec3Value(lin(light.color.red) * s, lin(light.color.green) * s, lin(light.color.blue) * s)
      if light.type == "ambient" {
        ambient = rgb
      } else if n < maxDirectionalLights {
        let cx = cos(light.rotation.x), sx = sin(light.rotation.x)
        let cy = cos(light.rotation.y), sy = sin(light.rotation.y)
        let cz = cos(light.rotation.z), sz = sin(light.rotation.z)
        // Third column of Rz·Ry·Rx (the local +Z axis), negated.
        dirs[n] = BBAVec3Value(-(cz * sy * cx + sz * sx), -(sz * sy * cx - cz * sx), -(cy * cx))
        cols[n] = rgb
        n += 1
      }
    }
    if n == 0 {
      dirs[0] = BBAVec3Value(0, 0, -1); cols[0] = BBAVec3Value(0.8, 0.8, 0.8)
      dirs[1] = BBAVec3Value(0, 0, 1); cols[1] = BBAVec3Value(0.4, 0.4, 0.45)
    }
    return BBAScene3DLightUniforms(ambient: ambient, directions: dirs, colors: cols)
  }
}

/// Scene3D materials on SceneKit: every material (glass included) uses the canonical fragment modifier generated from
/// `spec/shaders` (`BBAScene3DShaderSource.fragmentModifier`, spec/scene3d.md §4.1) with `lightingModel .constant`,
/// and its uniforms are set here exactly as the web renderer sets them: every color decoded to linear.
enum BBAScene3DShading {
  static func envIndex(_ env: BBAScene3DEnvironment) -> Float {
    switch env {
    case .warmJewelry: return 1
    case .dramaticDark: return 2
    case .softPastel: return 3
    case .studio: return 0
    }
  }

  /// sRGB transfer function decode (IEC 61966-2-1), as the web `srgbToLinear`.
  static func srgbToLinear(_ c: Double) -> Double {
    c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
  }

  /// Optical transmission parameters (zero transmission = an ordinary surface).
  struct Glass {
    var transmission: Double = 0
    var ior: Double = 1.5
    var thickness: Double = 0.5
    var dispersion: Double = 0
    var attenuationColor: BBARGBA = (1, 1, 1, 1)
    var attenuationDistance: Double = 2.5
  }

  /// Turns `mat` into a canonical-model material. Its diffuse contents (color or texture) stay the base color.
  static func configure(
    _ mat: SCNMaterial,
    tint: BBARGBA?,
    roughness: Double,
    metalness: Double,
    emissive: BBARGBA?,
    emissiveIntensity: Double,
    opacity: Double,
    clearcoat: Double,
    iridescence: Double,
    glass: Glass = Glass()
  ) {
    mat.lightingModel = .constant
    mat.emission.contents = nil
    mat.multiply.contents = nil
    mat.clearCoat.contents = nil
    let blended = opacity < 0.99 || glass.transmission > 0.001
    // Alpha is computed in the modifier. SceneKit multiplies its output by `transparency`, so keep that a hair
    // under 1 only to route translucent and glass materials through its blended, depth-sorted pass. Glass writes
    // depth like the web's glass pass; other translucent materials don't.
    mat.transparency = blended ? 0.9999 : 1.0
    mat.writesToDepthBuffer = !blended || glass.transmission > 0.001
    setMaterialUniforms(
      mat, tint: tint, roughness: roughness, metalness: metalness, emissive: emissive,
      emissiveIntensity: emissiveIntensity, opacity: opacity, clearcoat: clearcoat, iridescence: iridescence,
      glass: glass
    )
    // Every texture argument must be bound; glass gets the real backdrop from captureTransmissionTexture.
    mat.setValue(SCNMaterialProperty(contents: emptyBackdrop), forKey: "bbaBackdrop")
    mat.setValue(Float(0), forKey: "bbaHasBackdrop")
    mat.setValue(Float(0), forKey: "bbaOutputMode")
    mat.shaderModifiers = [.fragment: BBAScene3DShaderSource.fragmentModifier]
  }

  static func setMaterialUniforms(
    _ mat: SCNMaterial,
    tint: BBARGBA?,
    roughness: Double,
    metalness: Double,
    emissive: BBARGBA?,
    emissiveIntensity: Double,
    opacity: Double,
    clearcoat: Double,
    iridescence: Double,
    glass: Glass = Glass()
  ) {
    let t = tint ?? (1, 1, 1, 1)
    let e = emissive ?? (0, 0, 0, 1)
    let lin = srgbToLinear
    let a = glass.attenuationColor
    mat.setValue(NSValue(scnVector4: SCNVector4(lin(t.red), lin(t.green), lin(t.blue), t.alpha)), forKey: "bbaTint")
    mat.setValue(
      NSValue(scnVector3: SCNVector3(lin(e.red * emissiveIntensity), lin(e.green * emissiveIntensity), lin(e.blue * emissiveIntensity))),
      forKey: "bbaEmissive"
    )
    mat.setValue(Float(roughness), forKey: "bbaRoughness")
    mat.setValue(Float(metalness), forKey: "bbaMetalness")
    mat.setValue(Float(opacity), forKey: "bbaOpacity")
    mat.setValue(Float(clearcoat), forKey: "bbaClearcoat")
    mat.setValue(Float(iridescence), forKey: "bbaIridescence")
    mat.setValue(Float(glass.transmission), forKey: "bbaTransmission")
    mat.setValue(Float(glass.ior), forKey: "bbaIor")
    mat.setValue(Float(glass.thickness), forKey: "bbaThickness")
    mat.setValue(Float(glass.dispersion), forKey: "bbaDispersion")
    mat.setValue(NSValue(scnVector3: SCNVector3(lin(a.red), lin(a.green), lin(a.blue))), forKey: "bbaAttenColor")
    mat.setValue(Float(glass.attenuationDistance), forKey: "bbaAttenDist")
  }

  /// Binds the scene-wide light and environment uniforms (identical for every canonical material).
  static func bindScene(_ mat: SCNMaterial, lights: BBAScene3DLightUniforms, environment: BBAScene3DEnvironment) {
    func v(_ c: BBAScene3DLightUniforms.BBAVec3Value) -> NSValue { NSValue(scnVector3: SCNVector3(c.x, c.y, c.z)) }
    mat.setValue(v(lights.ambient), forKey: "bbaAmbient")
    for i in 0..<BBAScene3DLightUniforms.maxDirectionalLights {
      mat.setValue(v(lights.directions[i]), forKey: "bbaLightDir\(i)")
      mat.setValue(v(lights.colors[i]), forKey: "bbaLightCol\(i)")
    }
    mat.setValue(envIndex(environment), forKey: "bbaEnvMode")
  }

  /// A 1×1 transparent image for materials without a transmission backdrop.
  static let emptyBackdrop: CGImage = {
    let ctx = CGContext(
      data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    return ctx.makeImage()!
  }()
}
#endif
