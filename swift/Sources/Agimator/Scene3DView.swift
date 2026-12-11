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
    // Token colors are sRGB. calibratedRed is Generic RGB (gamma 1.8), which SceneKit linearizes with the wrong curve.
    return NSColor(srgbRed: rgba.red, green: rgba.green, blue: rgba.blue, alpha: rgba.alpha)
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
    sheen: CGFloat = 0.0,
    sheenColor: BBARGBA = (1, 1, 1, 1),
    sheenRoughness: CGFloat = 0.5,
    anisotropy: CGFloat = 0.0,
    anisotropyRotation: CGFloat = 0.0,
    fur: CGFloat = 0.0,
    furDensity: CGFloat = 160,
    furClump: CGFloat = 0.4,
    furCurl: CGFloat = 0.25,
    furComb: CGFloat = 0,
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
    if let image {
      mat.diffuse.contents = image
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
    // Every material, glass included, runs the canonical shading model (spec/scene3d.md §4.1).
    BBAScene3DShading.configure(
      mat,
      tint: (image != nil && tintWithColor) ? rgba : nil,
      roughness: Double(roughness),
      metalness: Double(metalness),
      emissive: emissive,
      emissiveIntensity: Double(emissiveIntensity),
      opacity: Double(opacity),
      clearcoat: Double(clearcoat),
      iridescence: Double(iridescence),
      lobes: {
        var l = BBAScene3DShading.Lobes()
        l.sheen = Double(sheen)
        l.sheenColor = sheenColor
        l.sheenRoughness = Double(sheenRoughness)
        l.anisotropy = Double(anisotropy)
        l.anisotropyRotation = Double(anisotropyRotation)
        let alpha = (image == nil || tintWithColor) ? (rgba?.alpha ?? 1) : 1
        if BBAScene3DShading.hasFur(fur: Double(fur), opacity: Double(opacity), transmission: Double(transmission), alpha: alpha) {
          l.fur = Double(fur)
        }
        l.furDensity = Double(furDensity)
        l.furClump = Double(furClump)
        l.furCurl = Double(furCurl)
        l.furComb = Double(furComb)
        return l
      }(),
      glass: BBAScene3DShading.Glass(
        transmission: Double(transmission),
        ior: Double(ior),
        thickness: Double(thickness),
        dispersion: Double(dispersion),
        attenuationColor: attenuationColor,
        attenuationDistance: Double(attenuationDistance)
      )
    )
    if transmission > 0.001, let backdropImage {
      mat.setValue(SCNMaterialProperty(contents: backdropImage), forKey: "bbaBackdrop")
      mat.setValue(Float(1.0), forKey: "bbaHasBackdrop")
    }
    mat.isDoubleSided = doubleSided
    return mat
  }

  public static func indexedMeshGeometry(
    meshes: [BBAScene3DEvaluator.IndexedMesh],
    materials: [SCNMaterial]
  ) -> SCNGeometry {
    indexedMeshGeometry(meshes: meshes, materials: materials, reusingTopology: nil)
  }

  fileprivate static func indexedMeshGeometry(
    meshes: [BBAScene3DEvaluator.IndexedMesh], materials: [SCNMaterial], reusingTopology previous: SCNGeometry?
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
        positions.append(SCNVector3(mesh.positions[i3], mesh.positions[i3 + 1], mesh.positions[i3 + 2]))
        normals.append(SCNVector3(mesh.normals[i3], mesh.normals[i3 + 1], mesh.normals[i3 + 2]))
        if previous == nil { uvs.append(CGPoint(x: mesh.uvs[i * 2], y: mesh.uvs[i * 2 + 1])) }
      }
      if previous == nil {
        let shifted = mesh.indices.map { $0 + baseOffset }
        elements.append(SCNGeometryElement(indices: shifted, primitiveType: .triangles))
      }
      if !materials.isEmpty {
        resolvedMats.append(materials[min(mesh.materialSlot, materials.count - 1)])
      }
    }
    let posSource = SCNGeometrySource(vertices: positions)
    let normSource = SCNGeometrySource(normals: normals)
    let uvSource = previous?.sources(for: .texcoord).first ?? SCNGeometrySource(textureCoordinates: uvs)
    let geometry = SCNGeometry(sources: [posSource, normSource, uvSource], elements: previous?.elements ?? elements)
    if !resolvedMats.isEmpty { geometry.materials = resolvedMats }
    return geometry
  }

  // MARK: GPU wave deformation (parity with Android `Scene3DGLView.VERT_SRC`)

  /// Static `(theta, phi, pole)` lattice for a `waveSphere`. Pair it with
  /// `waveSphereShaderModifier`: the GPU evaluates position and analytic normal every frame,
  /// so animating `wave.*` never rebuilds or re-uploads vertex buffers.
  public static func parametricWaveSphereGeometry(segments: Int, latSegments: Int, materials: [SCNMaterial]) -> SCNGeometry {
    // Same clamps as `BBAScene3DEvaluator.evaluateWaveSphereMesh` so tessellation matches the CPU path.
    let lon = max(8, segments)
    let lat = max(6, latSegments)
    let stride = lon + 1
    var positions = [SCNVector3]()
    var normals = [SCNVector3]()
    var uvs = [CGPoint]()
    positions.reserveCapacity((lat + 1) * stride)
    normals.reserveCapacity((lat + 1) * stride)
    uvs.reserveCapacity((lat + 1) * stride)
    for j in 0...lat {
      let v = Double(j) / Double(lat)
      let pole: Double = j == 0 ? 1 : (j == lat ? -1 : 0)
      for i in 0...lon {
        let u = Double(i) / Double(lon)
        positions.append(SCNVector3(v * .pi, u * .pi * 2.0, pole))
        normals.append(SCNVector3(0, 0, 1))
        uvs.append(CGPoint(x: u, y: v))
      }
    }
    var indices = [Int32]()
    indices.reserveCapacity(lat * lon * 6)
    for j in 0..<lat {
      for i in 0..<lon {
        let a = Int32(j * stride + i)
        let b = a + 1
        let c = a + Int32(stride)
        let d = c + 1
        indices.append(contentsOf: [a, c, b, b, c, d])
      }
    }
    let geometry = SCNGeometry(
      sources: [SCNGeometrySource(vertices: positions), SCNGeometrySource(normals: normals), SCNGeometrySource(textureCoordinates: uvs)],
      elements: [SCNGeometryElement(indices: indices, primitiveType: .triangles)]
    )
    if let first = materials.first { geometry.materials = [first] }
    geometry.shaderModifiers = [.geometry: waveSphereShaderModifier]
    return geometry
  }

  /// `.geometry` modifier turning the `(theta, phi, pole)` lattice into the deformed wave sphere.
  /// Uniforms: `bbaWave0 = (radiusXY, radiusZ, lobes, amplitude)`,
  /// `bbaWave1 = (phase, secondaryLobes, secondaryAmplitude, secondaryPhase)`.
  public static let waveSphereShaderModifier = """
  #pragma arguments
  float4 bbaWave0;
  float4 bbaWave1;
  #pragma body
  float theta = _geometry.position.x;
  float phi = _geometry.position.y;
  float pole = _geometry.position.z;
  float rxyBase = max(0.001, bbaWave0.x);
  float rzBase = max(0.001, bbaWave0.y);
  float k1 = bbaWave0.z; float a1 = bbaWave0.w; float p1 = bbaWave1.x;
  float k2 = bbaWave1.y; float a2 = bbaWave1.z; float p2 = bbaWave1.w;
  float st = sin(theta); float ct = cos(theta);
  float cp = cos(phi); float sp = sin(phi);
  float arg1 = k1 * phi + p1;
  float arg2 = k2 * phi + p2;
  float w = a1 * cos(arg1) + a2 * cos(arg2);
  float dw = -a1 * k1 * sin(arg1) - a2 * k2 * sin(arg2);
  float r = max(0.001, rxyBase + w * st) * st;
  float3 ln;
  if (pole > 0.5) {
    ln = float3(0.0, 0.0, 1.0);
  } else if (pole < -0.5) {
    ln = float3(0.0, 0.0, -1.0);
  } else {
    float tz = -rzBase * st;
    float drDTheta = (rxyBase + 2.0 * w * st) * ct;
    float drDPhi = dw * st * st;
    float tx = drDTheta * cp; float ty = drDTheta * sp;
    float bx = drDPhi * cp - r * sp; float by = drDPhi * sp + r * cp;
    float3 nn = float3(-tz * by, tz * bx, tx * by - ty * bx);
    float nl = length(nn);
    ln = nl > 1e-6 ? nn / nl : float3(0.0, 0.0, ct >= 0.0 ? 1.0 : -1.0);
  }
  _geometry.position = float4(r * cp, r * sp, rzBase * ct, 1.0);
  _geometry.normal = ln;
  """

  /// `.geometry` modifier projecting an unconformed local mesh onto a host `waveSphere` surface
  /// (`BBAScene3DEvaluator.evaluateConformedMesh`, on the GPU). `bbaWave0/1` carry the host's wave;
  /// `bbaConform = (offsetX, offsetY, conformOffset, 1/hostScaleX)`, `bbaConform2 = (1/hostScaleY, hostScaleZ, 0, 0)`.
  public static let waveConformShaderModifier = """
  #pragma arguments
  float4 bbaWave0;
  float4 bbaWave1;
  float4 bbaConform;
  float4 bbaConform2;
  #pragma body
  float3 ap = _geometry.position.xyz;
  float3 an = _geometry.normal;
  float rxyBase = max(0.001, bbaWave0.x);
  float rzBase = max(0.001, bbaWave0.y);
  float k1 = bbaWave0.z; float a1 = bbaWave0.w; float p1 = bbaWave1.x;
  float k2 = bbaWave1.y; float a2 = bbaWave1.z; float p2 = bbaWave1.w;
  float sx = (ap.x + bbaConform.x) * bbaConform.w;
  float sy = (ap.y + bbaConform.y) * bbaConform2.x;
  float rho = length(float2(sx, sy));
  float phi = rho > 1e-6 ? atan2(sy, sx) : 0.0;
  float waveOff = a1 * cos(k1 * phi + p1) + a2 * cos(k2 * phi + p2);
  float s;
  if (abs(waveOff) < 1e-5) {
    s = min(0.999, rho / rxyBase);
  } else {
    float disc = rxyBase * rxyBase + 4.0 * waveOff * rho;
    float rawS = disc >= 0.0 ? (-rxyBase + sqrt(disc)) / (2.0 * waveOff) : rho / max(0.001, rxyBase + waveOff);
    s = clamp(rawS, 0.0, 0.999);
  }
  float ct = sqrt(max(0.0, 1.0 - s * s));
  float surfZ = rzBase * ct * bbaConform2.y;
  float rEq = max(0.001, rxyBase + waveOff * s);
  float invREq2 = 1.0 / (rEq * rEq);
  float3 surfN = normalize(float3(sx * invREq2, sy * invREq2, ct / rzBase));
  float lift = ap.z + bbaConform.z;
  _geometry.position = float4(ap.x + surfN.x * lift, ap.y + surfN.y * lift, surfZ + surfN.z * lift, 1.0);
  if (abs(an.z) > 0.85) {
    _geometry.normal = surfN * (an.z >= 0.0 ? 1.0 : -1.0);
  } else {
    float3 bn = an + surfN * 0.25;
    float bl = length(bn);
    _geometry.normal = bl > 0.0 ? bn / bl : bn;
  }
  """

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
      let cx = CGFloat(width) * 0.5, cy = CGFloat(height) * 0.5
      let colors = [
        CGColor(red: 1, green: 1, blue: 1, alpha: 1),
        CGColor(red: 1, green: 0.98, blue: 0.94, alpha: 0.55),
        CGColor(red: 1, green: 1, blue: 1, alpha: 0),
      ] as CFArray
      if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 0.22, 1]) {
        ctx.drawRadialGradient(grad, startCenter: CGPoint(x: cx, y: cy), startRadius: 0, endCenter: CGPoint(x: cx, y: cy), endRadius: CGFloat(width) * 0.24, options: [])
      }
      func drawRay(angle: CGFloat, length: CGFloat, thickness: CGFloat) {
        ctx.saveGState()
        ctx.translateBy(x: cx, y: cy)
        ctx.rotate(by: angle)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: -length, y: 0))
        ctx.addQuadCurve(to: CGPoint(x: length, y: 0), control: CGPoint(x: 0, y: -thickness))
        ctx.addQuadCurve(to: CGPoint(x: -length, y: 0), control: CGPoint(x: 0, y: thickness))
        ctx.closePath()
        ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 0.92)
        ctx.fillPath()
        ctx.restoreGState()
      }
      drawRay(angle: 0, length: CGFloat(width) * 0.46, thickness: CGFloat(width) * 0.04)
      drawRay(angle: .pi * 0.5, length: CGFloat(width) * 0.46, thickness: CGFloat(width) * 0.04)
      drawRay(angle: .pi * 0.25, length: CGFloat(width) * 0.22, thickness: CGFloat(width) * 0.022)
      drawRay(angle: -.pi * 0.25, length: CGFloat(width) * 0.22, thickness: CGFloat(width) * 0.022)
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
  var frameProfiler: BBAScene3DFrameProfiler?
  fileprivate var furDevice: MTLDevice?
  fileprivate var furUploads: FurUploads?
  private static let transmissiveCategoryMask: Int = 1 << 1
  /// Fur shells and outline strands: drawn only by the fur technique's display-space pass (`furTechnique`).
  static let furCategoryMask: Int = 1 << 2
  let scnScene = SCNScene()
  let cameraNode = SCNNode()
  private let transmissionCameraNode = SCNNode()

  private(set) var sceneModel: BBAScene3D?
  private var scnNodes: [String: SCNNode] = [:]
  private var shadowNode: SCNNode?
  private var scnMaterials: [String: SCNMaterial] = [:]
  private var colorSlotMaterials: [String: [SCNMaterial]] = [:]
  private var textureSlotMaterials: [String: [SCNMaterial]] = [:]
  private var componentTextureMaterials: [String: [SCNMaterial]] = [:]
  private var lastSheetKeys: [String: String] = [:]
  private var transmissiveMaterials: [SCNMaterial] = []
  private var transmissiveNodes: [SCNNode] = []
  private var transmissionRenderer: SCNRenderer?
  private var transmissionColorTex: MTLTexture?
  private var transmissionDepthTex: MTLTexture?
  private var transmissionPixelSize: CGSize = .zero

  var hasTransmissive: Bool { !transmissiveNodes.isEmpty }

  /// When false, `waveSphere` and wave-conformed nodes fall back to per-frame CPU mesh rebuilds.
  /// Tests flip it to check that the GPU shader modifiers match the CPU evaluator.
  nonisolated(unsafe) static var gpuDeformEnabled = true
  /// `waveSphere` nodes drawn from a static lattice and deformed by `waveSphereShaderModifier`.
  private var gpuWaveNodes: Set<String> = []
  /// Nodes conformed to a `waveSphere`, projected onto it by `waveConformShaderModifier`.
  private var gpuConformNodes: Set<String> = []
  /// Unconformed local bounds of each GPU-conformed geometry, used to widen its culling box.
  private var conformLocalBounds: [String: (min: SCNVector3, max: SCNVector3)] = [:]
  private var lastDeformBounds: [String: [Double]] = [:]
  /// Non-transmissive materials drawn with the canonical shading model (`BBAScene3DShading`).
  private var canonicalMaterials: [String: SCNMaterial] = [:]
  /// Materials whose diffuse texture is tinted by their (slot) color: `bbaTint` tracks that color.
  private var tintedMaterialNames: Set<String> = []
  /// Signature of the `pose.materials` overrides applied last frame, so unchanged frames cost nothing.
  private var appliedPoseMaterialKeys: [String: String] = [:]
  /// Each furry material's fur pass materials (spec/scene3d.md §4.1, Fur), by material name: the shells', then the
  /// outline strands' (`furPasses`).
  private var furShellMaterials: [String: [SCNMaterial]] = [:]
  /// The same passes keyed by the base material, to dress any geometry that uses it.
  private var furShellsByBase: [ObjectIdentifier: [SCNMaterial]] = [:]
  /// The fur dressing of each furry node: its shell and outline strand nodes and their motion.
  private var furShellNodes: [ObjectIdentifier: FurDressing] = [:]
  /// Current pile length of each furry base material (animated by `pose.materials`), which sets its shells' lift.
  private var furLengthsByBase: [ObjectIdentifier: Double] = [:]
  /// Skinned nodes (spec/scene3d.md §5.5): deformed on the CPU from the shared evaluators whenever their joints move,
  /// bypassing the GPU wave/conform paths; fur shells then follow the skinned positions and normals.
  private var skinSources: [String: [BBAScene3DEvaluator.IndexedMesh]] = [:]
  private var skinnedNodes: Set<String> = []
  /// Spring particles and fixed-step clock of the scene's rig (spec/scene3d.md §6.3.1).
  private let rig = BBAScene3DRigState()
  private var springsEnabled = true

  /// True while a `springFollow` is still moving toward rest, so the host should keep drawing frames.
  var rigUnsettled: Bool { springsEnabled && !rig.settled }

  /// Turns `springFollow` lag on or off (off for Reduce Motion: springs then rest on their goals).
  func setSpringsEnabled(_ enabled: Bool) {
    guard springsEnabled != enabled else { return }
    springsEnabled = enabled
    rig.reset()
  }

  /// Solves rig constraints once for this frame, advancing springs on the rig clock (`rigTimeSec`, default media time).
  private func solveRig(_ pose: BBAScene3DEvaluatedPose, rigTimeSec: Double?) -> BBAScene3DEvaluatedPose {
    guard let model = sceneModel, !model.rigConstraints.isEmpty else { return pose }
    if !springsEnabled { return BBAScene3DRig.solve(model, pose: pose) }
    let now = rigTimeSec ?? CACurrentMediaTime()
    return BBAScene3DRig.solve(model, pose: pose, state: rig, dt: rig.advance(now))
  }

  /// Current motion fields (stiffness, damping, flow) of each furry base material.
  private var furMotionByBase: [ObjectIdentifier: BBAScene3DFurMotionMaterial] = [:]
  /// Current values (animated by `pose.materials`) of each furry base material, for its groom and outline strands.
  private var furSpecByBase: [ObjectIdentifier: BBAScene3DMaterial] = [:]
  /// The scene's starting pose with its node world matrices and fur colliders, for baking fur grooms (§4.1, Fur groom)
  /// and rooting skinned nodes' outline strands.
  private var furRest: (pose: BBAScene3DEvaluatedPose, worlds: [String: [Double]], colliders: [BBAScene3DFur.Collider])?
  /// Per-node fur springs (spec/scene3d.md §4.1, Fur motion), stepped by `stepFur`.
  private let furDynamics = BBAScene3DFurDynamics()
  /// Height in pixels of the viewport the scene is drawn into, which sets how many fur shells a pile needs
  /// (`BBAScene3DFur.shellCount`; 0 draws the minimum). Hosts set it from their drawable size.
  var minimumFurShells = BBAScene3DFur.minShells
  var furViewportHeight: Double = 0
  /// Fur only hangs under gravity: no wind and no swing from motion.
  var furReduceMotion = false
  /// Whether fur is still moving (a swing settling or a wind blowing): hosts keep stepping frames while true.
  var furAnimating: Bool { !furShellNodes.isEmpty && furDynamics.active }

  init() {
    scnScene.background.contents = BBAPlatformColor.clear
  }

  func configure(scene3d: BBAScene3D) {
    skinSources.removeAll()
    sceneModel = scene3d
    scnNodes.removeAll()
    scnMaterials.removeAll()
    colorSlotMaterials.removeAll()
    textureSlotMaterials.removeAll()
    componentTextureMaterials.removeAll()
    lastSheetKeys.removeAll()
    transmissiveMaterials.removeAll()
    transmissiveNodes.removeAll()
    gpuWaveNodes.removeAll()
    gpuConformNodes.removeAll()
    canonicalMaterials.removeAll()
    tintedMaterialNames.removeAll()
    appliedPoseMaterialKeys.removeAll()
    furShellMaterials.removeAll()
    furShellsByBase.removeAll()
    furShellNodes.removeAll()
    furLengthsByBase.removeAll()
    furMotionByBase.removeAll()
    furSpecByBase.removeAll()
    furRest = nil
    furDynamics.reset()
    conformLocalBounds.removeAll()
    lastDeformBounds.removeAll()
    skinnedNodes.removeAll()
    rig.reset()
    for child in scnScene.rootNode.childNodes { child.removeFromParentNode() }
    scnScene.lightingEnvironment.contents = Self.studioEnvironmentImage(for: scene3d.environment)
    scnScene.lightingEnvironment.intensity = scene3d.environment == .dramaticDark ? 1.35 : 1.0

    let camera = SCNCamera()
    camera.fieldOfView = CGFloat(scene3d.camera.fov)
    camera.zNear = scene3d.camera.near
    camera.zFar = scene3d.camera.far
    camera.categoryBitMask = -1
    cameraNode.camera = camera
    cameraNode.position = SCNVector3(scene3d.camera.position.x, scene3d.camera.position.y, scene3d.camera.position.z)

    let transCamera = SCNCamera()
    transCamera.fieldOfView = CGFloat(scene3d.camera.fov)
    transCamera.zNear = scene3d.camera.near
    transCamera.zFar = scene3d.camera.far
    // The backdrop holds the opaque and translucent draws, not the fur (as on the web).
    transCamera.categoryBitMask = ~(Self.transmissiveCategoryMask | Self.furCategoryMask)
    transmissionCameraNode.camera = transCamera
    transmissionCameraNode.position = SCNVector3Zero
    transmissionCameraNode.eulerAngles = SCNVector3Zero
    if transmissionCameraNode.parent !== cameraNode {
      transmissionCameraNode.removeFromParentNode()
      cameraNode.addChildNode(transmissionCameraNode)
    }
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
      let makeMaterial = { BBAScene3DShapeFactory.pbrMaterial(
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
        sheen: CGFloat(matSpec.sheen),
        sheenColor: matSpec.sheenColor,
        sheenRoughness: CGFloat(matSpec.sheenRoughness),
        anisotropy: CGFloat(matSpec.anisotropy),
        anisotropyRotation: CGFloat(matSpec.anisotropyRotation),
        fur: CGFloat(matSpec.fur),
        furDensity: CGFloat(matSpec.furDensity),
        furClump: CGFloat(matSpec.furClump),
        furCurl: CGFloat(matSpec.furCurl),
        furComb: CGFloat(matSpec.furComb),
        transmission: CGFloat(matSpec.transmission),
        ior: CGFloat(matSpec.ior),
        thickness: CGFloat(matSpec.thickness),
        dispersion: CGFloat(matSpec.dispersion),
        attenuationColor: matSpec.attenuationColor,
        attenuationDistance: CGFloat(matSpec.attenuationDistance),
        backdropImage: backdropImg,
        wrap: matSpec.wrap,
        doubleSided: matSpec.doubleSided
      ) }
      let mat = makeMaterial()
      var variants = [mat]
      let lobes = BBAScene3DShading.Lobes(matSpec)
      if lobes.fur > 0 {
        let passes = Self.furPasses.map { pass -> SCNMaterial in
          let m = makeMaterial()
          BBAScene3DShading.makeFurPass(m, pass: pass, lobes: lobes)
          return m
        }
        furShellMaterials[name] = passes
        furShellsByBase[ObjectIdentifier(mat)] = passes
        furLengthsByBase[ObjectIdentifier(mat)] = lobes.fur
        furMotionByBase[ObjectIdentifier(mat)] = BBAScene3DFurMotionMaterial(matSpec)
        furSpecByBase[ObjectIdentifier(mat)] = matSpec
        variants += passes
      }
      scnMaterials[name] = mat
      if matSpec.transmission > 0.001 {
        transmissiveMaterials.append(mat)
      } else {
        canonicalMaterials[name] = mat
        if proceduralImg != nil && shouldTint { tintedMaterialNames.insert(name) }
      }
      if let cSlot = matSpec.colorSlot { colorSlotMaterials[cSlot, default: []].append(contentsOf: variants) }
      if let tSlot = matSpec.textureSlot { textureSlotMaterials[tSlot, default: []].append(contentsOf: variants) }
      if let compSlot = matSpec.componentTexture { componentTextureMaterials[compSlot, default: []].append(contentsOf: variants) }
    }

    let lightUniforms = BBAScene3DLightUniforms.pack(scene3d.lights)
    for mat in Array(canonicalMaterials.values) + transmissiveMaterials + furShellMaterials.values.flatMap({ $0 }) {
      BBAScene3DShading.bindScene(
        mat, lights: lightUniforms, environment: scene3d.environment, toneMapping: scene3d.toneMapping,
        dither: scene3d.dither)
    }

    for root in scene3d.nodes {
      scnScene.rootNode.addChildNode(buildNode(root))
    }
    syncFurShells(pose: nil)

    shadowNode = nil
    if let sh = scene3d.shadow, sh.enabled {
      let plane = SCNPlane(width: CGFloat(sh.radius * 2.0), height: CGFloat(sh.radius * 2.0))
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
    for name in skinnedNodes { lastSheetKeys[name] = nil }
    skinSources.removeAll()
    sceneModel = scene3d
    SCNTransaction.begin()
    SCNTransaction.disableActions = true
    for (name, spec) in scene3d.nodeMap {
      guard let node = scnNodes[name] else { continue }
      let p = BBAScene3DRig.pivotTranslation(node: spec, spec.base)
      node.position = SCNVector3(p.x, p.y, p.z)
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
      } else if let name = canonicalMaterials.first(where: { $0.value === mat })?.key, tintedMaterialNames.contains(name) {
        mat.setValue(NSValue(scnVector4: SCNVector4(rgba.red, rgba.green, rgba.blue, rgba.alpha)), forKey: "bbaTint")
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

  private func skinnedMeshes(_ scene: BBAScene3D, node: BBAScene3DNode, pose: BBAScene3DEvaluatedPose) -> [BBAScene3DEvaluator.IndexedMesh] {
    // These surfaces have identical shape and bind positions in every joint pose.
    guard node.type != .waveSphere, node.type != .extrude,
          node.morphTargetsVec2.isEmpty, node.morphTargetsVec3.isEmpty else {
      return BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: node, pose: pose, conform: false)
    }
    let source: [BBAScene3DEvaluator.IndexedMesh]
    if let cached = skinSources[node.name] {
      source = cached
      frameProfiler?.count("skin sources reused")
    } else {
      var bare = node
      bare.skin = nil
      source = BBAScene3DEvaluator.evaluateNodeMeshes(scene, node: bare, pose: pose, conform: false)
      skinSources[node.name] = source
    }
    return BBAScene3DRig.skinMeshes(scene, node: node, pose: pose, meshes: source)
  }

  func applyPose(_ pose: BBAScene3DEvaluatedPose, cameraPositionOverride: BBAVec3? = nil, rigTimeSec: Double? = nil, furTimeSec: Double? = nil) {
    // Rig constraints are solved once per drawn frame, on the final pose (spec/scene3d.md §6.3.1).
    let profiler = frameProfiler
    let opened = profiler?.beginFrame() ?? false
    defer { profiler?.endFrame(opened) }
    profiler?.begin("rig solve")
    let pose = solveRig(pose, rigTimeSec: rigTimeSec)
    profiler?.end()
    profiler?.begin("pose apply / node transforms")
    SCNTransaction.begin()
    SCNTransaction.disableActions = true

    let camPos = cameraPositionOverride ?? pose.cameraPosition
    cameraNode.position = SCNVector3(camPos.x, camPos.y, camPos.z)
    // Aim at `camera.lookAt` like the web/Android look-at view matrix (world +Y up).
    cameraNode.simdLook(
      at: SIMD3<Float>(Float(pose.cameraLookAt.x), Float(pose.cameraLookAt.y), Float(pose.cameraLookAt.z)),
      up: SIMD3<Float>(0, 1, 0),
      localFront: SIMD3<Float>(0, 0, -1)
    )
    applyPoseMaterials(pose.materials)
    cameraNode.camera?.fieldOfView = CGFloat(pose.cameraFov)
    transmissionCameraNode.camera?.fieldOfView = CGFloat(pose.cameraFov)

    for (name, t) in pose.nodes {
      guard let node = scnNodes[name] else { continue }
      // SceneKit composes T · R · S; the pivot (spec/scene3d.md §5.5) folds into the translation `t + p − R·S·p`.
      let p = BBAScene3DRig.pivotTranslation(node: sceneModel?.nodeMap[name], t)
      node.position = SCNVector3(p.x, p.y, p.z)
      node.eulerAngles = SCNVector3(t.rotateX, t.rotateY, t.rotateZ)
      node.scale = SCNVector3(t.scaleX, t.scaleY, t.scaleZ)
      node.isHidden = !t.visible
    }

    profiler?.end()
    profiler?.begin("dynamic meshes")
    if let model = sceneModel {
      for (name, spec) in model.nodeMap {
        guard let node = scnNodes[name] else { continue }
        let t = pose.nodes[name] ?? spec.base
        if skinnedNodes.contains(name) {
          // Re-skinned on the CPU only when its joints (or its own wave, morphs or `d`) moved.
          guard t.visible else { continue }
          let morphKey = t.morphWeights.sorted(by: { $0.key < $1.key }).map { "\($0.key)=\(Int(($0.value * 1000).rounded()))" }.joined(separator: ",")
          let waveKey = [t.waveLobes, t.waveAmplitude, t.wavePhase, t.waveSecondaryLobes, t.waveSecondaryAmplitude, t.waveSecondaryPhase]
            .map { String(Int(($0 * 1000).rounded())) }.joined(separator: ",")
          let key = "skin:\(BBAScene3DRig.skinKey(model, node: spec, pose: pose))|\(waveKey)|\(morphKey)|\(t.d ?? "")|\(t.materials?.joined(separator: ",") ?? "")"
          if lastSheetKeys[name] != key {
            lastSheetKeys[name] = key
            profiler?.begin("skinning")
            let previous = skinSources[name] == nil ? nil : node.geometry
            let meshes = skinnedMeshes(model, node: spec, pose: pose).filter { !$0.indices.isEmpty }
            profiler?.end()
            if !meshes.isEmpty {
              let matNames = (t.materials?.isEmpty == false ? t.materials! : spec.materials)
              profiler?.begin("base skin geometry")
              node.geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: meshes, materials: matNames.compactMap { scnMaterials[$0] }, reusingTopology: previous)
              profiler?.count("geometries created")
              profiler?.count("meshes rebuilt")
              profiler?.end()
            }
          }
          continue
        }
        if spec.type == .peelingSheet {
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
            profiler?.begin("buffer upload / geometry rebuild")
            node.geometry = BBAScene3DShapeFactory.peelingSheetGeometry(mesh: mesh, frontMaterial: frontMat, backMaterial: backMat)
            profiler?.count("geometries created")
            profiler?.count("meshes rebuilt")
            profiler?.end()
          }
        } else if t.visible && gpuWaveNodes.contains(name) {
          // Deformed on the GPU: only four floats of uniforms change per frame.
          if let geometry = node.geometry {
            if let override = t.materials?.first.flatMap({ scnMaterials[$0] }), geometry.firstMaterial !== override {
              geometry.materials = [override]
            }
            updateWaveSphereDeform(geometry, name: name, spec: spec, t: t)
          }
        } else if t.visible && gpuConformNodes.contains(name), let hostName = spec.conformTo, let host = model.nodeMap[hostName] {
          // Projected onto the host wave on the GPU: re-extrude only when the SVG `d` or morph weights change.
          let morphKey = t.morphWeights.sorted(by: { $0.key < $1.key }).map { "\($0.key)=\(Int(($0.value * 1000).rounded()))" }.joined(separator: ",")
          let key = "gpuConform:\(t.d ?? ""):\(morphKey)"
          if lastSheetKeys[name] != key {
            lastSheetKeys[name] = key
            let meshes = BBAScene3DEvaluator.evaluateNodeMeshes(model, node: spec, pose: pose, conform: false)
            if !meshes.isEmpty {
              let matNames = (t.materials?.isEmpty == false ? t.materials! : spec.materials)
              profiler?.begin("buffer upload / geometry rebuild")
              let geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: meshes, materials: matNames.compactMap { scnMaterials[$0] })
              profiler?.count("geometries created")
              profiler?.count("meshes rebuilt")
              conformLocalBounds[name] = geometry.boundingBox
              lastDeformBounds[name] = nil
              geometry.shaderModifiers = [.geometry: BBAScene3DShapeFactory.waveConformShaderModifier]
              node.geometry = geometry
              profiler?.end()
            }
          }
          if let geometry = node.geometry {
            updateWaveConformDeform(geometry, name: name, spec: spec, t: t, host: host, hostT: pose.nodes[hostName] ?? host.base)
          }
        } else if t.visible && (spec.type == .waveSphere || spec.conformTo != nil || (spec.type == .extrude && t.d != nil) || ((spec.type == .mesh || spec.type == .lathe || spec.type == .tube) && (!spec.morphTargetsVec3.isEmpty || !spec.morphTargetsVec2.isEmpty))) {
          let morphKey = t.morphWeights.sorted(by: { $0.key < $1.key }).map { "\($0.key)=\(Int(($0.value * 1000).rounded()))" }.joined(separator: ",")
          let targetKey: String
          if let ct = spec.conformTo, let targetNode = model.nodeMap[ct] {
            let tt = pose.nodes[ct] ?? targetNode.base
            targetKey = "\(Int((tt.translateX * 1000).rounded())):\(Int((tt.translateY * 1000).rounded())):\(Int((tt.scaleX * 1000).rounded())):\(Int((tt.scaleY * 1000).rounded())):\(Int((tt.scaleZ * 1000).rounded())):\(Int((tt.waveLobes * 100).rounded())):\(Int((tt.wavePhase * 1000).rounded())):\(Int((tt.waveAmplitude * 1000).rounded())):\(Int((tt.waveSecondaryLobes * 100).rounded())):\(Int((tt.waveSecondaryPhase * 1000).rounded())):\(Int((tt.waveSecondaryAmplitude * 1000).rounded()))"
          } else {
            targetKey = ""
          }
          let key = "dyn:\(Int((t.translateX * 1000).rounded())):\(Int((t.translateY * 1000).rounded())):\(Int((t.waveLobes * 100).rounded())):\(Int((t.wavePhase * 1000).rounded())):\(Int((t.waveAmplitude * 1000).rounded())):\(Int((t.waveSecondaryLobes * 100).rounded())):\(Int((t.waveSecondaryPhase * 1000).rounded())):\(Int((t.waveSecondaryAmplitude * 1000).rounded())):\(t.d ?? ""):\(morphKey):\(targetKey)"
          if lastSheetKeys[name] != key {
            lastSheetKeys[name] = key
            let meshes = BBAScene3DEvaluator.evaluateNodeMeshes(model, node: spec, pose: pose)
            if !meshes.isEmpty {
              let matNames = (t.materials?.isEmpty == false ? t.materials! : spec.materials)
              let mats = matNames.compactMap { scnMaterials[$0] }
              profiler?.begin("buffer upload / geometry rebuild")
              node.geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: meshes, materials: mats)
              profiler?.count("geometries created")
              profiler?.count("meshes rebuilt")
              profiler?.end()
            }
          }
        }
      }
    }

    profiler?.end()
    profiler?.begin("pose apply / node transforms")
    if let shNode = shadowNode, let sh = sceneModel?.shadow, sh.enabled {
      // Same placement, lift and fade as the web/Android contact shadow.
      let rootT = pose.nodes[sceneModel?.nodes.first?.name ?? ""]
      let lift = max(0.0, (rootT?.translateY ?? 0) + (rootT?.translateZ ?? 0) * 0.2)
      let scale = 1.0 + lift * sh.liftScale
      shNode.position = SCNVector3(rootT?.translateX ?? 0, sh.offsetY, (rootT?.translateZ ?? 0) * 0.35)
      shNode.scale = SCNVector3(scale, scale, 1.0)
      shNode.opacity = CGFloat(max(0.04, sh.opacity / (1.0 + lift * 0.8)))
    }
    profiler?.end()
    syncFurShells(pose: pose)

    profiler?.begin("pose apply / node transforms")
    SCNTransaction.commit()
    profiler?.end()
    // The pose is a frame: the fur steps to it (web steps in every render).
    stepFur(timeSec: furTimeSec ?? CACurrentMediaTime())
  }

  func resetPeelCache() {
    lastSheetKeys.removeAll()
  }

  /// Applies animated material values (`pose.materials`, as web/Android read per draw) to canonical materials,
  /// restoring the document's values once a material is no longer overridden.
  private func applyPoseMaterials(_ overrides: [String: BBAScene3DMaterial]?) {
    guard let model = sceneModel else { return }
    let overrides = overrides ?? [:]
    if overrides.isEmpty && appliedPoseMaterialKeys.isEmpty { return }
    var names = Set(appliedPoseMaterialKeys.keys)
    names.formUnion(overrides.keys)
    for name in names {
      guard let mat = canonicalMaterials[name], let spec = overrides[name] ?? model.materials[name] else { continue }
      let key = overrides[name].map(Self.materialKey) ?? ""
      if appliedPoseMaterialKeys[name] == key { continue }
      if key.isEmpty { appliedPoseMaterialKeys[name] = nil } else { appliedPoseMaterialKeys[name] = key }
      if !(mat.diffuse.contents is BBAPlatformImage) && (spec.colorSlot == nil || overrides[name] != nil) {
        mat.diffuse.contents = BBAScene3DShapeFactory.platformColor(spec.color)
      }
      BBAScene3DShading.setMaterialUniforms(
        mat,
        tint: tintedMaterialNames.contains(name) ? spec.color : nil,
        roughness: spec.roughness,
        metalness: spec.metalness,
        emissive: spec.emissive,
        emissiveIntensity: spec.emissiveIntensity,
        opacity: spec.opacity,
        clearcoat: spec.clearcoat,
        iridescence: spec.iridescence,
        lobes: BBAScene3DShading.Lobes(spec)
      )
      if furShellMaterials[name] != nil {
        furLengthsByBase[ObjectIdentifier(mat)] = BBAScene3DShading.Lobes(spec).fur
        furMotionByBase[ObjectIdentifier(mat)] = BBAScene3DFurMotionMaterial(spec)
        furSpecByBase[ObjectIdentifier(mat)] = spec
      }
      for (i, shell) in (furShellMaterials[name] ?? []).enumerated() {
        if !(shell.diffuse.contents is BBAPlatformImage) && (spec.colorSlot == nil || overrides[name] != nil) {
          shell.diffuse.contents = BBAScene3DShapeFactory.platformColor(spec.color)
        }
        var lobes = BBAScene3DShading.Lobes(spec)
        lobes.furPass = Self.furPasses[i]
        BBAScene3DShading.setMaterialUniforms(
          shell,
          tint: tintedMaterialNames.contains(name) ? spec.color : nil,
          roughness: spec.roughness,
          metalness: spec.metalness,
          emissive: spec.emissive,
          emissiveIntensity: spec.emissiveIntensity,
          opacity: spec.opacity,
          clearcoat: spec.clearcoat,
          iridescence: spec.iridescence,
          lobes: lobes
        )
      }
    }
  }

  /// The fur pass materials of a furry material, in `furShellMaterials` order: the shells', then the outline strands'
  /// (BBAScene3DShading.makeFurPass).
  private static let furPasses: [BBAScene3DShading.FurPass] = [.shell, .strand]
  private static let furShellPassIndex = 0
  private static let furStrandPassIndex = 1

  /// One furry node's fur (spec/scene3d.md §4.1, Fur): `BBAScene3DFur.maxShells` shell nodes and the outline strands'
  /// node; `stepFur` shows as many shells as the pile needs, hands them all the node's motion, and orders the furry
  /// nodes back to front.
  private final class FurDressing {
    weak var node: SCNNode?
    weak var geometry: SCNGeometry?
    let length: Double
    /// What the groom and strands were built for (seam width, comb, and each furry slot's density and strands).
    let lookKey: String
    /// The base material whose stiffness, damping, flow, comb and curl move the node's coat (its first furry slot's).
    let motionBase: ObjectIdentifier
    let key: String
    let shells: [SCNNode]
    let strands: [SCNNode]
    var shellCount = 0
    /// The node's place in the back-to-front fur draw order (`stepFur`), -1 before the first frame.
    var rank = -1
    var uniforms: BBAScene3DFurMotionUniforms?
    /// The last `bbaFurStyle` and strand `bbaFurStrand` arguments handed over.
    var style: SCNVector4?
    var strandArgs: SCNVector4?
    /// For a skinned node: what its fur keeps to follow the skin from pose to pose (`reskinFur`).
    var skin: FurSkin?

    init(
      node: SCNNode, geometry: SCNGeometry, length: Double, lookKey: String, motionBase: ObjectIdentifier,
      shells: [SCNNode], strands: [SCNNode]
    ) {
      self.node = node
      self.geometry = geometry
      self.length = length
      self.lookKey = lookKey
      self.motionBase = motionBase
      self.key = node.name.map { "\($0)#\(ObjectIdentifier(node).hashValue)" } ?? "\(ObjectIdentifier(node).hashValue)"
      self.shells = shells
      self.strands = strands
    }
  }

  /// A posed shell or outline mesh. UVs, strand attributes and triangle indices are immutable.
  private final class FurSurface {
    let buffer: MTLBuffer
    let elements: [SCNGeometryElement]
    let uploads: FurUploads
    let sources: [SCNGeometrySource]

    init?(device: MTLDevice, uploads: FurUploads, vertexCount count: Int, uv: SCNGeometrySource,
          strandAttributes: [SCNGeometrySource] = [], elements: [SCNGeometryElement]) {
      let stride = 13 * MemoryLayout<Float>.stride
      guard count > 0, let buffer = device.makeBuffer(length: count * stride, options: .storageModeShared) else { return nil }
      self.buffer = buffer
      self.uploads = uploads
      self.elements = elements
      func source(_ format: MTLVertexFormat, _ semantic: SCNGeometrySource.Semantic, _ offset: Int) -> SCNGeometrySource {
        SCNGeometrySource(buffer: buffer, vertexFormat: format, semantic: semantic, vertexCount: count,
                          dataOffset: offset * MemoryLayout<Float>.stride, dataStride: stride)
      }
      sources = [source(.float3, .vertex, 0), source(.float3, .normal, 3), uv,
                 source(.float2, .texcoord, 9), source(.float2, .texcoord, 11)] + strandAttributes + [source(.float3, .tangent, 6)]
    }

    deinit { uploads.discard(buffer) }

    func update(_ write: (MTLBuffer) -> Void) -> Bool {
      guard let staging = buffer.device.makeBuffer(length: buffer.length, options: .storageModeShared) else { return false }
      write(staging)
      uploads.stage(staging, for: buffer)
      return true
    }

    /// Write only unpublished buffers on the CPU. Later poses reach the live buffer through a renderer-ordered blit.
    static func fill<T: BinaryFloatingPoint>(_ buffer: MTLBuffer, _ positions: [T], _ normals: [T], _ tangents: [T],
                                             _ groom: [Float], vertexOffset: Int = 0) {
      let out = buffer.contents().bindMemory(to: Float.self, capacity: buffer.length / MemoryLayout<Float>.stride)
      for i in 0..<(positions.count / 3) {
        let start = (vertexOffset + i) * 13
        for c in 0..<3 {
          out[start + c] = Float(positions[i * 3 + c])
          out[start + 3 + c] = Float(normals[i * 3 + c])
          out[start + 6 + c] = Float(tangents[i * 3 + c])
        }
        for c in 0..<4 { out[start + 9 + c] = groom[i * 4 + c] }
      }
    }
  }

  /// What a skinned node's fur keeps so a re-skinned pose moves it instead of rebuilding it (web reskinNodeMeshes):
  /// the mesh's shape (a skin keeps its vertices and triangles), its tangent weld, what its groom is baked for, and its
  /// outline strands, whose roots ride the skin.
  private final class FurSkin {
    let vertexCount: Int
    let primitiveCounts: [Int]
    let materials: [ObjectIdentifier]
    let uvs: [Double]
    let indices: [Int]
    let weld: [[Int]]
    let world: [Double]
    let nodeName: String
    let seam: Double
    let comb: Double
    var surface: FurSurface?
    var strands: FurStrandParts?

    init(
      mesh: FurMesh, geometry: SCNGeometry, weld: [[Int]], world: [Double], nodeName: String, seam: Double, comb: Double,
      strands: FurStrandParts?
    ) {
      vertexCount = mesh.positions.count / 3
      primitiveCounts = geometry.elements.map(\.primitiveCount)
      materials = geometry.materials.map(ObjectIdentifier.init)
      uvs = mesh.uvs
      indices = mesh.elements.flatMap { $0 }
      self.weld = weld
      self.world = world
      self.nodeName = nodeName
      self.seam = seam
      self.comb = comb
      self.strands = strands
    }
  }

  /// Keeps every furry node dressed in fur (spec/scene3d.md §4.1, Fur): child nodes drawing the node's surface again
  /// as shells, innermost first after the opaque pass, each with one fur pass material per furry slot (shells draw
  /// nothing for the others), then outline strands (`BBAScene3DFur.buildStrands`) for every slot whose `furStrands`
  /// is above zero. The fur geometry modifier (BBAScene3DShaderSource.furShellGeometryModifier and
  /// furStrandGeometryModifier) lifts and bends them on the GPU, from arguments set on each shell's and strand
  /// geometry's own SCNGeometry (`stepFur`), so every furry node moves on its own, and from the groom
  /// (`BBAScene3DFur.buildGroom`) baked into their vertices from the scene's starting pose. Rebuilt when the node's
  /// geometry, pile length, seam width, comb or strand density changes. GPU-deformed geometry (wave spheres and meshes
  /// conformed onto them, whose positions are lattice coordinates) gets neither shells nor strands. Hit testing
  /// never sees them.
  ///
  /// A skinned node's re-skinned geometry (same vertices and triangles) keeps its dressing (`reskinFur`): the groom is
  /// re-baked for the new pose and the outline strands, grown once on the skin in the scene's starting pose, ride it.
  ///
  /// SceneKit's primitives (SCNSphere, SCNBox, SCNTorus…) keep a unit template in their sources and shape it from
  /// their parameters at draw time, so for them the fur starts from the evaluator's mesh of the node instead,
  /// which needs a pose: `configure` passes none and the first `applyPose` builds it.
  private func syncFurShells(pose: BBAScene3DEvaluatedPose?) {
    guard !furShellsByBase.isEmpty || !furShellNodes.isEmpty else { return }
    let profiler = frameProfiler
    profiler?.begin("fur strands/shells sync")
    defer { profiler?.end() }
    if furRest == nil, let model = sceneModel {
      let rest = BBAScene3DEvaluator.evaluateState(model, state: model.initialState)
      let worlds = BBAScene3DEvaluator.nodeWorldMatrices(model, pose: rest)
      furRest = (rest, worlds, BBAScene3DFur.colliders(nodes: model.nodes, worlds: worlds))
    }
    var seen = Set<ObjectIdentifier>()
    scnScene.rootNode.enumerateHierarchy { node, _ in
      guard node.name != Self.furShellNodeName, let geometry = node.geometry, geometry.shaderModifiers == nil else { return }
      let shellSets = geometry.materials.map { furShellsByBase[ObjectIdentifier($0)] }
      guard shellSets.contains(where: { $0 != nil }) else { return }
      let length = geometry.materials.compactMap { furLengthsByBase[ObjectIdentifier($0)] }.max() ?? 0
      let key = ObjectIdentifier(node)
      seen.insert(key)
      // The groom's seam width (web furGroomFor: the material's furSeam × fur × the node's mean world scale in the
      // starting pose) and comb, and each furry slot's strand density, which the dressing is built for.
      let restWorld = node.name.flatMap { furRest?.worlds[$0] }
      let motionSpec = geometry.materials.lazy.compactMap { self.furSpecByBase[ObjectIdentifier($0)] }.first
      var seam = 0.0
      if let w = restWorld, let m = motionSpec {
        let restScale = (BBAScene3DFur.hypot3(w[0], w[1], w[2]) + BBAScene3DFur.hypot3(w[4], w[5], w[6]) + BBAScene3DFur.hypot3(w[8], w[9], w[10])) / 3
        seam = m.furSeam * m.fur * restScale
      }
      let lookKey = ([seam, motionSpec?.furComb ?? 0] + geometry.materials.flatMap { mat -> [Double] in
        guard let m = self.furSpecByBase[ObjectIdentifier(mat)] else { return [] }
        return [m.furDensity, m.furStrands > 0 ? 1 : 0]
      }).map { String($0) }.joined(separator: "|")
      if let existing = furShellNodes[key], existing.length == length, existing.lookKey == lookKey {
        if existing.geometry === geometry {
          profiler?.count("fur parts reused", existing.shells.count + existing.strands.count)
          return
        }
        if let skin = existing.skin, reskinFur(existing, skin: skin, geometry: geometry) {
          profiler?.count("fur parts reused", existing.shells.count + existing.strands.count)
          return
        }
      }
      furShellNodes[key].map { ($0.shells + $0.strands).forEach { $0.removeFromParentNode() } }
      furShellNodes[key] = nil
      guard length > 0 else { return }
      var base = geometry
      if Self.isParametric(geometry) {
        guard let pose, let model = sceneModel, let name = node.name, let spec = model.nodeMap[name] else {
          seen.remove(key)
          return
        }
        // The evaluator's sphere and torus are hit-testing stand-ins, so the fur takes the web's tessellation of them
        // (strands are looked up from the interpolated surface point, so the facets must match web and Android).
        let meshes: [BBAScene3DEvaluator.IndexedMesh]
        switch spec.type {
        case .torus:
          meshes = [Self.torusMesh(radius: spec.radius, tubeRadius: spec.tubeRadius, segments: max(3, spec.segments), tubeSegments: max(3, spec.tubeSegments))]
        case .sphere:
          let lon = max(8, spec.segments)
          meshes = [Self.uvSphereMesh(radius: spec.radius, lon: lon, lat: max(6, Int((Double(lon) * 0.67).rounded())))]
        default:
          meshes = BBAScene3DEvaluator.evaluateNodeMeshes(model, node: spec, pose: pose)
        }
        guard !meshes.isEmpty else { return }
        base = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: meshes, materials: geometry.materials)
      }
      guard let mesh = Self.furMesh(base) else { return }
      guard let motionBase = base.materials.first(where: { furShellsByBase[ObjectIdentifier($0)] != nil }) else { return }
      let skinned = base === geometry && node.name.map { skinnedNodes.contains($0) } == true
      // The skin's tangents (web computeVertexTangents), so shells and strands comb (furFlow) the way web does.
      let weld = BBAScene3DFur.tangentWeld(positions: mesh.positions, normals: mesh.normals)
      let tangents = BBAScene3DFur.vertexTangents(
        positions: mesh.positions, normals: mesh.normals, uvs: mesh.uvs, indices: mesh.elements.flatMap { $0 }, weld: weld)
      // The groom (§4.1, Fur groom), baked with the starting pose's colliders (a skinned node re-bakes it for each
      // pose, `reskinFur`); none (no comb, full length, no strands) for a node the starting pose doesn't place.
      let groom = restWorld.map { w in
        profiler?.begin("fur groom bake")
        defer { profiler?.end() }
        profiler?.count("grooms rebuilt")
        return BBAScene3DFur.buildGroom(
          positions: mesh.positions, normals: mesh.normals, world: w, colliders: furRest?.colliders ?? [],
          node: node.name ?? "", seam: seam, comb: motionSpec?.furComb ?? 0)
      }
      let vertexCount = mesh.positions.count / 3
      let groomData = groom ?? (0..<vertexCount).flatMap { _ in [Float(0), 0, 0, 1] }
      // Shells read the groom from texture coordinate channels 1 and 2 (scene3d.scn-geometry.metal), so their sources
      // are the skin's position, normal, first UV channel and tangent, then the groom.
      let uv = base.sources(for: .texcoord).first ?? Self.floatSource(mesh.uvs.map(Float.init), semantic: .texcoord, components: 2)
      let surface: FurSurface?
      if skinned, let name = node.name, skinSources[name] != nil, let furDevice, let furUploads {
        surface = FurSurface(device: furDevice, uploads: furUploads, vertexCount: vertexCount, uv: uv, elements: base.elements)
        if let surface { FurSurface.fill(surface.buffer, mesh.positions, mesh.normals, tangents, groomData) }
      } else {
        surface = nil
      }
      let shellSources = surface?.sources ?? (base.sources(for: .vertex) + base.sources(for: .normal) + [uv]
        + Self.groomSources(groomData)
        + [base.sources(for: .tangent).first ?? Self.floatSource(tangents.map(Float.init), semantic: .tangent, components: 3)])
      let (lo, hi) = base.boundingBox
      let pad = Float(length)
      let bounds = (SCNVector3(Float(lo.x) - pad, Float(lo.y) - pad, Float(lo.z) - pad), SCNVector3(Float(hi.x) + pad, Float(hi.y) + pad, Float(hi.z) + pad))
      profiler?.begin("buffer upload / geometry rebuild")
      let shellTemplate = SCNGeometry(sources: shellSources, elements: base.elements)
      shellTemplate.materials = base.materials.map {
        furShellsByBase[ObjectIdentifier($0)]?[Self.furShellPassIndex] ?? Self.furHiddenMaterial
      }
      shellTemplate.shaderModifiers = [.geometry: BBAScene3DShaderSource.furShellGeometryModifier]
      shellTemplate.boundingBox = bounds
      profiler?.end()
      var shells: [SCNNode] = []
      for k in 0..<BBAScene3DFur.maxShells {
        // Hidden shells only need a node for ordering. Create their geometry when the pile grows on screen.
        let shellGeometry: SCNGeometry?
        if k == 0 {
          shellGeometry = shellTemplate
        } else if k < minimumFurShells {
          shellGeometry = shellTemplate.copy() as? SCNGeometry
        } else {
          shellGeometry = nil
        }
        if shellGeometry != nil { profiler?.count("geometries created") }
        let shell = SCNNode(geometry: shellGeometry)
        shell.name = Self.furShellNodeName
        shell.renderingOrder = Self.furRenderingOrder(rank: 0, part: k)
        shell.categoryBitMask = Self.furCategoryMask
        shells.append(shell)
      }
      let strandParts = groom.flatMap { g -> FurStrandParts? in
        // A skinned node's strands grow on its skin in the starting pose (web furSourceFor), so where they root doesn't
        // depend on the pose they were first drawn in, then ride the skin to this one.
        let rest = skinned ? self.restSkinMesh(node: node, like: mesh, materials: base.materials) : nil
        let source = rest ?? mesh
        let sourceTangents = rest.map {
          BBAScene3DFur.vertexTangents(positions: $0.positions, normals: $0.normals, uvs: $0.uvs, indices: $0.elements.flatMap { $0 }, weld: weld)
        } ?? tangents
        var parts = Self.furStrands(
          mesh: source, tangents: sourceTangents, groom: g,
          slots: base.materials.map { mat in
            self.furShellsByBase[ObjectIdentifier(mat)].flatMap { passes in
              self.furSpecByBase[ObjectIdentifier(mat)].map { (passes: passes, spec: $0) }
            }
          })
        if rest != nil { parts?.ride(positions: mesh.positions, normals: mesh.normals, tangents: tangents, groom: g) }
        if let surface, var posed = parts {
          posed.surface = FurSurface(device: surface.buffer.device, uploads: surface.uploads, vertexCount: posed.uvs.vectorCount,
                                     uv: posed.uvs, strandAttributes: posed.strand, elements: posed.elements)
          if let buffer = posed.surface?.buffer { posed.writeVertices(to: buffer) }
          return posed
        }
        return parts
      }
      let strands = strandParts.map { parts -> [SCNNode] in
        profiler?.begin("buffer upload / geometry rebuild")
        let g = SCNGeometry(sources: parts.sources(), elements: parts.elements)
        profiler?.count("geometries created")
        g.materials = parts.passes.map { $0[Self.furStrandPassIndex] }
        g.shaderModifiers = [.geometry: BBAScene3DShaderSource.furStrandGeometryModifier]
        g.boundingBox = bounds
        profiler?.end()
        let strand = SCNNode(geometry: g)
        strand.name = Self.furShellNodeName
        strand.renderingOrder = Self.furRenderingOrder(rank: 0, part: BBAScene3DFur.maxShells)
        strand.categoryBitMask = Self.furCategoryMask
        return [strand]
      } ?? []
      let dressing = FurDressing(
        node: node, geometry: geometry, length: length, lookKey: lookKey,
        motionBase: ObjectIdentifier(motionBase), shells: shells, strands: strands)
      if skinned, let w = restWorld, let name = node.name {
        dressing.skin = FurSkin(
          mesh: mesh, geometry: base, weld: weld, world: w, nodeName: name, seam: seam, comb: motionSpec?.furComb ?? 0,
          strands: strandParts)
        dressing.skin?.surface = surface
      }
      let initialStyle = SCNVector4(0, 0, Float(motionSpec?.furCurl ?? 0.25), Float(motionSpec?.furComb ?? 0))
      dressing.style = initialStyle
      for part in shells + strands {
        Self.setFurMotion(part.geometry, .zero)
        part.geometry?.setValue(NSValue(scnVector4: initialStyle), forKey: "bbaFurStyle")
      }
      setFurShell(dressing, count: minimumFurShells, density: motionSpec?.furDensity ?? 160)
      for strand in strands {
        strand.geometry?.setValue(NSValue(scnVector4: SCNVector4(Float(motionSpec?.furStrands ?? 0.5), 0, 1, 0)), forKey: "bbaFurStrand")
      }
      for part in shells + strands { node.addChildNode(part) }
      profiler?.count("fur parts rebuilt", shells.count + strands.count)
      furShellNodes[key] = dressing
    }
    for (key, entry) in furShellNodes where !seen.contains(key) {
      (entry.shells + entry.strands).forEach { $0.removeFromParentNode() }
      furShellNodes[key] = nil
    }
  }

  /// Moves a skinned node's fur onto its re-skinned geometry (web reskinNodeMeshes) instead of rebuilding it: the
  /// shells and strands keep their nodes and take geometry over the new skin, its tangents (from the kept weld) and its
  /// groom re-baked for the pose, and the outline strands keep their roots, which ride the skin. False when the
  /// geometry's shape changed (other vertices, triangles or materials), which rebuilds the dressing.
  private func reskinFur(_ entry: FurDressing, skin: FurSkin, geometry: SCNGeometry) -> Bool {
    guard geometry.elements.map(\.primitiveCount) == skin.primitiveCounts,
          geometry.materials.map(ObjectIdentifier.init) == skin.materials,
          let positions = Self.floats(geometry.sources(for: .vertex).first, components: 3),
          let normals = Self.floats(geometry.sources(for: .normal).first, components: 3),
          positions.count == skin.vertexCount * 3, normals.count == positions.count else { return false }
    // A new topology, or a host taking over the renderer delegate, requires a new dressing.
    let streamable = furDevice != nil && skinSources[skin.nodeName] != nil
    if streamable != (skin.surface != nil) { return false }
    if let surface = skin.surface, !zip(surface.elements, geometry.elements).allSatisfy({ $0 === $1 }) { return false }
    let tangents = BBAScene3DFur.vertexTangents(
      positions: positions, normals: normals, uvs: skin.uvs, indices: skin.indices, weld: skin.weld)
    frameProfiler?.begin("fur groom bake")
    let groom = BBAScene3DFur.buildGroom(
      positions: positions, normals: normals, world: skin.world, colliders: furRest?.colliders ?? [], node: skin.nodeName,
      seam: skin.seam, comb: skin.comb)
    frameProfiler?.end()
    frameProfiler?.count("grooms rebuilt")
    frameProfiler?.begin("buffer upload / geometry rebuild")
    defer { frameProfiler?.end() }
    let (lo, hi) = geometry.boundingBox
    let pad = Float(entry.length)
    let bounds = (SCNVector3(Float(lo.x) - pad, Float(lo.y) - pad, Float(lo.z) - pad), SCNVector3(Float(hi.x) + pad, Float(hi.y) + pad, Float(hi.z) + pad))
    let density = furSpecByBase[entry.motionBase]?.furDensity ?? 160
    // Populate strand arguments before exposing the replacement geometry to the render thread.
    func refit(_ part: SCNNode, sources: [SCNGeometrySource]) {
      guard let old = part.geometry else { return }
      let g = SCNGeometry(sources: sources, elements: old.elements)
      g.materials = old.materials
      g.shaderModifiers = old.shaderModifiers
      g.boundingBox = bounds
      if entry.strands.contains(where: { $0 === part }) {
        Self.setFurMotion(g, entry.uniforms ?? .zero)
        if let style = entry.style { g.setValue(NSValue(scnVector4: style), forKey: "bbaFurStyle") }
        let args = entry.strandArgs ?? SCNVector4(Float(furSpecByBase[entry.motionBase]?.furStrands ?? 0.5), 0, 1, 0)
        g.setValue(NSValue(scnVector4: args), forKey: "bbaFurStrand")
        g.setValue(NSValue(scnVector4: SCNVector4(0, Float(entry.length), 1, Float(density))), forKey: "bbaFurShell")
      }
      part.geometry = g
      frameProfiler?.count("geometries created")
    }
    // Streaming preserves each shell's geometry and uniforms. The immutable-source path refits the visible layers.
    frameProfiler?.begin("shell surface update")
    if let surface = skin.surface {
      guard surface.update({ FurSurface.fill($0, positions, normals, tangents, groom) }) else {
        frameProfiler?.end()
        return false
      }
      for shell in entry.shells { shell.geometry?.boundingBox = bounds }
      frameProfiler?.count("shell geometries reused", entry.shellCount)
    } else if let first = entry.shells.first {
      var shellSources = geometry.sources(for: .vertex) + geometry.sources(for: .normal)
      shellSources.append(geometry.sources(for: .texcoord).first ?? Self.floatSource(skin.uvs.map(Float.init), semantic: .texcoord, components: 2))
      shellSources += Self.groomSources(groom)
      shellSources.append(geometry.sources(for: .tangent).first ?? Self.floatSource(tangents.map(Float.init), semantic: .tangent, components: 3))
      refit(first, sources: shellSources)
      for (i, shell) in entry.shells.enumerated().dropFirst() {
        if i < entry.shellCount {
          shell.geometry = first.geometry?.copy() as? SCNGeometry
          frameProfiler?.count("geometries created")
        } else {
          shell.geometry = nil
        }
      }
    }
    frameProfiler?.end()
    frameProfiler?.begin("outline strand update")
    skin.strands?.ride(positions: positions, normals: normals, tangents: tangents, groom: groom)
    if let parts = skin.strands, let surface = parts.surface {
      guard surface.update(parts.writeVertices) else {
        frameProfiler?.end()
        return false
      }
      for strand in entry.strands { strand.geometry?.boundingBox = bounds }
      frameProfiler?.count("outline geometries reused", entry.strands.count)
    } else if let sources = skin.strands?.sources() {
      for strand in entry.strands { refit(strand, sources: sources) }
    }
    frameProfiler?.end()
    entry.geometry = geometry
    if skin.surface == nil {
      let count = entry.shellCount
      entry.shellCount = 0
      setFurShell(entry, count: max(count, minimumFurShells), density: density)
      if entry.uniforms == nil {
        for shell in entry.shells { Self.setFurMotion(shell.geometry, .zero) }
      }
    }
    return true
  }

  /// A skinned node's mesh skinned to the scene's starting pose, in the vertex layout of `mesh` (its skin in another
  /// pose), or nil when it doesn't share that layout.
  private func restSkinMesh(node: SCNNode, like mesh: FurMesh, materials: [SCNMaterial]) -> FurMesh? {
    guard let model = sceneModel, let rest = furRest?.pose, let name = node.name, let spec = model.nodeMap[name] else { return nil }
    let meshes = BBAScene3DEvaluator.evaluateNodeMeshes(model, node: spec, pose: rest, conform: false).filter { !$0.indices.isEmpty }
    guard !meshes.isEmpty,
          let restMesh = Self.furMesh(BBAScene3DShapeFactory.indexedMeshGeometry(meshes: meshes, materials: materials)),
          restMesh.positions.count == mesh.positions.count,
          restMesh.elements.map(\.count) == mesh.elements.map(\.count) else { return nil }
    return restMesh
  }

  /// Steps every furry node's fur motion to `timeSec` (a monotonic clock, seconds) from its presentation world
  /// transform, and hands each shell and strand geometry the node's motion: once per rendered frame, as web does in
  /// each render. Also shows as many shells as each pile needs at its distance (`BBAScene3DFur.shellCount`), and hands
  /// over the comb and curl (`bbaFurStyle`) and the outline strands' amount, pixel size and world scale
  /// (`bbaFurStrand`).
  func stepFur(timeSec: Double) {
    guard !furShellNodes.isEmpty else {
      furDynamics.endFrame(seen: [])
      return
    }
    let profiler = frameProfiler
    let opened = profiler?.beginFrame() ?? false
    profiler?.begin("fur strands/shells sync")
    defer { profiler?.end(); profiler?.endFrame(opened) }
    let cam = cameraNode.presentation.simdWorldPosition
    let fov = Double(cameraNode.camera?.fieldOfView ?? 30)
    let radiansPerPixel = (2 * tan((fov * Double.pi) / 360)) / max(1, furViewportHeight)
    var seen = Set<String>()
    SCNTransaction.begin()
    SCNTransaction.disableActions = true
    // Furry nodes draw back to front (web sorts its fur queue by distance), each node's shells then its strands.
    let ranked = furShellNodes.values.compactMap { entry -> (entry: FurDressing, distance: Float)? in
      guard let node = entry.node else { return nil }
      return (entry, simd_length(simd_make_float3(node.presentation.simdWorldTransform.columns.3) - cam))
    }.sorted { $0.distance != $1.distance ? $0.distance > $1.distance : $0.entry.key < $1.entry.key }
    for (rank, item) in ranked.enumerated() where item.entry.rank != rank {
      item.entry.rank = rank
      for (k, shell) in item.entry.shells.enumerated() { shell.renderingOrder = Self.furRenderingOrder(rank: rank, part: k) }
      for strand in item.entry.strands {
        strand.renderingOrder = Self.furRenderingOrder(rank: rank, part: BBAScene3DFur.maxShells)
      }
    }
    for entry in furShellNodes.values {
      guard let node = entry.node, !Self.isHiddenInScene(node) else { continue }
      seen.insert(entry.key)
      let w = node.presentation.simdWorldTransform
      let world = [w.columns.0, w.columns.1, w.columns.2, w.columns.3].flatMap { [Double($0.x), Double($0.y), Double($0.z), Double($0.w)] }
      let u = furDynamics.motion(
        key: entry.key, world: world, material: furMotionByBase[entry.motionBase] ?? BBAScene3DFurMotionMaterial(),
        wind: sceneModel?.wind, timeSec: timeSec, reduceMotion: furReduceMotion)
      let scale = (simd_length(simd_make_float3(w.columns.0)) + simd_length(simd_make_float3(w.columns.1)) + simd_length(simd_make_float3(w.columns.2))) / 3
      let distance = Double(simd_length(simd_make_float3(w.columns.3) - cam))
      let spec = furSpecByBase[entry.motionBase]
      let count = BBAScene3DFur.shellCount(
        pileLength: entry.length * Double(scale), distance: distance, fovDeg: fov, viewportHeight: furViewportHeight, minimum: minimumFurShells)
      if count != entry.shellCount { setFurShell(entry, count: count, density: spec?.furDensity ?? 160) }
      if entry.uniforms != u {
        entry.uniforms = u
        for part in entry.shells.prefix(count) + entry.strands { Self.setFurMotion(part.geometry, u) }
      }
      let style = SCNVector4(0, 0, Float(spec?.furCurl ?? 0.25), Float(spec?.furComb ?? 0))
      if entry.style.map({ !SCNVector4EqualToVector4($0, style) }) ?? true {
        entry.style = style
        for part in entry.shells + entry.strands { part.geometry?.setValue(NSValue(scnVector4: style), forKey: "bbaFurStyle") }
      }
      let strandArgs = SCNVector4(Float(spec?.furStrands ?? 0.5), Float(radiansPerPixel), scale, 0)
      if !entry.strands.isEmpty, entry.strandArgs.map({ !SCNVector4EqualToVector4($0, strandArgs) }) ?? true {
        entry.strandArgs = strandArgs
        for part in entry.strands { part.geometry?.setValue(NSValue(scnVector4: strandArgs), forKey: "bbaFurStrand") }
      }
    }
    SCNTransaction.commit()
    furDynamics.endFrame(seen: seen)
  }

  /// Forgets the fur's motion, so the next frame starts it at rest.
  func resetFurMotion() {
    furDynamics.reset()
    for entry in furShellNodes.values { entry.uniforms = nil }
  }

  /// Shows the first `count` shells of a dressing at heights 1/count … 1 and hides the rest, each told the shell step
  /// 1/count (`bbaFurStrand.w`, the GL uFurLook.y). Shells shown again pick up the current motion, which hidden
  /// shells don't track. Outline strands get their pass flag and strand density (`bbaFurShell`).
  private func setFurShell(_ entry: FurDressing, count: Int, density: Double) {
    let previous = entry.shellCount
    entry.shellCount = count
    for (i, shell) in entry.shells.enumerated() {
      shell.isHidden = i >= count
      guard i < count else { continue }
      if shell.geometry == nil {
        shell.geometry = entry.shells.first?.geometry?.copy() as? SCNGeometry
        frameProfiler?.count("geometries created")
      }
      shell.geometry?.setValue(
        NSValue(scnVector4: SCNVector4(Float(i + 1) / Float(count), Float(entry.length), 0, Float(density))), forKey: "bbaFurShell")
      shell.geometry?.setValue(NSValue(scnVector4: SCNVector4(0, 0, 1, 1 / Float(count))), forKey: "bbaFurStrand")
      if i >= previous, let u = entry.uniforms { Self.setFurMotion(shell.geometry, u) }
      if i >= previous, let style = entry.style { shell.geometry?.setValue(NSValue(scnVector4: style), forKey: "bbaFurStyle") }
    }
    for strand in entry.strands {
      strand.geometry?.setValue(NSValue(scnVector4: SCNVector4(0, Float(entry.length), 1, Float(density))), forKey: "bbaFurShell")
    }
  }

  /// The fur draw order of part `part` (shell index, or `BBAScene3DFur.maxShells` for the outline strands) of the
  /// furry node `rank`-th from the back: every node's shells from the skin out, then its strands, a node at a time.
  private static func furRenderingOrder(rank: Int, part: Int) -> Int {
    1 + rank * (BBAScene3DFur.maxShells + 1) + part
  }

  /// The geometry modifier's motion arguments (scene3d.scn-geometry.metal), packed four to an argument.
  private static func setFurMotion(_ geometry: SCNGeometry?, _ u: BBAScene3DFurMotionUniforms) {
    func v(_ x: SIMD4<Double>) -> NSValue { NSValue(scnVector4: SCNVector4(Float(x.x), Float(x.y), Float(x.z), Float(x.w))) }
    geometry?.setValue(v(u.bend), forKey: "bbaFurBend")
    geometry?.setValue(v(u.swirl), forKey: "bbaFurSwirl")
    geometry?.setValue(v(u.wind), forKey: "bbaFurWind")
  }

  private static func isHiddenInScene(_ node: SCNNode) -> Bool {
    var n: SCNNode? = node
    while let current = n {
      if current.isHidden { return true }
      n = current.parent
    }
    return false
  }

  /// A geometry's vertex data and triangle lists, as the fur builders read them.
  private struct FurMesh {
    var positions: [Double]
    var normals: [Double]
    var uvs: [Double]
    /// Triangle vertex indices of each geometry element (empty for non-triangle elements).
    var elements: [[Int]]
  }

  private static func furMesh(_ g: SCNGeometry) -> FurMesh? {
    guard let positions = floats(g.sources(for: .vertex).first, components: 3),
          let normals = floats(g.sources(for: .normal).first, components: 3),
          positions.count == normals.count else { return nil }
    let count = positions.count / 3
    let uvs = floats(g.sources(for: .texcoord).first, components: 2).flatMap { $0.count == count * 2 ? $0 : nil }
      ?? [Double](repeating: 0, count: count * 2)
    let elements = g.elements.map { e -> [Int] in
      guard e.primitiveType == .triangles else { return [] }
      let n = e.primitiveCount * 3
      return e.data.withUnsafeBytes { raw -> [Int] in
        (0..<n).compactMap { i -> Int? in
          let offset = i * e.bytesPerIndex
          guard offset + e.bytesPerIndex <= raw.count else { return nil }
          switch e.bytesPerIndex {
          case 1: return Int(raw.load(fromByteOffset: offset, as: UInt8.self))
          case 2: return Int(raw.loadUnaligned(fromByteOffset: offset, as: UInt16.self))
          case 4: return Int(raw.loadUnaligned(fromByteOffset: offset, as: UInt32.self))
          default: return Int(raw.loadUnaligned(fromByteOffset: offset, as: UInt64.self))
          }
        }
        .filter { $0 < count }
      }
    }
    return FurMesh(positions: positions, normals: normals, uvs: uvs, elements: elements)
  }

  /// The groom (4 floats per vertex: local comb direction, length scale) as texture coordinate channels 1 (comb x,
  /// y) and 2 (comb z, length), which the fur geometry modifier reads as the GL aGroom: SceneKit has no free-form vertex
  /// attributes for shader modifiers, a color source would tint the diffuse color, and the tangent channel carries the
  /// skin's tangent for combing.
  private static func groomSources(_ groom: [Float]) -> [SCNGeometrySource] {
    var ch1: [Float] = [], ch2: [Float] = []
    ch1.reserveCapacity(groom.count / 2)
    ch2.reserveCapacity(groom.count / 2)
    for v in 0..<(groom.count / 4) {
      ch1 += [groom[v * 4], groom[v * 4 + 1]]
      ch2 += [groom[v * 4 + 2], groom[v * 4 + 3]]
    }
    return [floatSource(ch1, semantic: .texcoord, components: 2), floatSource(ch2, semantic: .texcoord, components: 2)]
  }

  /// The outline strands of a furry mesh (spec/scene3d.md §4.1, Fur strands; `BBAScene3DFur.buildStrands` over each
  /// furry slot whose `furStrands` is above zero, at that slot's density, with the mesh's groom): their sources, one
  /// element per such slot, and that slot's fur pass materials (nil: no slot grows strands).
  ///
  /// Each strand vertex's groom travels in texture coordinate channels 1 and 2 as the shells' does, and its (side,
  /// height along the strand) and (seed, length scale), the GL aStrand, in channels 3 and 4, which
  /// furStrandGeometryModifier reads.
  private static func furStrands(
    mesh: FurMesh, tangents: [Double], groom: [Float], slots: [(passes: [SCNMaterial], spec: BBAScene3DMaterial)?]
  ) -> FurStrandParts? {
    var uvs: [Float] = [], ch3: [Float] = [], ch4: [Float] = []
    var grown: [BBAScene3DFur.Strands] = []
    var elements: [SCNGeometryElement] = []
    var passesBySlot: [[SCNMaterial]] = []
    var vertexCount: UInt32 = 0
    guard !slots.isEmpty else { return nil }
    for (slot, indices) in mesh.elements.enumerated() {
      guard let entry = slots[min(slot, slots.count - 1)], entry.spec.furStrands > 0, !indices.isEmpty else { continue }
      let f = BBAScene3DFur.buildStrands(
        positions: mesh.positions, normals: mesh.normals, uvs: mesh.uvs, tangents: tangents, indices: indices,
        density: entry.spec.furDensity, groom: groom)
      guard f.count > 0 else { continue }
      let offset = vertexCount
      vertexCount += UInt32(f.positions.count / 3)
      uvs += f.uvs
      for v in 0..<(f.strand.count / 4) {
        ch3 += [f.strand[v * 4], f.strand[v * 4 + 1]]
        ch4 += [f.strand[v * 4 + 2], f.strand[v * 4 + 3]]
      }
      elements.append(SCNGeometryElement(indices: f.indices.map { $0 + offset }, primitiveType: .triangles))
      passesBySlot.append(entry.passes)
      grown.append(f)
    }
    guard !elements.isEmpty else { return nil }
    return FurStrandParts(
      grown: grown,
      uvs: floatSource(uvs, semantic: .texcoord, components: 2),
      strand: [floatSource(ch3, semantic: .texcoord, components: 2), floatSource(ch4, semantic: .texcoord, components: 2)],
      elements: elements,
      passes: passesBySlot)
  }

  /// A furry node's outline strands (`furStrands`): what each strand-growing slot grew, the sources that never change
  /// as the strands ride a skin (UVs and the GL aStrand), one element per such slot, and that slot's fur pass materials.
  private struct FurStrandParts {
    var grown: [BBAScene3DFur.Strands]
    var surface: FurSurface?

    /// Keep each material slot at the same vertex offset used by its geometry element.
    func writeVertices(to buffer: MTLBuffer) {
      var offset = 0
      for slot in grown {
        FurSurface.fill(buffer, slot.positions, slot.normals, slot.tangents, slot.groom, vertexOffset: offset)
        offset += slot.positions.count / 3
      }
    }
    let uvs: SCNGeometrySource
    let strand: [SCNGeometrySource]
    let elements: [SCNGeometryElement]
    let passes: [[SCNMaterial]]

    /// The strand geometry's sources: position, normal and UV, the groom (channels 1 and 2), the GL aStrand (channels 3
    /// and 4), then the tangent.
    @MainActor func sources() -> [SCNGeometrySource] {
      if let surface { return surface.sources }
      var positions: [Float] = [], normals: [Float] = [], tangents: [Float] = [], grooms: [Float] = []
      for f in grown {
        positions += f.positions
        normals += f.normals
        tangents += f.tangents
        grooms += f.groom
      }
      return [
        BBAScene3DGraph.floatSource(positions, semantic: .vertex, components: 3),
        BBAScene3DGraph.floatSource(normals, semantic: .normal, components: 3),
        uvs,
      ] + BBAScene3DGraph.groomSources(grooms) + strand + [BBAScene3DGraph.floatSource(tangents, semantic: .tangent, components: 3)]
    }

    /// Moves every strand's root onto the same mesh deformed (`BBAScene3DFur.updateStrandSurface`).
    mutating func ride(positions: [Double], normals: [Double], tangents: [Double], groom: [Float]) {
      for i in grown.indices {
        BBAScene3DFur.updateStrandSurface(&grown[i], positions: positions, normals: normals, tangents: tangents, groom: groom)
      }
    }
  }

  private static func floatSource(_ values: [Float], semantic: SCNGeometrySource.Semantic, components: Int) -> SCNGeometrySource {
    SCNGeometrySource(
      data: values.withUnsafeBufferPointer { Data(buffer: $0) }, semantic: semantic, vectorCount: values.count / components,
      usesFloatComponents: true, componentsPerVector: components, bytesPerComponent: 4, dataOffset: 0,
      dataStride: 4 * components)
  }

  /// A float vector source's first `components` components per vertex, flattened, or nil for any other layout.
  private static func floats(_ source: SCNGeometrySource?, components: Int) -> [Double]? {
    guard let source, source.usesFloatComponents, source.componentsPerVector >= components,
          source.bytesPerComponent == 4 || source.bytesPerComponent == 8 else { return nil }
    let size = source.bytesPerComponent
    return source.data.withUnsafeBytes { raw -> [Double]? in
      guard source.vectorCount == 0 || source.dataOffset + (source.vectorCount - 1) * source.dataStride + components * size <= raw.count else { return nil }
      var out = [Double]()
      out.reserveCapacity(source.vectorCount * components)
      for v in 0..<source.vectorCount {
        let base = source.dataOffset + v * source.dataStride
        for c in 0..<components {
          out.append(size == 4
            ? Double(raw.loadUnaligned(fromByteOffset: base + c * 4, as: Float.self))
            : raw.loadUnaligned(fromByteOffset: base + c * 8, as: Double.self))
        }
      }
      return out
    }
  }

  /// The sphere as web and Android tessellate it: poles on Y, `u` around Y from +X toward +Z.
  private static func uvSphereMesh(radius: Double, lon: Int, lat: Int) -> BBAScene3DEvaluator.IndexedMesh {
    var pos: [Double] = [], norm: [Double] = [], uv: [Double] = [], idx: [Int32] = []
    for j in 0...lat {
      let v = Double(j) / Double(lat)
      let st = sin(v * .pi), ct = cos(v * .pi)
      for i in 0...lon {
        let u = Double(i) / Double(lon)
        let n = [st * cos(u * 2 * .pi), ct, st * sin(u * 2 * .pi)]
        pos += n.map { $0 * radius }
        norm += n
        uv += [u, v]
      }
    }
    let stride = lon + 1
    for j in 0..<lat {
      for i in 0..<lon {
        let a = Int32(j * stride + i), c = a + Int32(stride)
        idx += [a, a + 1, c, a + 1, c + 1, c]
      }
    }
    return BBAScene3DEvaluator.IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
  }

  /// The torus as web, Android and SCNTorus draw it: the ring in the XZ plane around Y.
  private static func torusMesh(radius: Double, tubeRadius: Double, segments: Int, tubeSegments: Int) -> BBAScene3DEvaluator.IndexedMesh {
    var pos: [Double] = [], norm: [Double] = [], uv: [Double] = [], idx: [Int32] = []
    for i in 0...segments {
      let u = Double(i) / Double(segments)
      let cp = cos(u * 2 * .pi), sp = sin(u * 2 * .pi)
      for j in 0...tubeSegments {
        let v = Double(j) / Double(tubeSegments)
        let ct = cos(v * 2 * .pi), st = sin(v * 2 * .pi)
        let rr = radius + tubeRadius * ct
        pos += [rr * cp, tubeRadius * st, rr * sp]
        norm += [ct * cp, st, ct * sp]
        uv += [u, v]
      }
    }
    let stride = tubeSegments + 1
    for i in 0..<segments {
      for j in 0..<tubeSegments {
        let a = Int32(i * stride + j), b = Int32((i + 1) * stride + j)
        idx += [a, a + 1, b + 1, a, b + 1, b]
      }
    }
    return BBAScene3DEvaluator.IndexedMesh(positions: pos, normals: norm, uvs: uv, indices: idx, materialSlot: 0)
  }

  private static func isParametric(_ g: SCNGeometry) -> Bool {
    g is SCNSphere || g is SCNBox || g is SCNTorus || g is SCNCylinder || g is SCNPlane || g is SCNCone
      || g is SCNCapsule || g is SCNTube || g is SCNPyramid || g is SCNShape || g is SCNText || g is SCNFloor
  }

  private static let furShellNodeName = "bbaFurShell"

  /// Draws nothing: the non-furry slots of a fur shell.
  private static let furHiddenMaterial: SCNMaterial = {
    let m = SCNMaterial()
    m.colorBufferWriteMask = []
    m.writesToDepthBuffer = false
    return m
  }()

  private static func materialKey(_ m: BBAScene3DMaterial) -> String {
    let e = m.emissive
    return [m.color.red, m.color.green, m.color.blue, m.color.alpha, m.roughness, m.metalness, m.opacity, m.clearcoat,
            m.iridescence, m.emissiveIntensity, e.red, e.green, e.blue, m.sheen, m.sheenColor.red, m.sheenColor.green,
            m.sheenColor.blue, m.sheenRoughness, m.anisotropy, m.anisotropyRotation, m.fur, m.furDensity, m.furClump,
            m.furStiffness, m.furDamping, m.furFlow, m.furFlowRotation, m.furComb, m.furSeam, m.furCurl, m.furStrands]
      .map { String(Int(($0 * 10000).rounded())) }.joined(separator: ",")
  }

  private func isGpuConformed(_ spec: BBAScene3DNode) -> Bool {
    guard Self.gpuDeformEnabled, spec.skin == nil, let hostName = spec.conformTo, hostName != spec.name else { return false }
    return sceneModel?.nodeMap[hostName]?.type == .waveSphere
  }

  private static func waveVectors(radiusXY: Double, radiusZ: Double, t: BBAScene3DNodeTransform) -> (NSValue, NSValue) {
    (
      NSValue(scnVector4: SCNVector4(radiusXY, radiusZ, t.waveLobes, t.waveAmplitude)),
      NSValue(scnVector4: SCNVector4(t.wavePhase, t.waveSecondaryLobes, t.waveSecondaryAmplitude, t.waveSecondaryPhase))
    )
  }

  /// Overrides SceneKit's culling box (the lattice's raw `(theta, phi, pole)` bounds are meaningless),
  /// touching the geometry only when the box actually changes.
  private func setDeformBounds(_ geometry: SCNGeometry, name: String, min lo: SCNVector3, max hi: SCNVector3) {
    let packed = [Double(lo.x), Double(lo.y), Double(lo.z), Double(hi.x), Double(hi.y), Double(hi.z)]
    guard lastDeformBounds[name] != packed else { return }
    lastDeformBounds[name] = packed
    geometry.boundingBox = (lo, hi)
  }

  private func updateWaveSphereDeform(_ geometry: SCNGeometry, name: String, spec: BBAScene3DNode, t: BBAScene3DNodeTransform) {
    let (w0, w1) = Self.waveVectors(radiusXY: spec.radiusXY, radiusZ: spec.radiusZ, t: t)
    geometry.setValue(w0, forKey: "bbaWave0")
    geometry.setValue(w1, forKey: "bbaWave1")
    let r = max(0.001, spec.radiusXY) + abs(t.waveAmplitude) + abs(t.waveSecondaryAmplitude)
    let rz = max(0.001, spec.radiusZ)
    setDeformBounds(geometry, name: name, min: SCNVector3(-r, -r, -rz), max: SCNVector3(r, r, rz))
  }

  private func updateWaveConformDeform(
    _ geometry: SCNGeometry,
    name: String,
    spec: BBAScene3DNode,
    t: BBAScene3DNodeTransform,
    host: BBAScene3DNode,
    hostT: BBAScene3DNodeTransform
  ) {
    let (w0, w1) = Self.waveVectors(radiusXY: host.radiusXY, radiusZ: host.radiusZ, t: hostT)
    // Same zero-scale guard as `BBAScene3DEvaluator.evaluateConformedMesh`.
    let sx = hostT.scaleX != 0 ? hostT.scaleX : 1
    let sy = hostT.scaleY != 0 ? hostT.scaleY : 1
    geometry.setValue(w0, forKey: "bbaWave0")
    geometry.setValue(w1, forKey: "bbaWave1")
    geometry.setValue(
      NSValue(scnVector4: SCNVector4(t.translateX - hostT.translateX, t.translateY - hostT.translateY, spec.conformOffset, 1.0 / sx)),
      forKey: "bbaConform"
    )
    geometry.setValue(NSValue(scnVector4: SCNVector4(1.0 / sy, hostT.scaleZ, 0, 0)), forKey: "bbaConform2")
    guard let local = conformLocalBounds[name] else { return }
    let lift = max(abs(Double(local.min.z) + spec.conformOffset), abs(Double(local.max.z) + spec.conformOffset))
    let zTop = max(0.001, host.radiusZ) * abs(hostT.scaleZ) + lift
    setDeformBounds(
      geometry,
      name: name,
      min: SCNVector3(Double(local.min.x) - lift, Double(local.min.y) - lift, -zTop),
      max: SCNVector3(Double(local.max.x) + lift, Double(local.max.y) + lift, zTop)
    )
  }

  private func buildNode(_ spec: BBAScene3DNode) -> SCNNode {
    let node = SCNNode()
    node.name = spec.name
    let pivoted = BBAScene3DRig.pivotTranslation(node: spec, spec.base)
    node.position = SCNVector3(pivoted.x, pivoted.y, pivoted.z)
    node.eulerAngles = SCNVector3(spec.base.rotateX, spec.base.rotateY, spec.base.rotateZ)
    node.scale = SCNVector3(spec.base.scaleX, spec.base.scaleY, spec.base.scaleZ)
    node.isHidden = !spec.base.visible

    let mats = spec.materials.compactMap { scnMaterials[$0] }
    switch spec.type {
    case _ where spec.skin != nil && sceneModel != nil:
      // Skinned surfaces start from the shared evaluator's bind-pose mesh and are re-skinned on the CPU in
      // `applyPose`, so they skip SceneKit primitives and the GPU wave/conform paths.
      let rest = BBAScene3DEvaluatedPose(nodes: [:], cameraPosition: (0, 0, 0), cameraLookAt: (0, 0, 0), cameraFov: 30, peel: nil, materials: nil)
      let meshes = BBAScene3DEvaluator.evaluateNodeMeshes(sceneModel!, node: spec, pose: rest, conform: false).filter { !$0.indices.isEmpty }
      if !meshes.isEmpty { node.geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: meshes, materials: mats) }
      skinnedNodes.insert(spec.name)
    case .group, .peelingSheet, .joint:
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
    case .waveSphere where Self.gpuDeformEnabled && !spec.flatShading && spec.conformTo == nil:
      let geometry = BBAScene3DShapeFactory.parametricWaveSphereGeometry(segments: spec.segments, latSegments: spec.latSegments, materials: mats)
      updateWaveSphereDeform(geometry, name: spec.name, spec: spec, t: spec.base)
      node.geometry = geometry
      gpuWaveNodes.insert(spec.name)
    case .waveSphere:
      let wave = spec.wave ?? BBAScene3DWave()
      let mesh = BBAScene3DEvaluator.evaluateWaveSphereMesh(
        radiusXY: spec.radiusXY,
        radiusZ: spec.radiusZ,
        wave: wave,
        segments: spec.segments,
        latSegments: spec.latSegments,
        flatShading: spec.flatShading
      )
      node.geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: [mesh], materials: mats)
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
      // Built from the morphed path at the base `morphWeights` (web `buildSceneMeshes`).
      let mesh = BBAScene3DEvaluator.evaluateMorphedTubeMesh(
        path: spec.path,
        morphTargets: spec.morphTargetsVec3,
        morphWeights: spec.base.morphWeights,
        radius: spec.tubeRadius,
        segments: spec.segments,
        tubeSegments: spec.tubeSegments,
        closed: spec.closed,
        flatShading: spec.flatShading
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
    // The first `applyPose` swaps in the unconformed mesh with `waveConformShaderModifier` attached.
    if isGpuConformed(spec) { gpuConformNodes.insert(spec.name) }
    if let scene3d = sceneModel,
       spec.materials.contains(where: { (scene3d.materials[$0]?.transmission ?? 0) > 0.001 }) {
      node.renderingOrder = 100
      node.categoryBitMask = Self.transmissiveCategoryMask
      transmissiveNodes.append(node)
    }
    for child in spec.children {
      node.addChildNode(buildNode(child))
    }
    return node
  }

  /// The technique a furry scene draws through (spec/scene3d.md §4.1, Fur), or nil for a scene without fur, which
  /// draws exactly as before. Hosts set it as their view's or renderer's `technique` after `configure`.
  ///
  /// The web blends fur shells and outline strands (ONE, ONE_MINUS_SRC_ALPHA) as premultiplied display values into
  /// its non-sRGB canvas; SceneKit's drawable is sRGB, so its blending happens in linear light, where a thin coat over
  /// a dark background comes out too bright. The technique draws every node but the fur into a half-float target with
  /// its depth, then only the fur (`furCategoryMask`) into a second half-float target that SceneKit doesn't encode,
  /// cleared to 0 and tested against that depth without writing it, where the fur passes accumulate exactly what the
  /// web's fur pass adds to its canvas. A full-screen pass then lays that fur over the scene in display space, into
  /// the drawable (spec/shaders/scene3d.scn-fur-composite.metal).
  func furTechnique(device: MTLDevice?) -> SCNTechnique? {
    guard !furShellsByBase.isEmpty, let device, let library = Self.furCompositeLibrary(device: device) else { return nil }
    let technique = SCNTechnique(dictionary: [
      "passes": [
        "bbaScene": [
          "draw": "DRAW_SCENE",
          "excludeCategoryMask": Self.furCategoryMask,
          "outputs": ["color": "bbaSceneColor", "depth": "bbaSceneDepth"],
          "colorStates": ["clear": true, "clearColor": "0 0 0 0"],
          "depthStates": ["clear": true, "enableWrite": true],
        ],
        "bbaFur": [
          "draw": "DRAW_SCENE",
          "includeCategoryMask": Self.furCategoryMask,
          "outputs": ["color": "bbaFurColor", "depth": "bbaSceneDepth"],
          "colorStates": ["clear": true, "clearColor": "0 0 0 0"],
          "depthStates": ["clear": false, "enableWrite": false],
        ],
        "bbaFurComposite": [
          "draw": "DRAW_QUAD",
          "metalVertexShader": "bbaFurCompositeVertex",
          "metalFragmentShader": "bbaFurCompositeFragment",
          "inputs": ["bbaSceneColor": "bbaSceneColor", "bbaFurColor": "bbaFurColor"],
          "outputs": ["color": "COLOR"],
        ],
      ],
      "sequence": ["bbaScene", "bbaFur", "bbaFurComposite"],
      "targets": [
        "bbaSceneColor": ["type": "color", "format": "rgba16f"],
        "bbaFurColor": ["type": "color", "format": "rgba16f"],
        "bbaSceneDepth": ["type": "depth"],
      ],
    ])
    technique?.library = library
    return technique
  }

  /// The fur technique's Metal library, compiled once per device from BBAScene3DShaderSource.furCompositeLibrary.
  private static var furCompositeLibraries: [UInt64: MTLLibrary] = [:]

  private static func furCompositeLibrary(device: MTLDevice) -> MTLLibrary? {
    if let library = furCompositeLibraries[device.registryID] { return library }
    guard let library = try? device.makeLibrary(source: BBAScene3DShaderSource.furCompositeLibrary, options: nil) else {
      return nil
    }
    furCompositeLibraries[device.registryID] = library
    return library
  }

  /// Renders all non-transmissive geometry into an offscreen Metal texture and binds it to transmissive glass materials.
  func captureTransmissionTexture(
    device: MTLDevice?, commandQueue: MTLCommandQueue?, pixelSize: CGSize, waitUntilCompleted: Bool = false
  ) {
    guard hasTransmissive, let device, let commandQueue else { return }
    let w = max(256, Int((pixelSize.width * 0.5).rounded()))
    let h = max(256, Int((pixelSize.height * 0.5).rounded()))
    if transmissionColorTex == nil || Int(transmissionPixelSize.width) != w || Int(transmissionPixelSize.height) != h {
      // Half-float, mipmapped, premultiplied tone-mapped linear color (bbaOutputMode 1), like the web and Android
      // backdrop: dark refracted detail doesn't band when the glass brightens it, and mips give the bokeh blur.
      let cDesc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: w, height: h, mipmapped: true)
      cDesc.usage = [.renderTarget, .shaderRead]
      cDesc.storageMode = .private
      let dDesc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .depth32Float, width: w, height: h, mipmapped: false)
      dDesc.usage = .renderTarget
      dDesc.storageMode = .private
      transmissionColorTex = device.makeTexture(descriptor: cDesc)
      transmissionDepthTex = device.makeTexture(descriptor: dDesc)
      transmissionPixelSize = CGSize(width: w, height: h)
      if let cTex = transmissionColorTex {
        let prop = SCNMaterialProperty(contents: cTex)
        for mat in transmissiveMaterials {
          mat.setValue(prop, forKey: "bbaBackdrop")
          mat.setValue(Float(1.0), forKey: "bbaHasBackdrop")
        }
      }
    }
    guard let colorTex = transmissionColorTex, let depthTex = transmissionDepthTex else { return }
    if transmissionRenderer == nil {
      let r = SCNRenderer(device: device, options: nil)
      r.scene = scnScene
      r.autoenablesDefaultLighting = false
      transmissionRenderer = r
    }
    guard let renderer = transmissionRenderer else { return }
    // The backdrop pass writes tone-mapped linear color (SceneKit reads the uniforms while encoding, below).
    let backdropMaterials = Array(canonicalMaterials.values)
    for mat in backdropMaterials { mat.setValue(Float(1), forKey: "bbaOutputMode") }
    defer { for mat in backdropMaterials { mat.setValue(Float(0), forKey: "bbaOutputMode") } }
    // Use dedicated transmissionCameraNode with categoryBitMask excluding transmissive geometry —
    // zero isHidden mutations on the live scene graph so SCNView never drops a frame mid-drag.
    renderer.pointOfView = transmissionCameraNode

    if let cmdBuf = commandQueue.makeCommandBuffer() {
      let rpd = MTLRenderPassDescriptor()
      rpd.colorAttachments[0].texture = colorTex
      rpd.colorAttachments[0].loadAction = .clear
      rpd.colorAttachments[0].storeAction = .store
      rpd.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
      rpd.depthAttachment.texture = depthTex
      rpd.depthAttachment.loadAction = .clear
      rpd.depthAttachment.storeAction = .dontCare
      rpd.depthAttachment.clearDepth = 1.0
      renderer.render(
        atTime: 0,
        viewport: CGRect(x: 0, y: 0, width: w, height: h),
        commandBuffer: cmdBuf,
        passDescriptor: rpd
      )
      if let blit = cmdBuf.makeBlitCommandEncoder() {
        blit.generateMipmaps(for: colorTex)
        blit.endEncoding()
      }
      cmdBuf.commit()
      // Offscreen snapshots render on another queue, so they must not start before the backdrop is ready.
      if waitUntilCompleted { cmdBuf.waitUntilCompleted() }
    }
  }

  private static func studioEnvironmentImage(for env: BBAScene3DEnvironment) -> BBAPlatformImage? {
    let w = 512, h = 256
    guard let ctx = CGContext(
      data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    let bgColors: [CGColor]
    switch env {
    case .dramaticDark:
      bgColors = [CGColor(red: 0.05, green: 0.06, blue: 0.09, alpha: 1), CGColor(red: 0.015, green: 0.018, blue: 0.028, alpha: 1)]
    case .warmJewelry:
      bgColors = [CGColor(red: 1.0, green: 0.94, blue: 0.84, alpha: 1), CGColor(red: 0.42, green: 0.33, blue: 0.22, alpha: 1)]
    case .softPastel:
      bgColors = [CGColor(red: 0.92, green: 0.90, blue: 0.98, alpha: 1), CGColor(red: 0.65, green: 0.60, blue: 0.68, alpha: 1)]
    case .studio:
      bgColors = [CGColor(red: 0.94, green: 0.95, blue: 0.98, alpha: 1), CGColor(red: 0.44, green: 0.42, blue: 0.38, alpha: 1)]
    }
    if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: bgColors as CFArray, locations: [0, 1]) {
      ctx.drawLinearGradient(grad, start: CGPoint(x: 0, y: CGFloat(h)), end: CGPoint(x: 0, y: 0), options: [])
    }
    // Crisp high-contrast RoomEnvironment studio softbox strips for liquid-glass bevel reflections
    ctx.setFillColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.98)
    ctx.fill(CGRect(x: 64, y: 174, width: 120, height: 34))
    ctx.setFillColor(red: 0.86, green: 0.93, blue: 1.0, alpha: 0.92)
    ctx.fill(CGRect(x: 340, y: 146, width: 108, height: 28))
    ctx.setFillColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.85)
    ctx.fill(CGRect(x: 160, y: 222, width: 210, height: 18))
    ctx.setFillColor(red: 0.72, green: 0.82, blue: 0.96, alpha: 0.55)
    ctx.fill(CGRect(x: 40, y: 42, width: 180, height: 16))
    ctx.fill(CGRect(x: 290, y: 52, width: 160, height: 14))
    guard let cg = ctx.makeImage() else { return nil }
    #if canImport(AppKit) && !targetEnvironment(macCatalyst)
    return NSImage(cgImage: cg, size: NSSize(width: w, height: h))
    #else
    return UIImage(cgImage: cg)
    #endif
  }
}

// MARK: - Live SceneKit 3D View

/// The main thread publishes complete poses. SceneKit's render thread consumes the newest pose per surface.
private final class FurUploads {
  private let lock = NSLock()
  private var pending: [ObjectIdentifier: (MTLBuffer, MTLBuffer)] = [:]

  func stage(_ staging: MTLBuffer, for destination: MTLBuffer) {
    lock.withLock { pending[ObjectIdentifier(destination)] = (staging, destination) }
  }

  func discard(_ destination: MTLBuffer) {
    lock.withLock { pending[ObjectIdentifier(destination)] = nil }
  }

  func submit(on queue: MTLCommandQueue?) {
    lock.lock()
    guard !pending.isEmpty, let commands = queue?.makeCommandBuffer(), let blit = commands.makeBlitCommandEncoder() else {
      lock.unlock()
      return
    }
    let batch = pending
    pending.removeAll()
    lock.unlock()
    for (source, destination) in batch.values {
      blit.copy(from: source, sourceOffset: 0, to: destination, destinationOffset: 0, size: destination.length)
    }
    blit.endEncoding()
    commands.commit()
  }
}

#if os(iOS)
/// Samples completed SceneKit renders on the renderer thread. The view reads the scale on its display link.
private final class CoatFrameTiming: NSObject, SCNSceneRendererDelegate {
  let uploads = FurUploads()

  // The multipass fur technique receives frame updates even when it skips the per-scene render callbacks.
  func renderer(_ renderer: SCNSceneRenderer, updateAtTime time: TimeInterval) {
    uploads.submit(on: renderer.commandQueue)
  }

  private let lock = NSLock()
  private var previous: TimeInterval?
  private var elapsed = 0.0
  private var frames = 0
  private var fastWindows = 0
  private var level = 0
  private var sampling = false

  func setSampling(_ active: Bool) { lock.withLock { sampling = active } }

  var scale: CGFloat { lock.withLock { 1 - CGFloat(level) * 0.125 } }

  func reset(restoreQuality: Bool) {
    lock.withLock {
      previous = nil
      elapsed = 0
      frames = 0
      fastWindows = 0
      if restoreQuality { level = 0 }
    }
  }

  func renderer(_ renderer: SCNSceneRenderer, didRenderScene scene: SCNScene, atTime time: TimeInterval) {
    lock.withLock {
      guard sampling else { return }
      let last = previous
      previous = time
      guard let last else { return }
      let interval = time - last
      guard interval > 0, interval < 0.5 else {
        frames = 0
        elapsed = 0
        fastWindows = 0
        return
      }
      frames += 1
      elapsed += interval
      guard frames == 12 else { return }
      let average = elapsed / Double(frames)
      frames = 0
      elapsed = 0
      fastWindows = average <= 0.0175 ? fastWindows + 1 : 0
      if average > 0.020 { level = min(3, level + 1) }
      if fastWindows == 10 {
        level = max(0, level - 1)
        fastWindows = 0
      }
    }
  }
}
#endif

/// Native Metal-backed SceneKit view driven completely by a BrainblastAnimator `scene3d` document.
@MainActor
public final class BBAScene3DView: SCNView {
  private let graph = BBAScene3DGraph()
  weak var debugController: BBAScene3DController?

  public var frameProfiler: BBAScene3DFrameProfiler? {
    get { graph.frameProfiler }
    set { graph.frameProfiler = newValue }
  }
  /// Steps fur motion each display frame while the coat still moves after the pose that moved it stops, or a wind
  /// blows (spec/scene3d.md §4.1, Fur motion); nil while the fur rests.
  private var furClock: BBADisplayLinkClock?

  /// Fur only hangs under gravity, without wind or swing (spec/scene3d.md §4.1, Fur motion). Defaults to the
  /// system's Reduce Motion setting.
  public var reduceMotion: Bool = BBAScene3DView.systemReduceMotion {
    didSet {
      guard reduceMotion != oldValue else { return }
      graph.furReduceMotion = reduceMotion
      stepFur()
    }
  }

  static var systemReduceMotion: Bool {
    #if canImport(UIKit)
    return UIAccessibility.isReduceMotionEnabled
    #elseif canImport(AppKit)
    return NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    #else
    return false
    #endif
  }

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
    #if os(iOS)
    graph.minimumFurShells = 8
    #endif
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
    graph.furReduceMotion = reduceMotion
    #if canImport(UIKit)
    // Match the 120 Hz pose clock on ProMotion displays; SceneKit clamps to what the screen supports.
    preferredFramesPerSecond = 120
    #endif
  }

  public func configure(scene3d: BBAScene3D) {
    graph.configure(scene3d: scene3d)
    pointOfView = graph.cameraNode
    technique = graph.furTechnique(device: device)
    #if os(iOS)
    if technique == nil && delegate === coatTiming { delegate = nil }
    coatTiming.reset(restoreQuality: true)
    updateCoatRenderScale()
    #endif
    captureTransmissionIfNeeded()
    stepFur()
  }

  public func updateParams(scene3d: BBAScene3D) {
    graph.updateParams(scene3d: scene3d)
    captureTransmissionIfNeeded()
  }
  public func setSlotColor(_ rgba: BBARGBA, for slot: String) { graph.setSlotColor(rgba, for: slot, force: false) }
  public func setSlotColorForce(_ rgba: BBARGBA, for slot: String) { graph.setSlotColor(rgba, for: slot, force: true) }
  public func setSlotImage(_ image: BBAPlatformImage?, for slot: String) { graph.setSlotImage(image, for: slot) }
  public func setComponentTexture(_ spec: BBAComponentTexture, for name: String) { graph.setComponentTexture(spec, for: name) }
  public func applyPose(_ pose: BBAScene3DEvaluatedPose) {
    #if os(iOS)
    if technique != nil && delegate == nil { delegate = coatTiming }
    graph.furDevice = delegate === coatTiming ? device : nil
    graph.furUploads = delegate === coatTiming ? coatTiming.uploads : nil
    #endif
    graph.setSpringsEnabled(springsEnabled ?? !BBAPlayer.systemReduceMotion)
    updateFurViewport()
    graph.applyPose(pose)
    captureTransmissionIfNeeded()
    keepFurMoving()
  }
  public func resetPeelCache() { graph.resetPeelCache() }

  /// `springFollow` secondary motion on or off (spec/scene3d.md §6.3.1); nil (default) follows the system
  /// Reduce Motion setting, under which springs rest on their goals.
  public var springsEnabled: Bool? = nil

  /// True while a `springFollow` is still moving toward rest: the host should keep drawing frames.
  public var rigUnsettled: Bool { graph.rigUnsettled }

  /// Forgets the fur's motion, so the next frame starts it at rest.
  public func resetFurMotion() {
    graph.resetFurMotion()
    stepFur()
  }

  /// Steps the fur to now (the graph also steps in every `applyPose`), then keeps frames coming while it moves.
  private func stepFur() {
    updateFurViewport()
    graph.stepFur(timeSec: CACurrentMediaTime())
    keepFurMoving()
  }

  #if os(iOS)
  private let coatTiming = CoatFrameTiming()
  private var scaleBeforeCoat: CGFloat?

  /// A coat blends many full-surface passes. Limit the live drawable's pixel density
  /// while the fur technique is active; snapshots keep their requested pixel size.
  private func updateCoatRenderScale() {
    guard let window else { return }
    if technique != nil {
      let previous = scaleBeforeCoat ?? contentScaleFactor
      scaleBeforeCoat = previous
      #if targetEnvironment(simulator)
      let limit: CGFloat = 1
      #else
      let limit: CGFloat = 2
      #endif
      let target = min(previous, window.screen.scale, limit) * coatTiming.scale
      if contentScaleFactor != target { contentScaleFactor = target }
    } else if let previous = scaleBeforeCoat {
      contentScaleFactor = previous
      scaleBeforeCoat = nil
    }
  }
  #endif

  private func updateFurViewport() {
    graph.furViewportHeight = Double(bounds.height * backingScale)
  }

  private var backingScale: CGFloat {
    #if canImport(UIKit)
    return contentScaleFactor
    #elseif canImport(AppKit)
    return max(window?.backingScaleFactor ?? 2.0, 1)
    #else
    return 2.0
    #endif
  }

  /// Fur swings on after the pose that moved it stops, and wind never stops: while it moves, a display-linked clock
  /// steps it every frame (and SceneKit renders continuously, since shader arguments alone don't schedule a frame).
  private func keepFurMoving() {
    guard furClock == nil, !reduceMotion, window != nil, graph.furAnimating else { return }
    let clock = BBADisplayLinkClock()
    furClock = clock
    #if os(iOS)
    if delegate == nil { delegate = coatTiming }
    coatTiming.setSampling(true)
    #endif
    rendersContinuously = true
    clock.start { [weak self] in
      guard let self else { return }
      #if os(iOS)
      self.updateCoatRenderScale()
      self.updateFurViewport()
      #endif
      self.graph.stepFur(timeSec: CACurrentMediaTime())
      if !self.graph.furAnimating || self.reduceMotion || self.window == nil { self.stopFurClock() }
    }
  }

  private func stopFurClock() {
    furClock?.stop()
    furClock = nil
    #if os(iOS)
    coatTiming.setSampling(false)
    coatTiming.reset(restoreQuality: false)
    #endif
    rendersContinuously = false
  }

  #if canImport(UIKit)
  public override func layoutSubviews() {
    super.layoutSubviews()
    captureTransmissionIfNeeded()
    stepFur()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    #if os(iOS)
    updateCoatRenderScale()
    #endif
    debugController?.setPaused(window == nil)
    if window == nil { stopFurClock() } else { stepFur() }
  }
  #elseif canImport(AppKit)
  public override func layout() {
    super.layout()
    captureTransmissionIfNeeded()
    stepFur()
  }

  public override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    debugController?.setPaused(window == nil)
    if window == nil { stopFurClock() } else { stepFur() }
  }
  #endif

  private func captureTransmissionIfNeeded() {
    guard graph.hasTransmissive else { return }
    let scale: CGFloat
    #if canImport(UIKit)
    scale = contentScaleFactor
    #elseif canImport(AppKit)
    scale = window?.backingScaleFactor ?? 2.0
    #else
    scale = 2.0
    #endif
    let pw = bounds.width * max(scale, 1.0)
    let ph = bounds.height * max(scale, 1.0)
    guard pw >= 16, ph >= 16 else { return }
    graph.captureTransmissionTexture(
      device: device,
      commandQueue: commandQueue,
      pixelSize: CGSize(width: pw, height: ph)
    )
  }
}

// MARK: - Interactive Scene3D Controller

/// Observable controller driving any `BBAScene3D` document's states, transitions, peeling actions, orbit, and tap rules via `BBAPlayer`.
@MainActor
public final class BBAScene3DController: ObservableObject {
  public let document: BBADocument
  public private(set) var scene3d: BBAScene3D

  @Published public private(set) var currentState: String
  @Published public private(set) var isCustomOrbit: Bool = false
  @Published public private(set) var sceneVersion: Int = 0

  public private(set) var currentPose: BBAScene3DEvaluatedPose
  private var currentRestPose: BBAScene3DEvaluatedPose
  public var onPoseChanged: ((BBAScene3DEvaluatedPose) -> Void)?
  public var onSceneChanged: ((BBAScene3D) -> Void)?
  public var onCue: ((String, Double?) -> Void)?
  public var onEvent: ((String) -> Void)?

  private var orbitYaw: Double = 0
  private var orbitPitch: Double = 0
  private var activeDragYaw: Double = 0
  private var activeDragPitch: Double = 0

  private var transitionPlayer: BBAPlayer?
  private var transitionBlendingLoops: Bool = false
  private var actionPlayer: BBAPlayer?
  /// Ticks the idle loop in step with the display (a 60 Hz `Timer` beats against SceneKit's
  /// own display link and drops roughly every other frame).
  private var idleClock: BBADisplayLinkClock?
  private var isPaused: Bool = false
  private var idleTimeline: BBATimeline?
  private var idleTimelineName: String?
  private var idleSpeed: Double = 1.0
  private var idleStartTime: CFTimeInterval = CACurrentMediaTime()
  private var idleClockOrigins: [String: CFTimeInterval] = [:]
  private var resolveColor: BBAColorResolver?
  private var allParams: [String: Double] = [:]
  private var currentProps: [String: BBAPropValue] = [:]
  private var currentColorSlots: [String: BBARGBA] = [:]
  public private(set) var timelineParams: [String: Double] = [:]

  /// One animation layer's playback (spec/scene3d.md §6.7).
  private struct LayerRuntime {
    var layer: BBAScene3DLayer
    var timeline: String
    var prepared: BBATimeline
    var startTime: CFTimeInterval
    var fadeFrom: Double
    var fadeTo: Double
    var fadeStart: CFTimeInterval
    var fadeMs: Double
    var stopAfterFade: Bool
  }

  /// A layer now playing, as `playingLayers` reports it.
  public struct PlayingLayer: Sendable, Equatable {
    public let name: String
    public let timeline: String
    public let weight: Double
  }

  /// Animation layer playback, keyed by layer name.
  private var layerRuntimes: [String: LayerRuntime] = [:]
  /// The last pose drawn: `currentPose` with animation layers applied (rig constraints are solved by the view).
  private var shownPose: BBAScene3DEvaluatedPose?
  /// Clock (seconds) for layer playback and fades; tests swap in a virtual clock.
  var clockNow: () -> CFTimeInterval = { CACurrentMediaTime() }
  /// Asks the view whether a `springFollow` is still settling, so the frame loop keeps running until it rests.
  /// `BBAScene3DRepresentable` wires it to its `BBAScene3DView`; hosts with their own view set it themselves.
  public var isRigUnsettled: (() -> Bool)?

  public init(
    document: BBADocument,
    params: [String: Double] = [:],
    props: [String: BBAPropValue] = [:],
    resolveColor: BBAColorResolver? = nil,
    colorSlots: [String: BBARGBA] = [:]
  ) throws {
    self.document = document
    let effectiveResolver = resolveColor ?? document.theme?.colorResolver(BBATheme.appearance())
    self.resolveColor = effectiveResolver
    self.allParams = params
    self.currentProps = props
    self.currentColorSlots = colorSlots
    self.timelineParams = Self.filterDeclaredParams(params, for: document)
    let resolved = try BBAScene3DEvaluator.prepare(
      document,
      params: params,
      props: props,
      resolveColor: effectiveResolver,
      colorSlots: colorSlots
    )
    self.scene3d = resolved
    self.currentState = resolved.initialState
    let initial = BBAScene3DEvaluator.evaluateState(resolved, state: resolved.initialState)
    self.currentRestPose = initial
    self.currentPose = initial
    for layer in resolved.layers {
      if let tl = layer.timeline { _ = startLayer(layer.name, timeline: tl, weight: layer.weight, blendMs: 0) }
    }
    syncIdleLoop()
  }

  private static func filterDeclaredParams(_ params: [String: Double], for document: BBADocument) -> [String: Double] {
    var out: [String: Double] = [:]
    for (key, value) in params where key == "unit" || document.params[key] != nil {
      out[key] = value
    }
    return out
  }

  public func setProps(_ newProps: [String: BBAPropValue]) {
    for (k, v) in newProps { currentProps[k] = v }
    guard let updated = try? BBAScene3DEvaluator.prepare(
      document,
      params: allParams,
      props: currentProps,
      resolveColor: resolveColor,
      colorSlots: currentColorSlots
    ) else { return }
    self.scene3d = updated
    adoptRebuiltScene()
    if transitionPlayer == nil && actionPlayer == nil {
      currentRestPose = BBAScene3DEvaluator.evaluateState(
        updated,
        state: currentState,
        orbitYaw: orbitYaw + activeDragYaw,
        orbitPitch: orbitPitch + activeDragPitch
      )
      currentPose = applyActiveLoop(to: currentRestPose)
    }
    self.sceneVersion += 1
    self.onSceneChanged?(updated)
    present()
  }

  public func updateParams(_ params: [String: Double], colorSlots: [String: BBARGBA] = [:]) {
    self.allParams = params
    if !colorSlots.isEmpty { self.currentColorSlots = colorSlots }
    self.timelineParams = Self.filterDeclaredParams(params, for: document)
    guard let updated = try? BBAScene3DEvaluator.prepare(
      document,
      params: params,
      props: currentProps,
      resolveColor: resolveColor,
      colorSlots: currentColorSlots
    ) else { return }
    self.scene3d = updated
    adoptRebuiltScene()
    if transitionPlayer == nil && actionPlayer == nil {
      currentRestPose = BBAScene3DEvaluator.evaluateState(
        updated,
        state: currentState,
        orbitYaw: orbitYaw + activeDragYaw,
        orbitPitch: orbitPitch + activeDragPitch
      )
      currentPose = applyActiveLoop(to: currentRestPose)
    }
    self.sceneVersion += 1
    self.onSceneChanged?(updated)
    present()
  }

  public func snap(to state: String) {
    transitionPlayer?.stop()
    transitionPlayer = nil
    transitionBlendingLoops = false
    actionPlayer?.stop()
    actionPlayer = nil
    clearOrbitInternal()
    currentState = state
    syncIdleLoop()
    currentRestPose = BBAScene3DEvaluator.evaluateState(scene3d, state: state)
    currentPose = applyActiveLoop(to: currentRestPose)
    present()
  }

  public func transition(to targetState: String) {
    actionPlayer?.stop()
    actionPlayer = nil
    let wasBlendingLoops = transitionBlendingLoops
    transitionPlayer?.stop()
    transitionPlayer = nil
    transitionBlendingLoops = false

    let fromState = currentState
    let prevLoopName = idleTimelineName
    let startRest = currentRestPose
    let startBase = currentPose
    clearOrbitInternal()
    currentState = targetState

    guard let rule = BBAScene3DEvaluator.findTransition(scene3d, from: fromState, to: targetState),
          document.timelines[rule.timeline] != nil else {
      syncIdleLoop()
      currentRestPose = BBAScene3DEvaluator.evaluateState(scene3d, state: targetState)
      currentPose = applyActiveLoop(to: currentRestPose)
      present()
      return
    }

    prepareActiveLoopTimeline()
    let sharedLoop = !wasBlendingLoops && prevLoopName != nil && prevLoopName == idleTimelineName && idleTimeline != nil
    transitionBlendingLoops = !sharedLoop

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
        let endRest = BBAScene3DEvaluator.evaluateState(
          self.scene3d,
          state: targetState,
          orbitYaw: self.orbitYaw + self.activeDragYaw,
          orbitPitch: self.orbitPitch + self.activeDragPitch
        )
        let restPose = BBAScene3DEvaluator.evaluateTransitionToPose(
          self.scene3d,
          startPose: startRest,
          endPose: endRest,
          frame: frame,
          targetName: targetName
        )
        let basePose: BBAScene3DEvaluatedPose
        if sharedLoop {
          basePose = self.applyActiveLoop(to: restPose)
        } else {
          let liveEnd = self.applyActiveLoop(to: endRest)
          basePose = BBAScene3DEvaluator.evaluateTransitionToPose(
            self.scene3d,
            startPose: startBase,
            endPose: liveEnd,
            frame: frame,
            targetName: targetName
          )
        }
        self.currentRestPose = restPose
        self.currentPose = basePose
        self.present()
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
        guard let self else { return }
        self.transitionPlayer = nil
        self.transitionBlendingLoops = false
        self.currentRestPose = BBAScene3DEvaluator.evaluateState(
          self.scene3d,
          state: targetState,
          orbitYaw: self.orbitYaw + self.activeDragYaw,
          orbitPitch: self.orbitPitch + self.activeDragPitch
        )
        self.syncIdleLoop()
      }
      self.transitionPlayer = player
      player.play()
    } catch {
      NSLog("BrainblastAnimator: Failed to start scene3d transition \(rule.timeline): \(error)")
      transitionBlendingLoops = false
      currentRestPose = BBAScene3DEvaluator.evaluateState(scene3d, state: targetState)
      currentPose = applyActiveLoop(to: currentRestPose)
      present()
      syncIdleLoop()
    }
  }

  public func runAction(
    _ name: String,
    params runtimeParams: [String: Double] = [:],
    onComplete: (() -> Void)? = nil
  ) {
    guard let action = scene3d.actions[name] else { return }
    if let required = action.requireState, currentState != required { return }
    actionPlayer?.stop()
    actionPlayer = nil

    let fallbackPose = BBAScene3DEvaluator.evaluateState(scene3d, state: currentState)
    let evaluateLiveBase: () -> BBAScene3DEvaluatedPose = { [weak self] in
      guard let self else { return fallbackPose }
      let rest = BBAScene3DEvaluator.evaluateState(
        self.scene3d,
        state: self.currentState,
        orbitYaw: self.orbitYaw + self.activeDragYaw,
        orbitPitch: self.orbitPitch + self.activeDragPitch
      )
      if let tl = self.idleTimeline, tl.duration > 0 {
        let elapsed = max(0.0, CACurrentMediaTime() - self.idleStartTime)
        let f = (elapsed * tl.fps * self.idleSpeed).truncatingRemainder(dividingBy: tl.duration)
        let idleFrame = tl.sample(atFrame: f)
        return BBAScene3DEvaluator.evaluateIdleFrame(self.scene3d, basePose: rest, frame: idleFrame)
      }
      return rest
    }
    let startLivePose = currentPose
    let mergedParams = timelineParams.merging(
      BBAScene3DEvaluator.resolveActionParams(scene3d, action: action, runtimeParams: runtimeParams)
    ) { _, new in new }
    let blendIn = BBAComponent.resolveBlendConfig(action.blendIn, theme: document.theme)
    let startTime = Date()
    do {
      let player = try BBAPlayer(
        document: document,
        timeline: action.timeline,
        layers: [:],
        params: mergedParams,
        scene: nil,
        resolveColor: resolveColor
      )
      player.onFrame { [weak self] frame, _ in
        guard let self else { return }
        var pose = BBAScene3DEvaluator.evaluateActionFrame(
          self.scene3d,
          basePose: evaluateLiveBase(),
          action: action,
          frame: frame
        )
        if let blendIn {
          let elapsedMs = Date().timeIntervalSince(startTime) * 1000.0
          let rawP = min(1.0, max(0.0, elapsedMs / blendIn.durationMs))
          if rawP < 1.0 {
            let w = blendIn.easing.progress(rawP, segmentSeconds: blendIn.durationMs / 1000.0)
            pose = BBAScene3DEvaluator.blendPoses(self.scene3d, from: startLivePose, to: pose, weight: w)
          }
        }
        self.currentPose = pose
        self.present()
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
        if action.then != "hold" {
          if let nextState = action.then, nextState != "resumeStateTimeline", self.scene3d.states[nextState] != nil {
            self.transition(to: nextState)
          } else {
            self.currentPose = evaluateLiveBase()
            self.present()
          }
        }
        onComplete?()
      }
      self.actionPlayer = player
      player.play()
    } catch {
      NSLog("BrainblastAnimator: Failed to start scene3d action \(action.timeline): \(error)")
      currentPose = evaluateLiveBase()
      present()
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
    present()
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

  public func handleTap(normalizedX: Double, normalizedY: Double = 0.5, aspect: Double = 1.0) {
    let hit = BBAScene3DEvaluator.raycast(scene3d, pose: currentPose, normalizedX: normalizedX, normalizedY: normalizedY, aspect: aspect)
    guard let rule = BBAScene3DEvaluator.matchTap(
      scene3d,
      currentState: currentState,
      normalizedX: normalizedX,
      normalizedY: normalizedY,
      hitChain: hit?.ancestors ?? []
    ) else {
      return
    }
    if let to = rule.transitionTo { transition(to: to) }
    if let actionName = rule.action {
      let params = scene3d.actions[actionName].map {
        BBAScene3DEvaluator.resolveActionParams(scene3d, action: $0, tapParams: rule.params)
      } ?? [:]
      runAction(actionName, params: params)
    }
    if let emit = rule.emit { onEvent?(emit) }
  }

  public func stop() {
    transitionPlayer?.stop()
    transitionPlayer = nil
    actionPlayer?.stop()
    actionPlayer = nil
    idleClock?.stop()
    idleClock = nil
  }

  // MARK: Animation layers (spec/scene3d.md §6.7)

  /// Plays `timeline` (default: the layer's own) on animation layer `name`, fading its weight in over `blendMs`.
  /// Returns false for an unknown layer or timeline.
  @discardableResult
  public func playLayer(_ name: String, timeline: String? = nil, blendMs: Double = 0, weight: Double? = nil) -> Bool {
    guard let layer = scene3d.layers.first(where: { $0.name == name }), let tl = timeline ?? layer.timeline else { return false }
    let ok = startLayer(name, timeline: tl, weight: max(0, min(1, weight ?? layer.weight)), blendMs: blendMs)
    if ok { present() }
    return ok
  }

  /// Fades animation layer `name` out over `blendMs` and stops it.
  public func stopLayer(_ name: String, blendMs: Double = 0) {
    guard var rt = layerRuntimes[name] else { return }
    let now = clockNow()
    let ms = max(0, blendMs)
    if ms <= 0 {
      layerRuntimes[name] = nil
    } else {
      rt.fadeFrom = layerWeight(rt, at: now)
      rt.fadeTo = 0
      rt.fadeStart = now
      rt.fadeMs = ms
      rt.stopAfterFade = true
      layerRuntimes[name] = rt
    }
    present()
  }

  /// Moves animation layer `name`'s weight (0–1) to `weight` over `blendMs`.
  public func setLayerWeight(_ name: String, _ weight: Double, blendMs: Double = 0) {
    guard var rt = layerRuntimes[name] else { return }
    let now = clockNow()
    rt.fadeFrom = layerWeight(rt, at: now)
    rt.fadeTo = max(0, min(1, weight))
    rt.fadeStart = now
    rt.fadeMs = max(0, blendMs)
    rt.stopAfterFade = false
    layerRuntimes[name] = rt
    present()
  }

  /// Names, timelines and current weights of the layers now playing, in document order.
  public var playingLayers: [PlayingLayer] {
    let now = clockNow()
    return scene3d.layers.compactMap { layer in
      layerRuntimes[layer.name].map { PlayingLayer(name: $0.layer.name, timeline: $0.timeline, weight: layerWeight($0, at: now)) }
    }
  }

  /// The pose last drawn: `currentPose` with animation layers applied (the view then solves the rig on it).
  public var presentedPose: BBAScene3DEvaluatedPose { shownPose ?? currentPose }

  private func startLayer(_ name: String, timeline: String, weight: Double, blendMs: Double) -> Bool {
    guard let layer = scene3d.layers.first(where: { $0.name == name }), document.timelines[timeline] != nil else { return false }
    guard let prepared = BBAPreparer.prepare(document, timeline: timeline, params: timelineParams, resolveColor: resolveColor).timeline else {
      return false
    }
    let now = clockNow()
    let prev = layerRuntimes[name]
    let from = prev.map { layerWeight($0, at: now) } ?? 0
    layerRuntimes[name] = LayerRuntime(
      layer: layer,
      timeline: timeline,
      prepared: prepared,
      startTime: prev?.timeline == timeline ? prev!.startTime : now,
      fadeFrom: blendMs > 0 ? from : weight,
      fadeTo: weight,
      fadeStart: now,
      fadeMs: max(0, blendMs),
      stopAfterFade: false
    )
    return true
  }

  private func layerWeight(_ rt: LayerRuntime, at now: CFTimeInterval) -> Double {
    if rt.fadeMs <= 0 { return rt.fadeTo }
    let u = min(1, max(0, (now - rt.fadeStart) * 1000 / rt.fadeMs))
    return rt.fadeFrom + (rt.fadeTo - rt.fadeFrom) * u
  }

  private func hasActiveLayers() -> Bool {
    layerRuntimes.values.contains { BBAScene3DEvaluator.layerActive($0.layer, state: currentState) }
  }

  /// Applies every playing layer, in document order, on top of `pose`.
  private func layeredPose(_ pose: BBAScene3DEvaluatedPose, now: CFTimeInterval) -> BBAScene3DEvaluatedPose {
    if layerRuntimes.isEmpty { return pose }
    var out = pose
    for layer in scene3d.layers {
      guard let rt = layerRuntimes[layer.name], BBAScene3DEvaluator.layerActive(layer, state: currentState) else { continue }
      let weight = layerWeight(rt, at: now)
      if rt.stopAfterFade && (now - rt.fadeStart) * 1000 >= rt.fadeMs {
        layerRuntimes[layer.name] = nil
        continue
      }
      if weight <= 0 || rt.prepared.duration <= 0 { continue }
      let elapsedSec = max(0, now - rt.startTime)
      let f = (elapsedSec * rt.prepared.fps * layer.speed).truncatingRemainder(dividingBy: rt.prepared.duration)
      out = BBAScene3DEvaluator.applyLayer(
        scene3d, restPose: currentRestPose, pose: out, layer: layer, frame: rt.prepared.sample(atFrame: f), weight: weight)
    }
    return out
  }

  /// After a re-prepare, playing layers rebind to the new layer definitions.
  private func adoptRebuiltScene() {
    for (name, rt) in layerRuntimes {
      if let layer = scene3d.layers.first(where: { $0.name == name }) {
        var next = rt
        next.layer = layer
        layerRuntimes[name] = next
      } else {
        layerRuntimes[name] = nil
      }
    }
  }

  /// Draws the current pose with animation layers applied, and keeps frames coming while layers play or springs settle.
  private func present() {
    let shown = layeredPose(currentPose, now: clockNow())
    shownPose = shown
    onPoseChanged?(shown)
    if idleClock == nil && !isPaused && ((isRigUnsettled?() ?? false) || hasActiveLayers()) { syncIdleLoop() }
  }

  /// Whether anything still animates without a player driving it: a state/idle loop, a playing layer, or a spring.
  private func needsFrameLoop() -> Bool {
    idleTimeline != nil || hasActiveLayers() || (isRigUnsettled?() ?? false)
  }

  /// Pauses or resumes the background idle loop when the hosting view leaves or enters a window.
  public func setPaused(_ paused: Bool) {
    guard isPaused != paused else { return }
    isPaused = paused
    if paused {
      idleClock?.stop()
      idleClock = nil
    } else {
      syncIdleLoop()
      tickIdleLoop()
    }
  }

  private func resolveActiveLoopConfig() -> (timeline: String, speed: Double)? {
    if let st = scene3d.states[currentState], let tl = st.timeline, document.timelines[tl] != nil {
      return (tl, st.speed)
    }
    if let idle = scene3d.idle, document.timelines[idle.timeline] != nil {
      if idle.whenState == nil || idle.whenState!.contains(currentState) {
        return (idle.timeline, idle.speed)
      }
    }
    return nil
  }

  private func prepareActiveLoopTimeline() {
    guard let cfg = resolveActiveLoopConfig() else {
      idleTimeline = nil
      idleTimelineName = nil
      return
    }
    if idleTimelineName != cfg.timeline || idleTimeline == nil {
      let prepared = BBAPreparer.prepare(document, timeline: cfg.timeline, params: timelineParams, resolveColor: resolveColor)
      guard let tl = prepared.timeline, tl.duration > 0 else {
        idleTimeline = nil
        idleTimelineName = nil
        return
      }
      idleTimeline = tl
      idleTimelineName = cfg.timeline
      if let origin = idleClockOrigins[cfg.timeline] {
        idleStartTime = origin
      } else {
        let now = CACurrentMediaTime()
        idleClockOrigins[cfg.timeline] = now
        idleStartTime = now
      }
    }
    idleSpeed = cfg.speed
  }

  private func applyActiveLoop(to restPose: BBAScene3DEvaluatedPose) -> BBAScene3DEvaluatedPose {
    guard let tl = idleTimeline, tl.duration > 0 else { return restPose }
    let elapsed = max(0.0, CACurrentMediaTime() - idleStartTime)
    let f = (elapsed * tl.fps * idleSpeed).truncatingRemainder(dividingBy: tl.duration)
    let frame = tl.sample(atFrame: f)
    return BBAScene3DEvaluator.evaluateIdleFrame(scene3d, basePose: restPose, frame: frame)
  }

  private func syncIdleLoop() {
    prepareActiveLoopTimeline()
    guard !isPaused, needsFrameLoop() else {
      idleClock?.stop()
      idleClock = nil
      return
    }
    if idleClock == nil {
      let clock = BBADisplayLinkClock()
      clock.start { [weak self] in self?.tickIdleLoop() }
      idleClock = clock
    }
  }

  private func tickIdleLoop() {
    guard transitionPlayer == nil, actionPlayer == nil else { return }
    if idleTimeline != nil {
      let basePose = BBAScene3DEvaluator.evaluateState(
        scene3d,
        state: currentState,
        orbitYaw: orbitYaw + activeDragYaw,
        orbitPitch: orbitPitch + activeDragPitch
      )
      currentRestPose = basePose
      currentPose = applyActiveLoop(to: basePose)
    }
    present()
    // Springs settled and nothing else animates: let the loop sleep until the next change wakes it.
    if !needsFrameLoop() {
      idleClock?.stop()
      idleClock = nil
    }
  }

  private func clearOrbitInternal() {
    orbitYaw = 0
    orbitPitch = 0
    activeDragYaw = 0
    activeDragPitch = 0
    if isCustomOrbit { isCustomOrbit = false }
  }

  private func reapplyCurrentState() {
    currentRestPose = BBAScene3DEvaluator.evaluateState(
      scene3d,
      state: currentState,
      orbitYaw: orbitYaw + activeDragYaw,
      orbitPitch: orbitPitch + activeDragPitch
    )
    currentPose = applyActiveLoop(to: currentRestPose)
    present()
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

  public var frameProfiler: BBAScene3DFrameProfiler? {
    get { graph.frameProfiler }
    set { graph.frameProfiler = newValue }
  }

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
      renderer.technique = graph.furTechnique(device: renderer.device)
    }
    // A still frame: the fur rests at its pose (gravity and the mean wind), with shells for this size.
    graph.furViewportHeight = Double(pixelSize.height)
    graph.resetFurMotion()

    for (slot, rgba) in colorSlots { graph.setSlotColor(rgba, for: slot, force: true) }
    for (slot, img) in imageSlots { graph.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { graph.setComponentTexture(comp, for: slot) }

    let pose = BBAScene3DEvaluator.evaluateState(
      scene3d,
      state: state ?? scene3d.initialState,
      orbitYaw: orbitYaw,
      orbitPitch: orbitPitch
    )
    graph.setSpringsEnabled(false)
    let profiler = frameProfiler
    let opened = profiler?.beginFrame() ?? false
    defer { profiler?.endFrame(opened) }
    graph.applyPose(pose, cameraPositionOverride: cameraPositionOverride)
    profiler?.begin("render submit")
    defer { profiler?.end() }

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
    var lastSceneVersion: Int = -1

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
      let w = max(view.bounds.width, 1)
      let h = max(view.bounds.height, 1)
      controller?.handleTap(
        normalizedX: Double(loc.x / w),
        normalizedY: Double(1.0 - loc.y / h),
        aspect: Double(w / h)
      )
    }
  }

  public func makeCoordinator() -> Coordinator { Coordinator() }

  public func makeNSView(context: Context) -> BBAScene3DView {
    let view = BBAScene3DView(frame: .zero)
    view.debugController = controller
    context.coordinator.controller = controller
    context.coordinator.view = view
    context.coordinator.lastSceneVersion = controller.sceneVersion
    view.configure(scene3d: controller.scene3d)
    for (slot, color) in colorSlots { view.setSlotColorForce(color, for: slot) }
    for (slot, img) in imageSlots { view.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { view.setComponentTexture(comp, for: slot) }
    view.applyPose(controller.presentedPose)
    controller.onPoseChanged = { [weak view] pose in view?.applyPose(pose) }
    controller.isRigUnsettled = { [weak view] in view?.rigUnsettled ?? false }
    controller.onSceneChanged = { [weak view, weak coordinator = context.coordinator] scene in
      view?.configure(scene3d: scene)
      if let ctrl = coordinator?.controller {
        coordinator?.lastSceneVersion = ctrl.sceneVersion
        view?.applyPose(ctrl.presentedPose)
      }
    }
    if interactive {
      view.addGestureRecognizer(NSPanGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handlePan(_:))))
      view.addGestureRecognizer(NSClickGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleClick(_:))))
    }
    return view
  }

  public func updateNSView(_ nsView: BBAScene3DView, context: Context) {
    nsView.debugController = controller
    context.coordinator.controller = controller
    if context.coordinator.lastSceneVersion != controller.sceneVersion {
      context.coordinator.lastSceneVersion = controller.sceneVersion
      nsView.configure(scene3d: controller.scene3d)
    }
    for (slot, color) in colorSlots { nsView.setSlotColor(color, for: slot) }
    for (slot, img) in imageSlots { nsView.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { nsView.setComponentTexture(comp, for: slot) }
    nsView.applyPose(controller.presentedPose)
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
    var lastSceneVersion: Int = -1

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
      let w = max(view.bounds.width, 1)
      let h = max(view.bounds.height, 1)
      controller?.handleTap(
        normalizedX: Double(loc.x / w),
        normalizedY: Double(loc.y / h),
        aspect: Double(w / h)
      )
    }
  }

  public func makeCoordinator() -> Coordinator { Coordinator() }

  public func makeUIView(context: Context) -> BBAScene3DView {
    let view = BBAScene3DView(frame: .zero)
    view.debugController = controller
    context.coordinator.controller = controller
    context.coordinator.view = view
    context.coordinator.lastSceneVersion = controller.sceneVersion
    view.configure(scene3d: controller.scene3d)
    for (slot, color) in colorSlots { view.setSlotColorForce(color, for: slot) }
    for (slot, img) in imageSlots { view.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { view.setComponentTexture(comp, for: slot) }
    view.applyPose(controller.presentedPose)
    controller.onPoseChanged = { [weak view] pose in view?.applyPose(pose) }
    controller.isRigUnsettled = { [weak view] in view?.rigUnsettled ?? false }
    controller.onSceneChanged = { [weak view, weak coordinator = context.coordinator] scene in
      view?.configure(scene3d: scene)
      if let ctrl = coordinator?.controller {
        coordinator?.lastSceneVersion = ctrl.sceneVersion
        view?.applyPose(ctrl.presentedPose)
      }
    }
    if interactive {
      view.addGestureRecognizer(UIPanGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handlePan(_:))))
      view.addGestureRecognizer(UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleTap(_:))))
    }
    return view
  }

  public func updateUIView(_ uiView: BBAScene3DView, context: Context) {
    uiView.debugController = controller
    context.coordinator.controller = controller
    if context.coordinator.lastSceneVersion != controller.sceneVersion {
      context.coordinator.lastSceneVersion = controller.sceneVersion
      uiView.configure(scene3d: controller.scene3d)
    }
    for (slot, color) in colorSlots { uiView.setSlotColor(color, for: slot) }
    for (slot, img) in imageSlots { uiView.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { uiView.setComponentTexture(comp, for: slot) }
    uiView.applyPose(controller.presentedPose)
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
