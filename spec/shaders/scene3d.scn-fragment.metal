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
//   bbaAtten = (linear attenuation color, attenuation distance); bbaFur = (shell t, pile length, density, multiply) as
//   the GL entry point's uFur. SceneKit can't blend by the shader's alpha (it scales the destination by 1 −
//   transparency), so each fur shell draws twice: a .multiply pass (bbaFur.w = 1) that writes 1 − alpha, then an .add
//   pass of the premultiplied color, which together give the GL passes' (ONE, ONE_MINUS_SRC_ALPHA) blend.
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
#pragma declaration
static float4 bbaTexLod(texture2d<float> tex, float2 uv, float lod) {
  constexpr sampler bbaLinearMipSampler(filter::linear, mip_filter::linear, address::clamp_to_edge);
  return tex.sample(bbaLinearMipSampler, uv, level(lod));
}
//@include scene3d-shading.glsl
#pragma body
float4x4 bbaInvView = scn_frame.inverseViewTransform;
float3 bbaWorld = (bbaInvView * float4(_surface.position, 1.0)).xyz;
float3 bbaN = normalize((bbaInvView * float4(_surface.normal, 0.0)).xyz);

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

BbaShaded bbaOut = bbaShade(bbaMat, bbaSurf, bbaLights, bbaBd, bbaBackdrop);
if (bbaFur.y > 0.0) {
  bbaOut.color *= bbaFurOcclusion(bbaFur.x);
  if (bbaFur.x > 0.0) {
    // The strand lookup wants the unextruded local point and normal, as the GL vertex stage passes them.
    float4x4 bbaInvModelView = scn_node.inverseModelViewTransform;
    float3 bbaLocalN = normalize((bbaInvModelView * float4(_surface.normal, 0.0)).xyz);
    float3 bbaLocalPos = (bbaInvModelView * float4(_surface.position, 1.0)).xyz - bbaLocalN * (bbaFur.x * bbaFur.y);
    float2 bbaStrand = bbaFurStrand(bbaLocalPos, bbaLocalN, bbaFur.x, bbaFur.z);
    if (bbaStrand.x < 0.004) discard_fragment();
    bbaOut.color *= bbaStrand.y;
    bbaOut.alpha *= bbaStrand.x;
  }
}
float3 bbaDisplay = bbaToneMap(bbaOut.color, bbaView.x);
float2 bbaFrag = bbaBd.screenUv / max(scn_frame.inverseResolution, float2(1e-6));
float3 bbaEncodedFur = clamp(bbaLinearToSrgb(bbaDisplay) + float3(bbaDither8(bbaFrag)), float3(0.0), float3(1.0));
if (bbaOutputMode > 0.5) {
  _output.color = float4(bbaDisplay * bbaOut.alpha, bbaOut.alpha);
} else {
  float3 bbaEncoded = clamp(bbaLinearToSrgb(bbaDisplay) + float3(bbaDither8(bbaFrag) * bbaView.y), float3(0.0), float3(1.0));
  _output.color = float4(bbaSrgbToLinear(bbaEncoded * bbaOut.alpha), bbaOut.alpha);
}
if (bbaFur.x > 0.0 && bbaOutputMode < 0.5) {
  // Fur shell passes: the .multiply pass keeps 1 − alpha of what's beneath and the .add pass adds the color
  // premultiplied in linear light, which tracks the GL passes' blend of encoded values to well under 1 ΔE.
  _output.color = bbaFur.w > 0.5 ? float4(1.0 - bbaOut.alpha) : float4(bbaSrgbToLinear(bbaEncodedFur) * bbaOut.alpha, bbaOut.alpha);
}
