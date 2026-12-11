import Foundation
import SceneKit

/// RFC-11 view transform for the SceneKit renderer. SceneKit already lights in linear sRGB (colors, light colors and
/// the transmission backdrop are decoded for it) and encodes on write to its sRGB render target, so the transform is
/// a Metal fragment shader modifier on each material's final linear color: tone map (`BBAToneMath`, baked per mode),
/// then for `dither` encode → add `ditherOffset` → decode. Scenes with neither keep their materials untouched, so the
/// legacy look stays byte-identical.
///
/// EDR: highlights stop at SDR white (headroom 1) whatever `edrHeadroomMax` allows. SceneKit's view owns its
/// `CAMetalLayer` pixel format, so extended-range output waits for the Metal backend (#22).
enum BBAScene3DToneMappingShader {
  /// The display headroom the shader maps to; see the type's note on EDR.
  static let headroom = 1.0

  /// Whether `scene` needs the modifier at all.
  static func isActive(_ scene: BBAScene3D) -> Bool {
    scene.toneMapping != nil || scene.dither
  }

  /// Installs the view transform on a lit material built by `BBAScene3DShapeFactory.pbrMaterial`. With a tone
  /// mapping, emission is also given its full linear intensity (the legacy path caps it at 1) so the transform sees
  /// the same radiance the web shader does.
  static func apply(
    to material: SCNMaterial, scene: BBAScene3D, emissive: BBARGBA?, emissiveIntensity: Double
  ) {
    guard isActive(scene) else { return }
    if scene.toneMapping != nil, let emissive, emissiveIntensity > 0.001 {
      material.emission.contents = BBAScene3DShapeFactory.platformColor((emissive.red, emissive.green, emissive.blue, 1))
      material.emission.intensity = CGFloat(emissiveIntensity)
    }
    let body = fragmentBody(toneMapping: scene.toneMapping, dither: scene.dither)
    var modifiers = material.shaderModifiers ?? [:]
    modifiers[.fragment] = (modifiers[.fragment] ?? "#pragma body\n") + "\n" + body
    material.shaderModifiers = modifiers
  }

  static func literal(_ value: Double) -> String {
    String(format: "%.9g", value)
  }

  /// Metal statements that map `_output.color` (premultiplied linear sRGB) in place.
  static func fragmentBody(toneMapping: BBAToneMapping?, dither: Bool) -> String {
    let white = literal(max(1, headroom))
    var code = """
      {
        float bbaAlpha = _output.color.a;
        float3 bbaTm = bbaAlpha > 0.0001 ? _output.color.rgb / bbaAlpha : _output.color.rgb;

      """
    switch toneMapping {
    case nil:
      break
    case .none?:
      code += "  bbaTm = clamp(bbaTm, 0.0, \(white));\n"
    case .pbrNeutral?:
      code += """
          {
            float3 c = max(bbaTm, float3(0.0));
            float x = min(c.r, min(c.g, c.b));
            float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
            c -= offset;
            float peak = max(c.r, max(c.g, c.b));
            float start = 0.76 * \(white);
            if (peak >= start) {
              float d = \(white) - start;
              float newPeak = \(white) - d * d / (peak + d - start);
              c *= newPeak / peak;
              float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
              c = mix(c, float3(newPeak), g);
            }
            bbaTm = clamp(c, 0.0, \(white));
          }

        """
    case .agx?:
      code += """
          {
            float3x3 toRec2020 = float3x3(float3(0.6274, 0.0691, 0.0164), float3(0.3293, 0.9195, 0.0880), float3(0.0433, 0.0113, 0.8956));
            float3x3 fromRec2020 = float3x3(float3(1.6605, -0.1246, -0.0182), float3(-0.5876, 1.1329, -0.1006), float3(-0.0728, -0.0083, 1.1187));
            float3x3 inset = float3x3(
              float3(0.856627153315983, 0.137318972929847, 0.11189821299995),
              float3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
              float3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
            float3x3 outset = float3x3(
              float3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
              float3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
              float3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
            float3 c = inset * (toRec2020 * bbaTm);
            c = clamp((log2(max(c, float3(1e-10))) + 12.47393) / (4.026069 + 12.47393), 0.0, 1.0);
            float3 x2 = c * c;
            float3 x4 = x2 * x2;
            c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
            c = outset * c;
            c = pow(max(c, float3(0.0)), float3(2.2));
            bbaTm = clamp(fromRec2020 * c, 0.0, 1.0);
          }

        """
    case .aces2?:
      let curve = BBAToneMath.aces2Curve(headroom: headroom)
      code += """
          {
            float peak = \(white);
            float3 c = max(bbaTm, float3(0.0));
            float y = dot(c, float3(0.2126, 0.7152, 0.0722));
            if (y <= 0.0) {
              bbaTm = float3(0.0);
            } else {
              float f = \(literal(curve.m2)) * pow(y / (y + \(literal(curve.s2))), 1.15);
              float yt = min(peak, max(0.0, f * f / (f + 0.04)));
              c *= yt / y;
              float top = max(c.r, max(c.g, c.b));
              if (top > peak && top > yt) c = mix(c, float3(yt), (top - peak) / (top - yt));
              bbaTm = clamp(c, 0.0, peak);
            }
          }

        """
    }
    if dither {
      code += """
          {
            float4 bbaClip = scn_frame.projectionTransform * float4(_surface.position, 1.0);
            float2 bbaPixel = ((bbaClip.xy / max(abs(bbaClip.w), 0.000001)) * float2(0.5, -0.5) + 0.5) / scn_frame.inverseResolution;
            float2 bbaP2 = bbaPixel + float2(5.588238);
            float bbaN1 = fract(52.9829189 * fract(dot(bbaPixel, float2(0.06711056, 0.00583715))));
            float bbaN2 = fract(52.9829189 * fract(dot(bbaP2, float2(0.06711056, 0.00583715))));
            float3 e = max(bbaTm, float3(0.0));
            e = select(1.055 * pow(e, float3(1.0 / 2.4)) - 0.055, e * 12.92, e <= float3(0.0031308));
            e = clamp(e + float3((bbaN1 + bbaN2 - 1.0) / 255.0), 0.0, 1.0);
            bbaTm = select(pow((e + 0.055) / 1.055, float3(2.4)), e / 12.92, e <= float3(0.04045));
          }

        """
    }
    code += """
        _output.color = float4(bbaTm * bbaAlpha, bbaAlpha);
      }

      """
    return code
  }
}
