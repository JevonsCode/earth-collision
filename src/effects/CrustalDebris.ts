import * as THREE from 'three';
import { GLSL_BLACKBODY, GLSL_NOISE } from '../shaders/glslCommon';
import { SimulationSnapshot } from '../types';

const CRUSTAL_SLAB_VERT = /* glsl */ `
precision highp float;

attribute vec4 aSeedA; // x: mode (<0.45 = Phase II L1 lifting slab, >=0.45 = Phase III/IV ejecta & proto-lunar boulder)
                       // y: phase/delay, z: radius/orbit, w: size/spin variance
attribute vec4 aSeedB; // x: azimuth, y: polar/inclination, z: tumble axis seed, w: clump/ringlet id

uniform float uTime;
uniform float uSimTime;
uniform float uDistance;
uniform float uRocheFactor;
uniform float uCrustLift;
uniform float uCoriolisAmp;
uniform float uImpactElapsed;
uniform float uCoalescence;
uniform float uDebrisDisk;
uniform float uCooling;
uniform float uObliquity;

uniform vec3 uPosA;
uniform vec3 uPosB;
uniform vec3 uDirAToB;
uniform vec3 uOrbitalTangent;
uniform vec3 uImpactPoint;
uniform vec3 uImpactNormalA;
uniform vec3 uImpactTangent;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying float vTempK;
varying float vMode;
varying float vIonRim;
varying float vFade;

// Rodrigues rotation around normalized axis
vec3 rotateAxis(vec3 v, vec3 axis, float ang) {
  float c = cos(ang);
  float s = sin(ang);
  return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

void makeBasis(vec3 n, out vec3 t, out vec3 b) {
  vec3 up = abs(n.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  t = normalize(cross(up, n));
  b = cross(n, t);
}

void main() {
  float mode = aSeedA.x;
  float r1 = aSeedA.y;
  float r2 = aSeedA.z;
  float r3 = aSeedA.w;
  float az = aSeedB.x * 6.2831853;
  float r4 = aSeedB.y;
  float r5 = aSeedB.z;
  float r6 = aSeedB.w;

  vMode = mode;
  vLocalPos = position;
  vIonRim = 0.0;
  vFade = 0.0;
  vTempK = 1200.0;

  // Deterministic tumble axis & angular velocity
  vec3 tumbleAxis = normalize(vec3(sin(r5 * 19.3), cos(r5 * 11.7) - 0.3, sin(r5 * 29.1 + 1.4)));
  float tumbleSpeed = (0.35 + r3 * 1.45) * (r4 > 0.5 ? 1.0 : -1.0);

  vec3 worldCenter = vec3(0.0);
  vec3 slabScale = vec3(0.0);
  float isActive = 0.0;

  if (mode < 0.45) {
    // =========================================================================
    // MODE A: PHASE II — VISIBLE LITHOSPHERIC CRUSTAL SLABS LIFTING TOWARD L1!
    // =========================================================================
    float liftGate = smoothstep(0.03, 0.92, uCrustLift);
    if (uCrustLift > 0.02 && r1 < liftGate && uImpactElapsed < 2.2) {
      isActive = 1.0;

      // Cycle slabs smoothly from sub-companion fracture caldera -> S-curved L1 bridge!
      float fromB = step(0.5, fract(r1 * 23.7 + r5 * 7.1));
      float flowSpeed = 0.24 + r3 * 0.22;
      float u = fract(r2 + uTime * flowSpeed); // 0 = detaching off crust, 1 = colliding at L1 saddle

      // Smooth liftoff acceleration (slow heave off lithosphere -> rapid gravitational plunge into L1)
      float uAccel = pow(u, 1.38);

      // Map to bridge axial coordinate t in [-1, 0] (from A) or [+1, 0] (from B)
      float signSide = fromB > 0.5 ? 1.0 : -1.0;
      float bridgeSpan = max(0.55, uDistance - 1.98);
      // Radial launch offset on fractured sub-companion caldera (cone angle 0..34 deg)
      float coneAng = (0.06 + r4 * 0.48) * (1.0 - uAccel * 0.68);
      vec3 dirOut = mix(uDirAToB, -uDirAToB, fromB);
      vec3 bT, bB;
      makeBasis(dirOut, bT, bB);

      // Start right on the bulged sub-companion crust (~1.06 R), lift into curved L1 stream!
      vec3 originPlanet = mix(uPosA, uPosB, fromB);
      vec3 calderaOffset = (bT * cos(az) + bB * sin(az)) * sin(coneAng) * mix(0.68, 0.22, uAccel);

      // True Coriolis S-curve deflection matching PlasmaBridge!
      float axialT = signSide * (1.0 - uAccel); // -1 -> 0 for A, +1 -> 0 for B
      float sCurveZ = -sin(axialT * 3.14159265) * uCoriolisAmp * max(0.9, uDistance - 1.0);
      float spiralHelix = uAccel * 2.2 + az;
      vec3 helixJit = (bT * cos(spiralHelix) + bB * sin(spiralHelix)) * (0.04 + 0.16 * r3 * uAccel);

      float liftDist = 1.02 + uAccel * (bridgeSpan * 0.52 + 0.08);
      worldCenter = originPlanet + dirOut * liftDist + calderaOffset + uOrbitalTangent * sCurveZ * 0.68 + helixJit;

      // Flattened jagged lithospheric crust slab proportions (bold enough to read clearly in L1 close-up!)
      float baseSz = 0.024 + pow(r3, 2.0) * 0.062;
      slabScale = vec3(baseSz * 1.55, baseSz * 0.42, baseSz * 1.18);

      // Smooth liftoff scale-in and dissolve at L1 stagnation shock / impact
      float fadeIn  = smoothstep(0.0, 0.14, u);
      float fadeOut = 1.0 - smoothstep(0.84, 1.0, u);
      float postFade = 1.0 - smoothstep(0.0, 2.0, uImpactElapsed);
      vFade = fadeIn * fadeOut * postFade * smoothstep(0.02, 0.25, uCrustLift);

      // Sheared mantle underside glows molten crimson-orange, intensifying toward L1 shock throat
      vTempK = mix(1450.0, 2950.0, uAccel * 0.72 + r3 * 0.28);
      vIonRim = uAccel * uRocheFactor * 0.9;
    }
  } else {
    // =========================================================================
    // MODE B: PHASE III IMPACT SLABS -> PHASE IV KEPLERIAN BOULDERS & MOONLETS!
    // =========================================================================
    float spawnDelay = pow(r1, 1.55) * 5.2;
    float age = uImpactElapsed - spawnDelay;

    if (age > 0.0) {
      isActive = 1.0;

      // 1. Phase III Hypervelocity 3D Ejecta Curtain Trajectory
      vec3 bT, bB;
      makeBasis(uImpactNormalA, bT, bB);
      vec3 radialDir = bT * cos(az) + bB * sin(az);
      float coneSpread = (r4 - 0.5) * 0.92;
      vec3 launchDir = normalize(radialDir + uImpactNormalA * coneSpread);

      vec3 spPos = uImpactPoint + launchDir * (0.58 + r3 * 0.55);
      vec3 xzDir = normalize(vec3(spPos.x, 0.0, spPos.z) + vec3(1e-4, 0.0, 0.0));
      vec3 orbitTan = vec3(-xzDir.z, 0.0, xzDir.x);
      float ejectSpd = 0.95 + r2 * 1.45;
      vec3 spVel = launchDir * (ejectSpd * 0.62) + orbitTan * (0.78 + r4 * 0.68) * (0.6 + uObliquity * 0.85) + uImpactTangent * uObliquity * 0.35;

      float tBall = min(age, 12.0);
      vec3 ballisticPos = spPos + spVel * (tBall * exp(-tBall * 0.072));

      // 2. Phase IV Multi-Scale Keplerian Ringlet & Proto-Lunar Clump Orbits!
      // Bias ~45% of boulders into 3 resonant proto-lunar ringlets (2.6R, 4.1R, 5.9R), rest broad disk!
      float ringR;
      if (r6 < 0.45) {
        float ringIdx = floor(fract(r6 * 13.7) * 3.0);
        float targetR = ringIdx < 0.5 ? 2.65 : (ringIdx < 1.5 ? 4.15 : 5.85);
        ringR = targetR + (r2 - 0.5) * 0.58;
      } else {
        ringR = 2.15 + pow(r2, 1.15) * (6.2 + uObliquity * 2.0);
      }

      // True Keplerian differential orbital angular velocity: omega = sqrt(G*M_tot / r^3)
      float omegaKep = sqrt(2.0 / (ringR * ringR * ringR));
      float clumpAz = (r6 < 0.22)
        ? floor(r6 * 20.0) * 1.57 + (r4 - 0.5) * 0.42 // subtle proto-lunar clump arcs
        : az;
      float theta = clumpAz + age * omegaKep * 0.56 + log(ringR) * 1.65;
      float ecc = 0.038 * sin(theta * 2.0 - ringR * 1.4);
      float rActual = ringR * (1.0 + ecc);

      float diskH = (0.08 + 0.24 * (ringR / 8.5)) * (1.0 - uDebrisDisk * 0.42);
      float yOff = (r4 - 0.5) * 2.0 * diskH;

      vec3 com = mix((uPosA + uPosB) * 0.5, uPosA, uCoalescence);
      vec3 orbitPos = com + vec3(cos(theta) * rActual, yOff, sin(theta) * rActual);

      float ringBlend = smoothstep(3.2, 16.5, age) * clamp(uDebrisDisk * 1.15, 0.0, 1.0);
      worldCenter = mix(ballisticPos, orbitPos, ringBlend);

      // Keep outside coalescing proto-planet core
      float coreR = mix(1.05, 1.42, uCoalescence);
      vec3 rel = worldCenter - com;
      if (length(rel) < coreR) {
        worldCenter = com + normalize(rel + vec3(0.01)) * (coreR + 0.14 + r3 * 0.3);
      }

      // Power-law asteroid/proto-lunar boulder size spectrum (mostly small chunks + dramatic hero moonlets!)
      float isHeroClump = step(0.92, r3);
      float baseSz = 0.020 + pow(r3, 2.8) * 0.088 + isHeroClump * 0.045;
      slabScale = vec3(baseSz * (0.95 + r4 * 0.6), baseSz * (0.52 + r5 * 0.5), baseSz * (0.88 + r6 * 0.5));

      vFade = smoothstep(0.0, 0.28, age);

      // Radiative cooling from molten impact ejecta (3800K) -> glowing magma boulders -> dark basaltic moonlets!
      float eqTemp = mix(2250.0, 1080.0, uCooling) / sqrt(max(1.0, length(worldCenter - com) * 0.62));
      float startT = 2600.0 + r3 * 2200.0;
      vTempK = eqTemp * 0.65 + (startT - eqTemp) * exp(-age / (8.5 + r3 * 7.0));
      vTempK = clamp(vTempK, 640.0, 5200.0);
    }
  }

  if (isActive < 0.5 || vFade < 0.005) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Apply organic jagged non-uniform scaling and smooth 3D tumble rotation
  float rotAng = r5 * 6.283 + uTime * tumbleSpeed;
  vec3 scaledP = position * slabScale * vFade;
  vec3 rotPos = rotateAxis(scaledP, tumbleAxis, rotAng);
  vec3 rotNorm = normalize(rotateAxis(normal, tumbleAxis, rotAng));

  vec3 finalWorld = worldCenter + rotPos;
  vWorldPos = finalWorld;
  vWorldNormal = rotNorm;

  gl_Position = projectionMatrix * viewMatrix * vec4(finalWorld, 1.0);
}
`;

const CRUSTAL_SLAB_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uProtoCenter;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying float vTempK;
varying float vMode;
varying float vIonRim;
varying float vFade;

${GLSL_NOISE}
${GLSL_BLACKBODY}

void main() {
  if (vFade < 0.005) discard;

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Procedural jagged basalt/granite surface roughness & glowing internal fracture veins!
  float rockTex = fbm4(vLocalPos * 4.5) * 0.5 + 0.5;
  float crackRidge = ridgedFbm5(vLocalPos * 6.5 + vec3(1.7));
  float fissureMask = smoothstep(0.56, 0.88, crackRidge);

  // Directional sun lighting + warm molten proto-planet bounce light from below!
  float sunDiff = max(0.0, dot(N, L));
  vec3 toCenter = normalize(uProtoCenter - vWorldPos + vec3(0.0001));
  float protoBounce = max(0.0, dot(N, toCenter)) / (0.65 + 0.14 * length(vWorldPos - uProtoCenter));

  // Basalt & charred continental crust albedo
  vec3 rockAlbedo = mix(vec3(0.065, 0.056, 0.052), vec3(0.16, 0.14, 0.125), rockTex);
  vec3 litRock = rockAlbedo * (0.06 + 2.45 * sunDiff) + vec3(0.95, 0.30, 0.06) * protoBounce * 0.55;

  // Underside of lifting Phase II crustal slabs (vLocalPos.y < 0) glows incandescently with sheared mantle magma!
  float undersideHeat = vMode < 0.45
    ? smoothstep(0.25, -0.45, vLocalPos.y)
    : smoothstep(0.15, -0.65, vLocalPos.y) * 0.45;

  float heatMask = clamp(fissureMask * 0.88 + undersideHeat * 0.92, 0.0, 1.0);
  float coolFactor = smoothstep(720.0, 2600.0, vTempK);
  float localTemp = mix(680.0, vTempK, heatMask * coolFactor);
  vec3 magmaGlow = blackbodyColor(localTemp) * (0.32 + 0.68 * heatMask) * coolFactor * 0.72;

  // Electric cyan Rayleigh/plasma rim light on slabs lifted through the L1 Roche stream!
  float fresnel = pow(1.0 - max(0.0, dot(N, V)), 3.0);
  vec3 ionGlow = vec3(0.26, 0.82, 1.85) * fresnel * vIonRim * 0.85;

  vec3 col = litRock + magmaGlow + ionGlow;
  gl_FragColor = vec4(col, vFade);
}
`;

/**
 * Builds a single high-detail jagged faceted lithospheric rock/crust geometry
 * with sharp fracture facets and crisp per-face normals.
 */
function buildJaggedSlabGeometry(): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1.0, 2);
  const geo = base.index ? base.toNonIndexed() : base;
  if (geo !== base) base.dispose();

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  // Deterministic multi-frequency angular displacement -> sharp fractured tectonic slab silhouette
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n1 = Math.sin(v.x * 4.3 + v.y * 2.7) * Math.cos(v.z * 3.9 - v.x * 2.1);
    const n2 = Math.cos(v.y * 7.1 + v.z * 5.3) * Math.sin(v.x * 6.4);
    const facet = 0.82 + 0.24 * n1 + 0.11 * n2;
    const yFlat = v.y < 0 ? v.y * 0.72 : v.y;
    pos.setXYZ(i, v.x * facet, yFlat * facet, v.z * facet);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * 3D GPU-driven InstancedMesh of 540 jagged faceted lithospheric crustal slabs & proto-lunar boulders:
 * - Phase II: Crustal slabs visibly detach from fractured sub-companion calderas and surge into L1!
 * - Phase III: Hypervelocity shattered crust plates erupt along the 3D ejecta curtain!
 * - Phase IV: Tumbling molten boulders & cooling proto-lunar ringlet clumps orbit the molten synestia!
 */
export class CrustalDebris {
  public readonly mesh: THREE.InstancedMesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly protoCenter = new THREE.Vector3();

  constructor(sunDir: THREE.Vector3, count = 540) {
    const geo = buildJaggedSlabGeometry();

    // Populate deterministic per-instance physical seeds
    const seedA = new Float32Array(count * 4);
    const seedB = new Float32Array(count * 4);

    let rng = 918273645;
    const rand = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return rng / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      // First 44% dedicated to Phase II lifting crustal slabs; remaining 56% to Phase III/IV boulders & moonlets
      const mode = i < count * 0.44 ? rand() * 0.44 : 0.46 + rand() * 0.54;
      seedA[i * 4 + 0] = mode;
      seedA[i * 4 + 1] = rand();
      seedA[i * 4 + 2] = rand();
      seedA[i * 4 + 3] = rand();

      seedB[i * 4 + 0] = rand();
      seedB[i * 4 + 1] = rand();
      seedB[i * 4 + 2] = rand();
      seedB[i * 4 + 3] = rand();
    }

    geo.setAttribute('aSeedA', new THREE.InstancedBufferAttribute(seedA, 4));
    geo.setAttribute('aSeedB', new THREE.InstancedBufferAttribute(seedB, 4));

    this.mat = new THREE.ShaderMaterial({
      vertexShader: CRUSTAL_SLAB_VERT,
      fragmentShader: CRUSTAL_SLAB_FRAG,
      transparent: true,
      depthWrite: true,
      uniforms: {
        uSunDir: { value: sunDir.clone().normalize() },
        uProtoCenter: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uSimTime: { value: 0 },
        uDistance: { value: 10 },
        uRocheFactor: { value: 0 },
        uCrustLift: { value: 0 },
        uCoriolisAmp: { value: 0.14 },
        uImpactElapsed: { value: -44 },
        uCoalescence: { value: 0 },
        uDebrisDisk: { value: 0 },
        uCooling: { value: 0 },
        uObliquity: { value: 0.35 },
        uPosA: { value: new THREE.Vector3() },
        uPosB: { value: new THREE.Vector3() },
        uDirAToB: { value: new THREE.Vector3(1, 0, 0) },
        uOrbitalTangent: { value: new THREE.Vector3(0, 0, 1) },
        uImpactPoint: { value: new THREE.Vector3() },
        uImpactNormalA: { value: new THREE.Vector3(1, 0, 0) },
        uImpactTangent: { value: new THREE.Vector3(0, 0, 1) }
      }
    });

    this.mesh = new THREE.InstancedMesh(geo, this.mat, count);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;

    // Identity instance matrices (all placement is computed on GPU in vertex shader!)
    const idMat = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      this.mesh.setMatrixAt(i, idMat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public update(snap: SimulationSnapshot, visualTime: number): void {
    const active = snap.crustLiftFactor > 0.01 || snap.impactElapsed > -0.1;
    this.mesh.visible = active;
    if (!active) return;

    const u = this.mat.uniforms;
    u.uTime.value = visualTime;
    u.uSimTime.value = snap.simTime;
    u.uDistance.value = snap.distance;
    u.uRocheFactor.value = snap.rocheFactor;
    u.uCrustLift.value = snap.crustLiftFactor;
    u.uCoriolisAmp.value = THREE.MathUtils.clamp(0.08 + snap.coriolisCurvature * 0.16, 0.08, 0.26);
    u.uImpactElapsed.value = snap.impactElapsed;
    u.uCoalescence.value = snap.coalescence;
    u.uDebrisDisk.value = snap.debrisDiskIntensity;
    u.uCooling.value = snap.coolingProgress;
    u.uObliquity.value = snap.obliquityFactor;

    u.uPosA.value.copy(snap.posA);
    u.uPosB.value.copy(snap.posB);
    u.uDirAToB.value.copy(snap.dirAToB);
    u.uOrbitalTangent.value.copy(snap.orbitalTangentDir);
    u.uImpactPoint.value.copy(snap.impactPointWorld);
    u.uImpactNormalA.value.copy(snap.impactNormalA);
    u.uImpactTangent.value.copy(snap.impactTangent);

    this.protoCenter.copy(snap.posA).lerp(snap.posB, 0.5 * (1.0 - snap.coalescence));
    u.uProtoCenter.value.copy(this.protoCenter);
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
