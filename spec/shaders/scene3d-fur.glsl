// Canonical Scene3D fur motion library (spec/scene3d.md §4.1, Fur motion): where a fur shell or outline strand vertex
// sits once its strand bends under gravity, wind, combing and the object's own motion. npm run shaders inlines it into the
// GLSL ES 3.00 vertex shader for web and Android (scene3d.vert.glsl) and translates it to Metal for the iOS SceneKit
// geometry modifier (scene3d.scn-geometry.metal). Same portable subset as scene3d-shading.glsl.
//
// Everything is in the node's local space. A bend vector d is measured in pile lengths across the surface: d = 0
// stands the strand straight out along its normal, |d| = 1 leans its tip one pile length sideways.

// The largest bend any strand takes: bends saturate smoothly toward it (bbaFurBendAt).
const float BBA_FUR_MAX_BEND = 1.5;
// A bend pushing a strand into its skin flattens it at most this far (the strand still leaves at a rise of 1 − 0.6).
const float BBA_FUR_MAX_SQUASH = 0.6;
// Spatial frequency (radians per local unit) of the gust ripples that travel across a coat.
const float BBA_FUR_RIPPLE = 7.0;

// The per-node motion state the CPU simulation hands the vertex stage (scene3dFurMotion and its iOS/Android ports).
struct BbaFurMotion {
  // Gravity, mean wind and linear inertia, as one bend shared by every strand of the node.
  vec3 bend;
  // Rotational inertia: a strand rooted at p bends by cross(swirl, p).
  vec3 swirl;
  // Gust ripple: the extra bend a ripple crest adds, and its phase (radians), advanced with time.
  vec3 gust;
  float phase;
  // Comb along the UV: strength and rotation (radians) around the normal from the surface's UV u direction.
  float flow;
  float flowRotation;
  // Comb downhill: strength of the groom's per-vertex comb direction (scene3dFurGroom).
  float comb;
};

// The comb direction at a root with unit normal n and UV tangent t (zero without usable UVs): t rotated by rotation
// around n. Like bbaAnisotropyDirection, it falls back to the up axis crossed with the normal.
vec3 bbaFurFlowDirection(vec3 n, vec3 t, float rotation) {
  vec3 tp = t - n * dot(n, t);
  if (dot(tp, tp) < 0.0001) {
    vec3 up = abs(n.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    tp = cross(up, n);
  }
  tp = normalize(tp);
  vec3 bp = cross(n, tp);
  return tp * cos(rotation) + bp * sin(rotation);
}

// The bend of the strand rooted at local position p (unit normal n, UV tangent t, groom comb direction comb).
vec3 bbaFurBendAt(BbaFurMotion m, vec3 p, vec3 n, vec3 t, vec3 comb) {
  vec3 d = m.bend + cross(m.swirl, p);
  float g2 = dot(m.gust, m.gust);
  if (g2 > 1.0e-10) {
    vec3 gdir = m.gust / sqrt(g2);
    d += m.gust * (0.5 + 0.5 * sin(dot(p, gdir) * BBA_FUR_RIPPLE - m.phase));
  }
  if (m.flow > 0.0) {
    d += bbaFurFlowDirection(n, t, m.flowRotation) * m.flow;
  }
  if (m.comb > 0.0) {
    d += (comb - n * dot(n, comb)) * m.comb;
  }
  return d / (1.0 + length(d) / BBA_FUR_MAX_BEND);
}

// The rise and lean of a strand with bend d at height t in [0, 1] of the pile: the unnormalized direction from its
// root. Leaning grows with height, so roots stand and tips swing; a push into the skin only flattens it so far.
vec3 bbaFurLean(vec3 n, vec3 d, float t) {
  float dn = dot(d, n);
  vec3 across = d - n * dn;
  return n * (1.0 + t * max(dn, -BBA_FUR_MAX_SQUASH)) + across * t;
}

// Local position of height t along the strand rooted at p with normal n and bend d, for a pile len long: the
// strand's chord from its root keeps the shell's height t · len, so bending never stretches the coat.
vec3 bbaFurStrandPoint(vec3 p, vec3 n, vec3 d, float t, float len) {
  return p + normalize(bbaFurLean(n, d, t)) * (t * len);
}

// Unit local direction the strand runs at height t: the derivative of n · t + bend · t², which lights strand
// highlights (bbaFurHighlight).
vec3 bbaFurStrandDirection(vec3 n, vec3 d, float t) {
  return normalize(bbaFurLean(n, d, 2.0 * t));
}

// Sideways offset, in pile lengths, of height s along an outline strand with seed in [0, 1): a curled strand winds
// around its bent path about half a turn plus curl turns along its length, the winding widening toward its tip.
// Curl 0 keeps it straight.
vec3 bbaFurCurl(vec3 n, vec3 t, float seed, float s, float curl) {
  vec3 u = bbaFurFlowDirection(n, t, seed * 6.2832);
  vec3 v = cross(n, u);
  float a = 6.2832 * (seed + s * (0.5 + curl));
  return (u * cos(a) + v * sin(a)) * (curl * 0.25 * s);
}
