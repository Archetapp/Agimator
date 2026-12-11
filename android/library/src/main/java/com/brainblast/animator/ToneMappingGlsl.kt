package com.brainblast.animator

/**
 * RFC-11 scene3d view transforms in GLSL: the text of `TONE_MAPPING_GLSL` in web/src/scene3d-web.ts, copied exactly
 * (`Scene3DToneMappingTest` checks it) — ports of [ToneMapping] and the sRGB transfer functions in [ColorSpaces].
 * [Scene3DGLView]'s fragment shaders include it; `uToneMap` −1 keeps their legacy gamma-space soft shoulder.
 */
internal object ToneMappingGlsl {
    const val TEXT = """
vec3 srgbToLinear3(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((max(c, vec3(0.0)) + 0.055) / 1.055, vec3(2.4));
  return mix(hi, lo, step(c, vec3(0.04045)));
}
vec3 linearToSrgb3(vec3 c) {
  c = max(c, vec3(0.0));
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, lo, step(c, vec3(0.0031308)));
}
vec3 tmPbrNeutral(vec3 color, float white) {
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  float start = 0.76 * white;
  if (peak < start) return color;
  float d = white - start;
  float newPeak = white - d * d / (peak + d - start);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}
vec3 agxContrast(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 tmAgx(vec3 color) {
  mat3 toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
  mat3 fromRec2020 = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  mat3 inset = mat3(
    vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  mat3 outset = mat3(
    vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  vec3 c = inset * (toRec2020 * color);
  c = clamp((log2(max(c, vec3(1e-10))) + 12.47393) / (4.026069 + 12.47393), 0.0, 1.0);
  c = outset * agxContrast(c);
  c = pow(max(c, vec3(0.0)), vec3(2.2));
  return clamp(fromRec2020 * c, 0.0, 1.0);
}
float aces2Tonescale(float x, float headroom) {
  float peak = 100.0 * max(1.0, headroom);
  float rHit = 128.0 + 768.0 * (log(peak / 100.0) / log(100.0));
  float m0 = peak / 100.0;
  float m1 = 0.5 * (m0 + sqrt(m0 * (m0 + 0.16)));
  float u = pow((rHit / m1) / (rHit / m1 + 1.0), 1.15);
  float m = m1 / u;
  float ct = 0.10013 * (1.0 + log2(peak / 100.0) * 0.14);
  float gip = 0.5 * (ct + sqrt(ct * (ct + 0.16)));
  float ratio = pow(gip / m, 1.0 / 1.15);
  float gipp2 = -(m1 * ratio) / (ratio - 1.0);
  float w2 = 0.18 / gipp2;
  float s2 = w2 * m1;
  float u2 = pow((rHit / m1) / (rHit / m1 + w2), 1.15);
  float m2 = m1 / u2;
  float xs = max(0.0, x);
  float f = m2 * pow(xs / (xs + s2), 1.15);
  return max(0.0, f * f / (f + 0.04));
}
vec3 tmAces2(vec3 color, float headroom) {
  float peak = max(1.0, headroom);
  color = max(color, vec3(0.0));
  float y = dot(color, vec3(0.2126, 0.7152, 0.0722));
  if (y <= 0.0) return vec3(0.0);
  float yt = min(peak, aces2Tonescale(y, headroom));
  vec3 outColor = color * (yt / y);
  float top = max(outColor.r, max(outColor.g, outColor.b));
  if (top > peak && top > yt) outColor = mix(outColor, vec3(yt), (top - peak) / (top - yt));
  return clamp(outColor, 0.0, peak);
}
vec3 toneMap(vec3 color, float mode, float headroom) {
  float white = max(1.0, headroom);
  if (mode > 2.5) return tmAces2(color, white);
  if (mode > 1.5) return tmAgx(color);
  if (mode > 0.5) return clamp(tmPbrNeutral(max(color, vec3(0.0)), white), 0.0, white);
  return clamp(color, 0.0, white);
}
float ditherIgn(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
float ditherOffset(vec2 p) {
  return (ditherIgn(p) + ditherIgn(p + vec2(5.588238)) - 1.0) / 255.0;
}
"""

    /** The `uToneMap` code for a scene's view transform: −1 keeps the legacy gamma-space look. */
    fun toneMapCode(mapping: String?): Float = when (mapping) {
        null -> -1f
        "none" -> 0f
        "pbrNeutral" -> 1f
        "agx" -> 2f
        else -> 3f
    }

    /** Android draws SDR: highlights stop at 1.0 whatever `edrHeadroomMax` allows (EDR output is not wired up). */
    const val HEADROOM = 1f

    /** A light or emissive color as the shaders take it: decoded to linear light when the scene is tone mapped. */
    fun lightColor(scene: Scene3D, color: List<Double>?): List<Double>? =
        if (scene.toneMapping == null || color == null) color
        else color.mapIndexed { index, value -> if (index < 3) ColorSpaces.srgbToLinear(value) else value }
}
