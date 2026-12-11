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
// are sRGB textures the GPU decodes. All terms add in linear HDR, scaled by BBA_EXPOSURE, the Khronos PBR Neutral
// tone mapper maps the sum to display-referred linear [0, 1], and the entry point sRGB-encodes (with a ±½ LSB
// dither) when it writes an 8-bit target.

const float BBA_PI = 3.14159265;

// Look tunables, named so tools/bba/scene3d-sweep.ts can vary them (npm run scene3d:sweep -- --set NAME=a,b,c).
// Scales the linear HDR result before tone mapping.
const float BBA_EXPOSURE = 1.5;
// Tone mapper (bbaToneMap): 0 = per-channel highlight shoulder, 1 = Khronos PBR Neutral, 2 = PBR Neutral's
// highlight compression without its toe (dark colors pass through unchanged).
const float BBA_TONE_MAP = 2.0;
// Scales the studio environment's reflections (base and clearcoat).
const float BBA_ENV_STRENGTH = 0.4;
// Scales the directional lights' specular highlights (base and clearcoat lobes).
const float BBA_SPECULAR_GAIN = 1.5;
// Specular antialiasing: screen-space variance scale and the most roughness² it may add (Filament: 0.15, 0.2).
const float BBA_SPECULAR_AA_VARIANCE = 0.15;
const float BBA_SPECULAR_AA_MAX = 0.2;
// Opaque dielectric reflectance at normal incidence (4%, the common value for plastics, paint and skin).
const float BBA_DIELECTRIC_F0 = 0.04;
// Brightens the refracted backdrop seen through glass.
const float BBA_REFRACTION_GAIN = 7.5;

struct BbaMaterial {
  vec4 base;
  vec3 emissive;
  float roughness;
  float metalness;
  float opacity;
  float clearcoat;
  float iridescence;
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

// One fragment: front-facing world normal, direction to the camera, world position, and the screen-space
// derivatives of the normal (for specular antialiasing).
struct BbaSurface {
  vec3 N;
  vec3 V;
  vec3 worldPos;
  vec3 dNdx;
  vec3 dNdy;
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

// Maps linear HDR to display-referred linear [0, 1] with the tone mapper BBA_TONE_MAP selects.
vec3 bbaToneMap(vec3 c) {
  if (BBA_TONE_MAP > 1.5) {
    return bbaToneMapPbrNeutral(c, 0.0);
  }
  if (BBA_TONE_MAP > 0.5) {
    return bbaToneMapPbrNeutral(c, 1.0);
  }
  return bbaToneMapShoulder(c);
}

// Interleaved gradient noise in [-0.5, 0.5] LSB of an 8-bit target, added to sRGB-encoded output to break up banding.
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

vec3 bbaDirLight(vec3 N, vec3 V, vec3 travel, vec3 lightCol, vec3 baseRgb, vec3 F0, float r, float m, float coat) {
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

  float dielF0 = trans > 0.001 ? pow((ior - 1.0) / (ior + 1.0), 2.0) : BBA_DIELECTRIC_F0;
  vec3 F0 = mix(vec3(dielF0), base.rgb, m);
  if (irid > 0.01) {
    F0 = mix(F0, bbaIridescence(ndv, s.worldPos), irid * (trans > 0.001 ? 0.45 : 0.65));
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
    float thick = max(mat.thickness, 0.05);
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
    lit += transmitted * atten * base.rgb * (vec3(1.0) - Fenv) * trans;
  }

  // Studio IBL specular reflection along R = reflect(-V, N)
  vec3 R = reflect(-V, N);
  float envStrength = mix(1.0, 0.14, r * r) * mix(trans > 0.001 ? 1.25 : 0.72, 1.18, m);
  lit += bbaStudioEnv(R, r, lights.envMode) * Fenv * (envStrength * BBA_ENV_STRENGTH);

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
  lit += bbaDirLight(N, V, lights.dir0, lights.col0, dirBase, F0, r, m, coat);
  lit += bbaDirLight(N, V, lights.dir1, lights.col1, dirBase, F0, r, m, coat);
  lit += bbaDirLight(N, V, lights.dir2, lights.col2, dirBase, F0, r, m, coat);
  lit += bbaDirLight(N, V, lights.dir3, lights.col3, dirBase, F0, r, m, coat);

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

  // Self-illumination
  lit += mat.emissive;

  BbaShaded outShaded;
  outShaded.color = lit * BBA_EXPOSURE;
  outShaded.alpha = outAlpha;
  return outShaded;
}
