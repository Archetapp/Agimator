import Foundation
import QuartzCore

#if canImport(SceneKit)
import SceneKit
import Metal
import SwiftUI

#if canImport(AppKit) && !targetEnvironment(macCatalyst)
import AppKit
public typealias BBAPlatformImage = NSImage
public typealias BBAPlatformColor = NSColor
public typealias BBAPlatformFont = NSFont
#elseif canImport(UIKit)
import UIKit
public typealias BBAPlatformImage = UIImage
public typealias BBAPlatformColor = UIColor
public typealias BBAPlatformFont = UIFont
#endif

// MARK: - Platform Color, Geometry & Procedural Texture Helpers

public enum BBAScene3DShapeFactory {
  public static func platformColor(_ rgba: BBARGBA) -> BBAPlatformColor {
    #if canImport(AppKit) && !targetEnvironment(macCatalyst)
    return NSColor(calibratedRed: rgba.red, green: rgba.green, blue: rgba.blue, alpha: rgba.alpha)
    #else
    return UIColor(red: rgba.red, green: rgba.green, blue: rgba.blue, alpha: rgba.alpha)
    #endif
  }

  public static func roundedBoardShape(
    width: CGFloat,
    height: CGFloat,
    depth: CGFloat,
    spineRadius: CGFloat,
    outerRadius: CGFloat,
    chamferRadius: CGFloat
  ) -> SCNShape {
    let minX = -width / 2.0
    let maxX = width / 2.0
    let minY = -height / 2.0
    let maxY = height / 2.0
    let lr = min(spineRadius, min(width, height) * 0.45)
    let rr = min(outerRadius, min(width, height) * 0.45)

    #if canImport(AppKit) && !targetEnvironment(macCatalyst)
    let path = NSBezierPath()
    path.move(to: NSPoint(x: minX + lr, y: minY))
    path.line(to: NSPoint(x: maxX - rr, y: minY))
    path.appendArc(withCenter: NSPoint(x: maxX - rr, y: minY + rr), radius: rr, startAngle: 270, endAngle: 360, clockwise: false)
    path.line(to: NSPoint(x: maxX, y: maxY - rr))
    path.appendArc(withCenter: NSPoint(x: maxX - rr, y: maxY - rr), radius: rr, startAngle: 0, endAngle: 90, clockwise: false)
    path.line(to: NSPoint(x: minX + lr, y: maxY))
    path.appendArc(withCenter: NSPoint(x: minX + lr, y: maxY - lr), radius: lr, startAngle: 90, endAngle: 180, clockwise: false)
    path.line(to: NSPoint(x: minX, y: minY + lr))
    path.appendArc(withCenter: NSPoint(x: minX + lr, y: minY + lr), radius: lr, startAngle: 180, endAngle: 270, clockwise: false)
    path.close()
    path.flatness = 0.012
    #else
    let path = UIBezierPath()
    path.move(to: CGPoint(x: minX + lr, y: minY))
    path.addLine(to: CGPoint(x: maxX - rr, y: minY))
    path.addArc(withCenter: CGPoint(x: maxX - rr, y: minY + rr), radius: rr, startAngle: -.pi / 2, endAngle: 0, clockwise: true)
    path.addLine(to: CGPoint(x: maxX, y: maxY - rr))
    path.addArc(withCenter: CGPoint(x: maxX - rr, y: maxY - rr), radius: rr, startAngle: 0, endAngle: .pi / 2, clockwise: true)
    path.addLine(to: CGPoint(x: minX + lr, y: maxY))
    path.addArc(withCenter: CGPoint(x: minX + lr, y: maxY - lr), radius: lr, startAngle: .pi / 2, endAngle: .pi, clockwise: true)
    path.addLine(to: CGPoint(x: minX, y: minY + lr))
    path.addArc(withCenter: CGPoint(x: minX + lr, y: minY + lr), radius: lr, startAngle: .pi, endAngle: 1.5 * .pi, clockwise: true)
    path.close()
    path.flatness = 0.012
    #endif

    let shape = SCNShape(path: path, extrusionDepth: depth)
    shape.chamferRadius = chamferRadius
    shape.chamferMode = .both
    return shape
  }

  public static func pbrMaterial(
    rgba: BBARGBA? = nil,
    image: BBAPlatformImage? = nil,
    tintWithColor: Bool = false,
    roughness: CGFloat = 0.5,
    metalness: CGFloat = 0.0,
    emissive: BBARGBA? = nil,
    emissiveIntensity: CGFloat = 0.0,
    opacity: CGFloat = 1.0,
    clearcoat: CGFloat = 0.0,
    iridescence: CGFloat = 0.0,
    transmission: CGFloat = 0.0,
    ior: CGFloat = 1.5,
    thickness: CGFloat = 0.5,
    dispersion: CGFloat = 0.0,
    attenuationColor: BBARGBA = (1, 1, 1, 1),
    attenuationDistance: CGFloat = 2.5,
    backdropImage: BBAPlatformImage? = nil,
    wrap: String = "clamp",
    doubleSided: Bool = false
  ) -> SCNMaterial {
    let mat = SCNMaterial()
    mat.lightingModel = .physicallyBased
    if let image {
      mat.diffuse.contents = image
      if tintWithColor, let rgba {
        mat.multiply.contents = platformColor(rgba)
      }
    } else if let rgba {
      mat.diffuse.contents = platformColor(rgba)
    }
    mat.diffuse.minificationFilter = .linear
    mat.diffuse.magnificationFilter = .linear
    mat.diffuse.mipFilter = .linear
    mat.diffuse.maxAnisotropy = 16
    if wrap == "repeat" {
      mat.diffuse.wrapS = .repeat
      mat.diffuse.wrapT = .repeat
    }
    mat.roughness.contents = roughness
    mat.metalness.contents = metalness
    if let emissive, emissiveIntensity > 0.001 {
      mat.emission.contents = platformColor((
        min(1, emissive.red * Double(emissiveIntensity)),
        min(1, emissive.green * Double(emissiveIntensity)),
        min(1, emissive.blue * Double(emissiveIntensity)),
        1
      ))
    }
    if opacity < 0.999 && transmission <= 0.001 {
      mat.transparency = opacity
    }
    if clearcoat > 0.001 {
      mat.clearCoat.contents = clearcoat
      mat.clearCoatRoughness.contents = CGFloat(0.04)
    }
    if transmission > 0.001 {
      mat.transparencyMode = .dualLayer
      mat.fresnelExponent = max(1.0, ior)
      mat.transparency = max(0.15, opacity)
      if let backdropImage {
        mat.setValue(SCNMaterialProperty(contents: backdropImage), forKey: "bbaBackdrop")
      }
      let hasBackdrop: Float = backdropImage != nil ? 1.0 : 0.0
      mat.setValue(Float(transmission), forKey: "bbaTransmission")
      mat.setValue(Float(ior), forKey: "bbaIor")
      mat.setValue(Float(thickness), forKey: "bbaThickness")
      mat.setValue(Float(dispersion), forKey: "bbaDispersion")
      mat.setValue(Float(attenuationDistance), forKey: "bbaAttenDist")
      mat.setValue(
        SCNVector3(Float(attenuationColor.red), Float(attenuationColor.green), Float(attenuationColor.blue)),
        forKey: "bbaAttenColor"
      )
      mat.setValue(hasBackdrop, forKey: "bbaHasBackdrop")
      mat.setValue(Float(iridescence), forKey: "bbaIridescence")
      mat.shaderModifiers = [
        .fragment: """
        uniform float bbaTransmission;
        uniform float bbaIor;
        uniform float bbaThickness;
        uniform float bbaDispersion;
        uniform float bbaAttenDist;
        uniform float3 bbaAttenColor;
        uniform float bbaHasBackdrop;
        uniform float bbaIridescence;
        uniform texture2d<float> bbaBackdrop;
        #pragma body
        if (bbaTransmission > 0.001) {
          float3 N = normalize(_surface.normal);
          float3 V = normalize(_surface.view);
          float ndv = saturate(dot(N, V));
          float ior = clamp(bbaIor, 1.0, 2.5);
          float halfSpread = min((ior - 1.0) * 0.025 * max(bbaDispersion, 0.0), (ior - 1.0) * 0.85);
          float f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
          float fresnel = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);
          float3 refrR = refract(-V, N, 1.0 / max(1.001, ior - halfSpread));
          float3 refrG = refract(-V, N, 1.0 / max(1.001, ior));
          float3 refrB = refract(-V, N, 1.0 / max(1.001, ior + halfSpread));
          if (dot(refrR, refrR) < 0.0001) refrR = reflect(-V, N);
          if (dot(refrG, refrG) < 0.0001) refrG = reflect(-V, N);
          if (dot(refrB, refrB) < 0.0001) refrB = reflect(-V, N);
          float3 transmitted = float3(0.08, 0.10, 0.14);
          if (bbaHasBackdrop > 0.5) {
            constexpr sampler s(filter::linear, address::clamp_to_edge);
            float2 baseUv = _surface.diffuseTexcoord;
            float dispScale = max(bbaThickness, 0.05) * 0.14;
            float2 uvR = clamp(baseUv + refrR.xy * dispScale, float2(0.002), float2(0.998));
            float2 uvG = clamp(baseUv + refrG.xy * dispScale, float2(0.002), float2(0.998));
            float2 uvB = clamp(baseUv + refrB.xy * dispScale, float2(0.002), float2(0.998));
            transmitted = float3(
              bbaBackdrop.sample(s, uvR).r,
              bbaBackdrop.sample(s, uvG).g,
              bbaBackdrop.sample(s, uvB).b
            );
          } else {
            float3 prism = float3(
              0.5 + 0.5 * refrR.y,
              0.5 + 0.5 * refrG.y,
              0.5 + 0.5 * refrB.y
            );
            transmitted = mix(float3(0.08, 0.10, 0.14), prism, 0.55);
          }
          float3 atten = pow(max(bbaAttenColor, float3(0.01)), float3(max(bbaThickness, 0.05) / max(bbaAttenDist, 0.01)));
          transmitted *= atten;
          float rim = pow(1.0 - ndv, 2.4);
          float3 irid = (0.55 + 0.45 * cos((1.0 - ndv) * 6.2 + float3(0.0, 2.094, 4.188))) * rim * bbaIridescence * 0.35;
          _output.color.rgb = mix(_output.color.rgb, transmitted * (1.0 - fresnel) + _output.color.rgb * fresnel + float3(0.88, 0.93, 1.0) * rim * 0.22 + irid, bbaTransmission);
          _output.color.a = clamp(mix(_output.color.a, min(1.0, _output.color.a + rim * 0.25), bbaTransmission), 0.12, 1.0);
        }
        """
      ]
    }
    mat.isDoubleSided = doubleSided
    return mat
  }

  public static func indexedMeshGeometry(
    meshes: [BBAScene3DEvaluator.IndexedMesh],
    materials: [SCNMaterial]
  ) -> SCNGeometry {
    var positions = [SCNVector3]()
    var normals = [SCNVector3]()
    var uvs = [CGPoint]()
    var elements = [SCNGeometryElement]()
    var resolvedMats = [SCNMaterial]()
    for mesh in meshes where !mesh.indices.isEmpty {
      let baseOffset = Int32(positions.count)
      let vCount = mesh.positions.count / 3
      for i in 0..<vCount {
        let i3 = i * 3
        let i2 = i * 2
        positions.append(SCNVector3(mesh.positions[i3], mesh.positions[i3 + 1], mesh.positions[i3 + 2]))
        normals.append(SCNVector3(mesh.normals[i3], mesh.normals[i3 + 1], mesh.normals[i3 + 2]))
        uvs.append(CGPoint(x: mesh.uvs[i2], y: mesh.uvs[i2 + 1]))
      }
      let shifted = mesh.indices.map { $0 + baseOffset }
      elements.append(SCNGeometryElement(indices: shifted, primitiveType: .triangles))
      if !materials.isEmpty {
        resolvedMats.append(materials[min(mesh.materialSlot, materials.count - 1)])
      }
    }
    let posSource = SCNGeometrySource(vertices: positions)
    let normSource = SCNGeometrySource(normals: normals)
    let uvSource = SCNGeometrySource(textureCoordinates: uvs)
    let geometry = SCNGeometry(sources: [posSource, normSource, uvSource], elements: elements)
    if !resolvedMats.isEmpty { geometry.materials = resolvedMats }
    return geometry
  }

  public static func peelingSheetGeometry(
    mesh: BBAPeelingSheetMeshData,
    frontMaterial: SCNMaterial,
    backMaterial: SCNMaterial
  ) -> SCNGeometry {
    let vertCount = mesh.positions.count / 3
    var positions = [SCNVector3]()
    positions.reserveCapacity(vertCount)
    var normals = [SCNVector3]()
    normals.reserveCapacity(vertCount)
    var uvs = [CGPoint]()
    uvs.reserveCapacity(vertCount)
    for i in 0..<vertCount {
      let i3 = i * 3
      let i2 = i * 2
      positions.append(SCNVector3(mesh.positions[i3], mesh.positions[i3 + 1], mesh.positions[i3 + 2]))
      normals.append(SCNVector3(mesh.normals[i3], mesh.normals[i3 + 1], mesh.normals[i3 + 2]))
      uvs.append(CGPoint(x: mesh.uvs[i2], y: mesh.uvs[i2 + 1]))
    }
    let posSource = SCNGeometrySource(vertices: positions)
    let normSource = SCNGeometrySource(normals: normals)
    let uvSource = SCNGeometrySource(textureCoordinates: uvs)
    let frontEl = SCNGeometryElement(indices: mesh.frontIndices, primitiveType: .triangles)
    let backEl = SCNGeometryElement(indices: mesh.backIndices, primitiveType: .triangles)
    let geometry = SCNGeometry(sources: [posSource, normSource, uvSource], elements: [frontEl, backEl])
    geometry.materials = [frontMaterial, backMaterial]
    return geometry
  }

  @MainActor private static var cachedProcedural: [String: BBAPlatformImage] = [:]

  @MainActor
  public static func proceduralTexture(named name: String) -> BBAPlatformImage? {
    if let cached = cachedProcedural[name] { return cached }
    guard ["pageEdges", "linenCloth", "paperGrain", "brushedMetal", "radialMetal", "knurledEdge", "holoFoil", "sparkleFlare", "contactShadow"].contains(name) else { return nil }

    let width = 128
    let height = name == "pageEdges" ? 256 : 128
    guard let ctx = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    switch name {
    case "pageEdges":
      ctx.setFillColor(red: 0.95, green: 0.92, blue: 0.85, alpha: 1.0)
      ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
      var x: CGFloat = 0
      var idx = 0
      while x < CGFloat(width) {
        let shade: CGFloat = (idx % 3 == 0) ? 0.84 : ((idx % 2 == 0) ? 0.90 : 0.96)
        ctx.setFillColor(red: shade, green: shade * 0.96, blue: shade * 0.89, alpha: 1.0)
        ctx.fill(CGRect(x: x, y: 0, width: 2.0, height: CGFloat(height)))
        x += 3.5
        idx += 1
      }
    case "linenCloth":
      ctx.setFillColor(red: 0.93, green: 0.93, blue: 0.93, alpha: 1.0)
      ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
      for y in stride(from: 0, to: height, by: 3) {
        ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: y % 6 == 0 ? 0.22 : 0.05)
        ctx.fill(CGRect(x: 0, y: y, width: width, height: 1))
      }
      for x in stride(from: 0, to: width, by: 3) {
        ctx.setFillColor(red: 0, green: 0, blue: 0, alpha: x % 6 == 0 ? 0.12 : 0.05)
        ctx.fill(CGRect(x: x, y: 0, width: 1, height: height))
      }
    case "paperGrain":
      ctx.setFillColor(red: 0.99, green: 0.985, blue: 0.975, alpha: 1.0)
      ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
      for i in 0..<420 {
        let px = (i * 73) % width
        let py = (i * 41) % height
        if i % 2 == 0 {
          ctx.setFillColor(red: 0.32, green: 0.27, blue: 0.20, alpha: 0.05)
        } else {
          ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 0.18)
        }
        ctx.fill(CGRect(x: px, y: py, width: 2, height: 2))
      }
    case "brushedMetal":
      let colors = [
        CGColor(red: 0.90, green: 0.90, blue: 0.90, alpha: 1),
        CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 1),
        CGColor(red: 0.84, green: 0.84, blue: 0.84, alpha: 1),
      ] as CFArray
      if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 0.45, 1]) {
        ctx.drawLinearGradient(grad, start: .zero, end: CGPoint(x: width, y: height), options: [])
      }
      for y in stride(from: 0, to: height, by: 2) {
        ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: y % 4 == 0 ? 0.18 : 0.05)
        ctx.fill(CGRect(x: 0, y: y, width: width, height: 1))
      }
    case "radialMetal":
      ctx.setFillColor(red: 0.94, green: 0.94, blue: 0.94, alpha: 1.0)
      ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
      let center = CGPoint(x: CGFloat(width) * 0.5, y: CGFloat(height) * 0.5)
      for r in stride(from: 4, to: width / 2, by: 3) {
        ctx.setStrokeColor(red: 1, green: 1, blue: 1, alpha: r % 6 == 0 ? 0.22 : 0.08)
        ctx.setLineWidth(1.0)
        ctx.addEllipse(in: CGRect(x: center.x - CGFloat(r), y: center.y - CGFloat(r), width: CGFloat(r * 2), height: CGFloat(r * 2)))
        ctx.strokePath()
      }
    case "knurledEdge":
      ctx.setFillColor(red: 0.92, green: 0.92, blue: 0.92, alpha: 1.0)
      ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
      for x in stride(from: 0, to: width, by: 4) {
        ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 0.28)
        ctx.fill(CGRect(x: x, y: 0, width: 2, height: height))
        ctx.setFillColor(red: 0, green: 0, blue: 0, alpha: 0.22)
        ctx.fill(CGRect(x: x + 2, y: 0, width: 2, height: height))
      }
    case "holoFoil":
      ctx.setFillColor(red: 0.96, green: 0.96, blue: 0.96, alpha: 1.0)
      ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
      for i in 0..<320 {
        let px = (i * 97 + 13) % width
        let py = (i * 53 + 29) % height
        ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: i % 3 == 0 ? 0.32 : 0.08)
        ctx.fill(CGRect(x: px, y: py, width: 2, height: 2))
      }
    case "sparkleFlare":
      let colors = [
        CGColor(red: 1, green: 1, blue: 1, alpha: 1),
        CGColor(red: 1, green: 0.98, blue: 0.9, alpha: 0.65),
        CGColor(red: 1, green: 1, blue: 1, alpha: 0),
      ] as CFArray
      if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 0.25, 1]) {
        let center = CGPoint(x: CGFloat(width) * 0.5, y: CGFloat(height) * 0.5)
        ctx.drawRadialGradient(grad, startCenter: center, startRadius: 0, endCenter: center, endRadius: CGFloat(width) * 0.45, options: [])
      }
    case "contactShadow":
      let colors = [
        CGColor(red: 0, green: 0, blue: 0, alpha: 0.75),
        CGColor(red: 0, green: 0, blue: 0, alpha: 0.30),
        CGColor(red: 0, green: 0, blue: 0, alpha: 0.0),
      ] as CFArray
      if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 0.55, 1]) {
        let center = CGPoint(x: CGFloat(width) * 0.5, y: CGFloat(height) * 0.5)
        ctx.drawRadialGradient(grad, startCenter: center, startRadius: 0, endCenter: center, endRadius: CGFloat(width) * 0.5, options: [])
      }
    case "starfield":
      ctx.setFillColor(red: 0.043, green: 0.051, blue: 0.075, alpha: 1.0)
      ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
      var seed: UInt32 = 1337
      func rand() -> CGFloat {
        seed = seed &* 1664525 &+ 1013904223
        return CGFloat(seed) / 4294967296.0
      }
      for i in 0..<180 {
        let px = rand() * CGFloat(width)
        let py = rand() * CGFloat(height)
        let r = 0.8 + rand() * 2.4
        ctx.setFillColor(red: 0.92, green: 0.96, blue: 1.0, alpha: i % 5 == 0 ? 0.92 : 0.55)
        ctx.fillEllipse(in: CGRect(x: px - r, y: py - r, width: r * 2, height: r * 2))
      }
    default:
      break
    }

    guard let cgImage = ctx.makeImage() else { return nil }
    #if canImport(AppKit) && !targetEnvironment(macCatalyst)
    let img = NSImage(cgImage: cgImage, size: NSSize(width: width, height: height))
    #else
    let img = UIImage(cgImage: cgImage)
    #endif
    cachedProcedural[name] = img
    return img
  }
}

// MARK: - Component-Backed 3D Texture Renderer (spec/scene3d.md §4 `component:<name>`)

/// Describes a BrainblastAnimator `component` document + props to render offscreen onto a 3D material slot.
public struct BBAComponentTexture: Sendable {
  public let document: BBADocument
  public let props: [String: BBAPropValue]
  public let state: String?
  public let size: CGSize
  public let scale: CGFloat
  public let resolveColor: BBAColorResolver?

  public init(
    document: BBADocument,
    props: [String: BBAPropValue] = [:],
    state: String? = nil,
    size: CGSize = CGSize(width: 512, height: 512),
    scale: CGFloat = 2.0,
    resolveColor: BBAColorResolver? = nil
  ) {
    self.document = document
    self.props = props
    self.state = state
    self.size = size
    self.scale = scale
    self.resolveColor = resolveColor
  }
}

/// Renders any BrainblastAnimator `component` `.bba.json` offscreen via CoreGraphics + CoreText
/// on both macOS and iOS so `scene3d` materials with `"texture": "component:<name>"` stay 100% declarative.
public enum BBAComponentTextureRenderer {
  @MainActor
  public static func render(_ spec: BBAComponentTexture) -> BBAPlatformImage? {
    guard let component = spec.document.component else { return nil }
    let fallback: BBAColorResolver = { _ in (0.5, 0.5, 0.5, 1.0) }
    let themeResolver = spec.document.theme?.colorResolver(BBATheme.appearance())
    let colorResolver: BBAColorResolver = spec.resolveColor ?? themeResolver ?? fallback

    let resolvedProps: [String: BBAPropValue]
    do {
      resolvedProps = try component.resolveProps(spec.props)
    } catch {
      return nil
    }

    let stateName = spec.state ?? component.state(props: resolvedProps, inputs: [:])
    guard let looks = try? component.looks(props: resolvedProps, state: stateName, resolveColor: colorResolver, theme: spec.document.theme) else {
      return nil
    }

    let fontForStyle: (String) -> BBAPlatformFont = { style in
      if let ts = spec.document.theme?.textStyles[style] {
        return systemFont(size: CGFloat(ts.size), weight: ts.weight)
      }
      return systemFont(size: 16, weight: 600)
    }

    let measurer: BBATextMeasurer = { text, style, maxWidth, _ in
      let font = fontForStyle(style)
      let attr = NSAttributedString(string: text, attributes: [.font: font])
      let limit = CGSize(width: max(1, maxWidth), height: 100_000)
      let rect = attr.boundingRect(with: limit, options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
      return (Double(ceil(rect.width)), Double(ceil(rect.height)))
    }

    guard let layout = try? component.layout(
      props: resolvedProps,
      proposed: (Double(spec.size.width), Double(spec.size.height)),
      theme: spec.document.theme,
      measure: measurer
    ) else { return nil }

    let pixelW = max(1, Int((spec.size.width * spec.scale).rounded()))
    let pixelH = max(1, Int((spec.size.height * spec.scale).rounded()))

    #if canImport(AppKit) && !targetEnvironment(macCatalyst)
    guard let rep = NSBitmapImageRep(
      bitmapDataPlanes: nil,
      pixelsWide: pixelW,
      pixelsHigh: pixelH,
      bitsPerSample: 8,
      samplesPerPixel: 4,
      hasAlpha: true,
      isPlanar: false,
      colorSpaceName: .deviceRGB,
      bytesPerRow: 0,
      bitsPerPixel: 0
    ) else { return nil }
    rep.size = spec.size
    NSGraphicsContext.saveGraphicsState()
    if let baseCtx = NSGraphicsContext(bitmapImageRep: rep) {
      let ctx = baseCtx.cgContext
      ctx.translateBy(x: 0, y: spec.size.height)
      ctx.scaleBy(x: 1, y: -1)
      NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
      drawComponentTree(component, partName: "root", origin: .zero, frames: layout.frames, looks: looks, fontForStyle: fontForStyle, in: ctx, rootSize: spec.size)
    }
    NSGraphicsContext.restoreGraphicsState()
    let img = NSImage(size: spec.size)
    img.addRepresentation(rep)
    return img
    #else
    let format = UIGraphicsImageRendererFormat()
    format.scale = spec.scale
    return UIGraphicsImageRenderer(size: spec.size, format: format).image { rendererCtx in
      drawComponentTree(component, partName: "root", origin: .zero, frames: layout.frames, looks: looks, fontForStyle: fontForStyle, in: rendererCtx.cgContext, rootSize: spec.size)
    }
    #endif
  }

  private static func systemFont(size: CGFloat, weight: Double) -> BBAPlatformFont {
    #if canImport(AppKit) && !targetEnvironment(macCatalyst)
    let w: NSFont.Weight = weight >= 750 ? .heavy : weight >= 650 ? .bold : weight >= 550 ? .semibold : weight >= 450 ? .medium : .regular
    return NSFont.systemFont(ofSize: size, weight: w)
    #else
    let w: UIFont.Weight = weight >= 750 ? .heavy : weight >= 650 ? .bold : weight >= 550 ? .semibold : weight >= 450 ? .medium : .regular
    return UIFont.systemFont(ofSize: size, weight: w)
    #endif
  }

  private static func drawComponentTree(
    _ component: BBAComponent,
    partName: String,
    origin: CGPoint,
    frames: [String: BBAPartFrame],
    looks: [String: BBALook],
    fontForStyle: (String) -> BBAPlatformFont,
    in ctx: CGContext,
    rootSize: CGSize
  ) {
    let frame: CGRect
    if partName == "root" {
      frame = CGRect(origin: origin, size: rootSize)
    } else if let f = frames[partName] {
      frame = CGRect(x: origin.x + CGFloat(f.x), y: origin.y + CGFloat(f.y), width: CGFloat(f.width), height: CGFloat(f.height))
    } else {
      return
    }
    guard let part = component.part(partName) else { return }
    let look = looks[partName] ?? [:]
    let opacity = CGFloat(look["opacity"]?.number ?? 1.0)
    guard opacity > 0.001 else { return }

    ctx.saveGState()
    ctx.setAlpha(opacity)

    let tx = CGFloat(look["translateX"]?.number ?? 0)
    let ty = CGFloat(look["translateY"]?.number ?? 0)
    let drawRect = frame.offsetBy(dx: tx, dy: ty)

    switch part.kind {
    case .rect:
      let cr = CGFloat(look["cornerRadius"]?.vector?.first ?? 0)
      let path = CGPath(roundedRect: drawRect, cornerWidth: min(cr, drawRect.width * 0.5), cornerHeight: min(cr, drawRect.height * 0.5), transform: nil)
      if let fill = look["fill"]?.vector, fill.count >= 4, fill[3] > 0.001 {
        ctx.addPath(path)
        ctx.setFillColor(red: fill[0], green: fill[1], blue: fill[2], alpha: fill[3])
        ctx.fillPath()
      }
      if let stroke = look["stroke"]?.vector, stroke.count >= 4, stroke[3] > 0.001,
         let sw = look["strokeWidth"]?.number, sw > 0 {
        ctx.addPath(path)
        ctx.setStrokeColor(red: stroke[0], green: stroke[1], blue: stroke[2], alpha: stroke[3])
        ctx.setLineWidth(CGFloat(sw))
        ctx.strokePath()
      }
    case .ellipse:
      if let fill = look["fill"]?.vector, fill.count >= 4, fill[3] > 0.001 {
        ctx.setFillColor(red: fill[0], green: fill[1], blue: fill[2], alpha: fill[3])
        ctx.fillEllipse(in: drawRect)
      }
      if let stroke = look["stroke"]?.vector, stroke.count >= 4, stroke[3] > 0.001,
         let sw = look["strokeWidth"]?.number, sw > 0 {
        ctx.setStrokeColor(red: stroke[0], green: stroke[1], blue: stroke[2], alpha: stroke[3])
        ctx.setLineWidth(CGFloat(sw))
        ctx.strokeEllipse(in: drawRect)
      }
    case .text:
      let text = look["text"]?.text ?? ""
      if !text.isEmpty {
        let styleToken = look["style"]?.text ?? ""
        let font = fontForStyle(styleToken)
        let colorVec = look["color"]?.vector ?? [1, 1, 1, 1]
        let color = BBAScene3DShapeFactory.platformColor((colorVec[0], colorVec[1], colorVec[2], colorVec[3]))
        let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
        NSAttributedString(string: text, attributes: attrs).draw(in: drawRect)
      }
    case .group, .path, .image:
      break
    }

    for child in part.children {
      drawComponentTree(component, partName: child, origin: drawRect.origin, frames: frames, looks: looks, fontForStyle: fontForStyle, in: ctx, rootSize: rootSize)
    }
    ctx.restoreGState()
  }
}

// MARK: - Shared SceneKit 3D Graph Builder (reused by both live views and offscreen snapshots)

@MainActor
final class BBAScene3DGraph {
  let scnScene = SCNScene()
  let cameraNode = SCNNode()

  private(set) var sceneModel: BBAScene3D?
  private var scnNodes: [String: SCNNode] = [:]
  private var shadowNode: SCNNode?
  private var scnMaterials: [String: SCNMaterial] = [:]
  private var colorSlotMaterials: [String: [SCNMaterial]] = [:]
  private var textureSlotMaterials: [String: [SCNMaterial]] = [:]
  private var componentTextureMaterials: [String: [SCNMaterial]] = [:]
  private var lastSheetKeys: [String: String] = [:]

  init() {
    scnScene.background.contents = BBAPlatformColor.clear
  }

  func configure(scene3d: BBAScene3D) {
    sceneModel = scene3d
    scnNodes.removeAll()
    scnMaterials.removeAll()
    colorSlotMaterials.removeAll()
    textureSlotMaterials.removeAll()
    componentTextureMaterials.removeAll()
    lastSheetKeys.removeAll()
    for child in scnScene.rootNode.childNodes { child.removeFromParentNode() }

    let camera = SCNCamera()
    camera.fieldOfView = CGFloat(scene3d.camera.fov)
    camera.zNear = scene3d.camera.near
    camera.zFar = scene3d.camera.far
    cameraNode.camera = camera
    cameraNode.position = SCNVector3(scene3d.camera.position.x, scene3d.camera.position.y, scene3d.camera.position.z)
    scnScene.rootNode.addChildNode(cameraNode)

    for lightSpec in scene3d.lights {
      let node = SCNNode()
      let light = SCNLight()
      light.type = lightSpec.type == "ambient" ? .ambient : .directional
      light.intensity = CGFloat(lightSpec.intensity)
      light.color = BBAScene3DShapeFactory.platformColor(lightSpec.color)
      node.light = light
      node.eulerAngles = SCNVector3(lightSpec.rotation.x, lightSpec.rotation.y, lightSpec.rotation.z)
      scnScene.rootNode.addChildNode(node)
    }

    let backdropImg = scene3d.backdropProcedural.flatMap { BBAScene3DShapeFactory.proceduralTexture(named: $0) }
    let tintableProcedurals: Set<String> = ["brushedMetal", "radialMetal", "knurledEdge", "holoFoil", "linenCloth", "paperGrain"]
    for (name, matSpec) in scene3d.materials {
      let proceduralImg = matSpec.proceduralTexture.flatMap { BBAScene3DShapeFactory.proceduralTexture(named: $0) }
      let shouldTint = matSpec.proceduralTexture.map { tintableProcedurals.contains($0) } ?? false
      let mat = BBAScene3DShapeFactory.pbrMaterial(
        rgba: matSpec.color,
        image: proceduralImg,
        tintWithColor: shouldTint,
        roughness: CGFloat(matSpec.roughness),
        metalness: CGFloat(matSpec.metalness),
        emissive: matSpec.emissive,
        emissiveIntensity: CGFloat(matSpec.emissiveIntensity),
        opacity: CGFloat(matSpec.opacity),
        clearcoat: CGFloat(matSpec.clearcoat),
        iridescence: CGFloat(matSpec.iridescence),
        transmission: CGFloat(matSpec.transmission),
        ior: CGFloat(matSpec.ior),
        thickness: CGFloat(matSpec.thickness),
        dispersion: CGFloat(matSpec.dispersion),
        attenuationColor: matSpec.attenuationColor,
        attenuationDistance: CGFloat(matSpec.attenuationDistance),
        backdropImage: backdropImg,
        wrap: matSpec.wrap,
        doubleSided: matSpec.doubleSided
      )
      scnMaterials[name] = mat
      if let cSlot = matSpec.colorSlot { colorSlotMaterials[cSlot, default: []].append(mat) }
      if let tSlot = matSpec.textureSlot { textureSlotMaterials[tSlot, default: []].append(mat) }
      if let compSlot = matSpec.componentTexture { componentTextureMaterials[compSlot, default: []].append(mat) }
    }

    for root in scene3d.nodes {
      scnScene.rootNode.addChildNode(buildNode(root))
    }

    shadowNode = nil
    if let sh = scene3d.shadow, sh.enabled {
      let plane = SCNPlane(width: CGFloat(sh.radius * 2.0), height: CGFloat(sh.radius * 1.1))
      let mat = SCNMaterial()
      mat.lightingModel = .constant
      mat.diffuse.contents = BBAScene3DShapeFactory.proceduralTexture(named: "contactShadow")
      mat.writesToDepthBuffer = false
      plane.materials = [mat]
      let node = SCNNode(geometry: plane)
      node.position = SCNVector3(0, sh.offsetY, 0)
      node.eulerAngles = SCNVector3(-Double.pi * 0.5, 0, 0)
      node.opacity = CGFloat(sh.opacity)
      scnScene.rootNode.addChildNode(node)
      shadowNode = node
    }
  }

  func updateParams(scene3d: BBAScene3D) {
    sceneModel = scene3d
    SCNTransaction.begin()
    SCNTransaction.disableActions = true
    for (name, spec) in scene3d.nodeMap {
      guard let node = scnNodes[name] else { continue }
      node.position = SCNVector3(spec.base.translateX, spec.base.translateY, spec.base.translateZ)
      node.scale = SCNVector3(spec.base.scaleX, spec.base.scaleY, spec.base.scaleZ)
    }
    SCNTransaction.commit()
  }

  func setSlotColor(_ rgba: BBARGBA, for slot: String, force: Bool) {
    let color = BBAScene3DShapeFactory.platformColor(rgba)
    SCNTransaction.begin()
    SCNTransaction.disableActions = true
    for mat in colorSlotMaterials[slot] ?? [] {
      if force || mat.diffuse.contents is BBAPlatformColor || mat.diffuse.contents == nil {
        mat.diffuse.contents = color
      }
    }
    SCNTransaction.commit()
  }

  func setSlotImage(_ image: BBAPlatformImage?, for slot: String) {
    SCNTransaction.begin()
    SCNTransaction.disableActions = true
    let targets = (textureSlotMaterials[slot] ?? []) + (componentTextureMaterials[slot] ?? [])
    for mat in targets {
      if let image {
        mat.diffuse.contents = image
      } else if let model = sceneModel,
                let spec = model.materials.values.first(where: { $0.textureSlot == slot || $0.componentTexture == slot }) {
        mat.diffuse.contents = BBAScene3DShapeFactory.platformColor(spec.color)
      }
    }
    SCNTransaction.commit()
  }

  func setComponentTexture(_ spec: BBAComponentTexture, for name: String) {
    guard let image = BBAComponentTextureRenderer.render(spec) else { return }
    setSlotImage(image, for: name)
  }

  func applyPose(_ pose: BBAScene3DEvaluatedPose, cameraPositionOverride: BBAVec3? = nil) {
    SCNTransaction.begin()
    SCNTransaction.disableActions = true

    let camPos = cameraPositionOverride ?? pose.cameraPosition
    cameraNode.position = SCNVector3(camPos.x, camPos.y, camPos.z)
    cameraNode.camera?.fieldOfView = CGFloat(pose.cameraFov)

    for (name, t) in pose.nodes {
      guard let node = scnNodes[name] else { continue }
      node.position = SCNVector3(t.translateX, t.translateY, t.translateZ)
      node.eulerAngles = SCNVector3(t.rotateX, t.rotateY, t.rotateZ)
      node.scale = SCNVector3(t.scaleX, t.scaleY, t.scaleZ)
      node.isHidden = !t.visible
    }

    if let model = sceneModel {
      for (name, spec) in model.nodeMap where spec.type == .peelingSheet {
        guard let node = scnNodes[name] else { continue }
        let t = pose.nodes[name] ?? spec.base
        let isActiveAction = (pose.peel?.active == true && pose.peel?.sheetNode == name)
        let shouldShow = t.visible || isActiveAction
        node.isHidden = !shouldShow
        guard shouldShow else { continue }
        let progress = isActiveAction ? (pose.peel?.progress ?? t.peel) : t.peel
        let forward = isActiveAction ? (pose.peel?.forward ?? true) : t.peelForward
        let key = "\(Int((progress * 2000).rounded())):\(forward):\(Int((t.arch * 2000).rounded())):\(Int((t.curl * 2000).rounded())):\(Int((t.cornerCurl * 2000).rounded()))"
        if lastSheetKeys[name] != key {
          lastSheetKeys[name] = key
          let mesh = BBAScene3DEvaluator.evaluatePeelingSheetMesh(
            width: spec.width,
            height: spec.height,
            outerRadius: spec.outerRadius,
            cols: spec.cols,
            rows: spec.rows,
            maxAngle: spec.maxAngle,
            curlBoost: spec.curlBoost,
            progress: progress,
            isForward: forward,
            arch: t.arch,
            curl: t.curl,
            cornerCurl: t.cornerCurl
          )
          let frontMat = spec.materials.first.flatMap { scnMaterials[$0] } ?? SCNMaterial()
          let backMat = (spec.materials.count > 1 ? scnMaterials[spec.materials[1]] : nil) ?? frontMat
          node.geometry = BBAScene3DShapeFactory.peelingSheetGeometry(mesh: mesh, frontMaterial: frontMat, backMaterial: backMat)
        }
      }
    }

    if let shNode = shadowNode, let sh = sceneModel?.shadow, sh.enabled {
      let rootLift = max(0.0, pose.nodes[sceneModel?.nodes.first?.name ?? ""]?.translateY ?? 0.0)
      let scale = 1.0 + rootLift * sh.liftScale
      shNode.scale = SCNVector3(scale, scale, 1.0)
      shNode.opacity = CGFloat(max(0.0, sh.opacity * (1.0 - rootLift * sh.liftScale * 0.7)))
    }

    SCNTransaction.commit()
  }

  func resetPeelCache() {
    lastSheetKeys.removeAll()
  }

  private func buildNode(_ spec: BBAScene3DNode) -> SCNNode {
    let node = SCNNode()
    node.name = spec.name
    node.position = SCNVector3(spec.base.translateX, spec.base.translateY, spec.base.translateZ)
    node.eulerAngles = SCNVector3(spec.base.rotateX, spec.base.rotateY, spec.base.rotateZ)
    node.scale = SCNVector3(spec.base.scaleX, spec.base.scaleY, spec.base.scaleZ)
    node.isHidden = !spec.base.visible

    let mats = spec.materials.compactMap { scnMaterials[$0] }
    switch spec.type {
    case .group, .peelingSheet:
      break
    case .box:
      let box = SCNBox(
        width: CGFloat(spec.width),
        height: CGFloat(spec.height),
        length: CGFloat(spec.depth),
        chamferRadius: CGFloat(spec.chamferRadius)
      )
      box.chamferSegmentCount = 8
      if !mats.isEmpty { box.materials = mats }
      node.geometry = box
    case .roundedBoard:
      let shape = BBAScene3DShapeFactory.roundedBoardShape(
        width: CGFloat(spec.width),
        height: CGFloat(spec.height),
        depth: CGFloat(spec.depth),
        spineRadius: CGFloat(spec.spineRadius),
        outerRadius: CGFloat(spec.outerRadius),
        chamferRadius: CGFloat(spec.chamferRadius)
      )
      if !mats.isEmpty { shape.materials = mats }
      node.geometry = shape
    case .plane:
      let plane = SCNPlane(width: CGFloat(spec.width), height: CGFloat(spec.height))
      if !mats.isEmpty { plane.materials = mats }
      node.geometry = plane
    case .cylinder:
      let cyl = SCNCylinder(radius: CGFloat(spec.radius), height: CGFloat(spec.height))
      cyl.radialSegmentCount = max(3, spec.segments)
      if !mats.isEmpty { cyl.materials = mats }
      node.geometry = cyl
    case .sphere:
      let sph = SCNSphere(radius: CGFloat(spec.radius))
      sph.segmentCount = max(8, spec.segments)
      if !mats.isEmpty { sph.materials = mats }
      node.geometry = sph
    case .torus:
      let tor = SCNTorus(ringRadius: CGFloat(spec.radius), pipeRadius: CGFloat(spec.tubeRadius))
      tor.ringSegmentCount = max(3, spec.segments)
      tor.pipeSegmentCount = max(3, spec.tubeSegments)
      if !mats.isEmpty { tor.materials = mats }
      node.geometry = tor
    case .lathe:
      let mesh = BBAScene3DEvaluator.evaluateLatheMesh(
        profile: spec.profile,
        segments: spec.segments,
        flatShading: spec.flatShading
      )
      node.geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: [mesh], materials: mats)
    case .extrude:
      let shapes = spec.shapes.isEmpty
        ? [BBAScene3DExtrudeShape(outer: spec.points, holes: spec.holes)]
        : spec.shapes
      let meshes = BBAScene3DEvaluator.evaluateExtrudeShapes(
        shapes: shapes,
        depth: spec.depth,
        chamferRadius: spec.chamferRadius,
        flatShading: spec.flatShading,
        bevelSegments: spec.bevelSegments,
        center: spec.center,
        flipY: spec.flipY
      )
      node.geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: meshes, materials: mats)
    case .tube:
      let mesh = BBAScene3DEvaluator.evaluateTubeMesh(
        path: spec.path,
        radius: spec.tubeRadius,
        segments: spec.segments,
        tubeSegments: spec.tubeSegments,
        closed: spec.closed
      )
      node.geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: [mesh], materials: mats)
    case .sparkle:
      let plane = SCNPlane(width: CGFloat(spec.size), height: CGFloat(spec.size))
      let mat = SCNMaterial()
      mat.lightingModel = .constant
      mat.diffuse.contents = BBAScene3DShapeFactory.proceduralTexture(named: "sparkleFlare")
      mat.blendMode = .add
      mat.writesToDepthBuffer = false
      plane.materials = [mat]
      node.geometry = plane
      let bb = SCNBillboardConstraint()
      bb.freeAxes = .all
      node.constraints = [bb]
    case .mesh:
      let mesh = BBAScene3DEvaluator.evaluateCustomMesh(
        vertices: spec.vertices,
        faces: spec.faces,
        flatShading: spec.flatShading
      )
      node.geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: [mesh], materials: mats)
    }

    scnNodes[spec.name] = node
    for child in spec.children {
      node.addChildNode(buildNode(child))
    }
    return node
  }
}

// MARK: - Live SceneKit 3D View

/// Native Metal-backed SceneKit view driven completely by a BrainblastAnimator `scene3d` document.
@MainActor
public final class BBAScene3DView: SCNView {
  private let graph = BBAScene3DGraph()
  weak var debugController: BBAScene3DController?

  #if canImport(AppKit) && !targetEnvironment(macCatalyst)
  public override init(frame frameRect: NSRect, options: [String: Any]? = nil) {
    super.init(frame: frameRect, options: options)
    configureDefaults()
  }
  #else
  public override init(frame: CGRect, options: [String: Any]? = nil) {
    super.init(frame: frame, options: options)
    configureDefaults()
  }
  #endif

  public required init?(coder: NSCoder) {
    super.init(coder: coder)
    configureDefaults()
  }

  private func configureDefaults() {
    scene = graph.scnScene
    pointOfView = graph.cameraNode
    backgroundColor = .clear
    allowsCameraControl = false
    antialiasingMode = .multisampling4X
    isJitteringEnabled = false
    isTemporalAntialiasingEnabled = false
    autoenablesDefaultLighting = false
    rendersContinuously = false
    isPlaying = false
  }

  public func configure(scene3d: BBAScene3D) {
    graph.configure(scene3d: scene3d)
    pointOfView = graph.cameraNode
  }

  public func updateParams(scene3d: BBAScene3D) { graph.updateParams(scene3d: scene3d) }
  public func setSlotColor(_ rgba: BBARGBA, for slot: String) { graph.setSlotColor(rgba, for: slot, force: false) }
  public func setSlotColorForce(_ rgba: BBARGBA, for slot: String) { graph.setSlotColor(rgba, for: slot, force: true) }
  public func setSlotImage(_ image: BBAPlatformImage?, for slot: String) { graph.setSlotImage(image, for: slot) }
  public func setComponentTexture(_ spec: BBAComponentTexture, for name: String) { graph.setComponentTexture(spec, for: name) }
  public func applyPose(_ pose: BBAScene3DEvaluatedPose) { graph.applyPose(pose) }
  public func resetPeelCache() { graph.resetPeelCache() }
}

// MARK: - Interactive Scene3D Controller

/// Observable controller driving any `BBAScene3D` document's states, transitions, peeling actions, orbit, and tap rules via `BBAPlayer`.
@MainActor
public final class BBAScene3DController: ObservableObject {
  public let document: BBADocument
  public private(set) var scene3d: BBAScene3D

  @Published public private(set) var currentState: String
  @Published public private(set) var isCustomOrbit: Bool = false

  public private(set) var currentPose: BBAScene3DEvaluatedPose
  public var onPoseChanged: ((BBAScene3DEvaluatedPose) -> Void)?
  public var onCue: ((String, Double?) -> Void)?
  public var onEvent: ((String) -> Void)?

  private var orbitYaw: Double = 0
  private var orbitPitch: Double = 0
  private var activeDragYaw: Double = 0
  private var activeDragPitch: Double = 0

  private var transitionPlayer: BBAPlayer?
  private var actionPlayer: BBAPlayer?
  private var resolveColor: BBAColorResolver?
  public private(set) var timelineParams: [String: Double] = [:]

  public init(
    document: BBADocument,
    params: [String: Double] = [:],
    resolveColor: BBAColorResolver? = nil,
    colorSlots: [String: BBARGBA] = [:]
  ) throws {
    self.document = document
    self.resolveColor = resolveColor
    self.timelineParams = Self.filterDeclaredParams(params, for: document)
    let resolved = try BBAScene3DEvaluator.prepare(
      document,
      params: params,
      resolveColor: resolveColor,
      colorSlots: colorSlots
    )
    self.scene3d = resolved
    self.currentState = resolved.initialState
    self.currentPose = BBAScene3DEvaluator.evaluateState(resolved, state: resolved.initialState)
  }

  private static func filterDeclaredParams(_ params: [String: Double], for document: BBADocument) -> [String: Double] {
    var out: [String: Double] = [:]
    for (key, value) in params where key == "unit" || document.params[key] != nil {
      out[key] = value
    }
    return out
  }

  public func updateParams(_ params: [String: Double], colorSlots: [String: BBARGBA] = [:]) {
    self.timelineParams = Self.filterDeclaredParams(params, for: document)
    guard let updated = try? BBAScene3DEvaluator.prepare(
      document,
      params: params,
      resolveColor: resolveColor,
      colorSlots: colorSlots
    ) else { return }
    self.scene3d = updated
    if transitionPlayer == nil && actionPlayer == nil {
      reapplyCurrentState()
    }
  }

  public func snap(to state: String) {
    transitionPlayer?.stop()
    transitionPlayer = nil
    actionPlayer?.stop()
    actionPlayer = nil
    clearOrbitInternal()
    currentState = state
    currentPose = BBAScene3DEvaluator.evaluateState(scene3d, state: state)
    onPoseChanged?(currentPose)
  }

  public func transition(to targetState: String) {
    actionPlayer?.stop()
    actionPlayer = nil
    transitionPlayer?.stop()
    transitionPlayer = nil

    let fromState = currentState
    let liveStart = currentPose
    clearOrbitInternal()
    currentState = targetState

    guard let rule = BBAScene3DEvaluator.findTransition(scene3d, from: fromState, to: targetState),
          document.timelines[rule.timeline] != nil else {
      currentPose = BBAScene3DEvaluator.evaluateState(scene3d, state: targetState)
      onPoseChanged?(currentPose)
      return
    }

    let targetName = rule.target ?? "transition"
    do {
      let player = try BBAPlayer(
        document: document,
        timeline: rule.timeline,
        layers: [:],
        params: timelineParams,
        scene: nil,
        resolveColor: resolveColor
      )
      player.onFrame { [weak self] frame, _ in
        guard let self else { return }
        self.currentPose = BBAScene3DEvaluator.evaluateTransitionFrame(
          self.scene3d,
          startPose: liveStart,
          toState: targetState,
          frame: frame,
          targetName: targetName
        )
        self.onPoseChanged?(self.currentPose)
      }
      player.on("*") { [weak self] cue in
        self?.onCue?(cue.emit, cue.value)
      }
      for cue in document.timelines[rule.timeline]?.cues ?? [] {
        let emit = cue.emit
        player.on(emit) { [weak self] fired in
          self?.performDefaultHapticIfNeeded(emit)
          self?.onCue?(emit, fired.value)
        }
      }
      player.onEnd { [weak self] in
        self?.transitionPlayer = nil
      }
      self.transitionPlayer = player
      player.play()
    } catch {
      NSLog("BrainblastAnimator: Failed to start scene3d transition \(rule.timeline): \(error)")
      currentPose = BBAScene3DEvaluator.evaluateState(scene3d, state: targetState)
      onPoseChanged?(currentPose)
    }
  }

  public func runAction(_ name: String, onComplete: (() -> Void)? = nil) {
    guard let action = scene3d.actions[name] else { return }
    if let required = action.requireState, currentState != required { return }
    actionPlayer?.stop()
    actionPlayer = nil

    let basePose = BBAScene3DEvaluator.evaluateState(scene3d, state: currentState)
    do {
      let player = try BBAPlayer(
        document: document,
        timeline: action.timeline,
        layers: [:],
        params: timelineParams,
        scene: nil,
        resolveColor: resolveColor
      )
      player.onFrame { [weak self] frame, _ in
        guard let self else { return }
        self.currentPose = BBAScene3DEvaluator.evaluateActionFrame(
          self.scene3d,
          basePose: basePose,
          action: action,
          frame: frame
        )
        self.onPoseChanged?(self.currentPose)
      }
      for cue in document.timelines[action.timeline]?.cues ?? [] {
        let emit = cue.emit
        player.on(emit) { [weak self] fired in
          self?.performDefaultHapticIfNeeded(emit)
          self?.onCue?(emit, fired.value)
        }
      }
      player.onEnd { [weak self] in
        guard let self else { return }
        self.actionPlayer = nil
        self.currentPose = basePose
        self.onPoseChanged?(self.currentPose)
        onComplete?()
      }
      self.actionPlayer = player
      player.play()
    } catch {
      NSLog("BrainblastAnimator: Failed to start scene3d action \(action.timeline): \(error)")
      currentPose = basePose
      onPoseChanged?(currentPose)
      onComplete?()
    }
  }

  public func holdPeel(sheetNode: String, progress: Double, forward: Bool = true) {
    actionPlayer?.stop()
    actionPlayer = nil
    var pose = BBAScene3DEvaluator.evaluateState(scene3d, state: currentState)
    if var sheet = pose.nodes[sheetNode] {
      sheet.visible = true
      pose.nodes[sheetNode] = sheet
    }
    pose.peel = BBAScene3DPeelState(
      sheetNode: sheetNode,
      active: true,
      progress: min(max(progress, 0.0), 1.0),
      forward: forward
    )
    currentPose = pose
    onPoseChanged?(currentPose)
  }

  public func handleDragChanged(translation: CGSize) {
    guard let orbit = scene3d.orbit else { return }
    let degToRad = Double.pi / 180.0
    activeDragYaw = Double(translation.width) * orbit.yawSensitivity * degToRad
    activeDragPitch = Double(translation.height) * orbit.pitchSensitivity * degToRad
    reapplyCurrentState()
  }

  public func handleDragEnded(translation: CGSize) {
    guard let orbit = scene3d.orbit else { return }
    let degToRad = Double.pi / 180.0
    orbitYaw += Double(translation.width) * orbit.yawSensitivity * degToRad
    orbitPitch = min(orbit.maxOrbitPitch, max(-orbit.maxOrbitPitch, orbitPitch + Double(translation.height) * orbit.pitchSensitivity * degToRad))
    activeDragYaw = 0
    activeDragPitch = 0
    let custom = abs(orbitYaw) >= 12.0 * degToRad
    if isCustomOrbit != custom { isCustomOrbit = custom }
    reapplyCurrentState()
  }

  public func clearOrbit() {
    clearOrbitInternal()
    reapplyCurrentState()
  }

  public func handleTap(normalizedX: Double) {
    guard let rule = BBAScene3DEvaluator.matchTap(scene3d, currentState: currentState, normalizedX: normalizedX) else {
      return
    }
    if let to = rule.transitionTo { transition(to: to) }
    if let action = rule.action { runAction(action) }
    if let emit = rule.emit { onEvent?(emit) }
  }

  public func stop() {
    transitionPlayer?.stop()
    transitionPlayer = nil
    actionPlayer?.stop()
    actionPlayer = nil
  }

  private func clearOrbitInternal() {
    orbitYaw = 0
    orbitPitch = 0
    activeDragYaw = 0
    activeDragPitch = 0
    if isCustomOrbit { isCustomOrbit = false }
  }

  private func reapplyCurrentState() {
    currentPose = BBAScene3DEvaluator.evaluateState(
      scene3d,
      state: currentState,
      orbitYaw: orbitYaw + activeDragYaw,
      orbitPitch: orbitPitch + activeDragPitch
    )
    onPoseChanged?(currentPose)
  }

  private func performDefaultHapticIfNeeded(_ cue: String) {
    #if canImport(AppKit) && !targetEnvironment(macCatalyst)
    switch cue {
    case "haptic.bookOpen":
      NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
    case "haptic.bookClose":
      NSHapticFeedbackManager.defaultPerformer.perform(.levelChange, performanceTime: .now)
    case "haptic.flip", "haptic.pageTurn":
      NSHapticFeedbackManager.defaultPerformer.perform(.generic, performanceTime: .now)
    default:
      break
    }
    #endif
  }
}

// MARK: - Offscreen Metal Snapshot Renderer (reuses BBAScene3DGraph)

/// Shared offscreen Metal `SCNRenderer` that snapshots any BrainblastAnimator `scene3d` document into Retina images.
@MainActor
public final class BBAScene3DSnapshotRenderer {
  private let renderer: SCNRenderer
  private let graph = BBAScene3DGraph()
  private var configuredDocName: String = ""

  public init() {
    let device = MTLCreateSystemDefaultDevice()
    self.renderer = SCNRenderer(device: device, options: nil)
    self.renderer.scene = graph.scnScene
    self.renderer.pointOfView = graph.cameraNode
    self.renderer.autoenablesDefaultLighting = false
  }

  public func snapshot(
    document: BBADocument,
    params: [String: Double] = [:],
    state: String? = nil,
    colorSlots: [String: BBARGBA] = [:],
    imageSlots: [String: BBAPlatformImage] = [:],
    componentTextures: [String: BBAComponentTexture] = [:],
    cameraPositionOverride: BBAVec3? = nil,
    orbitYaw: Double = 0,
    orbitPitch: Double = 0,
    pixelSize: CGSize = CGSize(width: 380, height: 380)
  ) -> BBAPlatformImage? {
    guard let scene3d = try? BBAScene3DEvaluator.prepare(document, params: params, colorSlots: colorSlots) else {
      return nil
    }
    if configuredDocName != document.name {
      configuredDocName = document.name
      graph.configure(scene3d: scene3d)
      renderer.pointOfView = graph.cameraNode
    }

    for (slot, rgba) in colorSlots { graph.setSlotColor(rgba, for: slot, force: true) }
    for (slot, img) in imageSlots { graph.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { graph.setComponentTexture(comp, for: slot) }

    let pose = BBAScene3DEvaluator.evaluateState(
      scene3d,
      state: state ?? scene3d.initialState,
      orbitYaw: orbitYaw,
      orbitPitch: orbitPitch
    )
    graph.applyPose(pose, cameraPositionOverride: cameraPositionOverride)

    return renderer.snapshot(atTime: 0, with: pixelSize, antialiasingMode: .multisampling4X)
  }
}

// MARK: - SwiftUI Representable (with built-in drag-orbit & tap gestures)

#if canImport(AppKit) && !targetEnvironment(macCatalyst)
public struct BBAScene3DRepresentable: NSViewRepresentable {
  @ObservedObject public var controller: BBAScene3DController
  public var colorSlots: [String: BBARGBA]
  public var imageSlots: [String: BBAPlatformImage]
  public var componentTextures: [String: BBAComponentTexture]
  public var interactive: Bool

  public init(
    controller: BBAScene3DController,
    colorSlots: [String: BBARGBA] = [:],
    imageSlots: [String: BBAPlatformImage] = [:],
    componentTextures: [String: BBAComponentTexture] = [:],
    interactive: Bool = true
  ) {
    self.controller = controller
    self.colorSlots = colorSlots
    self.imageSlots = imageSlots
    self.componentTextures = componentTextures
    self.interactive = interactive
  }

  public final class Coordinator: NSObject {
    weak var controller: BBAScene3DController?
    weak var view: BBAScene3DView?

    @MainActor @objc func handlePan(_ recognizer: NSPanGestureRecognizer) {
      guard let view else { return }
      let t = recognizer.translation(in: view)
      let size = CGSize(width: t.x, height: -t.y)
      switch recognizer.state {
      case .began, .changed: controller?.handleDragChanged(translation: size)
      case .ended, .cancelled: controller?.handleDragEnded(translation: size)
      default: break
      }
    }

    @MainActor @objc func handleClick(_ recognizer: NSClickGestureRecognizer) {
      guard let view else { return }
      let loc = recognizer.location(in: view)
      controller?.handleTap(normalizedX: Double(loc.x / max(view.bounds.width, 1)))
    }
  }

  public func makeCoordinator() -> Coordinator { Coordinator() }

  public func makeNSView(context: Context) -> BBAScene3DView {
    let view = BBAScene3DView(frame: .zero)
    view.debugController = controller
    context.coordinator.controller = controller
    context.coordinator.view = view
    view.configure(scene3d: controller.scene3d)
    for (slot, color) in colorSlots { view.setSlotColorForce(color, for: slot) }
    for (slot, img) in imageSlots { view.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { view.setComponentTexture(comp, for: slot) }
    view.applyPose(controller.currentPose)
    controller.onPoseChanged = { [weak view] pose in view?.applyPose(pose) }
    if interactive {
      view.addGestureRecognizer(NSPanGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handlePan(_:))))
      view.addGestureRecognizer(NSClickGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleClick(_:))))
    }
    return view
  }

  public func updateNSView(_ nsView: BBAScene3DView, context: Context) {
    nsView.debugController = controller
    context.coordinator.controller = controller
    for (slot, color) in colorSlots { nsView.setSlotColor(color, for: slot) }
    for (slot, img) in imageSlots { nsView.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { nsView.setComponentTexture(comp, for: slot) }
    nsView.applyPose(controller.currentPose)
  }
}
#elseif canImport(UIKit)
public struct BBAScene3DRepresentable: UIViewRepresentable {
  @ObservedObject public var controller: BBAScene3DController
  public var colorSlots: [String: BBARGBA]
  public var imageSlots: [String: BBAPlatformImage]
  public var componentTextures: [String: BBAComponentTexture]
  public var interactive: Bool

  public init(
    controller: BBAScene3DController,
    colorSlots: [String: BBARGBA] = [:],
    imageSlots: [String: BBAPlatformImage] = [:],
    componentTextures: [String: BBAComponentTexture] = [:],
    interactive: Bool = true
  ) {
    self.controller = controller
    self.colorSlots = colorSlots
    self.imageSlots = imageSlots
    self.componentTextures = componentTextures
    self.interactive = interactive
  }

  public final class Coordinator: NSObject {
    weak var controller: BBAScene3DController?
    weak var view: BBAScene3DView?

    @MainActor @objc func handlePan(_ recognizer: UIPanGestureRecognizer) {
      guard let view else { return }
      let t = recognizer.translation(in: view)
      let size = CGSize(width: t.x, height: t.y)
      switch recognizer.state {
      case .began, .changed: controller?.handleDragChanged(translation: size)
      case .ended, .cancelled: controller?.handleDragEnded(translation: size)
      default: break
      }
    }

    @MainActor @objc func handleTap(_ recognizer: UITapGestureRecognizer) {
      guard let view else { return }
      let loc = recognizer.location(in: view)
      controller?.handleTap(normalizedX: Double(loc.x / max(view.bounds.width, 1)))
    }
  }

  public func makeCoordinator() -> Coordinator { Coordinator() }

  public func makeUIView(context: Context) -> BBAScene3DView {
    let view = BBAScene3DView(frame: .zero)
    view.debugController = controller
    context.coordinator.controller = controller
    context.coordinator.view = view
    view.configure(scene3d: controller.scene3d)
    for (slot, color) in colorSlots { view.setSlotColorForce(color, for: slot) }
    for (slot, img) in imageSlots { view.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { view.setComponentTexture(comp, for: slot) }
    view.applyPose(controller.currentPose)
    controller.onPoseChanged = { [weak view] pose in view?.applyPose(pose) }
    if interactive {
      view.addGestureRecognizer(UIPanGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handlePan(_:))))
      view.addGestureRecognizer(UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleTap(_:))))
    }
    return view
  }

  public func updateUIView(_ uiView: BBAScene3DView, context: Context) {
    uiView.debugController = controller
    context.coordinator.controller = controller
    for (slot, color) in colorSlots { uiView.setSlotColor(color, for: slot) }
    for (slot, img) in imageSlots { uiView.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { uiView.setComponentTexture(comp, for: slot) }
    uiView.applyPose(controller.currentPose)
  }
}
#endif

// MARK: - One-Line Declarative SwiftUI View

/// One-line declarative SwiftUI view for any BrainblastAnimator `scene3d` document:
/// automatically manages `BBAScene3DController`, transitions smoothly whenever `state` changes,
/// wires drag-orbit & tap rules from `.bba.json`, and binds color/image/component texture slots.
public struct BBAScene3DViewContainer: View {
  private let document: BBADocument
  private let state: String?
  private let params: [String: Double]
  private let colorSlots: [String: BBARGBA]
  private let imageSlots: [String: BBAPlatformImage]
  private let componentTextures: [String: BBAComponentTexture]
  private let interactive: Bool
  private let onEvent: ((String) -> Void)?

  @State private var controller: BBAScene3DController?

  public init(
    document: BBADocument,
    state: String? = nil,
    params: [String: Double] = [:],
    colorSlots: [String: BBARGBA] = [:],
    imageSlots: [String: BBAPlatformImage] = [:],
    componentTextures: [String: BBAComponentTexture] = [:],
    interactive: Bool = true,
    onEvent: ((String) -> Void)? = nil
  ) {
    self.document = document
    self.state = state
    self.params = params
    self.colorSlots = colorSlots
    self.imageSlots = imageSlots
    self.componentTextures = componentTextures
    self.interactive = interactive
    self.onEvent = onEvent
  }

  public var body: some View {
    Group {
      if let controller {
        BBAScene3DRepresentable(
          controller: controller,
          colorSlots: colorSlots,
          imageSlots: imageSlots,
          componentTextures: componentTextures,
          interactive: interactive
        )
      } else {
        Color.clear
      }
    }
    .onAppear {
      if controller == nil,
         let ctrl = try? BBAScene3DController(document: document, params: params, colorSlots: colorSlots) {
        ctrl.onEvent = onEvent
        if let state, state != ctrl.currentState {
          ctrl.snap(to: state)
        }
        controller = ctrl
      }
    }
    .onChange(of: state) { _, newState in
      if let newState, let controller, controller.currentState != newState {
        controller.transition(to: newState)
      }
    }
    .onChange(of: params) { _, newParams in
      controller?.updateParams(newParams, colorSlots: colorSlots)
    }
  }
}
#endif
