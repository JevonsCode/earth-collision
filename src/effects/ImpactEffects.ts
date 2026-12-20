import * as THREE from 'three';
import { GLSL_BLACKBODY, GLSL_NOISE } from '../shaders/glslCommon';
import { SimulationSnapshot } from '../types';

// --- 1. Volumetric Blinding Impact Core Fireball ---
const FIREBALL_VERT = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uExpand;
varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

${GLSL_NOISE}

void main() {
  vec3 n = normalize(position);
  vLocalDir = n;
  float turb = fbm4(n * 3.8 + vec3(uTime * 0.9, -uTime * 0.7, uTime * 0.6));
  vec3 displaced = n * (1.0 + turb * 0.24 * clamp(uExpand, 0.2, 1.5));

  vec4 wp = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FIREBALL_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uIntensity;
uniform float uTempK;

varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

${GLSL_NOISE}
${GLSL_BLACKBODY}

void main() {
  if (uIntensity < 0.005) discard;

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float NdotV = abs(dot(N, V));

  float turb = fbm4(vLocalDir * 5.2 - vec3(uTime * 1.4, uTime * 0.9, -uTime * 1.1)) * 0.5 + 0.5;
  float coreSoft = pow(NdotV, 1.15);
  float edgeHot = pow(1.0 - NdotV, 2.2) * 0.55;

  float temp = uTempK * (0.45 + 0.65 * coreSoft + 0.35 * turb);
  // Restrained HDR emission so plasma turbulence stays richly legible instead of blowing out to solid white!
  vec3 col = blackbodyColor(temp) * (coreSoft * 0.48 + edgeHot * 0.35) * uIntensity;

  float alpha = clamp((coreSoft * 0.72 + turb * 0.25) * uIntensity, 0.0, 0.92);
  gl_FragColor = vec4(col, alpha);
}
`;

// --- 2. Hypervelocity Equatorial Impact Shockwave Ring & Ejecta Curtain ---
const SHOCK_RING_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vLocalPos;
void main() {
  vUv = uv;
  vLocalPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SHOCK_RING_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uProgress; // 0 -> 1 expansion
uniform float uIntensity;

varying vec2 vUv;
varying vec3 vLocalPos;

${GLSL_NOISE}
${GLSL_BLACKBODY}

void main() {
  if (uIntensity < 0.004) discard;

  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r > 1.0 || r < 0.06) discard;

  float ang = atan(p.y, p.x);

  // Expanding shock front radius with fiery turbulent tendrils
  vec3 rayCoord = vec3(cos(ang) * 3.4, sin(ang) * 3.4, r * 4.0 - uTime * 1.2);
  float streaks = ridgedFbm5(rayCoord);
  float fine = fbm4(vec3(cos(ang) * 9.0, sin(ang) * 9.0, r * 6.5 - uTime * 2.2)) * 0.5 + 0.5;

  float frontPos = mix(0.14, 0.92, uProgress);
  float bandWidth = mix(0.08, 0.17, uProgress);
  float ring = exp(-pow((r - frontPos) / bandWidth, 2.0));

  // Crisp structured fiery ejecta tendrils behind the shockwave front (with dark cosmic contrast!)
  float trail = smoothstep(frontPos + 0.04, frontPos - 0.32, r) * smoothstep(0.10, 0.26, r) * 0.42;
  float filamentMask = pow(streaks, 1.65) * (0.45 + 0.55 * fine);
  float density = (ring * 1.15 + trail) * filamentMask;

  // Temperature peaks fierce orange-gold at leading shock crest, cooling deep magma crimson in trail
  float tempK = mix(1450.0, 5800.0, clamp(ring * 1.05 + streaks * 0.25, 0.0, 1.0)) * (1.0 - uProgress * 0.45);
  vec3 col = blackbodyColor(tempK) * density * 0.42 * uIntensity;

  // Fade cleanly at outer quad boundary
  float outerFade = smoothstep(1.0, 0.74, r);
  float alpha = clamp(density * outerFade * uIntensity * 0.62, 0.0, 0.85);
  gl_FragColor = vec4(col * outerFade, alpha);
}
`;

// --- 3. Phase 4 Volumetric Incandescent Debris Ring / Accretion Disk Glow ---
const ACCRETION_DISK_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ACCRETION_DISK_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uIntensity;
uniform float uCooling;
uniform float uObliquity;

varying vec2 vUv;
varying vec3 vWorldPos;

${GLSL_NOISE}
${GLSL_BLACKBODY}

void main() {
  if (uIntensity < 0.005) discard;

  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r > 1.0 || r < 0.14) discard;

  float ang = atan(p.y, p.x);

  // Keplerian differential orbital shear: inner ring orbits much faster than outer debris!
  float keplerOmega = 1.65 / pow(max(0.18, r), 1.35);
  float spiralPhase = ang - uTime * keplerOmega * 0.28 + log(max(0.15, r)) * (4.2 + uObliquity * 2.5);

  vec3 nCoord = vec3(cos(spiralPhase) * 2.6, sin(spiralPhase) * 2.6, r * 5.5);
  float spiralArms = fbm4(nCoord) * 0.5 + 0.5;
  float fineFilaments = ridgedFbm5(vec3(cos(spiralPhase * 2.0) * 3.5, sin(spiralPhase * 2.0) * 3.5, r * 9.0));

  // Concentric Cassini-like collisional density ringlets
  float ringlets = 0.65 + 0.35 * sin(r * 42.0 + spiralArms * 5.0);

  // Radial density profile: inner Roche clearance outside molten proto-planet, peaking around 2.2..4.5 R
  float innerCut = smoothstep(0.16, 0.27, r);
  float outerFade = smoothstep(1.0, 0.42, r);
  float radialProfile = innerCut * outerFade;

  float density = radialProfile * ringlets * (0.35 + 0.85 * spiralArms * fineFilaments);

  // Inner ring superheated by magma proto-planet radiation -> cooling amber/crimson toward outer rim
  float radialTemp = mix(3400.0, 950.0, smoothstep(0.18, 0.88, r));
  float tempK = mix(radialTemp, radialTemp * 0.68, uCooling) + fineFilaments * 550.0;
  vec3 col = blackbodyColor(tempK) * density * (0.58 + 0.42 * fineFilaments);

  // Subtle dusty backlit warm scatter
  col += vec3(0.42, 0.14, 0.04) * radialProfile * spiralArms * 0.28;

  // Soft grazing fade so edge-on view looks thin and majestic instead of clipped
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewGrace = 0.28 + 0.72 * abs(V.y);

  float alpha = clamp(density * uIntensity * 0.62 * viewGrace, 0.0, 0.85);
  gl_FragColor = vec4(col * uIntensity, alpha);
}
`;

/**
 * Orchestrates all cataclysmic impact & post-impact volumetric cinema effects:
 * - Blinding impact core fireball & plasma corona
 * - Expanding hypervelocity ejecta curtain / Mach-cone shockwave ring
 * - Secondary orthogonal shockwave flash plane
 * - Phase 4 Keplerian incandescent debris ring / accretion disk volumetric haze
 */
export class ImpactEffects {
  public readonly group = new THREE.Group();

  private readonly fireballMesh: THREE.Mesh;
  private readonly fireballMat: THREE.ShaderMaterial;

  private readonly shockRingA: THREE.Mesh;
  private readonly shockRingMatA: THREE.ShaderMaterial;

  private readonly shockRingB: THREE.Mesh;
  private readonly shockRingMatB: THREE.ShaderMaterial;

  private readonly accretionDisk: THREE.Mesh;
  private readonly accretionMat: THREE.ShaderMaterial;

  private readonly upAxis = new THREE.Vector3(0, 0, 1);
  private readonly tmpQuat = new THREE.Quaternion();

  constructor() {
    // 1. Volumetric Impact Core Fireball
    const fbGeo = new THREE.SphereGeometry(1.0, 48, 36);
    this.fireballMat = new THREE.ShaderMaterial({
      vertexShader: FIREBALL_VERT,
      fragmentShader: FIREBALL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uExpand: { value: 0 },
        uIntensity: { value: 0 },
        uTempK: { value: 9000 }
      }
    });
    this.fireballMesh = new THREE.Mesh(fbGeo, this.fireballMat);
    this.fireballMesh.renderOrder = 7;

    // 2. Primary Hypervelocity Ejecta Shockwave Ring (perpendicular to impact axis)
    const ringGeo = new THREE.PlaneGeometry(2, 2);
    this.shockRingMatA = new THREE.ShaderMaterial({
      vertexShader: SHOCK_RING_VERT,
      fragmentShader: SHOCK_RING_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uProgress: { value: 0 },
        uIntensity: { value: 0 }
      }
    });
    this.shockRingA = new THREE.Mesh(ringGeo, this.shockRingMatA);
    this.shockRingA.renderOrder = 6;

    // 3. Secondary Equatorial Orbital-Plane Shockwave Ring
    this.shockRingMatB = this.shockRingMatA.clone();
    this.shockRingB = new THREE.Mesh(ringGeo, this.shockRingMatB);
    this.shockRingB.rotation.x = Math.PI * 0.5;
    this.shockRingB.renderOrder = 6;

    // 4. Phase 4 Volumetric Incandescent Debris Ring / Accretion Disk (in XZ orbital plane)
    const diskGeo = new THREE.PlaneGeometry(20, 20);
    diskGeo.rotateX(-Math.PI * 0.5);
    this.accretionMat = new THREE.ShaderMaterial({
      vertexShader: ACCRETION_DISK_VERT,
      fragmentShader: ACCRETION_DISK_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uCooling: { value: 0 },
        uObliquity: { value: 0.3 }
      }
    });
    this.accretionDisk = new THREE.Mesh(diskGeo, this.accretionMat);
    this.accretionDisk.renderOrder = 4;

    this.group.add(this.fireballMesh, this.shockRingA, this.shockRingB, this.accretionDisk);
  }

  public update(snap: SimulationSnapshot, visualTime: number): void {
    const dtImp = snap.impactElapsed;

    // --- 1. Fireball Core (compact intense impact flash fading gracefully into exposed shockwave!) ---
    const showFireball = dtImp > -0.25 && dtImp < 10.0 && snap.impactFlash > 0.008;
    this.fireballMesh.visible = showFireball;
    if (showFireball) {
      const expand = THREE.MathUtils.clamp((dtImp + 0.25) * 0.28, 0.12, 1.35);
      const radius = 0.20 + Math.pow(expand, 0.65) * 0.92;
      this.fireballMesh.position.copy(snap.impactPointWorld);
      this.fireballMesh.scale.setScalar(radius);
      this.fireballMat.uniforms.uTime.value = visualTime;
      this.fireballMat.uniforms.uExpand.value = expand;
      const fbFade = Math.exp(-Math.max(0, dtImp - 0.6) * 0.45);
      this.fireballMat.uniforms.uIntensity.value = Math.min(1.05, snap.impactFlash * 0.85 * fbFade);
      this.fireballMat.uniforms.uTempK.value = THREE.MathUtils.lerp(8200, 2100, THREE.MathUtils.clamp(dtImp / 8.0, 0, 1));
    }

    // --- 2. Expanding Hypervelocity Shockwave Curtain & Orbital Shock Ring ---
    const showShock = dtImp > -0.05 && dtImp < 22.0;
    this.shockRingA.visible = showShock;
    this.shockRingB.visible = showShock;
    if (showShock) {
      const progA = THREE.MathUtils.clamp(dtImp / 17.5, 0, 1);
      const scaleA = 1.45 + Math.pow(progA, 0.72) * 9.8;
      const fadeIn = THREE.MathUtils.smoothstep(dtImp, -0.05, 0.8);
      const fadeOut = 1.0 - THREE.MathUtils.smoothstep(dtImp, 6.5, 20.0);
      const inten = fadeIn * fadeOut * 0.92;

      // Align primary ejecta curtain perpendicular to impact line of centers!
      this.shockRingA.position.copy(snap.impactPointWorld);
      this.tmpQuat.setFromUnitVectors(this.upAxis, snap.impactNormalA);
      this.shockRingA.quaternion.copy(this.tmpQuat);
      this.shockRingA.scale.setScalar(scaleA);
      this.shockRingMatA.uniforms.uTime.value = visualTime;
      this.shockRingMatA.uniforms.uProgress.value = progA;
      this.shockRingMatA.uniforms.uIntensity.value = inten;

      // Secondary shockwave sweeping along the orbital XZ plane (seeds the accretion ring!)
      const progB = THREE.MathUtils.clamp((dtImp - 0.35) / 20.0, 0, 1);
      const scaleB = 1.65 + Math.pow(progB, 0.76) * 11.2;
      this.shockRingB.position.copy(snap.impactPointWorld);
      this.shockRingB.scale.setScalar(scaleB);
      this.shockRingMatB.uniforms.uTime.value = visualTime * 1.12;
      this.shockRingMatB.uniforms.uProgress.value = progB;
      this.shockRingMatB.uniforms.uIntensity.value = inten * 0.58 * (0.45 + 0.55 * snap.obliquityFactor);
    }

    // --- 3. Phase 4 Volumetric Incandescent Accretion Disk ---
    const showDisk = snap.debrisDiskIntensity > 0.005;
    this.accretionDisk.visible = showDisk;
    if (showDisk) {
      // Gently tilt disk by obliquity/precession for grand 3D parallax
      const diskScale = THREE.MathUtils.lerp(0.65, 1.15 + snap.obliquityFactor * 0.35, snap.debrisDiskIntensity);
      this.accretionDisk.position.copy(snap.posA).multiplyScalar(0.5).addScaledVector(snap.posB, 0.5);
      this.accretionDisk.scale.set(diskScale, 1, diskScale);
      this.accretionDisk.rotation.set(0.06, visualTime * 0.03, -0.04);

      this.accretionMat.uniforms.uTime.value = visualTime;
      this.accretionMat.uniforms.uIntensity.value = snap.debrisDiskIntensity * 0.92;
      this.accretionMat.uniforms.uCooling.value = snap.coolingProgress;
      this.accretionMat.uniforms.uObliquity.value = snap.obliquityFactor;
    }
  }

  public dispose(): void {
    this.fireballMesh.geometry.dispose();
    this.fireballMat.dispose();
    this.shockRingA.geometry.dispose();
    this.shockRingMatA.dispose();
    this.shockRingMatB.dispose();
    this.accretionDisk.geometry.dispose();
    this.accretionMat.dispose();
  }
}
