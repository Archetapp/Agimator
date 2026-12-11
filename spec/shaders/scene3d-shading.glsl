// Canonical Scene3D shading library (spec/scene3d.md §4.1). The one source of the shading model for every runtime:
// npm run shaders inlines it into the GLSL ES 3.00 fragment shader for web and Android (scene3d.frag.glsl) and
// translates it to Metal Shading Language for the iOS SceneKit fragment modifier (scene3d.scn-fragment.metal).
//
// Portable subset (enforced by tools/bba/gen-shaders.ts, which rejects anything else):
//   - top-level declarations start in column 0: const float, struct, and functions; no uniforms, globals or
//     in/out/inout parameters (return a struct instead);
//   - vector builtins take vectors, e.g. max(v, vec3(0.0)), never max(v, 0.0); no mod, atan, texture*, dFdx/dFdy,
//     gl_*, arrays or # directives; construct structs field by field (no Struct(...) constructors);
//   - textures arrive as sampler2D parameters and are read only through bbaTexLod(tex, uv, lod), which each
//     entry point defines.
//
// Color model: physically linear light. Every color input is uploaded decoded from sRGB to linear (material,
// emissive, attenuation, and each light's color, which is then scaled by its linear intensity); base color textures
// are sRGB textures the GPU decodes. All terms add in linear HDR, scaled by BBA_EXPOSURE, the scene's view transform
// (bbaToneMap: Khronos PBR Neutral unless the scene picks agx, aces2 or none) maps the sum to display-referred linear
// [0, 1], and the entry point sRGB-encodes (with a ±½ LSB dither unless the scene turns it off) when it writes an
// 8-bit target.

const float BBA_PI = 3.14159265;

// Look tunables, named so tools/bba/scene3d-sweep.ts can vary them (npm run scene3d:sweep -- --set NAME=a,b,c).
// Scales the linear HDR result before tone mapping.
const float BBA_EXPOSURE = 1.5;
// The curve of the default view transform (scene3d toneMapping "pbrNeutral", or none set): 0 = per-channel highlight
// shoulder, 1 = Khronos PBR Neutral, 2 = PBR Neutral's highlight compression without its toe (dark colors pass
// through unchanged). The "agx", "aces2" and "none" view transforms ignore it.
const float BBA_TONE_MAP = 2.0;
// Scales the studio environment's reflections (base and clearcoat).
const float BBA_ENV_STRENGTH = 0.4;
// Scales the directional lights' specular highlights (base and clearcoat lobes).
const float BBA_SPECULAR_GAIN = 1.5;
// Specular antialiasing: screen-space variance scale and the most roughness² it may add (Filament: 0.15, 0.2).
const float BBA_SPECULAR_AA_VARIANCE = 0.15;
const float BBA_SPECULAR_AA_MAX = 0.2;
// Light reaching the skin under a fur pile (bbaFurOcclusion at the roots).
const float BBA_FUR_ROOT = 0.45;
// Strength of the strand highlights on fur shells and outline strands (bbaFurHighlight).
const float BBA_FUR_SHINE = 0.3;
// Light reaching the roots on the side of a coat turned from the key light (bbaFurSelfShadow).
const float BBA_FUR_SHADOW = 0.6;
// Opaque dielectric reflectance at normal incidence (4%, the common value for plastics, paint and skin).
const float BBA_DIELECTRIC_F0 = 0.04;
// Scales the refracted backdrop seen through glass. The backdrop holds displayed (exposed, view-transformed) linear
// color, so 1 / BBA_EXPOSURE shows it at its own brightness: clear glass dims what is behind it only by its Fresnel
// reflectance, absorption and tint.
const float BBA_REFRACTION_GAIN = 0.6667;
// Transmission thickness at and above which a material is a full volume; below it the material blends toward
// thin-walled (glTF KHR_materials_volume thickness 0: a film like a soap bubble, with no interior).
const float BBA_THIN_WALL = 0.05;

struct BbaMaterial {
  vec4 base;
  vec3 emissive;
  float roughness;
  float metalness;
  float opacity;
  float clearcoat;
  float iridescence;
  // Sheen (glTF KHR_materials_sheen): weight, linear color and perceptual roughness of the grazing fuzz layer.
  float sheen;
  vec3 sheenColor;
  float sheenRoughness;
  // Anisotropy (glTF KHR_materials_anisotropy): strength and rotation (radians) from the surface tangent.
  float anisotropy;
  float anisotropyRotation;
  float transmission;
  float ior;
  float thickness;
  float dispersion;
  vec3 attenuationColor;
  float attenuationDistance;
};

// Up to four directional lights in document order (unused slots have zero color); dirN is the direction the light
// travels in world space, colN its linear color × intensity / 1000, as is the ambient. envMode selects the
// procedural studio environment.
struct BbaLights {
  vec3 ambient;
  vec3 dir0;
  vec3 col0;
  vec3 dir1;
  vec3 col1;
  vec3 dir2;
  vec3 col2;
  vec3 dir3;
  vec3 col3;
  float envMode;
};

// One fragment: front-facing world normal, direction to the camera, world position, the screen-space derivatives
// of the normal (for specular antialiasing), and T, the unit world direction in which texture u grows (from the
// per-vertex tangents), or zero where the mesh has no usable UVs.
struct BbaSurface {
  vec3 N;
  vec3 V;
  vec3 worldPos;
  vec3 dNdx;
  vec3 dNdy;
  vec3 T;
};

// The optical transmission backdrop: the scene without transmissive meshes, rendered at half resolution into a
// mipmapped texture holding premultiplied, tone-mapped linear color. clipFlipY is 1 when texture v grows with
// clip-space y (GL) and -1 when it grows downward (Metal).
struct BbaBackdrop {
  mat4 viewProj;
  vec2 screenUv;
  vec2 invResolution;
  float clipFlipY;
  float available;
};

struct BbaShaded {
  vec3 color;
  float alpha;
};

// MARK: - Color

vec3 bbaSrgbToLinear(vec3 c) {
  vec3 x = max(c, vec3(0.0));
  return mix(pow((x + vec3(0.055)) / 1.055, vec3(2.4)), x / 12.92, step(x, vec3(0.04045)));
}

vec3 bbaLinearToSrgb(vec3 c) {
  vec3 x = max(c, vec3(0.0));
  return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - vec3(0.055), x * 12.92, step(x, vec3(0.0031308)));
}

// Khronos PBR Neutral tone mapper (https://github.com/KhronosGroup/ToneMapping): exact below ~0.76, smooth
// highlight compression above, hue-preserving desaturation of very bright values. toe 1 is the reference curve,
// whose toe subtracts up to 0.04 to cancel a 4% specular floor; toe 0 leaves dark values unchanged.
vec3 bbaToneMapPbrNeutral(vec3 c, float toe) {
  float startCompression = 0.8 - 0.04 * toe;
  float desaturation = 0.15;
  vec3 color = max(c, vec3(0.0));
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color = color - vec3(offset * toe);
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) {
    return color;
  }
  float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color = color * (newPeak / peak);
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}

// The original model's per-channel highlight shoulder, applied to the sRGB-encoded value: each channel rolls off on
// its own, so overexposed saturated colors drift toward white rather than keeping their hue.
vec3 bbaToneMapShoulder(vec3 c) {
  vec3 e = bbaLinearToSrgb(c);
  vec3 soft = e / (vec3(1.0) + max(e - vec3(0.84), vec3(0.0)) * 0.65);
  return bbaSrgbToLinear(clamp(soft, vec3(0.0), vec3(1.0)));
}

// AgX (Troy Sobotka, Blender 4 "base" look, as three.js ships it): linear sRGB → Rec.2020, inset, log2 encode,
// 6th-order sigmoid fit, outset, gamma 2.2 decode, back to linear sRGB. Desaturates bright primaries like film.
vec3 bbaAgxContrast(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - vec3(0.00232);
}

vec3 bbaToneMapAgx(vec3 c) {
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
  vec3 x = inset * (toRec2020 * c);
  x = clamp((log2(max(x, vec3(1e-10))) + vec3(12.47393)) / (4.026069 + 12.47393), vec3(0.0), vec3(1.0));
  x = outset * bbaAgxContrast(x);
  x = pow(max(x, vec3(0.0)), vec3(2.2));
  return clamp(fromRec2020 * x, vec3(0.0), vec3(1.0));
}

// The ACES 2.0 tonescale (Daniele curve) for a display whose peak is headroom × SDR white (100 nits): scene 0.18 maps
// to 10 nits at SDR. Returns display light where 1.0 is SDR white.
float bbaAces2Tonescale(float x, float headroom) {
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

// "aces2": the ACES 2.0 tonescale on luminance with hue kept; colors brighter than the peak lose chroma toward their
// own gray until they fit (ACES 2.0's intent without its JMh appearance model).
vec3 bbaToneMapAces2(vec3 c, float headroom) {
  float peak = max(1.0, headroom);
  vec3 color = max(c, vec3(0.0));
  float y = dot(color, vec3(0.2126, 0.7152, 0.0722));
  if (y <= 0.0) {
    return vec3(0.0);
  }
  float yt = min(peak, bbaAces2Tonescale(y, headroom));
  vec3 outColor = color * (yt / y);
  float top = max(outColor.r, max(outColor.g, outColor.b));
  if (top > peak && top > yt) {
    outColor = mix(outColor, vec3(yt), (top - peak) / (top - yt));
  }
  return clamp(outColor, vec3(0.0), vec3(peak));
}

// Maps linear HDR to display-referred linear [0, 1] with the scene's view transform (scene3d toneMapping, set by the
// entry point): 0 none (clip), 1 pbrNeutral (the curve BBA_TONE_MAP selects), 2 agx, 3 aces2.
vec3 bbaToneMap(vec3 c, float viewTransform) {
  if (viewTransform > 2.5) {
    return bbaToneMapAces2(c, 1.0);
  }
  if (viewTransform > 1.5) {
    return bbaToneMapAgx(c);
  }
  if (viewTransform < 0.5) {
    return clamp(c, vec3(0.0), vec3(1.0));
  }
  if (BBA_TONE_MAP > 1.5) {
    return bbaToneMapPbrNeutral(c, 0.0);
  }
  if (BBA_TONE_MAP > 0.5) {
    return bbaToneMapPbrNeutral(c, 1.0);
  }
  return bbaToneMapShoulder(c);
}

// Interleaved gradient noise in [-0.5, 0.5] LSB of an 8-bit target, added to sRGB-encoded output to break up banding
// (unless the scene sets dither: false).
float bbaDither8(vec2 fragCoord) {
  float n = fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
  return (n - 0.5) / 255.0;
}

// MARK: - BRDF

float bbaD_GGX(float ndh, float a) {
  float a2 = a * a;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(BBA_PI * denom * denom, 0.0001);
}

vec3 bbaFresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (vec3(1.0) - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// Anisotropic GGX (Burley 2012), in the form Filament uses: tdh and bdh are H along the tangent and bitangent.
float bbaD_GGXAniso(float ndh, float tdh, float bdh, float at, float ab) {
  float a2 = at * ab;
  vec3 f = vec3(ab * tdh, at * bdh, a2 * ndh);
  float w2 = a2 / max(dot(f, f), 0.0000001);
  return a2 * w2 * w2 / BBA_PI;
}

// The anisotropy direction: the surface tangent (t, made perpendicular to N; around the world up axis where the
// mesh has no UVs) turned by rotation radians toward the bitangent.
vec3 bbaAnisotropyDirection(vec3 N, vec3 t, float rotation) {
  vec3 tp = t - N * dot(N, t);
  if (dot(tp, tp) < 0.0001) {
    vec3 up = abs(N.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    tp = cross(up, N);
  }
  tp = normalize(tp);
  vec3 bp = cross(N, tp);
  return normalize(tp * cos(rotation) + bp * sin(rotation));
}

// Charlie sheen distribution (Estevez & Kulla 2017) for alpha = sheenRoughness².
float bbaD_Charlie(float ndh, float alpha) {
  float invA = 1.0 / alpha;
  float sin2h = max(1.0 - ndh * ndh, 0.0078125);
  return (2.0 + invA) * pow(sin2h, invA * 0.5) / (2.0 * BBA_PI);
}

// Sheen visibility (Neubelt & Pettineo 2013).
float bbaV_Neubelt(float ndv, float ndl) {
  return clamp(1.0 / (4.0 * (ndl + ndv - ndl * ndv)), 0.0, 1.0);
}

// Directional albedo of the Charlie + Neubelt sheen lobe: a closed-form fit, within 0.04 of the numerical
// integral for sheen roughness 0.2–1. Lights the sheen from the environment and dims the layers under it.
float bbaSheenAlbedo(float ndv, float sheenRough) {
  float k = max(1.5, 0.95 / sheenRough);
  return clamp(0.16 * pow(sheenRough, 1.8) + 0.387 * pow(sheenRough, -0.8) * pow(1.0 - ndv, k), 0.0, 1.0);
}

// One directional light's sheen: the Charlie lobe, unwrapped, weighted by the linear sheen color.
vec3 bbaSheenLight(vec3 N, vec3 V, vec3 travel, vec3 lightCol, vec3 sheenCol, float sheenRough) {
  if (dot(lightCol, lightCol) < 0.000001 || dot(travel, travel) < 0.000001) {
    return vec3(0.0);
  }
  vec3 L = normalize(-travel);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 0.001);
  float ndh = max(dot(N, normalize(L + V)), 0.0);
  float lobe = bbaD_Charlie(ndh, sheenRough * sheenRough) * bbaV_Neubelt(ndv, ndl) * ndl;
  return sheenCol * lightCol * (lobe * BBA_SPECULAR_GAIN);
}

// Geometric specular antialiasing (Kaplanyan 2016, Tokuyoshi & Kaplanyan 2019, as in Filament): widens the
// roughness where the normal varies quickly across a pixel, so thin glints and sharp reflections stop sparkling
// and crawling under motion. Takes and returns perceptual roughness.
float bbaSpecularAntialias(float roughness, vec3 dNdx, vec3 dNdy) {
  float variance = BBA_SPECULAR_AA_VARIANCE * (dot(dNdx, dNdx) + dot(dNdy, dNdy));
  float widening = min(2.0 * variance, BBA_SPECULAR_AA_MAX);
  return sqrt(clamp(roughness * roughness + widening, 0.0, 1.0));
}

// Thin-film iridescent rainbow (linear).
vec3 bbaIridescence(float ndv, vec3 worldPos) {
  float phase = (1.0 - ndv) * 6.2 + (worldPos.x * 1.4 + worldPos.y * 1.1);
  return bbaSrgbToLinear(vec3(0.55) + 0.45 * cos(vec3(phase) + vec3(0.0, 2.094, 4.188)));
}

// Procedural studio softbox environment (linear radiance): 0 studio, 1 warmJewelry, 2 dramaticDark, 3 softPastel.
vec3 bbaStudioEnv(vec3 R, float rough, float envMode) {
  float y = clamp(R.y, -1.0, 1.0);
  vec3 skyLo = vec3(0.4480, 0.4624, 0.5071);
  vec3 skyHi = vec3(1.1420, 1.1175, 1.0696);
  vec3 floorLo = vec3(0.1789, 0.1549, 0.1260);
  vec3 floorHi = vec3(0.4200, 0.3672, 0.3070);
  vec3 keyTint = vec3(1.0000, 0.9551, 0.8481);
  vec3 rimTint = vec3(0.7484, 0.8481, 1.0000);
  if (envMode > 0.5 && envMode < 1.5) {
    // warmJewelry: golden champagne lightbox and rich amber bounce
    skyLo = vec3(0.5382, 0.4480, 0.3185);
    skyHi = vec3(1.2950, 1.1175, 0.8276);
    floorLo = vec3(0.1960, 0.1193, 0.0550);
    floorHi = vec3(0.5382, 0.3672, 0.1789);
    keyTint = vec3(1.1917, 0.9114, 0.6038);
    rimTint = vec3(1.0000, 0.7874, 0.5071);
  } else if (envMode >= 1.5 && envMode < 2.5) {
    // dramaticDark: crisp dark studio softboxes for jewel-like glass bevels
    skyLo = vec3(0.0039, 0.0049, 0.0085);
    skyHi = vec3(0.0272, 0.0363, 0.0637);
    floorLo = vec3(0.0023, 0.0027, 0.0039);
    floorHi = vec3(0.0085, 0.0100, 0.0174);
    keyTint = vec3(2.3457, 2.4595, 2.7374);
    rimTint = vec3(1.3758, 1.7593, 2.4595);
  } else if (envMode >= 2.5) {
    // softPastel: airy lavender-peach studio glow
    skyLo = vec3(0.6383, 0.6038, 0.8276);
    skyHi = vec3(1.1420, 1.0461, 1.1917);
    floorLo = vec3(0.3931, 0.3185, 0.4200);
    floorHi = vec3(0.7484, 0.6038, 0.6739);
    keyTint = vec3(1.1175, 0.9114, 0.9551);
    rimTint = vec3(0.6739, 0.8276, 1.1917);
  }

  vec3 sky = mix(skyLo, skyHi, smoothstep(-0.12, 0.70, y));
  vec3 floorBounce = mix(floorLo, floorHi, smoothstep(-1.0, -0.05, y));
  vec3 env = mix(floorBounce, sky, smoothstep(-0.18, 0.16, y));

  float sharpness = mix(32.0, 2.5, rough);
  float frontSoftbox = pow(max(dot(R, normalize(vec3(-0.22, 0.34, 0.91))), 0.0), mix(10.0, 1.8, rough));
  float keyCard = pow(max(dot(R, normalize(vec3(-0.48, 0.62, 0.62))), 0.0), sharpness);
  float topStrip = pow(max(dot(R, normalize(vec3(0.18, 0.88, 0.44))), 0.0), sharpness * 0.8);
  float rimCard = pow(max(dot(R, normalize(vec3(0.76, 0.24, -0.60))), 0.0), sharpness * 0.65);

  float cardGain = mix(1.15, 0.24, rough);
  env += keyTint * (frontSoftbox * mix(0.46, 0.14, rough));
  env += keyTint * (keyCard * cardGain);
  env += vec3(0.9114, 0.9551, 1.0) * (topStrip * cardGain * 0.72);
  env += rimTint * (rimCard * cardGain * 0.68);

  // Crisp jewel sparkle glint for glossy surfaces
  float sparkle = pow(max(dot(R, normalize(vec3(-0.32, 0.56, 0.76))), 0.0), 110.0) * (1.0 - smoothstep(0.04, 0.26, rough));
  env += vec3(2.0924, 1.9551, 1.7593) * sparkle;

  float horizonDip = exp(-pow((y + 0.14) * mix(5.0, 1.8, rough), 2.0));
  return env * (1.0 - horizonDip * mix(0.20, 0.03, rough));
}

// aniso > 0 stretches the base highlight along aDir (glTF: alpha along it is mix(alpha, 1, aniso²)).
vec3 bbaDirLight(vec3 N, vec3 V, vec3 travel, vec3 lightCol, vec3 baseRgb, vec3 F0, float r, float m, float coat,
                 vec3 aDir, float aniso) {
  // Unused slots have zero color and direction; normalize(vec3(0.0)) is undefined, so skip them outright.
  if (dot(lightCol, lightCol) < 0.000001 || dot(travel, travel) < 0.000001) {
    return vec3(0.0);
  }
  vec3 L = normalize(-travel);
  float ndl = max(dot(N, L), 0.0);
  float wrap = r * 0.30 * (1.0 - m * 0.55);
  float ndlWrap = max((dot(N, L) + wrap) / (1.0 + wrap), 0.0);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float vdh = max(dot(V, H), 0.0);
  float ndv = max(dot(N, V), 0.001);

  float a = max(0.055, r * r);
  float D = bbaD_GGX(ndh, a);
  if (aniso > 0.001) {
    vec3 aBit = cross(N, aDir);
    D = bbaD_GGXAniso(ndh, dot(aDir, H), dot(aBit, H), mix(a, 1.0, aniso * aniso), a);
  }
  vec3 F = bbaFresnelSchlick(vdh, F0);
  float vis = 0.25 / max(ndv * max(ndl, 0.05) + 0.12, 0.12);
  vec3 spec = min(F * (D * vis), vec3(3.4)) * ndl;

  // Optional glossy clearcoat layer
  if (coat > 0.01) {
    float Dc = bbaD_GGX(ndh, 0.045);
    vec3 Fc = bbaFresnelSchlick(vdh, vec3(0.04));
    spec += min(Fc * (Dc * vis), vec3(2.5)) * (ndl * coat);
  }

  vec3 kD = (vec3(1.0) - F) * (1.0 - m * 0.62);
  vec3 diff = kD * baseRgb * ndlWrap;
  return (diff + spec * BBA_SPECULAR_GAIN) * lightCol;
}

// MARK: - Optical transmission

vec2 bbaRefractedUv(vec3 V, vec3 N, vec3 worldPos, float ior, float thick, BbaBackdrop bd) {
  vec3 refr = refract(-V, N, 1.0 / max(ior, 1.001));
  if (dot(refr, refr) < 0.0001) {
    refr = reflect(-V, N);
  }
  vec4 clipExit = bd.viewProj * vec4(worldPos + refr * thick, 1.0);
  vec2 ndc = clipExit.xy / max(abs(clipExit.w), 0.001);
  vec2 uv = vec2(ndc.x * 0.5 + 0.5, ndc.y * 0.5 * bd.clipFlipY + 0.5);
  return clamp(uv, vec2(0.002), vec2(0.998));
}

// One spectral band: the refracted backdrop (mip-blurred by roughness and thickness, smeared along the dispersion
// direction) composited over the dark glass body. Returns linear color and the backdrop coverage.
vec4 bbaSampleRefracted(vec3 V, vec3 N, vec3 worldPos, float ior, float rough, float thick, vec2 dispBlurDir,
                        float envMode, BbaBackdrop bd, sampler2D backdrop) {
  vec3 refr = refract(-V, N, 1.0 / max(ior, 1.001));
  if (dot(refr, refr) < 0.0001) {
    refr = reflect(-V, N);
  }
  vec3 envCol = bbaStudioEnv(refr, rough, envMode);
  vec3 darkGlass = mix(vec3(0.0028, 0.0034, 0.0045), envCol * 0.036, 0.45);
  if (bd.available < 0.5) {
    return vec4(darkGlass, 0.0);
  }
  vec2 uv = bbaRefractedUv(V, N, worldPos, ior, thick, bd);
  // Hardware-mipmapped optical bokeh blur plus a continuous directional chromatic smear
  float lod = clamp(rough * 4.2 + thick * 1.05, 0.4, 3.2);
  vec2 bOff = bd.invResolution * (2.6 + thick * 1.6);
  vec2 d1 = dispBlurDir * 0.48;
  vec4 s0 = bbaTexLod(backdrop, uv, lod);
  vec4 s1 = bbaTexLod(backdrop, clamp(uv + d1 + vec2(bOff.x, 0.0), vec2(0.002), vec2(0.998)), lod);
  vec4 s2 = bbaTexLod(backdrop, clamp(uv - d1 - vec2(bOff.x, 0.0), vec2(0.002), vec2(0.998)), lod);
  vec4 s3 = bbaTexLod(backdrop, clamp(uv + vec2(0.0, bOff.y), vec2(0.002), vec2(0.998)), lod);
  vec4 s4 = bbaTexLod(backdrop, clamp(uv - vec2(0.0, bOff.y), vec2(0.002), vec2(0.998)), lod);
  vec4 bg = s0 * 0.34 + (s1 + s2) * 0.21 + (s3 + s4) * 0.12;
  float cov = clamp(bg.a * 2.45, 0.0, 1.0);
  vec3 refrLit = bg.rgb * BBA_REFRACTION_GAIN;
  return vec4(mix(darkGlass, refrLit, cov), cov);
}

// MARK: - Surface

// ---- Fur shells (spec/scene3d.md §4.1, Fur) ----
// A furry material is drawn as its surface plus shells pushed out along the normal; shell t in (0, 1] is the height
// within the pile. These functions are the whole fur look, so every runtime's shells match.

// Hash without sine (Dave Hoskins' hash33): GPUs agree on it to float precision, unlike fract(sin(x)).
vec3 bbaHash33(vec3 p) {
  vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
  q = q + vec3(dot(q, q.yxz + vec3(33.33)));
  return fract((q.xxy + q.yxx) * q.zyx);
}

// Light reaching height t of the pile (0 = the skin, 1 = the tips): strands shade one another toward the roots.
float bbaFurOcclusion(float t) {
  return mix(BBA_FUR_ROOT, 1.0, t * (2.0 - t));
}

// One fur fragment's view of the pile (bbaFurStrand): coverage (its alpha) and brightness.
struct BbaFurSample {
  float coverage;
  float brightness;
};

// The reference pile has at least 16 layers. At phone playback sizes where eight
// layers suffice, one sample represents two layers with combined alpha a + (1-a)*a.
float bbaFurShellCoverage(float alpha, float stepSize) {
  return alpha + alpha * (1.0 - alpha) * clamp(16.0 * stepSize - 1.0, 0.0, 1.0);
}

// One strand column of the cube cell of strand space p (seed picks which of the cube's strands): x = its coverage
// of the fragment, y = its brightness jitter. The strand stands along the normal through a random point of the
// cube's middle. Its height (times heightScale) runs from 0.3 to 1, most strands short and a few long, and it
// tapers to a soft tip. It leans toward a random direction across the normal (less as clump grows) and toward its
// tuft (gather, more as clump grows), more toward its tip, and winds around that path as curl grows. Distance is
// measured across the normal, so the surface finds the strand wherever it crosses the cube.
vec2 bbaFurColumn(vec3 p, vec3 cell, vec3 seed, vec3 baseN, float t, float heightScale, vec3 gather, float k, float curl) {
  vec3 h = bbaHash33(cell + seed);
  vec3 h2 = bbaHash33(cell + seed + vec3(19.19, 7.31, 3.77));
  vec3 center = vec3(0.2) + h * 0.6;
  float height = (0.3 + 0.7 * h2.x * h2.x) * heightScale;
  float rise = clamp(t / max(height, 0.01), 0.0, 1.0);
  float radius = 0.3 * (1.0 - 0.85 * rise);
  vec3 lean = bbaHash33(cell + seed + vec3(5.17, 11.3, 23.9)) - vec3(0.5);
  lean = lean - baseN * dot(lean, baseN);
  float a = 6.2832 * (h2.z + t * (0.5 + curl));
  vec3 wind = (lean * cos(a) + cross(baseN, lean) * sin(a)) * (curl * 0.9 * t);
  vec3 off = fract(p) - center - (lean * (0.8 * (1.0 - k)) + gather * (0.4 * k)) * (t * t) - wind;
  vec3 across = off - baseN * dot(off, baseN);
  float d = length(across);
  float body = 1.0 - smoothstep(radius * 0.5, radius, d);
  float tip = 1.0 - smoothstep(height * 0.65, height, t);
  vec2 r;
  r.x = body * tip;
  r.y = 0.82 + 0.36 * h2.y;
  return r;
}

// The share of strands of a column (bbaFurColumn) whose height scale is h that reach height t.
float bbaFurReach(float t, float h) {
  return 1.0 - sqrt(clamp((t / max(h, 0.01) - 0.3) / 0.7, 0.0, 1.0));
}

// The pile at the point whose unextruded local position is basePos (unit local normal baseN), at height t. Space is
// cut into cubes 1/density on a side, each holding two guard strands (bbaFurColumn), over a short undercoat of one
// strand per cube twice as fine, which fills the pile near the skin as real fur does, so the skin never shows
// through as a grid of gaps. The strands stay near their cubes, so no neighbor needs a lookup.
//   - clump in [0, 1] gathers guard strands into tufts: cubes 4 strands wide each pick a tuft center; strands lean
//     toward it and grow shorter with distance from it, and each tuft gets its own brightness.
//   - curl in [0, 1] winds every guard strand around its path.
//   - grazing in [0, 1] is how far the skin turns from the camera (1 − |n · v|): there the undercoat grows taller
//     and fuller, so the coat thickens toward the outline instead of showing the skin's edge through it.
//   - footprint is strand cubes per pixel (the entry point's screen-space derivative of basePos × density). Strands
//     resolve where cubes are 5 px or more. Where they would be thinner than about 1.5 px they would only flicker
//     as grain, so coverage fades to the pile's average there, keeping the tufts, the tapering toward the tips and
//     the soft outline.
BbaFurSample bbaFurStrand(vec3 basePos, vec3 baseN, float t, float density, float clump, float curl, float grazing, float footprint) {
  // Strand space is turned off the local axes (a fixed rotation), so the cubes never line up with the faces people
  // look at head-on (a sphere's poles, a box's sides) and the strands show no grid there.
  vec3 q = basePos * density;
  vec3 p = vec3(dot(q, vec3(0.8536, 0.1464, -0.5)), dot(q, vec3(0.1464, 0.8536, 0.5)), dot(q, vec3(0.5, -0.5, 0.7071)));
  baseN = vec3(dot(baseN, vec3(0.8536, 0.1464, -0.5)), dot(baseN, vec3(0.1464, 0.8536, 0.5)), dot(baseN, vec3(0.5, -0.5, 0.7071)));
  vec3 cell = floor(p);
  float k = clamp(clump, 0.0, 1.0);
  float c = clamp(curl, 0.0, 1.0);
  float g = clamp(grazing, 0.0, 1.0);

  // The tuft: its center in a cube 4 strands wide, and how far across the normal this cube roots from it.
  vec3 cp = p * 0.25;
  vec3 tuftCell = floor(cp);
  vec3 th = bbaHash33(tuftCell + vec3(41.7, 3.3, 17.9));
  vec3 toTuft = (vec3(0.25) + th * 0.5) - ((cell + vec3(0.5)) * 0.25 - tuftCell);
  toTuft = toTuft - baseN * dot(toTuft, baseN);
  float tuftDist = length(toTuft);
  vec3 gather = tuftDist > 1.0e-4 ? toTuft / tuftDist : vec3(0.0);
  float tuftHeight = 1.0 - k * 0.7 * smoothstep(0.08, 0.6, tuftDist);
  float underHeight = 0.45 + 0.3 * g * g;

  vec2 a = bbaFurColumn(p, cell, vec3(0.0), baseN, t, tuftHeight, gather, k, c);
  vec2 b = bbaFurColumn(p, cell, vec3(71.3, 29.9, 53.1), baseN, t, tuftHeight, gather, k, c);
  vec3 pu = p * 2.0;
  vec2 u = bbaFurColumn(pu, floor(pu), vec3(13.7, 89.1, 37.3), baseN, t, underHeight, vec3(0.0), 0.0, c * 0.5);
  float under = clamp(u.x * (1.0 + g), 0.0, 1.0);
  float guard = 1.0 - (1.0 - a.x) * (1.0 - b.x);
  float cover = 1.0 - (1.0 - guard) * (1.0 - under);
  float lit = a.x * a.y + b.x * b.y + under * u.y * 0.85;
  float weight = a.x + b.x + under;
  float jitter = weight > 1.0e-4 ? lit / weight : 1.0;

  // The pile's average at this height and tuft: each strand's share of its cube times the chance it reaches t.
  float rg = 0.3 * (1.0 - 0.85 * clamp(t / max(0.6 * tuftHeight, 0.01), 0.0, 1.0));
  float ru = 0.3 * (1.0 - 0.85 * clamp(t / max(0.6 * underHeight, 0.01), 0.0, 1.0));
  float shareGuard = clamp(BBA_PI * rg * rg * 0.6 * bbaFurReach(t, tuftHeight), 0.0, 1.0);
  float shareUnder = clamp(BBA_PI * ru * ru * 0.6 * bbaFurReach(t, underHeight) * (1.0 + g), 0.0, 1.0);
  float avgGuard = 1.0 - (1.0 - shareGuard) * (1.0 - shareGuard);
  float avg = 1.0 - (1.0 - avgGuard) * (1.0 - shareUnder);
  float lod = smoothstep(0.2, 0.45, footprint);
  float tuftShade = 1.0 + k * 0.3 * (th.y - 0.5);

  BbaFurSample r;
  r.coverage = mix(cover, avg, lod);
  r.brightness = mix(jitter, 1.0, lod) * tuftShade;
  return r;
}

// Sine of the angle between strand direction T and half vector H: Kajiya-Kay's highlight peaks where it is 1.
float bbaStrandSin(vec3 T, vec3 H) {
  float c = dot(T, H);
  return sqrt(max(1.0 - c * c, 0.0));
}

// Strand highlights from one light (dir = the direction the light travels, col = its color), Scheuermann's two
// Kajiya-Kay lobes: a white primary shifted toward the tips and a base-tinted secondary shifted toward the roots.
vec3 bbaFurLightHighlight(vec3 T, vec3 N, vec3 V, vec3 dir, vec3 col, vec3 tint, float e1, float e2) {
  vec3 L = -dir;
  float facing = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  if (facing <= 0.0 || dot(col, col) <= 0.0) return vec3(0.0);
  vec3 H = normalize(L + V);
  vec3 T1 = normalize(T + N * 0.12);
  vec3 T2 = normalize(T - N * 0.18);
  float s1 = pow(bbaStrandSin(T1, H), e1);
  float s2 = pow(bbaStrandSin(T2, H), e2);
  return col * facing * facing * (vec3(s1) + tint * (s2 * 0.6));
}

// Strand highlights on a fur shell or outline strand (spec/scene3d.md §4.1, Fur): T is the strand's unit world direction, N the
// skin's normal, sparkle the strand's brightness jitter. Rough fur spreads them wide and dim; sleek fur keeps them
// tight and bright, and they slide along the coat as it moves. Scaled by BBA_EXPOSURE like bbaShade's result.
vec3 bbaFurHighlight(BbaMaterial mat, vec3 T, vec3 N, vec3 V, BbaLights lights, float sparkle) {
  float r = clamp(mat.roughness, 0.05, 1.0);
  float e1 = mix(96.0, 8.0, r);
  float e2 = e1 * 0.5;
  vec3 tint = max(mat.base.rgb, vec3(0.0));
  vec3 sum = bbaFurLightHighlight(T, N, V, lights.dir0, lights.col0, tint, e1, e2);
  sum += bbaFurLightHighlight(T, N, V, lights.dir1, lights.col1, tint, e1, e2);
  sum += bbaFurLightHighlight(T, N, V, lights.dir2, lights.col2, tint, e1, e2);
  sum += bbaFurLightHighlight(T, N, V, lights.dir3, lights.col3, tint, e1, e2);
  return sum * (BBA_FUR_SHINE * mix(1.0, 0.25, r) * sparkle * BBA_EXPOSURE);
}

// How much an outline strand shows (spec/scene3d.md §4.1, Fur strands): strands fringe the coat where the skin
// turns away from the camera (n · v near 0) and vanish where it faces the camera, where the shells already read.
float bbaFurOutlineFade(float nDotV) {
  return 1.0 - smoothstep(0.12, 0.5, abs(nDotV));
}

// Light reaching height t of the pile from the key light (the first directional light): on the side of the coat
// turned from it, strands shade one another, most at the roots. Gives the coat volume beyond the skin's own shading.
float bbaFurSelfShadow(vec3 N, BbaLights lights, float t) {
  if (dot(lights.col0, lights.col0) <= 0.0) return 1.0;
  float lit = clamp(dot(N, -lights.dir0) * 0.6 + 0.4, 0.0, 1.0);
  return mix(mix(BBA_FUR_SHADOW, 1.0, lit), 1.0, t * t);
}

BbaShaded bbaShade(BbaMaterial mat, BbaSurface s, BbaLights lights, BbaBackdrop bd, sampler2D backdrop) {
  vec3 N = s.N;
  vec3 V = s.V;
  vec4 base = mat.base;
  float rRaw = clamp(mat.roughness, 0.02, 1.0);
  float r = bbaSpecularAntialias(rRaw, s.dNdx, s.dNdy);
  float m = clamp(mat.metalness, 0.0, 1.0);
  float coat = clamp(mat.clearcoat, 0.0, 1.0);
  float irid = clamp(mat.iridescence, 0.0, 1.0);
  float trans = clamp(mat.transmission, 0.0, 1.0);
  float ior = clamp(mat.ior, 1.0, 2.5);
  float ndv = max(dot(N, V), 0.0);
  float sheenW = clamp(mat.sheen, 0.0, 1.0);
  vec3 sheenCol = max(mat.sheenColor, vec3(0.0)) * sheenW;
  float sheenRough = clamp(mat.sheenRoughness, 0.2, 1.0);
  float aniso = clamp(mat.anisotropy, 0.0, 1.0);
  vec3 aDir = vec3(0.0);
  if (aniso > 0.001) {
    aDir = bbaAnisotropyDirection(N, s.T, mat.anisotropyRotation);
  }

  // 1 for a thin-walled film (thickness 0), 0 for a volume (thickness >= BBA_THIN_WALL).
  float thin = 1.0 - clamp(mat.thickness / BBA_THIN_WALL, 0.0, 1.0);
  float dielF0 = trans > 0.001 ? pow((ior - 1.0) / (ior + 1.0), 2.0) : BBA_DIELECTRIC_F0;
  vec3 F0 = mix(vec3(dielF0), base.rgb, m);
  if (irid > 0.01) {
    // A transparent thin film's interference colors stay a few times its own few-percent reflectance, so a
    // bubble's colors are faint at its face and grow toward the rim with Fresnel.
    F0 = mix(F0, bbaIridescence(ndv, s.worldPos), irid * (trans > 0.001 ? mix(0.45, 0.1, thin) : 0.65));
  }
  vec3 Fenv = bbaFresnelSchlick(ndv, F0);

  // Diffuse hemisphere ambient plus a gentle camera fill (suppressed on optically transmissive glass)
  float hemi = mix(0.88, 1.12, N.y * 0.5 + 0.5);
  float camBounce = ndv * mix(0.20, 0.12, m) * mix(0.65, 1.0, r);
  vec3 kDEnv = (vec3(1.0) - Fenv * 0.55) * ((1.0 - m * 0.52) * (1.0 - trans));
  vec3 lit = vec3(0.0);
  lit += base.rgb * kDEnv * (lights.ambient * hemi + vec3(camBounce));

  // Optical transmission with 7-band spectral chromatic dispersion
  float refractedCoverage = 0.0;
  float unbentCoverage = 0.0;
  if (trans > 0.001) {
    // A thin wall does not bend what is behind it.
    float thick = max(mat.thickness, BBA_THIN_WALL) * (1.0 - thin);
    float halfSpread = min((ior - 1.0) * 0.025 * max(mat.dispersion, 0.0), (ior - 1.0) * 0.85);
    if (bd.available > 0.5) {
      unbentCoverage = bbaTexLod(backdrop, clamp(bd.screenUv, vec2(0.002), vec2(0.998)), 0.0).a;
    }
    vec3 transmitted = vec3(0.0);
    if (halfSpread > 0.001) {
      vec2 uvStart = bbaRefractedUv(V, N, s.worldPos, max(1.001, ior - halfSpread), thick, bd);
      vec2 uvEnd = bbaRefractedUv(V, N, s.worldPos, ior + halfSpread, thick, bd);
      vec2 bandStep = (uvEnd - uvStart) * (1.0 / 6.0);
      float stepLen = length(bandStep);
      vec2 dispBlurDir = stepLen > 0.06 ? bandStep * (0.06 / stepLen) : bandStep;
      vec4 b0 = bbaSampleRefracted(V, N, s.worldPos, max(1.001, ior - halfSpread), rRaw, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b1 = bbaSampleRefracted(V, N, s.worldPos, max(1.001, ior - halfSpread * 0.66), rRaw, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b2 = bbaSampleRefracted(V, N, s.worldPos, max(1.001, ior - halfSpread * 0.33), rRaw, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b3 = bbaSampleRefracted(V, N, s.worldPos, ior, rRaw, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b4 = bbaSampleRefracted(V, N, s.worldPos, ior + halfSpread * 0.33, rRaw, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b5 = bbaSampleRefracted(V, N, s.worldPos, ior + halfSpread * 0.66, rRaw, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b6 = bbaSampleRefracted(V, N, s.worldPos, ior + halfSpread, rRaw, thick, dispBlurDir, lights.envMode, bd, backdrop);
      transmitted = vec3(
        b0.r * 0.42 + b1.r * 0.36 + b2.r * 0.22,
        b1.g * 0.12 + b2.g * 0.24 + b3.g * 0.32 + b4.g * 0.22 + b5.g * 0.10,
        b4.b * 0.20 + b5.b * 0.38 + b6.b * 0.42
      );
      refractedCoverage = max(max(max(b0.a, b1.a), max(b2.a, b3.a)), max(max(b4.a, b5.a), b6.a));
    } else {
      vec4 one = bbaSampleRefracted(V, N, s.worldPos, ior, rRaw, thick, vec2(0.0), lights.envMode, bd, backdrop);
      transmitted = one.rgb;
      refractedCoverage = one.a;
    }
    // Beer–Lambert volume absorption tint
    vec3 atten = pow(max(mat.attenuationColor, vec3(0.0001)), vec3(thick / max(mat.attenuationDistance, 0.01)));
    // Through a thin wall the backdrop shows as it is: unbent, at its own brightness (the backdrop holds displayed
    // linear color, which BBA_EXPOSURE brings back to) and with no dark glass body where nothing is behind.
    if (thin > 0.0) {
      vec4 behind = vec4(0.0);
      if (bd.available > 0.5) {
        behind = bbaTexLod(backdrop, clamp(bd.screenUv, vec2(0.002), vec2(0.998)), clamp(rRaw * 4.2, 0.0, 3.2));
      }
      transmitted = mix(transmitted, behind.rgb * (1.0 / BBA_EXPOSURE), thin);
    }
    lit += transmitted * atten * base.rgb * (vec3(1.0) - Fenv) * trans;
  }

  // Studio IBL specular reflection along R = reflect(-V, N). Anisotropy bends the normal toward the plane across
  // the anisotropy direction (as the glTF sample viewer does), so reflections streak along it.
  vec3 R = reflect(-V, N);
  vec3 Rbase = R;
  if (aniso > 0.001) {
    vec3 aNormal = cross(cross(aDir, V), aDir);
    float bend = 1.0 - aniso * (1.0 - r);
    float bend4 = bend * bend * bend * bend;
    vec3 bent = mix(aNormal, N, bend4);
    if (dot(bent, bent) > 0.000001) {
      Rbase = reflect(-V, normalize(bent));
    }
  }
  float envStrength = mix(1.0, 0.14, r * r) * mix(trans > 0.001 ? 1.25 : 0.72, 1.18, m);
  lit += bbaStudioEnv(Rbase, r, lights.envMode) * Fenv * (envStrength * BBA_ENV_STRENGTH);

  // Clearcoat studio reflection and iridescent Fresnel sheen
  if (coat > 0.01) {
    float coatR = bbaSpecularAntialias(0.04, s.dNdx, s.dNdy);
    float coatF = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    lit += bbaStudioEnv(R, coatR, lights.envMode) * (coatF * coat * (trans > 0.001 ? 1.15 : 0.9) * BBA_ENV_STRENGTH);
  }
  if (irid > 0.01) {
    lit += bbaIridescence(ndv, s.worldPos) * (pow(1.0 - ndv, 2.2) * irid * (trans > 0.001 ? 0.35 : 0.55));
  }

  // Directional PBR lights (specular only on fully transmissive glass)
  vec3 dirBase = base.rgb * (1.0 - trans);
  lit += bbaDirLight(N, V, lights.dir0, lights.col0, dirBase, F0, r, m, coat, aDir, aniso);
  lit += bbaDirLight(N, V, lights.dir1, lights.col1, dirBase, F0, r, m, coat, aDir, aniso);
  lit += bbaDirLight(N, V, lights.dir2, lights.col2, dirBase, F0, r, m, coat, aDir, aniso);
  lit += bbaDirLight(N, V, lights.dir3, lights.col3, dirBase, F0, r, m, coat, aDir, aniso);

  // Translucent crystal and gem rim luminescence, and the Fresnel alpha boost
  float outAlpha = clamp(base.a * mat.opacity, 0.0, 1.0);
  if (trans > 0.001) {
    float rim = pow(1.0 - ndv, 2.8);
    float edgeHighlight = pow(1.0 - ndv, 4.5);
    // Razor-crisp liquid-glass silver bevel reflection over a clean dark interior
    lit += vec3(0.7106, 0.8073, 0.9551) * ((rim * 0.22 + edgeHighlight * 0.68) * (0.4 + 0.6 * coat));
    float glassBodyAlpha = clamp(mix(0.76, 0.98, clamp(Fenv.r * 2.2 + rim * 0.82, 0.0, 1.0)) * mat.opacity, 0.2, 1.0);
    float replaceUnbent = smoothstep(0.02, 0.12, unbentCoverage);
    float refractedBoost = clamp(refractedCoverage * 1.15, 0.0, 1.0);
    outAlpha = clamp(mix(outAlpha, max(max(glassBodyAlpha, refractedBoost), replaceUnbent), trans), 0.2, 1.0);
  } else if (mat.opacity < 0.99) {
    float rimT = pow(1.0 - ndv, 2.5);
    lit += base.rgb * ((0.28 + 0.45 * (1.0 - r)) * (0.4 + 0.6 * ndv));
    outAlpha = clamp(outAlpha + rimT * 0.35 + coat * 0.12, 0.08, 1.0);
  }

  // Sheen: a fuzz layer over everything above (lit by the ambient, the environment and each light) that takes
  // its directional albedo's share of the light from the layers under it.
  if (sheenW > 0.001) {
    float sheenE = bbaSheenAlbedo(ndv, sheenRough);
    lit *= 1.0 - max(sheenCol.r, max(sheenCol.g, sheenCol.b)) * sheenE;
    vec3 sheenEnv = lights.ambient * hemi + bbaStudioEnv(N, 1.0, lights.envMode) * BBA_ENV_STRENGTH;
    lit += sheenCol * sheenEnv * sheenE;
    lit += bbaSheenLight(N, V, lights.dir0, lights.col0, sheenCol, sheenRough);
    lit += bbaSheenLight(N, V, lights.dir1, lights.col1, sheenCol, sheenRough);
    lit += bbaSheenLight(N, V, lights.dir2, lights.col2, sheenCol, sheenRough);
    lit += bbaSheenLight(N, V, lights.dir3, lights.col3, sheenCol, sheenRough);
  }

  // Self-illumination
  lit += mat.emissive;

  BbaShaded outShaded;
  outShaded.color = lit * BBA_EXPOSURE;
  outShaded.alpha = outAlpha;
  // A thin wall has no body to hide what is behind it. Where the backdrop holds nothing, the canvas shows through
  // dimmed only by the film's reflectance, and the reflections add on top: premultiplied, the film writes all of
  // its light with alpha 1 - (1 - coverage)(1 - F), raised under highlights brighter than that. The entry point
  // multiplies color by alpha, so the color is divided by it here.
  float film = thin * trans;
  if (film > 0.0) {
    float cover = max(clamp(refractedCoverage * 1.15, 0.0, 1.0), smoothstep(0.02, 0.12, unbentCoverage));
    float reflectance = max(Fenv.r, max(Fenv.g, Fenv.b));
    float peak = max(outShaded.color.r, max(outShaded.color.g, outShaded.color.b));
    float filmAlpha = max(1.0 - (1.0 - cover) * (1.0 - reflectance), clamp(peak, 0.0, 1.0)) * clamp(mat.opacity, 0.0, 1.0);
    vec3 premultiplied = mix(outShaded.color * outAlpha, outShaded.color * clamp(mat.opacity, 0.0, 1.0), film);
    outShaded.alpha = mix(outAlpha, filmAlpha, film);
    outShaded.color = premultiplied / max(outShaded.alpha, 0.001);
  }
  return outShaded;
}
