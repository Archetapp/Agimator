#version 300 es
// Canonical Scene3D fragment shader entry point for web (WebGL2) and Android (GLES 3.0). The shading model itself
// is spec/shaders/scene3d-shading.glsl, which "npm run shaders" inlines at the include line below before copying
// the result into web/src/scene3d-shaders.ts and Scene3DShaders.kt. The iOS entry point is scene3d.scn-fragment.metal.
//
// Inputs are linear (colors decoded from sRGB on the CPU; base color textures are sRGB textures). uOutputMode 0
// writes the display pass: tone-mapped, sRGB-encoded, dithered, premultiplied. uOutputMode 1 writes the optical
// transmission backdrop: tone-mapped, linear, premultiplied (into a half-float or sRGB render target).
precision highp float;
in vec3 vNorm;
in vec3 vWorld;
in vec2 vUv;
in vec3 vTangent;
in vec3 vFurPos;
in vec3 vFurNormal;
in float vFurT;
in vec3 vFurDir;
in float vFurFade;
uniform vec4 uColor;
uniform sampler2D uTex;
uniform float uHasTex;
uniform float uTexTint;
uniform float uUnlit;
uniform float uDebugMode;
uniform float uRoughness;
uniform float uMetalness;
uniform vec3 uEmissive;
uniform float uOpacity;
uniform float uClearcoat;
uniform float uIridescence;
uniform float uSheen;
uniform vec3 uSheenColor;
uniform float uSheenRoughness;
uniform float uAnisotropy;
uniform float uAnisotropyRotation;
// Fur: (shell t, pile length, density, outline strand pass 1 / else 0); t = 0 is the surface itself, under the pile
// when the length is > 0. Outline strands take their height from the vertex stage (vFurT). uFurLook = (clump,
// 1 / shell count, curl, comb).
uniform vec4 uFur;
uniform vec4 uFurLook;
uniform float uTransmission;
uniform float uIor;
uniform float uThickness;
uniform float uDispersion;
uniform vec3 uAttenuationColor;
uniform float uAttenuationDistance;
uniform sampler2D uTransmissionTex;
uniform float uHasTransmissionTex;
uniform vec2 uResolution;
uniform mat4 uViewProj;
uniform float uEnvMode;
uniform vec3 uCamPos;
uniform vec3 uAmbient;
// Up to SCENE3D_MAX_DIR_LIGHTS directional lights in document order; unused slots have zero color.
// uLightDir is the direction light travels (world space), uLightCol is linear color × intensity / 1000.
uniform vec3 uLightDir[4];
uniform vec3 uLightCol[4];
uniform float uOutputMode;
// The scene's view transform (bbaToneMap: 0 none, 1 pbrNeutral, 2 agx, 3 aces2) and whether 8-bit output dithers.
uniform float uToneMap;
uniform float uDither;
// Probe attribute passes (Scene3DWebRenderer.probe, tools/bba/scene3d-probe.ts): uDebugMode 2..7 write the shader
// inputs to a float target (normal, world position, normal derivatives, base color, base alpha + draw id), and
// uProbeId is the 1-based index of the current draw.
uniform float uProbeId;
out vec4 fragColor;

vec4 bbaTexLod(sampler2D tex, vec2 uv, float lod) {
  return textureLod(tex, uv, lod);
}

//@include scene3d-shading.glsl

vec4 bbaWrite(vec3 color, float alpha) {
  if (uOutputMode > 0.5) {
    return vec4(color * alpha, alpha);
  }
  vec3 encoded = clamp(bbaLinearToSrgb(color) + vec3(bbaDither8(gl_FragCoord.xy) * uDither), vec3(0.0), vec3(1.0));
  return vec4(encoded * alpha, alpha);
}

void main() {
  vec4 texel = uHasTex > 0.5 ? texture(uTex, vUv) : vec4(1.0);
  vec4 base = uHasTex > 0.5
    ? (uTexTint > 0.5 ? vec4(texel.rgb * uColor.rgb, texel.a * uColor.a) : texel)
    : uColor;
  // Outline strands are two-sided ribbons: their normal is the skin's whichever side faces the camera.
  vec3 N = normalize(gl_FrontFacing || uFur.w > 0.5 ? vNorm : -vNorm);
  if (uDebugMode > 1.5) {
    // Alpha stays 1 so the passes' premultiplied blends keep exactly the nearest surface's values.
    if (uDebugMode < 2.5) {
      fragColor = vec4(N, 1.0);
    } else if (uDebugMode < 3.5) {
      fragColor = vec4(vWorld, 1.0);
    } else if (uDebugMode < 4.5) {
      fragColor = vec4(dFdx(N), 1.0);
    } else if (uDebugMode < 5.5) {
      fragColor = vec4(dFdy(N), 1.0);
    } else if (uDebugMode < 6.5) {
      fragColor = vec4(base.rgb, 1.0);
    } else {
      fragColor = vec4(base.a, uUnlit > 0.5 ? 0.0 : uProbeId, 0.0, 1.0);
    }
    return;
  }
  if (uUnlit > 0.5) {
    fragColor = bbaWrite(base.rgb * uColor.rgb, base.a * uColor.a);
    return;
  }
  if (uDebugMode > 0.5) {
    fragColor = vec4(N * 0.5 + 0.5, 1.0);
    return;
  }

  BbaMaterial mat;
  mat.base = base;
  mat.emissive = uEmissive;
  mat.roughness = uRoughness;
  mat.metalness = uMetalness;
  mat.opacity = uOpacity;
  mat.clearcoat = uClearcoat;
  mat.iridescence = uIridescence;
  mat.sheen = uSheen;
  mat.sheenColor = uSheenColor;
  mat.sheenRoughness = uSheenRoughness;
  mat.anisotropy = uAnisotropy;
  mat.anisotropyRotation = uAnisotropyRotation;
  mat.transmission = uTransmission;
  mat.ior = uIor;
  mat.thickness = uThickness;
  mat.dispersion = uDispersion;
  mat.attenuationColor = uAttenuationColor;
  mat.attenuationDistance = uAttenuationDistance;

  BbaSurface surf;
  surf.N = N;
  surf.V = normalize(uCamPos - vWorld);
  surf.worldPos = vWorld;
  surf.dNdx = dFdx(N);
  surf.dNdy = dFdy(N);
  // The interpolated per-vertex tangent (zero without usable UVs).
  float tanLen2 = dot(vTangent, vTangent);
  surf.T = tanLen2 > 1.0e-20 ? vTangent * inversesqrt(tanLen2) : vec3(0.0);

  BbaLights lights;
  lights.ambient = uAmbient;
  lights.dir0 = uLightDir[0];
  lights.col0 = uLightCol[0];
  lights.dir1 = uLightDir[1];
  lights.col1 = uLightCol[1];
  lights.dir2 = uLightDir[2];
  lights.col2 = uLightCol[2];
  lights.dir3 = uLightDir[3];
  lights.col3 = uLightCol[3];
  lights.envMode = uEnvMode;

  BbaBackdrop bd;
  bd.viewProj = uViewProj;
  bd.screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  bd.invResolution = vec2(1.0) / max(uResolution, vec2(1.0));
  bd.clipFlipY = 1.0;
  bd.available = uHasTransmissionTex;

  // Strand cubes per pixel, for bbaFurStrand's fade to the pile's average (taken outside any branch). The larger
  // screen axis: where the skin turns away, one axis foreshortens and strands there would only sparkle, so the pile
  // averages toward the outline and the outline strands draw the wisps instead.
  float footprint = max(length(dFdx(vFurPos)), length(dFdy(vFurPos))) * uFur.z;
  // A fur fragment's coverage comes before its shading, so the many empty ones (between strands, above their tips)
  // are discarded without being lit. Every derivative is taken above.
  bool furry = uFur.y > 0.0;
  float furT = clamp(vFurT, 0.0, 1.0);
  bool strand = uFur.w > 0.5;
  bool furLayer = furry && (strand || furT > 0.0);
  float coverage = 1.0;
  float brightness = 1.0;
  if (furLayer) {
    float nDotV = dot(N, surf.V);
    if (strand) {
      coverage = vFurFade * bbaFurOutlineFade(nDotV);
    } else {
      // Each pixel looks up the pile at its shell's height nudged by up to half a shell (interleaved gradient
      // noise), so strand tips end between shells and the shells' layering never shows as steps or rings.
      float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float lookT = clamp(furT + (noise - 0.5) * uFurLook.y, 0.0, 1.0);
      BbaFurSample pile = bbaFurStrand(vFurPos, normalize(vFurNormal), lookT, uFur.z, uFurLook.x, uFurLook.z, 1.0 - abs(nDotV), footprint);
      coverage = bbaFurShellCoverage(pile.coverage * vFurFade, uFurLook.y);
      brightness = pile.brightness;
    }
    if (coverage < 0.004) discard;
  }

  BbaShaded shaded = bbaShade(mat, surf, lights, bd, uTransmissionTex);
  vec3 color = shaded.color;
  float alpha = shaded.alpha;
  if (furry) {
    if (furLayer) {
      color *= brightness;
      float dirLen2 = dot(vFurDir, vFurDir);
      if (dirLen2 > 1.0e-12) {
        color += bbaFurHighlight(mat, vFurDir * inversesqrt(dirLen2), N, surf.V, lights, brightness);
      }
      alpha *= coverage;
    }
    // Outline strands stand clear of the pile, so they are lit like its upper half.
    float lightT = strand ? 0.5 + 0.5 * furT : furT;
    color *= bbaFurOcclusion(lightT) * bbaFurSelfShadow(N, lights, lightT);
  }
  fragColor = bbaWrite(bbaToneMap(color, uToneMap), alpha);
}
