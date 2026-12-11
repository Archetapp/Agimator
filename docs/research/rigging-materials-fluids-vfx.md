# Deep Dive: Rigging, Materials, Water, Fluids & Technical VFX

> **Session 2 Research Report** — Part of the [Industry Animation Techniques](industry-animation-techniques.md) living research series.
> **Scope:** Technical & algorithmic deep dive into 2D/3D rigging & skinning, modern PBR & stylized materials (OpenPBR/MaterialX), water & fluid simulation/rendering (heightfields to MLS-MPM), and essential companion craft (cloth, fur/hair, trails, flipbooks, destruction, camera & post-processing).

---

## Table of Contents

1. [Part I — Rigging & Deformation (2D & 3D)](#part-i--rigging--deformation-2d--3d)
2. [Part II — Materials, Lighting & Shading](#part-ii--materials-lighting--shading)
3. [Part III — Water & Fluid Simulation (2D, 2.5D & 3D)](#part-iii--water--fluid-simulation-2d-25d--3d)
4. [Part IV — "Other Stuff": Cloth, Hair/Fur, VFX, Growth & Juice](#part-iv--other-stuff-cloth-hairfur-vfx-growth--juice)
5. [Part V — Agimator (`.agim`) Feasibility & Tiered Opportunity Map](#part-v--agimator-agim-feasibility--tiered-opportunity-map)

---

## Part I — Rigging & Deformation (2D & 3D)

Rigging is the engineering layer that turns static geometry or artwork into an expressive, poseable instrument. Great rigs hide mathematical complexity behind intuitive animator controls while staying fast enough to evaluate at 60–120 Hz.

### 1.1 Skeletal Architecture & Coordinate Spaces

A skeleton is a directed tree of **joints (bones)** where each joint $i$ stores a local TRS transform ($T_i, R_i, S_i$) relative to its parent $p(i)$:
$$M_{\text{world},i} = M_{\text{world},p(i)} \cdot M_{\text{local},i}$$

To deform a mesh authored in its resting **Bind Pose** (e.g., T-pose or A-pose), every joint stores a precomputed **Inverse Bind Matrix (IBM)** $M_{\text{invBind},i} = (M_{\text{bindWorld},i})^{-1}$. At runtime, the **skinning palette matrix** for joint $i$ is:
$$M_{\text{skin},i} = M_{\text{world},i} \cdot M_{\text{invBind},i}$$

1. $M_{\text{invBind},i}$ transforms a mesh vertex from model space into joint $i$'s local bind space.
2. $M_{\text{world},i}$ carries that local point into the joint's live animated pose.
3. In the bind pose, $M_{\text{skin},i} = I$, leaving the mesh untouched.

> **Production Gotcha — Segment Scale Compensate:** When squashing/stretching an upper arm bone (`scaleY = 1.3`), standard matrix inheritance shears or stretches the forearm and hand unintentionally. Production rigs (Maya `segmentScaleCompensate`, Spine `Inherit: NoScale`) factor out parent scale before applying child rotation/translation so limbs stretch cleanly without distorting downstream anatomy.

---

### 1.2 Kinematics & Constraint Solvers

#### Forward Kinematics (FK) vs. Inverse Kinematics (IK)
- **FK:** Directly animates joint rotations from root to tip. Produces clean rotational arcs (swinging arms, tails, antennae) with zero solver popping, but cannot easily pin a foot to the floor when the hips move.
- **IK:** Solves upstream joint rotations so an end-effector reaches a world-space target. Production character rigs provide **FK/IK Blend Switches** (`0 = FK`, `1 = IK`) plus one-click **FK↔IK Snap/Match** utilities so animators switch mid-shot without popping.

#### Core IK Algorithms

| Solver | Mechanism | Pros | Cons / Best Use |
|---|---|---|---|
| **Analytic 2-Bone IK** | Closed-form Law of Cosines computes shoulder/elbow angles from target distance $d$ and limb lengths $L_1, L_2$; **Pole Vector** orients the bend plane | $O(1)$, exact, zero iteration jitter, deterministic across platforms | Fixed to 2-segment chains (humanoid arms/legs, mechanical linkages) |
| **CCD (Cyclic Coordinate Descent)** | Loops tip→root, rotating each joint directly to align end-effector with target | Simple to code, arbitrary chain lengths, easy per-joint angle limits | Can over-rotate tip joints ("whipping"); slower convergence on taut chains |
| **FABRIK** | Alternates **Backward pass** (pull tip to target, step back preserving bone lengths) & **Forward pass** (pin root back to origin, push forward) | Smooth natural poses, fast convergence (typically 3–10 iterations), no matrix inverses | Requires extra cone/hinge projection step for strict anatomical joint limits |
| **Spline IK** | Distributes a chain of $N$ joints along an animated cubic Bézier/NURBS curve with arc-length parameterization & twist roll interpolation | Butter-smooth spines, necks, tails, tentacles, hoses, whips | Requires careful parallel-transport or up-vector framing to avoid twist flips |
| **Full-Body IK (FBIK / Jacobian)** | Damped least-squares / optimization solver resolving multiple effectors + center-of-mass + joint stiffness weights simultaneously | Character leans naturally to reach distant objects while keeping both feet planted | Heavier CPU cost; used in Unreal Control Rig, Maya HumanIK, Cascadeur |

#### High-Value Rigging Patterns
- **Ribbon Rigs & Bendy Bones:** Instead of rigid straight limb bones that crease sharply, a limb segment is subdivided into a curved Bézier/NURBS strip ("ribbon" in Maya, **Bendy Bones** in Blender) with mid-limb tangent handles. Essential for rubber-hose / Pixar-style squash-and-stretch arcs, expressive eyebrows, and curved arms.
- **Space Switching:** Dynamically reparenting a control between coordinate spaces (`World`, `Chest`, `Hip`, `Head`, `Prop`) without visual jump (by baking the current world matrix into the new parent's local offset at the switch frame). Example: picking up a coffee cup (`Table → RightHand`), drinking, and setting it down (`RightHand → Table`).
- **Aim / Look-At & Set-Driven Keys:** Eyes tracking a 3D focus null; eyelid joints automatically following eyeball pitch (`eyelidPitch = 0.35 * eyePitch`) for immediate lifelike realism.

---

### 1.3 Skinning & Surface Deformation

#### 1. Linear Blend Skinning (LBS)
Each vertex $v$ stores up to 4 (or 8) joint indices and normalized weights ($\sum w_i = 1$):
$$v' = \left(\sum_{i} w_i M_{\text{skin},i}\right) v$$
- **Strengths:** Single GPU vertex-shader pass, universal across glTF/FBX/USD/every game engine.
- **Failure Mode:** Linearly blending rotation matrices shrinks determinant under large twists, causing the infamous **"candy-wrapper" collapse** at wrists, shoulders, and necks.

#### 2. Dual Quaternion Skinning (DQS)
Represents each rigid bone transform as a **unit dual quaternion** $\hat{q} = q_r + \epsilon q_d$ (encoding rotation $q_r$ and translation $q_d = \frac{1}{2} t q_r$), blends them with hemisphere sign alignment ($\text{sign}(q_{r,0} \cdot q_{r,i})$), and normalizes:
$$\hat{q}_{\text{blend}} = \frac{\sum_i w_i \hat{q}_i}{\|\sum_i w_i \hat{q}_i\|}$$
- **Strengths:** Completely eliminates candy-wrapper volume collapse on twisted limbs.
- **Trade-offs:** Slightly slower shader; causes mild "joint bulging" at extreme knee/elbow folds and cannot blend non-uniform scale directly. Production engines often use **Hybrid LBS + DQS** (blending DQS twist with LBS bend, or pairing LBS with **twist-helper bones** that distribute forearm/upper-arm twist across 2–4 intermediate joints).

#### 3. Blend Shapes (Morph Targets) & FACS Facial Rigging
$$v' = v_{\text{base}} + \sum_{k} \alpha_k \Delta v_k$$
- **FACS (Facial Action Coding System):** Breaks human facial anatomy into ~50–100 independent muscle **Action Units** (e.g., Apple ARKit's 52 standardized blendshapes: `jawOpen`, `mouthSmileLeft`, `browInnerUp`, `eyeBlinkRight`). Enables real-time iPhone/webcam performance capture and standardized lip-sync **visemes**.
- **Corrective Blend Shapes & Pose-Space Deformation (PSD):** Sculpted deltas triggered automatically when two joints enter a specific angle combination (e.g., arm raised + twisted), fixing shoulder collapse, clothing creases, and bicep bulge.
- **Delta Mush:** A post-skinning Laplacian smoothing pass that captures pre-bind surface detail offsets and reapplies them after smoothing the raw LBS mesh—instantly cleaning rough skin weights.
- **ML Deformer (Unreal Engine / Maya):** Runs an offline high-resolution FEM muscle, fascia, fat, and cloth simulation across thousands of training poses, trains a compact neural network (MLP / Neural Morph Model), and evaluates near-film-quality anatomical deformation in **< 0.5 ms per frame** on the GPU at runtime.

#### 4. 2D Rigging & Mesh Deformation (Spine, Live2D, Rive)
2D rigs bypass 3D topology but apply the exact same mathematical foundations:
- **Triangulated 2D Weighted Meshes (Spine / Rive):** A 2D sprite or vector path is tessellated into triangles; vertices are weighted to 2D bones + IK + path constraints, letting capes, hair, skirts, and torsos bend fluidly without harsh cut-out seams.
- **Nested Warp Deformers & Parameter Grids (Live2D Cubism):** Instead of bones alone, artists nest bicubic deformation cages (`Warp Deformers`) keyed onto 2D parameter planes (`ParamAngleX × ParamAngleY`). Interpolating bilinearly across 9 sculpted head poses (`[-30°, 0°, +30°]` yaw × pitch) while dynamically shifting layer draw-order (`zIndex`) creates uncanny 2.5D perspective turns from flat hand-painted anime art.

---

### 1.4 Procedural Secondary Rigging
To avoid manually keyframing every loose strap, ear, ponytail, or skirt hem:
- **Spring-Bone / Jiggle Chains:** Each bone in a secondary chain tracks a spring-damped virtual target point driven by parent acceleration + gravity + wind, then aims the bone toward that point (preserving bone length). Used everywhere from indie 2D games (Spine Physics Constraints) to AAA 3D (Unreal AnimDynamics / KawaiiPhysics).
- **Procedural Foot-Locking & Terrain Adaptation:** Raycast downward from animated foot ankles → lift pelvis down if ground is lower → feed exact ground-hit position and surface normal into 2-bone leg IK so feet never float or clip through stairs.

---

## Part II — Materials, Lighting & Shading

Modern rendering treats materials as **layered optical models** describing how photons scatter, reflect, refract, and absorb across a surface.

### 2.1 Microfacet PBR & The OpenPBR / MaterialX Standard

Real-time Physically Based Rendering (PBR) models surfaces as microscopic mirror facets using the **Cook-Torrance specular BRDF**:
$$f_{\text{spec}}(\mathbf{l}, \mathbf{v}) = \frac{D(\mathbf{h}) \, F(\mathbf{v}, \mathbf{h}) \, G(\mathbf{l}, \mathbf{v}, \mathbf{h})}{4 \, (\mathbf{n} \cdot \mathbf{l}) \, (\mathbf{n} \cdot \mathbf{v})}$$

- **$D(\mathbf{h})$ — Normal Distribution Function (GGX / Trowbridge-Reitz):** Controls highlight shape and tail falloff from `roughness` ($\alpha = \text{roughness}^2$). GGX replaced Blinn-Phong because its long specular tail looks dramatically more lifelike on metals and plastics.
- **$F(\mathbf{v}, \mathbf{h})$ — Fresnel Term (Schlick approximation):** Every dielectric reflects ~2–5% at head-on incidence ($F_0 \approx 0.04$ for plastic, $0.02$ for water) and approaches **100% mirror reflection at grazing angles**. Metals tint $F_0$ with their base albedo color (plus **F82-tint** in OpenPBR for physically accurate grazing metal tint).
- **$G(\mathbf{l}, \mathbf{v}, \mathbf{h})$ — Geometry Masking-Shadowing (Height-Correlated Smith-GGX):** Accounts for microfacets blocking incoming or outgoing rays, preserving energy conservation.

#### The OpenPBR Surface Model (ASWF / MaterialX v1.39+)
Co-developed by Autodesk and Adobe under the Academy Software Foundation, **OpenPBR** unifies *Standard Surface*, *Adobe Standard Material*, and Blender's *Principled BSDF* into one canonical **layered slab architecture** (adopted across USD, MaterialX, Unreal Substrate, Arnold, Houdini, Blender):

| Material Slab / Lobe | Physical Phenomenon | Key Parameters | Visual Signature / Use Cases |
|---|---|---|---|
| **Base Dielectric + Metal** | Diffuse scatter + conductor reflection | `baseColor`, `metalness`, `roughness`, `diffuseRoughness` | Plastic, stone, wood, gold, aluminum, painted metal |
| **Anisotropy** | Directional micro-grooves stretching highlights | `anisotropy`, `anisotropyRotation`, tangent map | Brushed aluminum, machined discs, vinyl records, silk, hair |
| **Clearcoat** | Smooth transparent lacquer sitting over base | `coatWeight`, `coatRoughness`, `coatIOR`, `coatDarkening` | Car paint, varnished wood, glazed ceramics, wet surfaces, polished UI cards |
| **Sheen (Fuzz)** | Retro-reflective grazing microfiber scatter | `sheenWeight`, `sheenColor`, `sheenRoughness` | Velvet, peach fuzz, denim, suede, dusty stone, soft felt |
| **Subsurface Scattering (SSS)** | Light entering surface, scattering internally, exiting elsewhere | `subsurfaceWeight`, `subsurfaceRadius` (RGB), `subsurfaceScale` | Human skin (red ears/nose backlight), wax, marble, jade, milk, leaves |
| **Transmission & Volume** | Optical refraction + Beer-Lambert internal absorption + prism dispersion | `transmission`, `ior`, `thickness`, `attenuationColor`, `attenuationDistance`, `dispersion` | Glass, crystal, gemstones, water, acrylic, **Apple Liquid Glass UI** |
| **Thin-Film Iridescence** | Wave-optics constructive/destructive interference in nanometer coatings | `thinFilmWeight`, `thinFilmThickness` (nm), `thinFilmIOR` | Soap bubbles, oil slicks, beetle shells, anodized titanium, holo-foil cards |
| **Emission** | Self-luminous radiance | `emissionColor`, `emissionLuminance` | Neon, LEDs, screens, lava, magic VFX (feeds HDR Bloom) |

> **Energy Conservation & Multi-Scattering:** Naive single-bounce GGX loses energy on rough metals (making rough gold look artificially dark/dirty). Modern PBR engines (Unreal, Filament, Three.js, OpenPBR) apply **Kulla-Conty / Turquin multi-scattering compensation** so rough metals remain luminous and realistic.

---

### 2.2 Procedural Textures, Noise Families & Surface Relief

Instead of shipping megabytes of static image textures, procedural shading synthesizes infinite, resolution-independent, animatable surfaces via mathematical fields:

- **Perlin & Simplex Noise:** Smooth gradient noise. Simplex is faster in 3D/4D with fewer directional grid artifacts—ideal for animating smoothly through time $t$ as a 3rd or 4th coordinate.
- **fBm (Fractal Brownian Motion):** Summing multiple octaves of noise at increasing frequencies (*lacunarity* $\approx 2.0$) and decreasing amplitudes (*gain/persistence* $\approx 0.5$) creates natural clouds, terrain, stone grain, and water ripples.
- **Worley / Voronoi / Cellular Noise:** Computes distance to the nearest random feature point ($F_1$, or $F_2 - F_1$ for crisp cell borders). Produces **water caustics**, cracked mud, dragon scales, hammered metal, stained glass, and organic foam webs.
- **Domain Warping:** Feeding noise back into the coordinate input of another noise function: `f(p + f(p + f(p)))`. Produces astonishingly organic marble veining, swirling nebula clouds, liquid silk, and turbulent paint flows in ~10 lines of shader code.
- **Curl Noise:** Taking the mathematical curl ($\nabla \times \mathbf{\Psi}$) of a smooth noise potential produces a **divergence-free velocity field**—particles swirl and eddy like real fluid smoke/sparks without ever clumping into unnatural sinks, at a tiny fraction of Navier-Stokes simulation cost.

#### Surface Relief Without Extra Polygons
- **Tangent-Space Normal Maps:** Perturb surface normal per pixel for crisp rivets, leather pores, fabric weave, and water ripples.
- **Parallax Occlusion Mapping (POM):** Raymarches a heightmap in tangent space inside the fragment shader to produce convincing 3D self-occluding depth (cobblestones, deep engravings, ice cracks, layered parallax UI cards) on a completely flat quad.
- **Triplanar Mapping:** Projects textures along world X, Y, Z planes blended by surface normal—eliminating UV seams and stretching on cliffs, procedural geometry, and morphing SDFs.

---

### 2.3 Stylized & Non-Photorealistic (NPR) Materials

- **Quantized Cel Shading + Hue-Shifted Ramps:** Sampling a 1D artistic gradient LUT indexed by `N · L * 0.5 + 0.5` lets art directors shift shadows toward cool violet/teal and midtones toward warm coral instead of muddy black.
- **MatCaps (Material Capture):** Maps view-space normal $(n_x, n_y)$ directly to UV coordinates on a pre-rendered shaded sphere image. Delivers instant painterly clay, chrome, pearlescent ceramic, or anime shading with **zero dynamic lighting math**—wildly popular for sculpting, mobile 3D, and bold 2.5D brand icons.
- **Fresnel Rim Lighting:** `pow(1.0 - max(dot(N, V), 0.0), power)` carves bright silhouette highlights that separate characters and interactive objects cleanly from busy backgrounds.
- **Stylized Hair Shading (Kajiya-Kay & Marschner):**
  - *Kajiya-Kay:* Shifts specular highlight along the hair strand tangent with noise jitter for iconic "angel-ring" anime/stylized hair bands.
  - *Marschner:* Models hair as translucent dielectric cylinders with three physical lobes: **R** (primary colorless surface reflection), **TT** (backlit transmission through the strand), and **TRT** (internal reflection creating the shifted colored secondary highlight).

---

## Part III — Water & Fluid Simulation (2D, 2.5D & 3D)

"Fluids" span everything from a 50-line 2D splash bar in a mobile app to a 100-million-particle breaking wave in a feature film. The key engineering skill is matching the **exact physical fidelity required** to the hardware and runtime budget.

### 3.1 Fluid Simulation Taxonomy & Decision Matrix

| Technique | Dimensionality | Representation | Interactive Obstacles? | Splashes / Breaking? | Typical Cost | Best Use Cases |
|---|---|---|---|---|---|---|
| **1D Spring-Column Water** | 2D / UI | 1D array of coupled springs | Yes (splash impulses) | Particle droplets | Trivial (CPU, <0.1 ms) | 2D games (*Limbo*, *Ori*), liquid progress bars, interactive glass-fill UI |
| **Gerstner / Trochoidal Waves** | 3D surface | Analytic sum of waves | No (height query only) | No (fake crest foam) | Very Low (Vertex shader) | Stylized oceans, lakes, floating boats, scrubbable deterministic water |
| **FFT Ocean (Tessendorf)** | 3D surface | Frequency-domain spectrum → IFFT | No (layered w/ SWE) | No (Jacobian folding foam) | Low–Medium (GPU Compute) | AAA open oceans, photorealistic seas, film horizons |
| **Shallow Water / Wave PDE** | 2.5D heightfield | 2D ping-pong GPU grid | **Yes** (wakes, footsteps, rain) | Limited | Low (Fragment/Compute) | Swimming pools, puddles, interactive ponds, reflective UI ripples |
| **Stable Fluids (Navier-Stokes)** | 2D / 3D grid | Eulerian velocity + density grid | **Yes** (solid boundaries) | Smoke/ink swirls (no free surface) | Low–Medium (GPU) | Interactive ink/smoke/aurora UI backgrounds, stylized clouds, fire |
| **SPH / PBF** | 2D / 3D volume | Lagrangian particles | **Yes** | **Yes** | Medium–High (GPU Compute) | Pouring liquids, sloshing bottles, blood/slime, localized splashes |
| **PIC / FLIP** | 3D volume | Hybrid particles + Eulerian grid | **Yes** | **Yes** (violent turbulence) | High (Offline / High-end GPU) | Film oceans, rivers, splashes (Houdini FLIP standard) |
| **MLS-MPM** | 2D / 3D continuum | Hybrid particles + grid (stress tensor) | **Yes** | **Yes** + solid-fluid coupling | Medium–High (WebGPU / CUDA) | Multi-phase water, honey, snow, sand, mud, squishy elastoplastic goo |
| **2D SDF Metaballs / Goo Filter** | 2D / UI | Implicit distance field / alpha blur | **Yes** (cursor/element merge) | Droplet split & merge | Very Low (Shader / SVG) | Dynamic Island morphs, liquid toggles, mercury/droplet UI micro-interactions |

---

### 3.2 Water Surface Techniques in Detail

#### 1. 1D Spring-Column Water (2D & UI Liquid)
Model a water surface as $N$ columns with height $h_i$ and vertical velocity $v_i$:
1. Apply Hooke's law restoring force + damping: $a_i = -k h_i - d v_i$; integrate $v_i, h_i$.
2. Propagate waves to neighbors (2–8 passes per step):
   $$\Delta_L = s \cdot (h_i - h_{i-1}), \quad \Delta_R = s \cdot (h_i - h_{i+1})$$
   adding $\Delta_L, \Delta_R$ to neighbor velocities and heights.
3. Inject downward velocity impulses when a finger taps, a character jumps in, or a device tilts (accelerometer gravity vector). Render the fill polygon with a translucent surface highlight band + seeded splash droplets.

#### 2. Gerstner (Trochoidal) Waves
Unlike sine waves (which look unnaturally round), Gerstner waves displace each surface point $(x_0, z_0)$ **both horizontally and vertically** in a circular orbit—pinching sharp wave crests and widening flat troughs:
$$\mathbf{P}(x_0, z_0, t) = \begin{pmatrix} x_0 + \sum_i Q_i A_i D_{i,x} \cos(\omega_i \mathbf{D}_i \cdot \mathbf{x}_0 + \phi_i t) \\ \sum_i A_i \sin(\omega_i \mathbf{D}_i \cdot \mathbf{x}_0 + \phi_i t) \\ z_0 + \sum_i Q_i A_i D_{i,z} \cos(\omega_i \mathbf{D}_i \cdot \mathbf{x}_0 + \phi_i t) \end{pmatrix}$$
where $Q_i \in [0, 1]$ controls crest steepness, $A_i$ amplitude, $\mathbf{D}_i$ normalized wave direction, $\omega_i = 2\pi / \lambda_i$, and $\phi_i = \sqrt{g \omega_i}$ (deep-water dispersion relation). Analytical partial derivatives yield **exact normals** with zero extra texture lookups—and because it's closed-form $f(x, z, t)$, it is 100% deterministic, scrubbable, and tiny in JSON!

#### 3. FFT Ocean Simulation (Tessendorf)
Real ocean waves obey oceanographic energy spectra (e.g., **Phillips** or **JONSWAP** spectrum parameterized by wind speed, wind direction, and fetch). A GPU compute shader initializes complex Fourier amplitudes $\tilde{h}_0(\mathbf{k})$, advances phase analytically in frequency space ($\omega(k) = \sqrt{gk}$), and runs an **Inverse Fast Fourier Transform (IFFT)** to synthesize tileable height, horizontal choppiness displacement, normal, and **Jacobian determinant** maps ($J < 0$ pinpoints folding whitecaps where foam spawns).

#### 4. Interactive Shallow Water / Wave-Equation Heightfields
A ping-pong pair of floating-point GPU textures (`prevHeight`, `currHeight`) integrates the 2D wave equation:
$$h_{t+1}(x,y) = \left(2 h_t(x,y) - h_{t-1}(x,y) + c^2 \nabla^2 h_t(x,y)\right) \cdot \text{damping}$$
Drawing a circle into `currHeight` at the pointer/object impact spawns physically reflecting circular ripples that bounce off pool walls and interfere constructively/destructively. Pair with **Evan Wallace's classic WebGL/WebGPU caustics trick**: refract rays through the heightfield normals onto the pool floor and accumulate area compression (`area_before / area_after`) into a real-time caustics texture!

---

### 3.3 Water Optics: What Actually Sells Believable Water

Even a flat plane looks convincingly like water when the **optical shader** implements these 5 layers:
1. **Fresnel Split (Reflection vs. Refraction):** Water has $\text{IOR} \approx 1.333 \Rightarrow F_0 = \left(\frac{1.333 - 1}{1.333 + 1}\right)^2 \approx 0.02$. Looking straight down, you see 98% *into* the water; looking across a lake at a low angle, you see almost pure mirror sky reflection.
2. **Depth-Based Beer-Lambert Absorption:** Sample the opaque scene depth behind the water surface (`waterDepth = linearSceneDepth - linearWaterDepth`). Attenuate transmitted light exponentially:
   $$T(\lambda) = e^{-\sigma(\lambda) \cdot \text{waterDepth}}$$
   Red wavelengths absorb fastest (within ~2–5 m), then green, leaving clear sandy turquoise in shallows and deep sapphire-indigo in abyssal depths.
3. **Normal-Distorted Screen-Space Refraction:** Offset background UV lookups by `normal.xz * refractionStrength * saturate(waterDepth)` (clamping out foreground objects above the water surface to prevent silhouette haloing).
4. **Animated Caustics:** Project dual-layer scrolling Voronoi/Worley patterns (or chromatic R/G/B-shifted offsets for subtle underwater dispersion) onto submerged surfaces, faded out with depth and grazing angle.
5. **Shoreline & Crest Foam:** Whenever `waterDepth < foamThreshold` (where water intersects rocks, beach, or floating objects) or wave crest curvature exceeds a threshold, blend animated cellular foam masked by fBm noise.

---

### 3.4 Volumetric Liquids, Smoke, Ink & Goo

#### 1. Eulerian Grid — Jos Stam's *Stable Fluids* (2D/3D Navier-Stokes)
The backbone of real-time interactive ink, smoke, mist, and iridescent liquid-gradient web backgrounds. Each frame runs 4 fast GPU fragment/compute passes on a 2D velocity + dye grid:
1. **Advect:** Semi-Lagrangian backward trace—look up what velocity/color was at $\mathbf{x} - \Delta t \cdot \mathbf{u}(\mathbf{x})$ (unconditionally stable at any timestep!).
2. **External Forces / Splat:** Inject Gaussian velocity & color splats from user pointer drag or animated emitters.
3. **Vorticity Confinement (Optional):** Computes curl ($\nabla \times \mathbf{u}$) and injects a small force to restore crisp swirling eddies lost to numerical dissipation.
4. **Projection (Incompressibility):** Compute divergence $\nabla \cdot \mathbf{u}$, solve the Poisson pressure equation $\nabla^2 p = \nabla \cdot \mathbf{u}$ via 15–40 Jacobi iterations, and subtract $\nabla p$ from velocity so the fluid swirls cleanly without compressing or exploding.

#### 2. Particle & Hybrid Solvers (SPH, PBF, FLIP, MLS-MPM)
- **SPH (Smoothed Particle Hydrodynamics):** Estimates local density $\rho_i = \sum_j m_j W(\|\mathbf{x}_i - \mathbf{x}_j\|, h)$ via spatial hash grid neighbor search, derives pressure forces via equation of state, and adds viscosity + surface tension.
- **PBF (Position-Based Fluids):** Reformulates SPH density preservation as an iterative position constraint ($C_i = \rho_i/\rho_0 - 1 = 0$), allowing larger real-time timesteps without explosive instabilities—plus artificial tensile pressure to generate cohesive liquid droplets.
- **PIC / FLIP (Fluid-Implicit-Particle):** Transfers particle velocities to a grid (P2G), solves incompressibility cleanly on the grid, and blends grid velocity *deltas* (FLIP, lively/splashy) with direct grid velocities (PIC, smooth/damped) back onto particles (G2P).
- **MLS-MPM (Moving Least Squares Material Point Method):** Tracks both velocity and an affine velocity gradient matrix $C_p$ + deformation gradient $F_p$ per particle, enabling a **single unified WebGPU compute solver** to simulate incompressible water, viscous honey, elastoplastic snow, granular sand, and bouncy jelly interacting seamlessly in the same container.

#### 3. Screen-Space Fluid Rendering (SSFR)
Polygonizing 50,000 fluid particles every frame via Marching Cubes is too slow for most real-time budgets. **SSFR** renders fluid entirely in 2D screen space:
1. **Depth Pass:** Render each particle as a camera-facing sphere impostor writing exact view-space depth to a float buffer.
2. **Thickness Pass:** Additive-blend soft radial particle spheres into a thickness texture (drives Beer-Lambert color absorption).
3. **Narrow-Range / Bilateral Depth Smoothing:** Smooth the depth buffer over a blur kernel while rejecting large depth jumps (preventing foreground splash droplets from smearing into the background liquid body).
4. **Normal Reconstruction & Optical Composite:** Derive view-space normals from neighboring smoothed depth pixels (`dFdx`/`dFdy` finite differences), then shade with Fresnel reflection, Snell-refracted scene background, Beer-Lambert thickness tint, and specular sun highlights.

#### 4. 2D / UI Liquid & Goo Effects
- **SDF Smooth-Min (`smin`):** Blending two 2D signed distance shapes with polynomial smooth-minimum:
  $$\text{smin}(a, b, k) = \min(a, b) - \frac{\max(k - |a - b|, 0)^2}{4k}$$
  creates crisp, anti-aliased mercury/liquid droplet merging (e.g., Apple Dynamic Island, liquid tab pills, blob cursors) with zero blur softness.
- **SVG / Canvas Gooey Filter:** Apply a Gaussian blur (`feGaussianBlur`) followed by an aggressive alpha contrast matrix (`feColorMatrix` multiplying alpha by ~18–25 and subtracting ~7–10) to turn overlapping soft circles into sharp-edged merging droplets.

---

## Part IV — "Other Stuff": Cloth, Hair/Fur, VFX, Growth & Juice

Beyond characters, materials, and water, several specialized techniques account for a huge percentage of what audiences perceive as "AAA polish" or "tactile magic."

### 4.1 Cloth, Hair, Fur & Soft Bodies
- **XPBD Cloth & Ribbons:** Represent cloth as a mesh of particles connected by **stretch (distance) constraints**, **dihedral bending constraints**, and **collision constraints** (capsule/sphere body proxy colliders) plus aerodynamic lift/drag along triangle normals. Adding a **long-range attachment (tether) constraint** from each vertex to pinned anchor points (shoulders/waist) eliminates elastic "stretchy rubber cape" artifacts at low solver iteration counts.
- **Hair Rendering — Three Industry Tiers:**
  1. *Hair Cards:* Intersecting strips with alpha-tested/dithered strand textures + anisotropic flow maps (standard in 60 fps games).
  2. *Groom Strands:* Tens of thousands of actual ribbon curves simulated with XPBD / Cosserat rods and shaded via Marschner (Unreal Groom / Pixar).
  3. **Shell Texturing (Fur, Moss, Plush, Grass):** Render 8–32 copies of the base mesh extruded incrementally along vertex normals (`pos += normal * layerHeight`). Each shell discards pixels where procedural hash/noise height `< layerHeight`, darkening lower shells for instant faux ambient occlusion and bending upper shells by gravity/wind/velocity. Unbeatable cost-to-fluffiness ratio for stylized creatures, carpets, moss, and grass!
- **Soft-Body / Jelly Physics:** Combine surface distance constraints with a global **volume-conservation constraint** (or internal pressure force proportional to $(V_{\text{rest}} - V_{\text{current}})$) for squishy stress balls, jelly characters, balloons, and playful elastic UI blobs.

### 4.2 Real-Time VFX & Procedural FX
- **Flipbooks + Optical Flow Blending:** Complex Houdini/Blender pyro (explosions, billowing smoke, magic splashes) is baked into an 8×8 texture atlas (*flipbook*) alongside a 2-channel **Optical Flow Map** encoding pixel motion vectors between consecutive frames. At runtime, the fragment shader warps frame $N$ forward and frame $N+1$ backward along the flow vectors while crossfading—producing silky 120 fps slow-motion from a tiny 16-frame sprite sheet.
- **Dynamic Trails & Ribbons:** Maintain a ring buffer of recent world/screen positions of a sword tip, projectile, or pointer cursor; extrude a smooth Catmull-Rom triangle strip perpendicular to the view direction (billboarded ribbon) with age-tapered width, scrolling noise UVs, and additive glow.
- **Dissolve, Forcefields & Energy Shaders:**
  - *Dissolve:* Discard fragments where `noise(uv) < dissolveProgress`, and light a narrow emissive band (`dissolveProgress < noise < dissolveProgress + edgeWidth`) in HDR orange/cyan for burning paper or teleportation vaporize effects.
  - *Intersection Glow:* Compare fragment depth to scene depth buffer (`abs(sceneDepth - fragDepth)`) to paint luminous energy rings wherever a forcefield shield, hologram, or magic portal intersects walls or the floor.
- **Volumetrics & Atmospherics:** Screen-space radial blur for cheap god rays; **froxel** (frustum-aligned 3D voxel grid) volumetric fog in 3D engines; layered parallax noise mist planes with soft depth-fade particles (eliminating hard clipping lines where smoke hits geometry).

### 4.3 Destruction, Procedural Growth & Foliage
- **Voronoi Fracture & Sleeping Rigid Bodies:** Pre-shatter a mesh into convex Voronoi cells (mapping internal faces to a separate "interior rock/wood" material), trigger dynamic physics on impact, and put settled fragments to "sleep" to reclaim CPU.
- **Hierarchical Foliage Wind (Vertex Shader):** Layer three orthogonal motions entirely on the GPU without bones: (1) slow low-frequency bend of the whole tree trunk weighted by height²; (2) medium phase-offset sway of individual branches (phase seeded by vertex color); (3) high-frequency micro-flutter of leaf edges along their normals.
- **Procedural Growth & L-Systems:** Animate curve extrusion (`t ∈ [0, 1]`), radius taper, and branching scale waves for blooming flowers, creeping vines, lightning branches, and organic UI reveal flourishes.

### 4.4 Camera Craft, Post-Processing & "Juice"
Animation doesn't end at the subject—how the **camera and imaging pipeline** react sells weight and emotion:
- **Camera Rigs:** Spring-damped chase/orbit cameras, look-ahead framing (shifting camera slightly in the direction of motion), dolly zoom (simultaneous FOV + distance compensation), and rail/spline camera tracks.
- **Trauma-Based Screen Shake (Squirrel Eiserloh Pattern):** Maintain a scalar `trauma ∈ [0, 1]` that decays linearly over time. Compute actual shake intensity as `shake = trauma²` (or `trauma³`) multiplying smooth **Perlin noise** (never ugly uniform `random()`) across camera yaw, pitch, roll, and small XY offset. Gives punchy explosions and crisp tactile landings without motion sickness.
- **Hitstop (Hit-Freeze / Impact Frames):** Pausing subject animation (or world simulation) for 2–6 frames (33–100 ms) on heavy contact—often paired with a subtle micro-vibration, 1-frame inverted flash, or radial shockwave—dramatically amplifies perceived force.
- **Filmic Imaging Pipeline:** Always light and blend in **Linear color space** (never gamma-encoded sRGB), apply thresholded **HDR Bloom** (dual Kawase blur pyramid for energy-conserving glow), map HDR to display gamut with **AgX** or **ACES Filmic** tonemapping (so bright saturated neon/fire desaturates gracefully toward white instead of clipping into harsh yellow/magenta blocks), and finish with **blue-noise dithering** / subtle film grain to eradicate 8-bit gradient banding.

---

## Part V — Agimator (`.agim`) Feasibility & Tiered Opportunity Map

Mapping Session 2's techniques directly against Agimator's core philosophy (**tiny plain JSON, zero WASM, 1e-4 cross-platform conformance across Web/Swift/Kotlin/RN/Flutter, native UI + SceneKit/WebGL**):

### Tier A — High Visual Impact, Lightweight & Declarative (Natural Fit for `.agim`)
1. **OpenPBR Material Extensions in `scene3d`:** Agimator already supports `roughness`, `metalness`, `clearcoat`, `iridescence`, `transmission`, `ior`, `thickness`, `dispersion`, `attenuationColor/Distance`, and live `backdrop` refraction ([scene3d.md](file:///Users/jareddavidson/Documents/Agimator/spec/scene3d.md)). Adding **`sheen`**, **`anisotropy`**, **`cel` / `matcap` / `halftone` NPR shading modes**, and **Fresnel rim glow** requires tiny schema additions and maps cleanly to WebGL, Metal/SceneKit, and Compose shaders.
2. **Procedural Water & Optical Primitives:**
   - **Gerstner Wave Mesh Node (`waterSurface`):** Closed-form parametric vertex + analytical normal wave sum (`waves: [{ dir, amplitude, wavelength, steepness, speed }]`) with Beer-Lambert tint + Fresnel + procedural Voronoi caustics. 100% deterministic, scrubbable, tiny JSON, zero GPU ping-pong state required!
   - **1D Spring-Column Liquid (`liquidFill` component primitive):** Interactive sloshing water/liquid fill for progress rings, bottles, badges, and tilt-reactive cards.
3. **Procedural Noise & Shader Materials (`procedural:voronoi`, `procedural:caustics`, `procedural:fbm`, `dissolve`):** Extends Agimator's existing `procedural:*` texture registry (`linenCloth`, `holoFoil`, `starfield`, etc.) to unlock caustics, marble, dissolve burns, and animated energy surfaces with zero external bitmaps.
4. **Trails / Ribbons & Camera Juice:** Declarative **ribbon/trail emitter** (connecting animated point history into a tapered variable-width stroke/strip), **trauma/Perlin camera shake** cues, and **hitstop** timeline pause cues.
5. **Spring-Follow Secondary Constraints:** Extending `scene3d.constraints` with a damped `springFollow` / `lookAt` constraint so accessories, eyes, or floating badges automatically trail primary pose transitions.

### Tier B — Medium Complexity, Major Capability Expansion
1. **2D Skeletal Rigging + Analytic 2-Bone IK + Mesh FFD:** Enables Rive/Spine-class interactive mascots inside `.agim` components while keeping theme tokens and native sibling UI.
2. **3D Skeletal Rigging (`joints`, `invBindMatrices`, LBS/DQS) + Morph Targets + glTF Importer:** Lets `.agim` author or drive rigged 3D characters and facial FACS blendshapes with deterministic timeline/state-machine control.
3. **2D SDF Smooth-Min (`smin`) / Gooey Shapes:** Native metaball/liquid UI morphing (Dynamic Island-style transitions) in 2D components.
4. **Interactive Shallow-Water Ripple Surface:** Opt-in stateful ping-pong heightfield for touch/cursor-reactive pools and liquid-glass ripples.

### Tier C — Specialized Compute / WebGPU Frontier (Longer Horizon)
- **WebGPU Compute Backend** enabling Stable Fluids (2D interactive Navier-Stokes smoke/ink), **PBF / MLS-MPM** volumetric liquids with **Screen-Space Fluid Rendering (SSFR)**, **FFT Oceans**, **XPBD cloth**, and **Shell-Textured Fur**—potentially as an optional high-craft runtime tier (`@agimator/gpu`) without bloating the core 22 KB 2D / 63 KB 3D runtime.

---

*Last updated: Session 2 (Rigging, Materials, Water, Fluids & Technical VFX)*
