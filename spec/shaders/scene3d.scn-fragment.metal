// Canonical Scene3D fragment entry point for iOS/macOS: a SceneKit `.fragment` shader modifier (Metal) set on every
// Scene3D material (lightingModel .constant). "npm run shaders" translates spec/shaders/scene3d-shading.glsl to
// Metal at the include line and writes the result to swift/Sources/Agimator/Generated/Scene3DShaderSource.swift.
//
// SceneKit hands the modifier linear values (`_surface.diffuse` is the decoded material color or texture, times
// bbaTint) and sRGB-encodes `_output.color` when it stores to the drawable. bbaOutputMode matches the GL entry point:
//   0, the display pass: the dithered sRGB value premultiplied in the encoded domain, decoded so SceneKit's store
//      re-encodes it to exactly what the web canvas holds (so translucent edges blend as on the web);
//   1, the optical transmission backdrop (BBAScene3DGraph.captureTransmissionTexture, a half-float texture SceneKit
//      doesn't encode): tone-mapped linear color, premultiplied.
//
// SceneKit gives every argument its own Metal buffer and Metal allows 31, so the material scalars travel packed:
//   bbaPbr = (roughness, metalness, opacity, clearcoat); bbaLobes = (iridescence, sheen, sheenRoughness, anisotropy);
//   bbaSheenColor = (linear sheen color, anisotropyRotation); bbaGlass = (transmission, ior, thickness, dispersion);
//   bbaAtten = (linear attenuation color, attenuation distance); bbaFur = (fur pass: 0 the surface, 1 a shell, 2 the
//   outline strands; pile length; density; 0) and bbaFurLook = (clump, 0, curl, comb), the GL entry point's uFur and
//   uFurLook; uFurLook.y, 1 / the node's shell count, arrives per geometry in the bbaFurFade varying.
//   Fur shells and outline strands draw only into the fur technique's display-space target (BBAScene3DGraph
//   furTechnique, scene3d.scn-fur-composite.metal), blended by this shader's alpha (their geometry modifier is
//   #pragma transparent; see the end of the body).
//   Shells and strands are lifted and bent by the fur geometry modifier (scene3d.scn-geometry.metal), which hands the
//   pile height, the strand's frame and the fur's opacity over in the varyings below (zero, and unread, on every
//   other geometry).
//   bbaView = (view transform: 0 none, 1 pbrNeutral, 2 agx, 3 aces2; dither on 1 / off 0; unused; unused).
#pragma arguments
float4 bbaTint;
float3 bbaEmissive;
float4 bbaPbr;
float4 bbaLobes;
float4 bbaSheenColor;
float4 bbaGlass;
float4 bbaAtten;
float4 bbaFur;
float4 bbaFurLook;
float bbaHasBackdrop;
float bbaOutputMode;
float4 bbaView;
texture2d<float> bbaBackdrop;
float bbaEnvMode;
float3 bbaAmbient;
float3 bbaLightDir0;
float3 bbaLightCol0;
float3 bbaLightDir1;
float3 bbaLightCol1;
float3 bbaLightDir2;
float3 bbaLightCol2;
float3 bbaLightDir3;
float3 bbaLightCol3;
#pragma varyings
float4 bbaFurBase;
float3 bbaFurNormal;
float3 bbaFurDir;
float2 bbaFurFade;
#pragma declaration
static float4 bbaTexLod(texture2d<float> tex, float2 uv, float lod) {
  constexpr sampler bbaLinearMipSampler(filter::linear, mip_filter::linear, address::clamp_to_edge);
  return tex.sample(bbaLinearMipSampler, uv, level(lod));
}
//@include scene3d-shading.glsl
#pragma body
float4x4 bbaInvView = scn_frame.inverseViewTransform;
float3 bbaWorld = (bbaInvView * float4(_surface.position, 1.0)).xyz;
// Outline strands are two-sided ribbons: their normal is the skin's whichever side faces the camera, so it comes from
// the varying (SceneKit flips _surface.normal on the back faces of double-sided materials).
bool bbaFurPass = bbaFur.x > 0.5;
bool bbaStrandPass = bbaFur.x > 1.5;
float3 bbaN = normalize((bbaInvView * (bbaStrandPass ? scn_node.normalTransform * float4(in.bbaFurNormal, 0.0) : float4(_surface.normal, 0.0))).xyz);

BbaMaterial bbaMat;
bbaMat.base = float4(_surface.diffuse.rgb * bbaTint.rgb, _surface.diffuse.a * bbaTint.a);
bbaMat.emissive = bbaEmissive;
bbaMat.roughness = bbaPbr.x;
bbaMat.metalness = bbaPbr.y;
bbaMat.opacity = bbaPbr.z;
bbaMat.clearcoat = bbaPbr.w;
bbaMat.iridescence = bbaLobes.x;
bbaMat.sheen = bbaLobes.y;
bbaMat.sheenColor = bbaSheenColor.xyz;
bbaMat.sheenRoughness = bbaLobes.z;
bbaMat.anisotropy = bbaLobes.w;
bbaMat.anisotropyRotation = bbaSheenColor.w;
bbaMat.transmission = bbaGlass.x;
bbaMat.ior = bbaGlass.y;
bbaMat.thickness = bbaGlass.z;
bbaMat.dispersion = bbaGlass.w;
bbaMat.attenuationColor = bbaAtten.xyz;
bbaMat.attenuationDistance = bbaAtten.w;

BbaSurface bbaSurf;
bbaSurf.N = bbaN;
bbaSurf.V = normalize(bbaInvView[3].xyz - bbaWorld);
bbaSurf.worldPos = bbaWorld;
bbaSurf.dNdx = dfdx(bbaN);
bbaSurf.dNdy = dfdy(bbaN);
// SceneKit's per-vertex tangent (from the geometry's tangent source, or generated from its UVs), in world space.
float3 bbaTan = (bbaInvView * float4(_surface.tangent, 0.0)).xyz;
float bbaTanLen2 = dot(bbaTan, bbaTan);
bbaSurf.T = bbaTanLen2 > 1.0e-20 ? bbaTan * rsqrt(bbaTanLen2) : float3(0.0);

BbaLights bbaLights;
bbaLights.ambient = bbaAmbient;
bbaLights.dir0 = bbaLightDir0;
bbaLights.col0 = bbaLightCol0;
bbaLights.dir1 = bbaLightDir1;
bbaLights.col1 = bbaLightCol1;
bbaLights.dir2 = bbaLightDir2;
bbaLights.col2 = bbaLightCol2;
bbaLights.dir3 = bbaLightDir3;
bbaLights.col3 = bbaLightCol3;
bbaLights.envMode = bbaEnvMode;

float4 bbaClip = scn_frame.projectionTransform * float4(_surface.position, 1.0);
float2 bbaNdc = bbaClip.xy / max(abs(bbaClip.w), 0.001);
BbaBackdrop bbaBd;
bbaBd.viewProj = scn_frame.viewProjectionTransform;
bbaBd.screenUv = float2(bbaNdc.x * 0.5 + 0.5, 0.5 - bbaNdc.y * 0.5);
bbaBd.invResolution = scn_frame.inverseResolution;
bbaBd.clipFlipY = -1.0;
bbaBd.available = bbaHasBackdrop;

// Strand cubes per pixel, for bbaFurStrand's fade to the pile's average (taken outside any branch). The larger
// screen axis: where the skin turns away, one axis foreshortens and strands there would only sparkle, so the pile
// averages toward the outline and the outline strands draw the wisps instead.
float bbaFootprint = max(length(dfdx(in.bbaFurBase.xyz)), length(dfdy(in.bbaFurBase.xyz))) * bbaFur.z;
// This fragment's pixel position (the GL gl_FragCoord.xy, counted from the top).
float2 bbaFrag = bbaBd.screenUv / max(scn_frame.inverseResolution, float2(1e-6));
// A fur fragment's coverage comes before its shading, so the many empty ones (between strands, above their tips) are
// discarded without being lit. Every derivative is taken above.
bool bbaFurry = bbaFur.y > 0.0;
float bbaFurT = bbaFurPass ? clamp(in.bbaFurBase.w, 0.0, 1.0) : 0.0;
bool bbaFurLayer = bbaFurry && (bbaStrandPass || bbaFurT > 0.0);
float bbaCoverage = 1.0;
float bbaBrightness = 1.0;
if (bbaFurLayer) {
  float bbaNDotV = dot(bbaN, bbaSurf.V);
  if (bbaStrandPass) {
    bbaCoverage = in.bbaFurFade.x * bbaFurOutlineFade(bbaNDotV);
  } else {
    // Each pixel looks up the pile at its shell's height nudged by up to half a shell (interleaved gradient noise),
    // so strand tips end between shells and the shells' layering never shows as steps or rings.
    // GL counts gl_FragCoord from the bottom row, so the noise is read there too.
    float2 bbaFragGl = float2(bbaFrag.x, 1.0 / max(scn_frame.inverseResolution.y, 1e-6) - bbaFrag.y);
    float bbaNoise = fract(52.9829189 * fract(dot(bbaFragGl, float2(0.06711056, 0.00583715))));
    float bbaLookT = clamp(bbaFurT + (bbaNoise - 0.5) * in.bbaFurFade.y, 0.0, 1.0);
    BbaFurSample bbaPile = bbaFurStrand(in.bbaFurBase.xyz, normalize(in.bbaFurNormal), bbaLookT, bbaFur.z, bbaFurLook.x, bbaFurLook.z, 1.0 - abs(bbaNDotV), bbaFootprint);
    bbaCoverage = bbaFurShellCoverage(bbaPile.coverage * in.bbaFurFade.x, in.bbaFurFade.y);
    bbaBrightness = bbaPile.brightness;
  }
  if (bbaCoverage < 0.004) discard_fragment();
}

BbaShaded bbaOut = bbaShade(bbaMat, bbaSurf, bbaLights, bbaBd, bbaBackdrop);
if (bbaFurry) {
  if (bbaFurLayer) {
    bbaOut.color *= bbaBrightness;
    float bbaDirLen2 = dot(in.bbaFurDir, in.bbaFurDir);
    if (bbaDirLen2 > 1.0e-12) {
      bbaOut.color += bbaFurHighlight(bbaMat, in.bbaFurDir * rsqrt(bbaDirLen2), bbaN, bbaSurf.V, bbaLights, bbaBrightness);
    }
    bbaOut.alpha *= bbaCoverage;
  }
  // Outline strands stand clear of the pile, so they are lit like its upper half.
  float bbaLightT = bbaStrandPass ? 0.5 + 0.5 * bbaFurT : bbaFurT;
  bbaOut.color *= bbaFurOcclusion(bbaLightT) * bbaFurSelfShadow(bbaN, bbaLights, bbaLightT);
}
float3 bbaDisplay = bbaToneMap(bbaOut.color, bbaView.x);
float3 bbaEncodedFur = clamp(bbaLinearToSrgb(bbaDisplay) + float3(bbaDither8(bbaFrag)), float3(0.0), float3(1.0));
if (bbaOutputMode > 0.5) {
  _output.color = float4(bbaDisplay * bbaOut.alpha, bbaOut.alpha);
} else {
  float3 bbaEncoded = clamp(bbaLinearToSrgb(bbaDisplay) + float3(bbaDither8(bbaFrag) * bbaView.y), float3(0.0), float3(1.0));
  _output.color = float4(bbaSrgbToLinear(bbaEncoded * bbaOut.alpha), bbaOut.alpha);
}
if (bbaFurPass && bbaOutputMode < 0.5) {
  // Fur passes. GL blends encoded values, e·a + (1 − a)·dst, into its non-sRGB canvas; SceneKit's drawable is sRGB, so
  // it would blend in linear light, where a thin coat over a dark background comes out too bright. Shells and strands
  // therefore draw into the fur technique's half-float target, which SceneKit doesn't encode: they write the
  // premultiplied display value (e·a, a), SceneKit blends it (ONE, ONE_MINUS_SRC_ALPHA) as GL does, and the
  // technique's last pass lays the result over the scene in display space (scene3d.scn-fur-composite.metal).
  _output.color = float4(bbaEncodedFur * bbaOut.alpha, bbaOut.alpha);
}
