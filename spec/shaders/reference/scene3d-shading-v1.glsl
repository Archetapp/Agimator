// FROZEN REFERENCE, never shipped: the sRGB-space shading model every runtime used before the linear-light
// pipeline (spec/scene3d.md §4.1, CHANGELOG 2026-12-11). Kept so tools/bba/scene3d-probe.ts can show, term by term,
// how the current model differs from the look the goldens in fixtures/scene3d/goldens/v1-srgb were rendered with.
//
// Same structs and portable subset as scene3d-shading.glsl (compile the two together), but every input is
// sRGB-encoded as the old renderers uploaded it: base color, emissive (color × intensity), attenuation color, the
// lights (sRGB color × intensity / 1000) and the backdrop texture (straight-alpha sRGB). The result is the final
// display value: lighting accumulated in encoded space, then the soft highlight shoulder and a clamp.

const float BBA_V1_PI = 3.14159265;

float bbaV1D_GGX(float ndh, float a) {
  float a2 = a * a;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(BBA_V1_PI * denom * denom, 0.0001);
}

vec3 bbaV1FresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (vec3(1.0) - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

vec3 bbaV1Iridescence(float ndv, vec3 worldPos) {
  float phase = (1.0 - ndv) * 6.2 + (worldPos.x * 1.4 + worldPos.y * 1.1);
  return vec3(0.55) + 0.45 * cos(vec3(phase) + vec3(0.0, 2.094, 4.188));
}

vec3 bbaV1StudioEnv(vec3 R, float rough, float envMode) {
  float y = clamp(R.y, -1.0, 1.0);
  vec3 skyLo = vec3(0.70, 0.71, 0.74);
  vec3 skyHi = vec3(1.06, 1.05, 1.03);
  vec3 floorLo = vec3(0.46, 0.43, 0.39);
  vec3 floorHi = vec3(0.68, 0.64, 0.59);
  vec3 keyTint = vec3(1.0, 0.98, 0.93);
  vec3 rimTint = vec3(0.88, 0.93, 1.0);
  if (envMode > 0.5 && envMode < 1.5) {
    skyLo = vec3(0.76, 0.70, 0.60);
    skyHi = vec3(1.12, 1.05, 0.92);
    floorLo = vec3(0.48, 0.38, 0.26);
    floorHi = vec3(0.76, 0.64, 0.46);
    keyTint = vec3(1.08, 0.96, 0.80);
    rimTint = vec3(1.0, 0.90, 0.74);
  } else if (envMode >= 1.5 && envMode < 2.5) {
    skyLo = vec3(0.05, 0.06, 0.09);
    skyHi = vec3(0.18, 0.21, 0.28);
    floorLo = vec3(0.03, 0.035, 0.05);
    floorHi = vec3(0.09, 0.10, 0.14);
    keyTint = vec3(1.45, 1.48, 1.55);
    rimTint = vec3(1.15, 1.28, 1.48);
  } else if (envMode >= 2.5) {
    skyLo = vec3(0.82, 0.80, 0.92);
    skyHi = vec3(1.06, 1.02, 1.08);
    floorLo = vec3(0.66, 0.60, 0.68);
    floorHi = vec3(0.88, 0.80, 0.84);
    keyTint = vec3(1.05, 0.96, 0.98);
    rimTint = vec3(0.84, 0.92, 1.08);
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
  env += vec3(0.96, 0.98, 1.0) * (topStrip * cardGain * 0.72);
  env += rimTint * (rimCard * cardGain * 0.68);
  float sparkle = pow(max(dot(R, normalize(vec3(-0.32, 0.56, 0.76))), 0.0), 110.0) * (1.0 - smoothstep(0.04, 0.26, rough));
  env += vec3(1.38, 1.34, 1.28) * sparkle;
  float horizonDip = exp(-pow((y + 0.14) * mix(5.0, 1.8, rough), 2.0));
  return env * (1.0 - horizonDip * mix(0.20, 0.03, rough));
}

vec3 bbaV1DirLight(vec3 N, vec3 V, vec3 travel, vec3 lightCol, vec3 baseRgb, vec3 F0, float r, float m, float coat) {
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
  float D = bbaV1D_GGX(ndh, a);
  vec3 F = bbaV1FresnelSchlick(vdh, F0);
  float vis = 0.25 / max(ndv * max(ndl, 0.05) + 0.12, 0.12);
  vec3 spec = min(F * (D * vis), vec3(3.4)) * ndl;
  if (coat > 0.01) {
    float Dc = bbaV1D_GGX(ndh, 0.045);
    vec3 Fc = bbaV1FresnelSchlick(vdh, vec3(0.04));
    spec += min(Fc * (Dc * vis), vec3(2.5)) * (ndl * coat);
  }
  vec3 kD = (vec3(1.0) - F) * (1.0 - m * 0.62);
  vec3 diff = kD * baseRgb * ndlWrap;
  return (diff + spec) * lightCol;
}

vec2 bbaV1RefractedUv(vec3 V, vec3 N, vec3 worldPos, float ior, float thick, BbaBackdrop bd) {
  vec3 refr = refract(-V, N, 1.0 / max(ior, 1.001));
  if (dot(refr, refr) < 0.0001) {
    refr = reflect(-V, N);
  }
  vec4 clipExit = bd.viewProj * vec4(worldPos + refr * thick, 1.0);
  vec2 ndc = clipExit.xy / max(abs(clipExit.w), 0.001);
  vec2 uv = vec2(ndc.x * 0.5 + 0.5, ndc.y * 0.5 * bd.clipFlipY + 0.5);
  return clamp(uv, vec2(0.002), vec2(0.998));
}

vec4 bbaV1SampleRefracted(vec3 V, vec3 N, vec3 worldPos, float ior, float rough, float thick, vec2 dispBlurDir,
                          float envMode, BbaBackdrop bd, sampler2D backdrop) {
  vec3 refr = refract(-V, N, 1.0 / max(ior, 1.001));
  if (dot(refr, refr) < 0.0001) {
    refr = reflect(-V, N);
  }
  vec3 envCol = bbaV1StudioEnv(refr, rough, envMode);
  vec3 darkGlass = mix(vec3(0.036, 0.044, 0.056), envCol * 0.22, 0.45);
  if (bd.available < 0.5) {
    return vec4(darkGlass, 0.0);
  }
  vec2 uv = bbaV1RefractedUv(V, N, worldPos, ior, thick, bd);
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
  vec3 refrLit = bg.rgb * 2.85;
  return vec4(mix(darkGlass, refrLit, cov), cov);
}

BbaShaded bbaShadeV1(BbaMaterial mat, BbaSurface s, BbaLights lights, BbaBackdrop bd, sampler2D backdrop) {
  vec3 N = s.N;
  vec3 V = s.V;
  vec4 base = mat.base;
  float r = clamp(mat.roughness, 0.02, 1.0);
  float m = clamp(mat.metalness, 0.0, 1.0);
  float coat = clamp(mat.clearcoat, 0.0, 1.0);
  float irid = clamp(mat.iridescence, 0.0, 1.0);
  float trans = clamp(mat.transmission, 0.0, 1.0);
  float ior = clamp(mat.ior, 1.0, 2.5);
  float ndv = max(dot(N, V), 0.0);

  float dielF0 = trans > 0.001 ? pow((ior - 1.0) / (ior + 1.0), 2.0) : 0.05;
  vec3 F0 = mix(vec3(dielF0), base.rgb, m);
  if (irid > 0.01) {
    F0 = mix(F0, bbaV1Iridescence(ndv, s.worldPos), irid * (trans > 0.001 ? 0.45 : 0.65));
  }
  vec3 Fenv = bbaV1FresnelSchlick(ndv, F0);

  float hemi = mix(0.88, 1.12, N.y * 0.5 + 0.5);
  float camBounce = ndv * mix(0.20, 0.12, m) * mix(0.65, 1.0, r);
  vec3 kDEnv = (vec3(1.0) - Fenv * 0.55) * ((1.0 - m * 0.52) * (1.0 - trans));
  vec3 lit = vec3(0.0);
  lit += base.rgb * kDEnv * (lights.ambient * hemi + vec3(camBounce));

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
      vec2 uvStart = bbaV1RefractedUv(V, N, s.worldPos, max(1.001, ior - halfSpread), thick, bd);
      vec2 uvEnd = bbaV1RefractedUv(V, N, s.worldPos, ior + halfSpread, thick, bd);
      vec2 bandStep = (uvEnd - uvStart) * (1.0 / 6.0);
      float stepLen = length(bandStep);
      vec2 dispBlurDir = stepLen > 0.06 ? bandStep * (0.06 / stepLen) : bandStep;
      vec4 b0 = bbaV1SampleRefracted(V, N, s.worldPos, max(1.001, ior - halfSpread), r, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b1 = bbaV1SampleRefracted(V, N, s.worldPos, max(1.001, ior - halfSpread * 0.66), r, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b2 = bbaV1SampleRefracted(V, N, s.worldPos, max(1.001, ior - halfSpread * 0.33), r, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b3 = bbaV1SampleRefracted(V, N, s.worldPos, ior, r, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b4 = bbaV1SampleRefracted(V, N, s.worldPos, ior + halfSpread * 0.33, r, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b5 = bbaV1SampleRefracted(V, N, s.worldPos, ior + halfSpread * 0.66, r, thick, dispBlurDir, lights.envMode, bd, backdrop);
      vec4 b6 = bbaV1SampleRefracted(V, N, s.worldPos, ior + halfSpread, r, thick, dispBlurDir, lights.envMode, bd, backdrop);
      transmitted = vec3(
        b0.r * 0.42 + b1.r * 0.36 + b2.r * 0.22,
        b1.g * 0.12 + b2.g * 0.24 + b3.g * 0.32 + b4.g * 0.22 + b5.g * 0.10,
        b4.b * 0.20 + b5.b * 0.38 + b6.b * 0.42
      );
      refractedCoverage = max(max(max(b0.a, b1.a), max(b2.a, b3.a)), max(max(b4.a, b5.a), b6.a));
    } else {
      vec4 one = bbaV1SampleRefracted(V, N, s.worldPos, ior, r, thick, vec2(0.0), lights.envMode, bd, backdrop);
      transmitted = one.rgb;
      refractedCoverage = one.a;
    }
    vec3 atten = pow(max(mat.attenuationColor, vec3(0.01)), vec3(thick / max(mat.attenuationDistance, 0.01)));
    lit += transmitted * atten * base.rgb * (vec3(1.0) - Fenv) * trans;
  }

  vec3 R = reflect(-V, N);
  float envStrength = mix(1.0, 0.14, r * r) * mix(trans > 0.001 ? 1.25 : 0.72, 1.18, m);
  lit += bbaV1StudioEnv(R, r, lights.envMode) * Fenv * envStrength;
  if (coat > 0.01) {
    float coatF = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    lit += bbaV1StudioEnv(R, 0.04, lights.envMode) * (coatF * coat * (trans > 0.001 ? 1.15 : 0.9));
  }
  if (irid > 0.01) {
    lit += bbaV1Iridescence(ndv, s.worldPos) * (pow(1.0 - ndv, 2.2) * irid * (trans > 0.001 ? 0.35 : 0.55));
  }

  vec3 dirBase = base.rgb * (1.0 - trans);
  lit += bbaV1DirLight(N, V, lights.dir0, lights.col0, dirBase, F0, r, m, coat);
  lit += bbaV1DirLight(N, V, lights.dir1, lights.col1, dirBase, F0, r, m, coat);
  lit += bbaV1DirLight(N, V, lights.dir2, lights.col2, dirBase, F0, r, m, coat);
  lit += bbaV1DirLight(N, V, lights.dir3, lights.col3, dirBase, F0, r, m, coat);

  float outAlpha = clamp(base.a * mat.opacity, 0.0, 1.0);
  if (trans > 0.001) {
    float rim = pow(1.0 - ndv, 2.8);
    float edgeHighlight = pow(1.0 - ndv, 4.5);
    lit += vec3(0.86, 0.91, 0.98) * ((rim * 0.22 + edgeHighlight * 0.68) * (0.4 + 0.6 * coat));
    float glassBodyAlpha = clamp(mix(0.76, 0.98, clamp(Fenv.r * 2.2 + rim * 0.82, 0.0, 1.0)) * mat.opacity, 0.2, 1.0);
    float replaceUnbent = smoothstep(0.02, 0.12, unbentCoverage);
    float refractedBoost = clamp(refractedCoverage * 1.15, 0.0, 1.0);
    outAlpha = clamp(mix(outAlpha, max(max(glassBodyAlpha, refractedBoost), replaceUnbent), trans), 0.2, 1.0);
  } else if (mat.opacity < 0.99) {
    float rimT = pow(1.0 - ndv, 2.5);
    lit += base.rgb * ((0.28 + 0.45 * (1.0 - r)) * (0.4 + 0.6 * ndv));
    outAlpha = clamp(outAlpha + rimT * 0.35 + coat * 0.12, 0.08, 1.0);
  }

  lit += mat.emissive;

  vec3 soft = lit / (vec3(1.0) + max(lit - vec3(0.84), vec3(0.0)) * 0.65);
  BbaShaded outShaded;
  outShaded.color = clamp(soft, vec3(0.0), vec3(1.0));
  outShaded.alpha = outAlpha;
  return outShaded;
}
