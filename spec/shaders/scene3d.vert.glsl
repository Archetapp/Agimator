#version 300 es
// Canonical Scene3D vertex shader (GLSL ES 3.00). Source of truth for the web and Android renderers;
// "npm run shaders" copies it into web/src/scene3d-shaders.ts and Scene3DShaders.kt.
//
// uDeformMode: 0 = static mesh; 1 = waveSphere lattice (aPos = theta, phi, pole) deformed here so animating wave.*
// never rebuilds vertex buffers; 2 = mesh conformed onto a waveSphere host (evaluateConformedMesh on the GPU).
// uWave0 = (radiusXY, radiusZ, lobes, amplitude), uWave1 = (phase, secondaryLobes, secondaryAmplitude, secondaryPhase),
// uConform = (offsetX, offsetY, conformOffset, 1/hostScaleX), uConform2 = (1/hostScaleY, hostScaleZ, 0, 0).
in vec3 aPos;
in vec3 aNorm;
in vec2 aUv;
// Per-vertex direction of growing texture u (zero where a mesh has no usable UVs). Not read in deform mode 1,
// whose aPos are lattice angles: there the tangent is the deformed surface's dP/dphi.
in vec3 aTangent;
uniform mat4 uModel;
uniform mat3 uNormalMat;
uniform mat4 uViewProj;
uniform float uDeformMode;
uniform vec4 uWave0;
uniform vec4 uWave1;
uniform vec4 uConform;
uniform vec4 uConform2;
// Fur: (shell t, pile length, density, outline strand pass 1 / else 0). A shell lifts the surface t × length along
// its bent strands; the strand pass draws outline strands (§4.1, Fur strands), whose vertices carry their own height
// in aStrand.y.
uniform vec4 uFur;
// Fur motion (scene3d-fur.glsl BbaFurMotion), local space: (bend, flowRotation), (swirl, flow), (gust, phase).
uniform vec4 uFurBend;
uniform vec4 uFurSwirl;
uniform vec4 uFurWind;
// Fur look, shared with the fragment stage: (clump, 1 / shell count, curl, comb).
uniform vec4 uFurLook;
// Outline strands: (amount, the screen's height in radians per pixel, the node's world scale, 0).
uniform vec4 uFurStrand;
uniform vec3 uCamPos;
// Outline strand vertices only: (side −1 or 1, height along the strand 0..1, seed, length scale).
in vec4 aStrand;
// Fur groom (§4.1, Fur groom), on fur passes: (local comb direction, length scale); (0, 0, 0, 1) elsewhere.
in vec4 aGroom;
out vec3 vNorm;
out vec3 vWorld;
out vec2 vUv;
out vec3 vTangent;
// The unextruded local position: fur strands are columns, so every shell looks up the strand at the base point.
out vec3 vFurPos;
out vec3 vFurNormal;
// Height within the pile (0 = the skin; per vertex on outline strands), the strand's world direction there, and the
// fur's opacity from the groom's length (and, on outline strands, their width and taper).
out float vFurT;
out vec3 vFurDir;
out float vFurFade;
//@include scene3d-fur.glsl
void main() {
  vec3 lp = aPos;
  vec3 ln = aNorm;
  vec3 lt = aTangent;
  if (uDeformMode > 0.5) {
    float rxyBase = max(0.001, uWave0.x);
    float rzBase = max(0.001, uWave0.y);
    float k1 = uWave0.z; float a1 = uWave0.w; float p1 = uWave1.x;
    float k2 = uWave1.y; float a2 = uWave1.z; float p2 = uWave1.w;
    if (uDeformMode < 1.5) {
      float theta = aPos.x;
      float phi = aPos.y;
      float st = sin(theta); float ct = cos(theta);
      float cp = cos(phi); float sp = sin(phi);
      float arg1 = k1 * phi + p1;
      float arg2 = k2 * phi + p2;
      float w = a1 * cos(arg1) + a2 * cos(arg2);
      float dw = -a1 * k1 * sin(arg1) - a2 * k2 * sin(arg2);
      float r = max(0.001, rxyBase + w * st) * st;
      lp = vec3(r * cp, r * sp, rzBase * ct);
      lt = vec3(dw * st * st * cp - r * sp, dw * st * st * sp + r * cp, 0.0);
      if (aPos.z > 0.5) {
        ln = vec3(0.0, 0.0, 1.0);
      } else if (aPos.z < -0.5) {
        ln = vec3(0.0, 0.0, -1.0);
      } else {
        float tz = -rzBase * st;
        float drDTheta = (rxyBase + 2.0 * w * st) * ct;
        float drDPhi = dw * st * st;
        float tx = drDTheta * cp; float ty = drDTheta * sp;
        float bx = drDPhi * cp - r * sp; float by = drDPhi * sp + r * cp;
        vec3 nn = vec3(-tz * by, tz * bx, tx * by - ty * bx);
        float nl = length(nn);
        ln = nl > 1e-6 ? nn / nl : vec3(0.0, 0.0, ct >= 0.0 ? 1.0 : -1.0);
      }
    } else {
      float sx = (aPos.x + uConform.x) * uConform.w;
      float sy = (aPos.y + uConform.y) * uConform2.x;
      float rho = length(vec2(sx, sy));
      float phi = rho > 1e-6 ? atan(sy, sx) : 0.0;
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
      float surfZ = rzBase * ct * uConform2.y;
      float rEq = max(0.001, rxyBase + waveOff * s);
      float invREq2 = 1.0 / (rEq * rEq);
      vec3 surfN = normalize(vec3(sx * invREq2, sy * invREq2, ct / rzBase));
      float lift = aPos.z + uConform.z;
      lp = vec3(aPos.x + surfN.x * lift, aPos.y + surfN.y * lift, surfZ + surfN.z * lift);
      ln = abs(aNorm.z) > 0.85 ? surfN * (aNorm.z >= 0.0 ? 1.0 : -1.0) : normalize(aNorm + surfN * 0.25);
    }
  }
  vFurPos = lp;
  vFurNormal = normalize(ln);
  bool strand = uFur.w > 0.5;
  float furT = strand ? aStrand.y : uFur.x;
  float groomLength = clamp(aGroom.w, 0.0, 1.0);
  vFurT = furT;
  vFurDir = vec3(0.0);
  vFurFade = smoothstep(0.0, 0.25, groomLength);
  if (uFur.y > 0.0 && (furT > 0.0 || strand)) {
    BbaFurMotion motion;
    motion.bend = uFurBend.xyz;
    motion.swirl = uFurSwirl.xyz;
    motion.gust = uFurWind.xyz;
    motion.phase = uFurWind.w;
    motion.flow = uFurSwirl.w;
    motion.flowRotation = uFurBend.w;
    motion.comb = uFurLook.w;
    vec3 bend = bbaFurBendAt(motion, lp, vFurNormal, lt, aGroom.xyz);
    float len = uFur.y * groomLength * (strand ? aStrand.w : 1.0);
    vFurDir = mat3(uModel) * bbaFurStrandDirection(vFurNormal, bend, furT);
    lp = bbaFurStrandPoint(lp, vFurNormal, bend, furT, len);
    if (strand) {
      lp += bbaFurCurl(vFurNormal, lt, aStrand.z, furT, uFurLook.z) * len;
    }
  }
  vec4 world = uModel * vec4(lp, 1.0);
  if (strand && uFur.y > 0.0) {
    // A ribbon turned to face the camera, as wide as a fine strand (0.12 of a strand cube, tapering toward the tip)
    // but never under a pixel: a strand thinner than that fades out instead of breaking up.
    vec3 toCam = uCamPos - world.xyz;
    float dist = max(length(toCam), 1.0e-6);
    vec3 side = cross(vFurDir, toCam / dist);
    float sideLen = length(side);
    side = sideLen > 1.0e-6 ? side / sideLen : vec3(0.0);
    float width = 0.12 * (1.0 - 0.7 * furT) * uFurStrand.z / max(uFur.z, 1.0);
    float halfPixel = 0.5 * dist * uFurStrand.y;
    float halfWidth = max(width, halfPixel);
    world.xyz += side * (aStrand.x * halfWidth);
    vFurFade *= uFurStrand.x * (width / halfWidth) * (1.0 - furT * furT);
  }
  vWorld = world.xyz;
  vNorm = normalize(uNormalMat * ln);
  vUv = aUv;
  vTangent = mat3(uModel) * lt;
  gl_Position = uViewProj * world;
}
