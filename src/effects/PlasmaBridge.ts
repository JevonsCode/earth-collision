import * as THREE from 'three';
import { GLSL_BLACKBODY, GLSL_NOISE } from '../shaders/glslCommon';
import { SimulationSnapshot } from '../types';

/**
 * S-curved Coriolis-deflected L1 Roche-lobe overflow vertex shader.
 * Local space convention of group:
 *   +X = axis from Planet A -> Planet B (dirAToB)
 *   +Z = orbitalTangentDir (Planet A's forward orbital momentum direction)
 *   +Y = collisionPlaneNormal (orbital angular momentum axis)
 */
const STREAM_VERT = /* glsl */ `
precision highp float;

uniform float uBridgeLength;
uniform float uTime;
uniform float uShellRadius;
uniform float uPinchMin;
uniform float uCoriolisAmp;
uniform float uTwist;
uniform float uIntensity;
uniform float uLayerIndex; // 0 = Rayleigh atmo veil, 1 = mid ionized stream, 2 = inner L1 shock core

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAxial; // -1 at Planet A -> 0 at L1 throat -> +1 at Planet B
varying float vTheta;

// Analytic S-curve Coriolis spine in local XZ plane (with gentle 3D vertical precession)
vec3 evalSpine(float t) {
  float x = t * 0.5 * uBridgeLength;
  // Coriolis deflection: material leaving A (t < 0) bows +Z (A's orbital motion),
  // crosses L1 saddle at t = 0, and material leaving B (t > 0) bows -Z (B's orbital motion)!
  float sCurve = -sin(t * 3.14159265) * (1.0 - 0.14 * t * t);
  float z = sCurve * uCoriolisAmp * uBridgeLength;
  float y = sin(t * 3.14159265) * 0.045 * uCoriolisAmp * uBridgeLength * (uLayerIndex - 1.0);
  return vec3(x, y, z);
}

void main() {
  vUv = uv;
  // CylinderGeometry axis is local Y in [-0.5, +0.5] -> map to axial t in [-1, +1]
  float t = position.y * 2.0;
  vAxial = t;

  vec3 spine = evalSpine(t);
  vec3 spineNext = evalSpine(t + 0.02);
  vec3 tangent = normalize(spineNext - spine);
  vec3 upRef = vec3(0.0, 1.0, 0.0);
  vec3 sideN = normalize(cross(upRef, tangent));
  vec3 binorm = normalize(cross(tangent, sideN));

  // Physically inspired Roche hourglass profile:
  // Wide atmospheric/tidal funnel hugging each planet's facing limb, pinching smoothly into L1 throat!
  float absT = abs(t);
  float pinch = uPinchMin + (1.0 - uPinchMin) * pow(absT, 1.55);
  // Subtle Kelvin-Helmholtz expansion flare right at L1 shear zone
  float l1ShearFlare = exp(-t * t * 6.5) * 0.12 * (1.0 - uLayerIndex * 0.3);
  float r = uShellRadius * (pinch + l1ShearFlare);

  // Helical spiral tidal shear twist around the curved spine
  float baseAng = atan(position.z, position.x);
  float ang = baseAng + t * uTwist - uTime * (0.85 + uLayerIndex * 0.45);
  vTheta = baseAng;

  // Organic multi-harmonic wave turbulence along the stream
  float wave = 1.0
    + 0.12 * sin(ang * 3.0 + t * 5.2 - uTime * 2.4) * (1.0 - absT * 0.45)
    + 0.07 * cos(ang * 5.0 - t * 8.0 + uTime * 3.1) * (1.0 - absT * 0.35);

  vec3 radialDir = sideN * cos(ang) + binorm * sin(ang);
  vec3 localPos = spine + radialDir * (r * wave);

  // Outward normal tilted gently with hourglass flare slope
  vec3 localNorm = normalize(radialDir - tangent * (t * 0.34));

  vec4 wp = modelMatrix * vec4(localPos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * localNorm);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STREAM_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform float uTime;
uniform float uIntensity;
uniform float uRocheFactor;
uniform float uLayerIndex; // 0 = Rayleigh atmo veil, 1 = mid ionized stream, 2 = inner L1 shock core

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAxial;
varying float vTheta;

${GLSL_NOISE}
${GLSL_BLACKBODY}

void main() {
  if (uIntensity < 0.004) discard;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDir);

  float NdotV = abs(dot(N, V));
  // Soft limb & volume fade so cylindrical geometry seams are 100% invisible from every viewing angle!
  float softEdge = pow(NdotV, 0.72);
  float rimGlow  = pow(1.0 - NdotV, 1.65) * smoothstep(0.0, 0.22, NdotV);

  // Smooth bidirectional atmospheric inflow accelerating from BOTH Earths toward L1 throat (ZERO sign-flip seam!)
  float absAx = abs(vAxial);
  float inFlow = absAx * 2.9 + uTime * (0.75 + uLayerIndex * 0.35);

  float theta = vUv.x * 6.2831853;
  // Gentle smooth spiral coordinate -> completely eliminates high-frequency moire hatching!
  vec3 pNoise = vec3(cos(theta) * 1.15, inFlow, sin(theta) * 1.15);

  float fBase = fbm4(pNoise * 1.15 + vec3(0.0, uTime * 0.18, uLayerIndex * 3.7)) * 0.5 + 0.5;
  float fSwirl = fbm4(pNoise * 2.25 + vec3(fBase * 1.2, uTime * 0.22, -fBase * 0.8)) * 0.5 + 0.5;
  float fFil = smoothstep(0.28, 0.86, 1.0 - abs(snoise(pNoise * 2.1 + vec3(fBase * 1.35))));

  // Smooth fade cleanly inside both planetary hemispheres so ends blend invisibly into Earth atmospheres
  float endFade = smoothstep(1.0, 0.48, absAx);
  // Superheated L1 stagnation & oblique Kelvin-Helmholtz shock throat
  float throatShock = exp(-vAxial * vAxial * 5.2);

  // Directional Rayleigh solar illumination on stripped atmospheric gas!
  float sunScatter = smoothstep(-0.35, 0.65, dot(N, L));
  float forwardMie = pow(max(0.0, dot(-V, L)), 3.0) * 0.42;

  vec3 col;
  float alpha;

  if (uLayerIndex < 0.5) {
    // LAYER 0: Silky Rayleigh-Scattered Atmospheric Roche-Lobe Overflow Veil (zero moire!)
    float wisp = smoothstep(0.18, 0.84, fBase * 0.62 + fSwirl * 0.38);
    vec3 rayleighAzure = vec3(0.14, 0.52, 1.38);
    vec3 rayleighCyan  = vec3(0.32, 0.82, 1.62);
    vec3 twilightGold  = vec3(1.12, 0.52, 0.22);
    vec3 nightIon      = vec3(0.07, 0.24, 0.64);

    vec3 sunlitGas = mix(rayleighAzure, rayleighCyan, fSwirl);
    float twilight = exp(-pow(dot(N, L) / 0.34, 2.0));
    sunlitGas = mix(sunlitGas, twilightGold, twilight * 0.30);

    col = mix(nightIon, sunlitGas * (1.0 + forwardMie), 0.35 + 0.65 * sunScatter);
    col += vec3(0.38, 0.68, 1.48) * throatShock * uRocheFactor * 0.38;

    float density = wisp * (0.44 * softEdge + 0.58 * rimGlow);
    alpha = density * endFade * uIntensity * 0.46;
  } else if (uLayerIndex < 1.5) {
    // LAYER 1: Mid Ionized Atmospheric & Vapor Accretion Filaments (swirling cyan/violet shear!)
    float filaments = smoothstep(0.24, 0.86, fSwirl * 0.58 + fFil * 0.48);
    vec3 ionCyan   = vec3(0.14, 0.72, 1.95);
    vec3 ionBlue   = vec3(0.36, 0.94, 2.35);
    vec3 violetArc = vec3(0.88, 0.42, 2.05);

    col = mix(ionCyan, ionBlue, filaments);
    col = mix(col, violetArc, throatShock * (0.42 + 0.45 * fSwirl) * uRocheFactor);
    col += vec3(0.55, 0.64, 0.82) * sunScatter * fBase * 0.28;

    float density = pow(filaments, 1.35) * (0.46 * softEdge + 0.54 * rimGlow);
    alpha = density * endFade * uIntensity * 0.50;
  } else {
    // LAYER 2: Inner L1 Shock-Heated Gas & Incandescent Crust-Vapor Core (rich structured glow, never whiteout!)
    float filaments = smoothstep(0.30, 0.90, fFil * 0.65 + fSwirl * 0.45);
    float hotMask = pow(filaments, 1.85) * (0.28 + 0.92 * throatShock);
    float tempK = mix(2000.0, 5200.0, clamp(hotMask * 0.78 + throatShock * uRocheFactor * 0.42, 0.0, 1.0));
    col = blackbodyColor(tempK) * (0.22 + 0.34 * hotMask);
    col += vec3(0.28, 0.76, 2.15) * rimGlow * 0.52;
    alpha = (hotMask * 0.54 + throatShock * 0.16) * softEdge * endFade * uIntensity * smoothstep(0.15, 0.82, uRocheFactor);
  }

  gl_FragColor = vec4(col * uIntensity, clamp(alpha, 0.0, 0.80));
}
`;

/**
 * Magnetosphere Reconnection Auroral Curtain Filaments arching between both Earths'
 * colliding magnetospheres (field-line arches above & below the orbital plane).
 */
const AURORA_ARC_VERT = /* glsl */ `
precision highp float;

uniform float uSpan;
uniform float uTime;
uniform float uArchHeight;
uniform float uCoriolisAmp;
uniform float uPolarity; // +1 upper northern reconnection arch, -1 lower southern arch

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAxial;

void main() {
  vUv = uv;
  // PlaneGeometry: position.x in [-0.5, +0.5] -> axial t in [-1, +1]
  //                position.y in [-0.5, +0.5] -> curtain ribbon height strip
  float t = position.x * 2.0;
  float h = position.y;
  vAxial = t;

  // Arched magnetic flux tube connecting A's high-latitude magnetosphere to B's across L1
  float archProfile = cos(t * 1.5707963); // 1.0 at center, 0.0 at ends
  float sCurveZ = -sin(t * 3.14159265) * uCoriolisAmp * uSpan * 0.55;

  // Organic Alfven-wave undulation rippling along magnetic field lines
  float alfvenWave = sin(t * 5.5 - uTime * 2.1 + uPolarity * 1.7) * 0.14 * archProfile;
  float curtainWidth = (0.34 + 0.42 * archProfile) * uSpan * 0.28;

  vec3 pos = vec3(
    t * 0.5 * uSpan,
    uPolarity * (0.38 + archProfile * uArchHeight) + h * curtainWidth,
    sCurveZ + alfvenWave + h * 0.22 * sin(t * 3.5 + uTime * 1.2)
  );

  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * vec3(0.0, 0.18, 1.0));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const AURORA_ARC_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uAuroraIntensity;
uniform float uPolarity;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAxial;

${GLSL_NOISE}

void main() {
  if (uAuroraIntensity < 0.005) discard;

  // Smooth vertical & axial curtain envelope so edges are totally seamless
  float endFade = smoothstep(1.0, 0.35, abs(vAxial));
  float stripFade = sin(vUv.y * 3.14159265);
  stripFade = pow(max(0.0, stripFade), 1.35);

  // Shimmering vertical auroral striations streaming along magnetic field lines
  vec3 nCoord = vec3(vUv.x * 8.5 - uTime * 0.38, vUv.y * 2.4, uTime * 0.55 + uPolarity * 4.2);
  float curtain = fbm4(nCoord) * 0.5 + 0.5;
  float striations = ridgedFbm5(vec3(vUv.x * 22.0 + curtain * 1.6, vUv.y * 1.6, uTime * 0.95));
  float shimmer = smoothstep(0.28, 0.88, striations) * smoothstep(0.25, 0.80, curtain);

  // Authentic geomagnetic reconnection emission lines:
  //   557.7nm oxygen emerald-green + ionized cyan + 630nm/N2+ magenta-violet upper fringe
  vec3 greenO2  = vec3(0.08, 1.65, 0.72);
  vec3 cyanIon  = vec3(0.18, 0.98, 2.05);
  vec3 violetN2 = vec3(0.95, 0.28, 1.75);

  vec3 col = mix(greenO2, cyanIon, smoothstep(0.20, 0.65, vUv.y));
  col = mix(col, violetN2, smoothstep(0.55, 0.95, vUv.y) * 0.85 + exp(-vAxial * vAxial * 5.0) * 0.35);

  // View-grace factor keeps ribbon airy and volumetric even when viewed nearly edge-on
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewFade = 0.35 + 0.65 * abs(dot(normalize(vWorldNormal), V));

  float alpha = shimmer * endFade * stripFade * uAuroraIntensity * viewFade * 0.42;
  if (alpha < 0.003) discard;

  gl_FragColor = vec4(col * alpha * 1.55, clamp(alpha, 0.0, 0.75));
}
`;

/**
 * Phase II Multi-Layered S-Curved Atmospheric Roche-Lobe Overflow Bridge &
 * Magnetospheric Reconnection Auroral Curtains.
 *
 * Replaces straight cylinder tubes with a Coriolis-deflected S-curved accretion stream
 * (Rayleigh sunlit atmosphere veil + ionized gas filaments + L1 shock core) plus
 * shimmering geomagnetic reconnection auroral arches between both approaching Earths.
 */
export class PlasmaBridge {
  public readonly group = new THREE.Group();

  private readonly atmoVeilMesh: THREE.Mesh;
  private readonly midStreamMesh: THREE.Mesh;
  private readonly coreShockMesh: THREE.Mesh;
  private readonly auroraNorthMesh: THREE.Mesh;
  private readonly auroraSouthMesh: THREE.Mesh;

  private readonly atmoVeilMat: THREE.ShaderMaterial;
  private readonly midStreamMat: THREE.ShaderMaterial;
  private readonly coreShockMat: THREE.ShaderMaterial;
  private readonly auroraNorthMat: THREE.ShaderMaterial;
  private readonly auroraSouthMat: THREE.ShaderMaterial;

  private readonly midPoint = new THREE.Vector3();
  private readonly basisMat = new THREE.Matrix4();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  constructor(sunDir: THREE.Vector3) {
    // High-resolution open cylinders deformed into smooth S-curved Roche funnels
    const outerGeo = new THREE.CylinderGeometry(1, 1, 1, 64, 56, true);
    const midGeo   = new THREE.CylinderGeometry(1, 1, 1, 56, 48, true);
    const coreGeo  = new THREE.CylinderGeometry(1, 1, 1, 44, 40, true);
    const auroraGeo = new THREE.PlaneGeometry(1, 1, 56, 12);

    const makeStreamMat = (layerIndex: number, pinchMin: number, twist: number) =>
      new THREE.ShaderMaterial({
        vertexShader: STREAM_VERT,
        fragmentShader: STREAM_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uSunDir: { value: sunDir.clone().normalize() },
          uBridgeLength: { value: 2.0 },
          uTime: { value: 0 },
          uShellRadius: { value: 0.85 },
          uPinchMin: { value: pinchMin },
          uCoriolisAmp: { value: 0.14 },
          uTwist: { value: twist },
          uIntensity: { value: 0 },
          uRocheFactor: { value: 0 },
          uLayerIndex: { value: layerIndex }
        }
      });

    this.atmoVeilMat = makeStreamMat(0.0, 0.34, 1.35);
    this.midStreamMat = makeStreamMat(1.0, 0.22, -2.25);
    this.coreShockMat = makeStreamMat(2.0, 0.14, 3.10);

    const makeAuroraMat = (polarity: number) =>
      new THREE.ShaderMaterial({
        vertexShader: AURORA_ARC_VERT,
        fragmentShader: AURORA_ARC_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uSpan: { value: 3.0 },
          uTime: { value: 0 },
          uArchHeight: { value: 0.85 },
          uCoriolisAmp: { value: 0.14 },
          uPolarity: { value: polarity },
          uAuroraIntensity: { value: 0 }
        }
      });

    this.auroraNorthMat = makeAuroraMat(1.0);
    this.auroraSouthMat = makeAuroraMat(-1.0);

    this.atmoVeilMesh = new THREE.Mesh(outerGeo, this.atmoVeilMat);
    this.midStreamMesh = new THREE.Mesh(midGeo, this.midStreamMat);
    this.coreShockMesh = new THREE.Mesh(coreGeo, this.coreShockMat);
    this.auroraNorthMesh = new THREE.Mesh(auroraGeo, this.auroraNorthMat);
    this.auroraSouthMesh = new THREE.Mesh(auroraGeo, this.auroraSouthMat);

    this.atmoVeilMesh.renderOrder = 4;
    this.midStreamMesh.renderOrder = 5;
    this.coreShockMesh.renderOrder = 6;
    this.auroraNorthMesh.renderOrder = 4;
    this.auroraSouthMesh.renderOrder = 4;

    this.group.add(
      this.atmoVeilMesh,
      this.midStreamMesh,
      this.coreShockMesh,
      this.auroraNorthMesh,
      this.auroraSouthMesh
    );
    this.group.visible = false;
  }

  public update(snap: SimulationSnapshot, visualTime: number): void {
    const showBridge = snap.plasmaBridgeIntensity > 0.004 && snap.distance > 0.65;
    const showAurora = snap.auroraIntensity > 0.01 && snap.distance > 1.2;

    this.group.visible = showBridge || showAurora;
    if (!this.group.visible) return;

    // Orient group directly in orbital frame:
    //   local +X = dirAToB (line of centers A -> B)
    //   local +Y = collisionPlaneNormal (+Y up)
    //   local +Z = orbitalTangentDir (Planet A's tangential motion direction!)
    this.midPoint.copy(snap.posA).add(snap.posB).multiplyScalar(0.5);
    this.group.position.copy(this.midPoint);

    this.basisMat.makeBasis(snap.dirAToB, this.upVec, snap.orbitalTangentDir);
    this.group.quaternion.setFromRotationMatrix(this.basisMat);

    // S-curve Coriolis amplitude scales smoothly with orbital angular momentum & obliquity
    const coriolisAmp = THREE.MathUtils.clamp(0.08 + snap.coriolisCurvature * 0.16, 0.08, 0.26);

    // Update 3-layer S-curved Roche-lobe overflow stream
    this.atmoVeilMesh.visible = showBridge;
    this.midStreamMesh.visible = showBridge;
    this.coreShockMesh.visible = showBridge;

    if (showBridge) {
      // Span cleanly inside both Earths' facing Roche lobes
      const bridgeLen = Math.max(0.85, snap.distance - 0.92);
      const veilR = THREE.MathUtils.lerp(0.76, 1.04, snap.rocheFactor);
      const midR  = THREE.MathUtils.lerp(0.46, 0.72, snap.rocheFactor);
      const coreR = THREE.MathUtils.lerp(0.18, 0.38, snap.rocheFactor);

      const syncLayer = (mat: THREE.ShaderMaterial, r: number) => {
        mat.uniforms.uBridgeLength.value = bridgeLen;
        mat.uniforms.uShellRadius.value = r;
        mat.uniforms.uCoriolisAmp.value = coriolisAmp;
        mat.uniforms.uTime.value = visualTime;
        mat.uniforms.uIntensity.value = snap.plasmaBridgeIntensity;
        mat.uniforms.uRocheFactor.value = snap.rocheFactor;
      };

      syncLayer(this.atmoVeilMat, veilR);
      syncLayer(this.midStreamMat, midR);
      syncLayer(this.coreShockMat, coreR);
    }

    // Update magnetosphere reconnection auroral curtains arching above/below orbital plane
    this.auroraNorthMesh.visible = showAurora;
    this.auroraSouthMesh.visible = showAurora;

    if (showAurora) {
      const span = Math.max(1.2, snap.distance - 0.55);
      const archH = THREE.MathUtils.clamp(0.45 + span * 0.24, 0.55, 1.55);
      const syncAurora = (mat: THREE.ShaderMaterial) => {
        mat.uniforms.uSpan.value = span;
        mat.uniforms.uArchHeight.value = archH;
        mat.uniforms.uCoriolisAmp.value = coriolisAmp;
        mat.uniforms.uTime.value = visualTime;
        mat.uniforms.uAuroraIntensity.value = snap.auroraIntensity;
      };
      syncAurora(this.auroraNorthMat);
      syncAurora(this.auroraSouthMat);
    }
  }

  public dispose(): void {
    this.atmoVeilMesh.geometry.dispose();
    this.midStreamMesh.geometry.dispose();
    this.coreShockMesh.geometry.dispose();
    this.auroraNorthMesh.geometry.dispose();
    this.atmoVeilMat.dispose();
    this.midStreamMat.dispose();
    this.coreShockMat.dispose();
    this.auroraNorthMat.dispose();
    this.auroraSouthMat.dispose();
  }
}
