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
#pragma arguments
float4 bbaTint;
float3 bbaEmissive;
float bbaRoughness;
float bbaMetalness;
float bbaOpacity;
float bbaClearcoat;
float bbaIridescence;
float bbaTransmission;
float bbaIor;
float bbaThickness;
float bbaDispersion;
float3 bbaAttenColor;
float bbaAttenDist;
float bbaHasBackdrop;
float bbaOutputMode;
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
bbaMat.roughness = bbaRoughness;
bbaMat.metalness = bbaMetalness;
bbaMat.opacity = bbaOpacity;
bbaMat.clearcoat = bbaClearcoat;
bbaMat.iridescence = bbaIridescence;
bbaMat.transmission = bbaTransmission;
bbaMat.ior = bbaIor;
bbaMat.thickness = bbaThickness;
bbaMat.dispersion = bbaDispersion;
bbaMat.attenuationColor = bbaAttenColor;
bbaMat.attenuationDistance = bbaAttenDist;

BbaSurface bbaSurf;
bbaSurf.N = bbaN;
bbaSurf.V = normalize(bbaInvView[3].xyz - bbaWorld);
bbaSurf.worldPos = bbaWorld;
bbaSurf.dNdx = dfdx(bbaN);
bbaSurf.dNdy = dfdy(bbaN);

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
float3 bbaDisplay = bbaToneMap(bbaOut.color);
float2 bbaFrag = bbaBd.screenUv / max(scn_frame.inverseResolution, float2(1e-6));
if (bbaOutputMode > 0.5) {
  _output.color = float4(bbaDisplay * bbaOut.alpha, bbaOut.alpha);
} else {
  float3 bbaEncoded = clamp(bbaLinearToSrgb(bbaDisplay) + float3(bbaDither8(bbaFrag)), float3(0.0), float3(1.0));
  _output.color = float4(bbaSrgbToLinear(bbaEncoded * bbaOut.alpha), bbaOut.alpha);
}
