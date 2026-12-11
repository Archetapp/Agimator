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
      // Suppress opaque diffuse bounce on optically transmissive glass so SceneKit computes pure dielectric specular + clearcoat
      if let rgba {
        let keep = max(0.0, 1.0 - Double(transmission))
        mat.diffuse.contents = platformColor((rgba.red * keep, rgba.green * keep, rgba.blue * keep, 1.0))
      } else {
        mat.diffuse.contents = platformColor((0, 0, 0, 1))
      }
      mat.transparencyMode = .aOne
      mat.writesToDepthBuffer = true
      mat.readsFromDepthBuffer = true
      mat.cullMode = .back
      mat.fresnelExponent = max(1.0, ior)
      mat.transparency = 1.0
      if let backdropImage {
        mat.setValue(SCNMaterialProperty(contents: backdropImage), forKey: "bbaBackdrop")
      }
      let hasBackdrop: Float = backdropImage != nil ? 1.0 : 0.0
      mat.setValue(Float(transmission), forKey: "bbaTransmission")
      mat.setValue(Float(ior), forKey: "bbaIor")
      mat.setValue(Float(thickness), forKey: "bbaThickness")
      mat.setValue(Float(dispersion), forKey: "bbaDispersion")
      mat.setValue(Float(attenuationDistance), forKey: "bbaAttenDist")
      mat.setValue(Float(roughness), forKey: "bbaRoughness")
      mat.setValue(Float(opacity), forKey: "bbaOpacity")
      mat.setValue(Float(clearcoat), forKey: "bbaClearcoat")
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
        uniform float bbaRoughness;
        uniform float bbaOpacity;
        uniform float bbaClearcoat;
        uniform float3 bbaAttenColor;
        uniform float bbaHasBackdrop;
        uniform float bbaIridescence;
        uniform sampler2D bbaBackdrop;
        #pragma body
        if (bbaTransmission > 0.001) {
          float3 N = normalize(_surface.normal);
          float3 V = normalize(_surface.view);
          float ndv = saturate(dot(N, V));
          float ior = clamp(bbaIor, 1.0, 2.5);
          float thick = max(bbaThickness, 0.05);
          float rough = clamp(bbaRoughness, 0.02, 1.0);
          float halfSpread = min((ior - 1.0) * 0.025 * max(bbaDispersion, 0.0), (ior - 1.0) * 0.85);
          float f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
          float fresnel = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);
          // Linear-space smoky obsidian crystal tint (sRGB encodes to ~#13181f)
          float3 darkGlass = float3(0.0042, 0.0058, 0.0088);

          float3 transmitted = darkGlass;
          float refractedCov = 0.0;
          float unbentCov = 0.0;

          if (bbaHasBackdrop > 0.5) {
            constexpr sampler bbaS(filter::linear, mip_filter::linear, address::clamp_to_edge);
            float4 curClip = scn_frame.projectionTransform * float4(_surface.position, 1.0);
            float2 screenUv = clamp((curClip.xy / max(abs(curClip.w), 0.001)) * float2(0.5, -0.5) + 0.5, float2(0.002), float2(0.998));
            unbentCov = bbaBackdrop.sample(bbaS, screenUv, level(0.0)).a;

            // Hardware-mipmapped optical bokeh blur + directional chromatic smear (gap-free for pinpoint stars)
            float lod = clamp(rough * 4.2 + thick * 1.05, 0.4, 3.2);
            float2 bOff = scn_frame.inverseResolution * (2.6 + thick * 1.6);

            // Compute start/end refracted UV for directional tangent blur
            float3 rStart = refract(-V, N, 1.0 / max(1.001, ior - halfSpread));
            if (dot(rStart, rStart) < 0.0001) rStart = reflect(-V, N);
            float4 cStart = scn_frame.projectionTransform * float4(_surface.position + rStart * thick, 1.0);
            float2 uvStart = clamp((cStart.xy / max(abs(cStart.w), 0.001)) * float2(0.5, -0.5) + 0.5, float2(0.002), float2(0.998));

            float3 rEnd = refract(-V, N, 1.0 / max(1.001, ior + halfSpread));
            if (dot(rEnd, rEnd) < 0.0001) rEnd = reflect(-V, N);
            float4 cEnd = scn_frame.projectionTransform * float4(_surface.position + rEnd * thick, 1.0);
            float2 uvEnd = clamp((cEnd.xy / max(abs(cEnd.w), 0.001)) * float2(0.5, -0.5) + 0.5, float2(0.002), float2(0.998));

            float2 bandStep = (uvEnd - uvStart) * (1.0 / 6.0);
            float stepLen = length(bandStep);
            float2 dispDir = stepLen > 0.06 ? bandStep * (0.06 / stepLen) : bandStep;

            float4 bands[7];
            float iorList[7] = {
              max(1.001, ior - halfSpread),
              max(1.001, ior - halfSpread * 0.66),
              max(1.001, ior - halfSpread * 0.33),
              ior,
              ior + halfSpread * 0.33,
              ior + halfSpread * 0.66,
              ior + halfSpread
            };
            float2 d1 = dispDir * 0.48;
            for (int bi = 0; bi < 7; bi++) {
              float3 refr = refract(-V, N, 1.0 / iorList[bi]);
              if (dot(refr, refr) < 0.0001) refr = reflect(-V, N);
              float4 clipExit = scn_frame.projectionTransform * float4(_surface.position + refr * thick, 1.0);
              float2 uv = clamp((clipExit.xy / max(abs(clipExit.w), 0.001)) * float2(0.5, -0.5) + 0.5, float2(0.002), float2(0.998));
              float4 t0 = bbaBackdrop.sample(bbaS, uv, level(lod));
              float4 t1 = bbaBackdrop.sample(bbaS, clamp(uv + d1 + float2(bOff.x, 0.0), float2(0.002), float2(0.998)), level(lod));
              float4 t2 = bbaBackdrop.sample(bbaS, clamp(uv - d1 + float2(-bOff.x, 0.0), float2(0.002), float2(0.998)), level(lod));
              float4 t3 = bbaBackdrop.sample(bbaS, clamp(uv + float2(0.0, bOff.y), float2(0.002), float2(0.998)), level(lod));
              float4 t4 = bbaBackdrop.sample(bbaS, clamp(uv + float2(0.0, -bOff.y), float2(0.002), float2(0.998)), level(lod));
              float4 bg = t0 * 0.34 + (t1 + t2) * 0.21 + (t3 + t4) * 0.12;
              float cov = clamp(bg.a * 2.1, 0.0, 1.0);
              float3 refrLit = bg.rgb * 2.35;
              bands[bi] = float4(mix(darkGlass, refrLit, cov), cov);
              refractedCov = max(refractedCov, cov);
            }
            transmitted = float3(
              bands[0].r * 0.42 + bands[1].r * 0.36 + bands[2].r * 0.22,
              bands[1].g * 0.12 + bands[2].g * 0.24 + bands[3].g * 0.32 + bands[4].g * 0.22 + bands[5].g * 0.10,
              bands[4].b * 0.20 + bands[5].b * 0.38 + bands[6].b * 0.42
            );
          }

          float3 atten = pow(max(bbaAttenColor, float3(0.01)), float3(thick / max(bbaAttenDist, 0.01)));
          transmitted *= atten;
          float rim = pow(1.0 - ndv, 2.8);
          float edgeHighlight = pow(1.0 - ndv, 4.5);
          // Linear-space dielectric specular + crisp liquid-glass bevel rim
          float3 specRefl = _lightingContribution.specular.rgb * (0.65 + 1.35 * fresnel)
            + float3(0.68, 0.78, 0.92) * (rim * 0.045 + edgeHighlight * 0.28) * (0.4 + 0.6 * bbaClearcoat);
          float3 irid = (0.55 + 0.45 * cos((1.0 - ndv) * 6.2 + float3(0.0, 2.094, 4.188))) * rim * bbaIridescence * 0.12;
          float3 finalRgb = transmitted * (1.0 - fresnel * 0.55) + specRefl + irid;
          _output.color.rgb = mix(_output.color.rgb, max(finalRgb, float3(0.0)), bbaTransmission);
          float bodyA = clamp(mix(0.76, 0.98, clamp(fresnel * 2.2 + rim * 0.82, 0.0, 1.0)) * bbaOpacity, 0.2, 1.0);
          float replaceUnbent = smoothstep(0.02, 0.12, unbentCov);
          float refrBoost = clamp(refractedCov * 1.15, 0.0, 1.0);
          _output.color.a = clamp(mix(_output.color.a, max(max(bodyA, refrBoost), replaceUnbent), bbaTransmission), 0.2, 1.0);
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
  private static let transmissiveCategoryMask: Int = 1 << 1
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
    transmissiveMaterials.removeAll()
    transmissiveNodes.removeAll()
    gpuWaveNodes.removeAll()
    gpuConformNodes.removeAll()
    conformLocalBounds.removeAll()
    lastDeformBounds.removeAll()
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
    transCamera.categoryBitMask = ~Self.transmissiveCategoryMask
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
      if matSpec.transmission > 0.001 { transmissiveMaterials.append(mat) }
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
    transmissionCameraNode.camera?.fieldOfView = CGFloat(pose.cameraFov)

    for (name, t) in pose.nodes {
      guard let node = scnNodes[name] else { continue }
      node.position = SCNVector3(t.translateX, t.translateY, t.translateZ)
      node.eulerAngles = SCNVector3(t.rotateX, t.rotateY, t.rotateZ)
      node.scale = SCNVector3(t.scaleX, t.scaleY, t.scaleZ)
      node.isHidden = !t.visible
    }

    if let model = sceneModel {
      for (name, spec) in model.nodeMap {
        guard let node = scnNodes[name] else { continue }
        let t = pose.nodes[name] ?? spec.base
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
            node.geometry = BBAScene3DShapeFactory.peelingSheetGeometry(mesh: mesh, frontMaterial: frontMat, backMaterial: backMat)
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
              let geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: meshes, materials: matNames.compactMap { scnMaterials[$0] })
              conformLocalBounds[name] = geometry.boundingBox
              lastDeformBounds[name] = nil
              geometry.shaderModifiers = [.geometry: BBAScene3DShapeFactory.waveConformShaderModifier]
              node.geometry = geometry
            }
          }
          if let geometry = node.geometry {
            updateWaveConformDeform(geometry, name: name, spec: spec, t: t, host: host, hostT: pose.nodes[hostName] ?? host.base)
          }
        } else if t.visible && (spec.type == .waveSphere || spec.conformTo != nil || (spec.type == .extrude && t.d != nil) || ((spec.type == .mesh || spec.type == .lathe) && (!spec.morphTargetsVec3.isEmpty || !spec.morphTargetsVec2.isEmpty))) {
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
              node.geometry = BBAScene3DShapeFactory.indexedMeshGeometry(meshes: meshes, materials: mats)
            }
          }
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

  private func isGpuConformed(_ spec: BBAScene3DNode) -> Bool {
    guard Self.gpuDeformEnabled, let hostName = spec.conformTo, hostName != spec.name else { return false }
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

  /// Renders all non-transmissive geometry into an offscreen Metal texture and binds it to transmissive glass materials.
  func captureTransmissionTexture(device: MTLDevice?, commandQueue: MTLCommandQueue?, pixelSize: CGSize) {
    guard hasTransmissive, let device, let commandQueue else { return }
    let w = max(256, Int((pixelSize.width * 0.5).rounded()))
    let h = max(256, Int((pixelSize.height * 0.5).rounded()))
    if transmissionColorTex == nil || Int(transmissionPixelSize.width) != w || Int(transmissionPixelSize.height) != h {
      // Use mipmapped sRGB texture so SceneKit's linear PBR shader samples gap-free hardware bokeh blur without double-gamma washout!
      let cDesc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm_srgb, width: w, height: h, mipmapped: true)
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
    #if canImport(UIKit)
    // Match the 120 Hz pose clock on ProMotion displays; SceneKit clamps to what the screen supports.
    preferredFramesPerSecond = 120
    #endif
  }

  public func configure(scene3d: BBAScene3D) {
    graph.configure(scene3d: scene3d)
    pointOfView = graph.cameraNode
    captureTransmissionIfNeeded()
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
    graph.applyPose(pose)
    captureTransmissionIfNeeded()
  }
  public func resetPeelCache() { graph.resetPeelCache() }

  #if canImport(UIKit)
  public override func layoutSubviews() {
    super.layoutSubviews()
    captureTransmissionIfNeeded()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    debugController?.setPaused(window == nil)
  }
  #elseif canImport(AppKit)
  public override func layout() {
    super.layout()
    captureTransmissionIfNeeded()
  }

  public override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    debugController?.setPaused(window == nil)
  }
  #endif

  private func captureTransmissionIfNeeded() {
    guard graph.hasTransmissive else { return }
    let scale: CGFloat
    #if canImport(UIKit)
    scale = window?.screen.scale ?? contentScaleFactor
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
    self.onPoseChanged?(currentPose)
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
    self.onPoseChanged?(currentPose)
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
    onPoseChanged?(currentPose)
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
      onPoseChanged?(currentPose)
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
      onPoseChanged?(currentPose)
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
        if action.then != "hold" {
          if let nextState = action.then, nextState != "resumeStateTimeline", self.scene3d.states[nextState] != nil {
            self.transition(to: nextState)
          } else {
            self.currentPose = evaluateLiveBase()
            self.onPoseChanged?(self.currentPose)
          }
        }
        onComplete?()
      }
      self.actionPlayer = player
      player.play()
    } catch {
      NSLog("BrainblastAnimator: Failed to start scene3d action \(action.timeline): \(error)")
      currentPose = evaluateLiveBase()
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
    guard !isPaused, idleTimeline != nil else {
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
    guard transitionPlayer == nil, actionPlayer == nil, idleTimeline != nil else { return }
    let basePose = BBAScene3DEvaluator.evaluateState(
      scene3d,
      state: currentState,
      orbitYaw: orbitYaw + activeDragYaw,
      orbitPitch: orbitPitch + activeDragPitch
    )
    currentRestPose = basePose
    currentPose = applyActiveLoop(to: basePose)
    onPoseChanged?(currentPose)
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
    view.applyPose(controller.currentPose)
    controller.onPoseChanged = { [weak view] pose in view?.applyPose(pose) }
    controller.onSceneChanged = { [weak view, weak coordinator = context.coordinator] scene in
      view?.configure(scene3d: scene)
      if let ctrl = coordinator?.controller {
        coordinator?.lastSceneVersion = ctrl.sceneVersion
        view?.applyPose(ctrl.currentPose)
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
    view.applyPose(controller.currentPose)
    controller.onPoseChanged = { [weak view] pose in view?.applyPose(pose) }
    controller.onSceneChanged = { [weak view, weak coordinator = context.coordinator] scene in
      view?.configure(scene3d: scene)
      if let ctrl = coordinator?.controller {
        coordinator?.lastSceneVersion = ctrl.sceneVersion
        view?.applyPose(ctrl.currentPose)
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
