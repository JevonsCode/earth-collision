import * as THREE from 'three';
import { GLSL_BLACKBODY, GLSL_NOISE } from '../shaders/glslCommon';
import { SimulationSnapshot } from '../types';

// --- 1. Multi-Layered Soft Volumetric Vaporized-Silicate Shock Dome ---
const SHOCK_DOME_VERT = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uExpand;
uniform float uLayer; // 0 = blue-white impact flash core, 1 = mid vaporized-silicate dome, 2 = outer soft plume halo

varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

${GLSL_NOISE}

void main() {
  vec3 n = normalize(position);
  vLocalDir = n;

  float freq = mix(3.4, 5.2, uLayer * 0.5);
  float amp  = (0.14 + uLayer * 0.08) * clamp(uExpand, 0.18, 1.45);
  float turb = fbm4(n * freq + vec3(uTime * 0.72, -uTime * 0.58, uTime * 0.48 + uLayer * 4.1));
  vec3 displaced = n * (1.0 + turb * amp);

  vec4 wp = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SHOCK_DOME_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uIntensity;
uniform float uTempK;
uniform float uLayer;

varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

${GLSL_NOISE}
${GLSL_BLACKBODY}

void main() {
  if (uIntensity < 0.004) discard;

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float NdotV = abs(dot(N, V));

  // Smooth volumetric depth falloff -> ZERO hard polygonal silhouette seams!
  float softDepth = pow(NdotV, 1.35 + uLayer * 0.45);
  float limbFade = smoothstep(0.02, 0.42, NdotV);

  vec3 nCoord = vLocalDir * (4.8 + uLayer * 2.4) - vec3(uTime * 0.95, uTime * 0.65, -uTime * 0.78);
  float billow = fbm4(nCoord) * 0.5 + 0.5;
  float ridges = ridgedFbm5(nCoord * 1.45 + vec3(billow * 0.8));

  float temp = uTempK * (0.42 + 0.58 * softDepth + 0.36 * ridges);
  vec3 bb = blackbodyColor(temp);

  vec3 col;
  float alpha;
  if (uLayer < 0.5) {
    // Inner blue-white -> yellow-white hypervelocity plasma flash core
    col = bb * (softDepth * 0.52 + ridges * 0.22) * uIntensity;
    alpha = clamp(softDepth * limbFade * (0.65 + 0.35 * billow) * uIntensity, 0.0, 0.88);
  } else if (uLayer < 1.5) {
    // Mid billowing vaporized-silicate shock dome (incandescent turbulent plumes)
    float plumeMask = smoothstep(0.22, 0.86, billow * 0.65 + ridges * 0.45);
    col = bb * (0.28 + 0.52 * plumeMask) * softDepth * uIntensity;
    alpha = clamp(plumeMask * limbFade * softDepth * uIntensity * 0.56, 0.0, 0.72);
  } else {
    // Outer translucent silicate vapor shock halo
    float mist = smoothstep(0.26, 0.88, billow);
    col = mix(vec3(1.15, 0.38, 0.08), bb * 0.35, ridges) * mist * softDepth * uIntensity * 0.55;
    alpha = clamp(mist * limbFade * softDepth * uIntensity * 0.34, 0.0, 0.48);
  }

  gl_FragColor = vec4(col, alpha);
}
`;

// --- 2. True 3D Curved Hypervelocity Ejecta Curtain (Flared Volumetric Funnel — ZERO Flat Cards!) ---
const EJECTA_CURTAIN_VERT = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uProgress;   // 0 -> 1 expansion
uniform float uObliquity;  // skews curtain realistically along shear direction

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vRadial;     // 0 at contact throat -> 1 at outer leading ejecta edge

${GLSL_NOISE}

void main() {
  vUv = uv;
  // CylinderGeometry: position.y in [-0.5, +0.5], angle around Y axis!
  // Map vUv.y in [0, 1] -> radial expansion r in [0.18, 1.0], creating a genuine 3D curved bell/hyperboloid!
  float u = uv.y; // 0 = inner collar near contact, 1 = outer expanding hypervelocity curtain rim
  vRadial = u;

  float ang = atan(position.z, position.x);
  // Radial flare from inner contact pinch out to colossal ejecta skirt
  float rBase = mix(0.22, 1.0, pow(u, 0.88));
  // 3D curved bowl sweep back along impact axis (+Y in local frame = impactNormalA)
  // Symmetric double-skirt thickness via subtle axial bow + oblique shear asymmetry!
  float bow = (sin(u * 3.14159265) * 0.18 + pow(u, 1.6) * 0.24 * cos(ang)) * (0.35 + 0.65 * uObliquity);
  // Turbulent Rayleigh-Taylor billowing fingers along expanding shock rim
  float rtWave = fbm4(vec3(cos(ang) * 3.2, sin(ang) * 3.2, u * 4.5 - uTime * 0.9)) * 0.14 * u;

  float rFinal = rBase * (1.0 + rtWave);
  vec3 localPos = vec3(
    cos(ang) * rFinal,
    bow + rtWave * 0.32,
    sin(ang) * rFinal
  );

  // Smooth outward normal of curved 3D ejecta bowl
  vec3 localNorm = normalize(vec3(cos(ang) * 0.35, 0.92, sin(ang) * 0.35));

  vec4 wp = modelMatrix * vec4(localPos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * localNorm);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const EJECTA_CURTAIN_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uProgress;
uniform float uIntensity;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vRadial;

${GLSL_NOISE}
${GLSL_BLACKBODY}

void main() {
  if (uIntensity < 0.004) discard;

  float ang = vUv.x * 6.2831853;
  float r = vRadial;

  // Radial hypervelocity shock streaks & filamentary ejecta tendrils
  vec3 rayCoord = vec3(cos(ang) * 3.6, sin(ang) * 3.6, r * 4.4 - uTime * 1.15);
  float streaks = ridgedFbm5(rayCoord);
  float billow  = fbm4(vec3(cos(ang) * 8.5, sin(ang) * 8.5, r * 6.2 - uTime * 1.9)) * 0.5 + 0.5;

  float frontPos = mix(0.24, 0.90, uProgress);
  float bandWidth = mix(0.10, 0.20, uProgress);
  float leadingWave = exp(-pow((r - frontPos) / bandWidth, 2.0));
  float trailingSheet = smoothstep(frontPos + 0.06, frontPos - 0.38, r) * smoothstep(0.04, 0.24, r) * 0.44;

  float filamentMask = pow(streaks, 1.55) * (0.42 + 0.58 * billow);
  float density = (leadingWave * 1.2 + trailingSheet) * filamentMask;

  // True blackbody cooling across ejecta curtain:
  // Leading shock crest blazes yellow-white -> orange magma -> deep crimson trailing sheet
  float tempK = mix(1350.0, 5600.0, clamp(leadingWave * 1.05 + streaks * 0.24, 0.0, 1.0)) * (1.0 - uProgress * 0.42);
  vec3 col = blackbodyColor(tempK) * density * 0.42 * uIntensity;

  // Smooth inner & outer radial fade + grazing view-angle fade so ZERO hard edges ever appear!
  float innerFade = smoothstep(0.0, 0.16, r);
  float outerFade = smoothstep(1.0, 0.70, r);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewSoft = 0.30 + 0.70 * abs(dot(normalize(vWorldNormal), V));

  float alpha = clamp(density * innerFade * outerFade * viewSoft * uIntensity * 0.58, 0.0, 0.80);
  if (alpha < 0.003) discard;

  gl_FragColor = vec4(col * innerFade * outerFade, alpha);
}
`;

// --- 3. Phase IV Toroidal Synestia Outer Mantle Vapor Halo ---
const SYNESTIA_HALO_VERT = /* glsl */ `
precision highp float;
uniform float uTime;
varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec3 n = normalize(position);
  vLocalDir = n;

  // Fast-spinning oblate synestia torus-like equatorial bulge!
  float eq = 1.0 - n.y * n.y;
  vec3 synPos = vec3(n.x * (1.28 + 0.36 * eq), n.y * 0.82, n.z * (1.28 + 0.36 * eq));

  vec4 wp = modelMatrix * vec4(synPos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normalize(vec3(n.x * 0.75, n.y * 1.35, n.z * 0.75)));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SYNESTIA_HALO_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uIntensity;
uniform float uCooling;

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

  // Concentrate vaporized silicate mantle haze around the fast-spinning equatorial synestia belt!
  float eqBelt = exp(-pow(vLocalDir.y / 0.48, 2.0));
  float limb = pow(1.0 - NdotV, 1.85) * smoothstep(0.02, 0.35, NdotV);

  float swirl = fbm4(vec3(vLocalDir.x * 3.8 + uTime * 0.14, vLocalDir.y * 5.2, vLocalDir.z * 3.8 - uTime * 0.12)) * 0.5 + 0.5;
  float tempK = mix(2950.0, 1650.0, uCooling) * (0.75 + 0.35 * swirl);

  vec3 col = blackbodyColor(tempK) * eqBelt * limb * (0.35 + 0.65 * swirl) * 0.34 * uIntensity;
  float alpha = clamp(eqBelt * limb * swirl * uIntensity * 0.42, 0.0, 0.58);
  gl_FragColor = vec4(col, alpha);
}
`;

// --- 4. Phase IV Multi-Layer Volumetric Keplerian Silicate Dust Veil & Spiral Ringlets ---
const ACCRETION_DISK_VERT = /* glsl */ `
precision highp float;
uniform float uLayerOffset; // -1, 0, +1 for volumetric vertical thickness
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vec2 p = (uv - 0.5) * 2.0;
  float r = length(p);
  // Disk flares gently in vertical scale height with radius (real astrophysical flared accretion disk!)
  vec3 pos = position;
  pos.y += uLayerOffset * (0.04 + 0.24 * smoothstep(0.16, 0.92, r));
  vec4 wp = modelMatrix * vec4(pos, 1.0);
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
uniform float uIsVeil; // 0 = primary dense ringlet plane, 1 = upper/lower diffuse glowing silicate dust veil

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

  // Keplerian differential orbital shear: omega(r) ~ r^(-3/2)
  float keplerOmega = 1.68 / pow(max(0.18, r), 1.5);
  float spiralPhase = ang - uTime * keplerOmega * 0.24 + log(max(0.15, r)) * (4.4 + uObliquity * 2.6);

  vec3 nCoord = vec3(cos(spiralPhase) * 2.6, sin(spiralPhase) * 2.6, r * 5.8);
  float spiralArms = fbm4(nCoord) * 0.5 + 0.5;
  float fineFilaments = ridgedFbm5(vec3(cos(spiralPhase * 2.0) * 3.6, sin(spiralPhase * 2.0) * 3.6, r * 9.5));

  // Multi-scale concentric proto-lunar collisional ringlets & resonant gaps!
  float ringlets = 0.58 + 0.42 * sin(r * 46.0 + spiralArms * 4.5);
  float protoGap = 1.0 - 0.35 * exp(-pow((r - 0.48) / 0.032, 2.0)) - 0.28 * exp(-pow((r - 0.70) / 0.04, 2.0));

  // Radial density: smooth Roche inner transition outside synestia halo -> broad trailing outer dust veil
  float innerCut = smoothstep(0.16, 0.28, r);
  float outerFade = smoothstep(1.0, 0.40, r);
  float radialProfile = innerCut * outerFade;

  float density = radialProfile * mix(ringlets * protoGap, 0.85, uIsVeil)
                * (0.32 + 0.88 * spiralArms * mix(fineFilaments, 0.72, uIsVeil));

  // Temperature gradient: inner synestia-irradiated silicate vapor (~3400K) -> golden-orange -> cooling crimson outer dust!
  float radialTemp = mix(3450.0, 920.0, smoothstep(0.18, 0.88, r));
  float tempK = mix(radialTemp, radialTemp * 0.66, uCooling) + fineFilaments * 520.0;
  vec3 col = blackbodyColor(tempK) * density * mix(0.56 + 0.44 * fineFilaments, 0.36, uIsVeil);

  // Subtle backlit silicate dust veil scatter
  col += vec3(0.46, 0.16, 0.05) * radialProfile * spiralArms * mix(0.28, 0.38, uIsVeil);

  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewGrace = mix(0.30 + 0.70 * abs(V.y), 0.45 + 0.55 * abs(V.y), uIsVeil);

  float layerGain = uIsVeil > 0.5 ? 0.34 : 0.60;
  float alpha = clamp(density * uIntensity * layerGain * viewGrace, 0.0, 0.82);
  gl_FragColor = vec4(col * uIntensity, alpha);
}
`;

/**
 * Orchestrates all Phase III & IV volumetric hypervelocity impact & synestia effects:
 * - 3-layer soft volumetric vaporized-silicate shock dome (zero polygonal seams!)
 * - True 3D curved hypervelocity ejecta curtain funnel (replaces flat intersecting cards!)
 * - Antipodal magma breakout plumes on both planets
 * - Phase IV oblate synestia mantle halo + 3-layer volumetric Keplerian silicate dust veil & ringlets
 */
export class ImpactEffects {
  public readonly group = new THREE.Group();

  private readonly shockDomes: THREE.Mesh[] = [];
  private readonly shockDomeMats: THREE.ShaderMaterial[] = [];

  private readonly ejectaCurtain: THREE.Mesh;
  private readonly ejectaCurtainMat: THREE.ShaderMaterial;

  private readonly antiPlumeA: THREE.Mesh;
  private readonly antiPlumeB: THREE.Mesh;
  private readonly antiPlumeMatA: THREE.ShaderMaterial;
  private readonly antiPlumeMatB: THREE.ShaderMaterial;

  private readonly synestiaHalo: THREE.Mesh;
  private readonly synestiaHaloMat: THREE.ShaderMaterial;

  private readonly diskLayers: THREE.Mesh[] = [];
  private readonly diskMats: THREE.ShaderMaterial[] = [];

  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpPos = new THREE.Vector3();

  constructor() {
    // 1. Three Nested Soft Volumetric Vaporized-Silicate Shock Dome Shells
    const domeGeo = new THREE.SphereGeometry(1.0, 56, 40);
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: SHOCK_DOME_VERT,
        fragmentShader: SHOCK_DOME_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uExpand: { value: 0 },
          uIntensity: { value: 0 },
          uTempK: { value: 6500 },
          uLayer: { value: i }
        }
      });
      const mesh = new THREE.Mesh(domeGeo, mat);
      mesh.renderOrder = 7 + i;
      this.shockDomes.push(mesh);
      this.shockDomeMats.push(mat);
      this.group.add(mesh);
    }

    // 2. True 3D Curved Hypervelocity Ejecta Curtain (open flared hyperboloid shell!)
    const curtainGeo = new THREE.CylinderGeometry(1, 1, 1, 72, 32, true);
    this.ejectaCurtainMat = new THREE.ShaderMaterial({
      vertexShader: EJECTA_CURTAIN_VERT,
      fragmentShader: EJECTA_CURTAIN_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uProgress: { value: 0 },
        uIntensity: { value: 0 },
        uObliquity: { value: 0.35 }
      }
    });
    this.ejectaCurtain = new THREE.Mesh(curtainGeo, this.ejectaCurtainMat);
    this.ejectaCurtain.renderOrder = 6;
    this.group.add(this.ejectaCurtain);

    // 3. Antipodal Magma Breakout Volumetric Plumes (reusing soft shock dome shader!)
    this.antiPlumeMatA = new THREE.ShaderMaterial({
      vertexShader: SHOCK_DOME_VERT,
      fragmentShader: SHOCK_DOME_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uExpand: { value: 0.6 },
        uIntensity: { value: 0 },
        uTempK: { value: 3600 },
        uLayer: { value: 1.0 }
      }
    });
    this.antiPlumeMatB = this.antiPlumeMatA.clone();
    this.antiPlumeA = new THREE.Mesh(domeGeo, this.antiPlumeMatA);
    this.antiPlumeB = new THREE.Mesh(domeGeo, this.antiPlumeMatB);
    this.antiPlumeA.renderOrder = 6;
    this.antiPlumeB.renderOrder = 6;
    this.group.add(this.antiPlumeA, this.antiPlumeB);

    // 4. Phase IV Oblate Synestia Vaporized-Mantle Halo
    const synGeo = new THREE.SphereGeometry(1.0, 48, 32);
    this.synestiaHaloMat = new THREE.ShaderMaterial({
      vertexShader: SYNESTIA_HALO_VERT,
      fragmentShader: SYNESTIA_HALO_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uCooling: { value: 0 }
      }
    });
    this.synestiaHalo = new THREE.Mesh(synGeo, this.synestiaHaloMat);
    this.synestiaHalo.renderOrder = 5;
    this.group.add(this.synestiaHalo);

    // 5. Phase IV 3-Layer Volumetric Keplerian Silicate Dust Veil & Spiral Ringlets
    const diskGeo = new THREE.PlaneGeometry(21, 21, 32, 32);
    diskGeo.rotateX(-Math.PI * 0.5);
    const layerConfigs = [
      { offset: 0.0, isVeil: 0.0 },
      { offset: 1.0, isVeil: 1.0 },
      { offset: -1.0, isVeil: 1.0 }
    ];
    for (let i = 0; i < layerConfigs.length; i++) {
      const cfg = layerConfigs[i];
      const mat = new THREE.ShaderMaterial({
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
          uObliquity: { value: 0.35 },
          uLayerOffset: { value: cfg.offset },
          uIsVeil: { value: cfg.isVeil }
        }
      });
      const mesh = new THREE.Mesh(diskGeo, mat);
      mesh.renderOrder = 4;
      this.diskLayers.push(mesh);
      this.diskMats.push(mat);
      this.group.add(mesh);
    }
  }

  public update(snap: SimulationSnapshot, visualTime: number): void {
    const dtImp = snap.impactElapsed;

    // --- 1. Multi-Layered Volumetric Vaporized-Silicate Shock Dome ---
    const showDome = dtImp > -0.22 && dtImp < 16.0;
    for (let i = 0; i < 3; i++) {
      const mesh = this.shockDomes[i];
      const mat = this.shockDomeMats[i];
      mesh.visible = showDome;
      if (!showDome) continue;

      const prog = THREE.MathUtils.clamp((dtImp + 0.22) / (i === 0 ? 7.5 : i === 1 ? 12.5 : 15.5), 0, 1);
      const radius =
        i === 0
          ? 0.22 + Math.pow(prog, 0.55) * 1.15
          : i === 1
          ? 0.35 + Math.pow(prog, 0.65) * 2.65
          : 0.55 + Math.pow(prog, 0.72) * 4.25;

      const fadeIn = THREE.MathUtils.smoothstep(dtImp, -0.22, 0.35 + i * 0.3);
      const decayRate = i === 0 ? 0.52 : i === 1 ? 0.24 : 0.18;
      const fadeOut = Math.exp(-Math.max(0, dtImp - (0.5 + i * 0.4)) * decayRate);
      const inten =
        i === 0
          ? Math.min(1.05, snap.impactFlash * 0.88 * fadeOut)
          : fadeIn * fadeOut * (i === 1 ? 0.78 : 0.52);

      mesh.position.copy(snap.impactPointWorld);
      mesh.scale.setScalar(radius);
      mat.uniforms.uTime.value = visualTime;
      mat.uniforms.uExpand.value = prog * 1.3;
      mat.uniforms.uIntensity.value = inten;
      mat.uniforms.uTempK.value =
        i === 0
          ? THREE.MathUtils.lerp(8800, 2600, prog)
          : i === 1
          ? THREE.MathUtils.lerp(5600, 1750, prog)
          : THREE.MathUtils.lerp(3600, 1250, prog);
    }

    // --- 2. True 3D Curved Hypervelocity Ejecta Curtain ---
    const showCurtain = dtImp > -0.05 && dtImp < 21.0;
    this.ejectaCurtain.visible = showCurtain;
    if (showCurtain) {
      const prog = THREE.MathUtils.clamp(dtImp / 18.0, 0, 1);
      const scale = 1.55 + Math.pow(prog, 0.72) * 9.6;
      const fadeIn = THREE.MathUtils.smoothstep(dtImp, -0.05, 0.75);
      const fadeOut = 1.0 - THREE.MathUtils.smoothstep(dtImp, 6.8, 20.0);

      // Align 3D ejecta bowl axis (+Y) with impactNormalA so curtain flares radially around the contact seam!
      this.ejectaCurtain.position.copy(snap.impactPointWorld);
      this.tmpQuat.setFromUnitVectors(this.upAxis, snap.impactNormalA);
      this.ejectaCurtain.quaternion.copy(this.tmpQuat);
      this.ejectaCurtain.scale.setScalar(scale);

      this.ejectaCurtainMat.uniforms.uTime.value = visualTime;
      this.ejectaCurtainMat.uniforms.uProgress.value = prog;
      this.ejectaCurtainMat.uniforms.uIntensity.value = fadeIn * fadeOut * 0.92;
      this.ejectaCurtainMat.uniforms.uObliquity.value = snap.obliquityFactor;
    }

    // --- 3. Antipodal Magma Breakout Volumetric Plumes ---
    const showAnti = snap.antipodalBreakout > 0.01 && snap.coalescence < 0.85;
    this.antiPlumeA.visible = showAnti;
    this.antiPlumeB.visible = showAnti && snap.visibilityB > 0.08;
    if (showAnti) {
      const antiScale = 0.22 + snap.antipodalBreakout * 0.52;
      this.antiPlumeA.position
        .copy(snap.posA)
        .addScaledVector(snap.impactNormalA, -snap.radiusScaleA * 0.98);
      this.antiPlumeA.scale.setScalar(antiScale);
      this.antiPlumeMatA.uniforms.uTime.value = visualTime;
      this.antiPlumeMatA.uniforms.uIntensity.value = snap.antipodalBreakout * 0.46 * (1.0 - snap.coalescence * 0.7);
      this.antiPlumeMatA.uniforms.uTempK.value = THREE.MathUtils.lerp(3400, 1750, snap.coalescence);

      if (this.antiPlumeB.visible) {
        this.antiPlumeB.position
          .copy(snap.posB)
          .addScaledVector(snap.impactNormalB, -snap.radiusScaleB * 0.98);
        this.antiPlumeB.scale.setScalar(antiScale * snap.radiusScaleB);
        this.antiPlumeMatB.uniforms.uTime.value = visualTime + 1.9;
        this.antiPlumeMatB.uniforms.uIntensity.value = snap.antipodalBreakout * 0.44 * snap.visibilityB;
        this.antiPlumeMatB.uniforms.uTempK.value = THREE.MathUtils.lerp(3300, 1700, snap.coalescence);
      }
    }

    // --- 4. Phase IV Oblate Synestia Mantle Vapor Halo ---
    const showSyn = snap.coalescence > 0.05;
    this.synestiaHalo.visible = showSyn;
    if (showSyn) {
      this.tmpPos.copy(snap.posA).lerp(snap.posB, 0.5 * (1.0 - snap.coalescence));
      this.synestiaHalo.position.copy(this.tmpPos);
      this.synestiaHalo.scale.setScalar(snap.radiusScaleA * 1.12);
      this.synestiaHalo.rotation.set(0.05, visualTime * 0.14, -0.04);
      this.synestiaHaloMat.uniforms.uTime.value = visualTime;
      this.synestiaHaloMat.uniforms.uIntensity.value =
        snap.coalescence * (0.85 - snap.coolingProgress * 0.42);
      this.synestiaHaloMat.uniforms.uCooling.value = snap.coolingProgress;
    }

    // --- 5. Phase IV 3-Layer Volumetric Keplerian Accretion Disk & Silicate Dust Veil ---
    const showDisk = snap.debrisDiskIntensity > 0.005;
    for (let i = 0; i < this.diskLayers.length; i++) {
      const disk = this.diskLayers[i];
      const mat = this.diskMats[i];
      disk.visible = showDisk;
      if (!showDisk) continue;

      const diskScale = THREE.MathUtils.lerp(
        0.66,
        1.16 + snap.obliquityFactor * 0.36,
        snap.debrisDiskIntensity
      );
      disk.position.copy(snap.posA).multiplyScalar(0.5).addScaledVector(snap.posB, 0.5);
      disk.scale.set(diskScale, 1, diskScale);
      disk.rotation.set(0.055, visualTime * 0.025 + i * 0.25, -0.038);

      mat.uniforms.uTime.value = visualTime;
      mat.uniforms.uIntensity.value = snap.debrisDiskIntensity * 0.90;
      mat.uniforms.uCooling.value = snap.coolingProgress;
      mat.uniforms.uObliquity.value = snap.obliquityFactor;
    }
  }

  public dispose(): void {
    this.shockDomes[0].geometry.dispose();
    for (const m of this.shockDomeMats) m.dispose();
    this.ejectaCurtain.geometry.dispose();
    this.ejectaCurtainMat.dispose();
    this.antiPlumeMatA.dispose();
    this.antiPlumeMatB.dispose();
    this.synestiaHalo.geometry.dispose();
    this.synestiaHaloMat.dispose();
    this.diskLayers[0].geometry.dispose();
    for (const m of this.diskMats) m.dispose();
  }
}
