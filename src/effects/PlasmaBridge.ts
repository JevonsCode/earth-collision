import * as THREE from 'three';
import { GLSL_BLACKBODY, GLSL_NOISE } from '../shaders/glslCommon';
import { SimulationSnapshot } from '../types';

const BRIDGE_VERT = /* glsl */ `
precision highp float;

uniform float uBridgeLength;
uniform float uTime;
uniform float uShellRadius;
uniform float uIntensity;
uniform float uTwist;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAxial; // -1 at Planet A -> 0 at L1 throat -> +1 at Planet B

void main() {
  vUv = uv;
  // Cylinder along local Y from -0.5 to +0.5 -> map axial t in [-1, 1]
  float t = position.y * 2.0;
  vAxial = t;

  // Physically inspired Roche L1 hourglass profile:
  // Wide atmospheric funnel hugging each planet's facing hemisphere, pinching tightly at L1 saddle!
  float pinch = 0.24 + 0.76 * pow(abs(t), 1.65);
  float r = uShellRadius * pinch;

  // Helical tidal stream wobble
  float ang = atan(position.z, position.x) + t * uTwist - uTime * 1.4;
  float wave = 1.0 + 0.14 * sin(ang * 3.0 + t * 5.0 - uTime * 2.8) * (1.0 - abs(t) * 0.5);

  vec3 localPos = vec3(
    cos(ang) * r * wave,
    position.y * uBridgeLength,
    sin(ang) * r * wave
  );

  // Approximate radial normal for Fresnel edge glow
  vec3 localNorm = normalize(vec3(cos(ang), -t * 0.35, sin(ang)));

  vec4 wp = modelMatrix * vec4(localPos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * localNorm);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BRIDGE_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uIntensity;
uniform float uRocheFactor;
uniform float uIsCore; // 0.0 = outer ionized atmosphere sheath, 1.0 = inner incandescent plasma/magma filaments

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAxial;

${GLSL_NOISE}
${GLSL_BLACKBODY}

void main() {
  if (uIntensity < 0.004) discard;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  float fresnel = pow(1.0 - abs(dot(N, V)), 1.45);
  float coreView = pow(abs(dot(N, V)), 0.75);

  // Bidirectional atmospheric stripping flow streaming from both planets toward L1 center
  float flowDir = sign(vAxial);
  float flowScroll = vAxial * 3.8 - flowDir * uTime * 1.9;

  // Seamless periodic azimuthal coordinate around cylinder
  float theta = vUv.x * 6.2831853;
  vec3 pNoise = vec3(cos(theta) * 1.75, flowScroll, sin(theta) * 1.75);

  float f1 = fbm4(pNoise * 1.45 + vec3(0.0, uTime * 0.4, 0.0));
  float f2 = ridgedFbm5(pNoise * 2.6 + vec3(f1 * 0.8));
  float filaments = smoothstep(0.28, 0.85, f2);

  // Smooth fade cleanly inside both planetary hemispheres so bridge ends never clip abruptly
  float endFade = smoothstep(1.0, 0.62, abs(vAxial));
  // Brighten right at the superheated L1 collision throat where opposing streams shock!
  float throatShock = exp(-vAxial * vAxial * 4.5);

  vec3 col;
  float alpha;

  if (uIsCore < 0.5) {
    // Outer ionized atmospheric stripping sheath: luminous aurora-cyan & electric sapphire tidal streams
    vec3 atmoCyan = vec3(0.16, 0.78, 2.25);
    vec3 ionBlue  = vec3(0.48, 1.05, 2.85);
    vec3 violetArc = vec3(0.95, 0.58, 2.45);

    col = mix(atmoCyan, ionBlue, filaments);
    col = mix(col, violetArc, throatShock * uRocheFactor * 0.52);
    float density = pow(filaments, 1.15) * (0.42 + 0.85 * fresnel);
    alpha = density * endFade * uIntensity * 0.74;
  } else {
    // Inner sizzling ionized plasma & molten crust-stripping filaments arching across L1
    float hotMask = pow(filaments, 2.1) * (0.40 + 0.95 * throatShock);
    float tempK = mix(2400.0, 6200.0, clamp(hotMask * 0.85 + throatShock * uRocheFactor * 0.55, 0.0, 1.0));
    col = blackbodyColor(tempK) * (0.36 + 0.52 * hotMask);
    // Crisp electric cyan-violet ionization fringe
    col += vec3(0.36, 0.86, 2.45) * fresnel * 0.72;
    alpha = (hotMask * 0.70 + throatShock * 0.28) * coreView * endFade * uIntensity * smoothstep(0.10, 0.82, uRocheFactor);
  }

  gl_FragColor = vec4(col * uIntensity * 1.05, clamp(alpha, 0.0, 0.92));
}
`;

/**
 * Phase 2 Roche-Limit Luminous Atmospheric Stripping & Ionized Plasma Bridge
 * dynamically spanning the narrowing tidal throat between Earth A and Earth B.
 */
export class PlasmaBridge {
  public readonly group = new THREE.Group();

  private readonly outerMesh: THREE.Mesh;
  private readonly innerMesh: THREE.Mesh;
  private readonly outerMat: THREE.ShaderMaterial;
  private readonly innerMat: THREE.ShaderMaterial;

  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly midPoint = new THREE.Vector3();
  private readonly axisDir = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();

  constructor() {
    const outerGeo = new THREE.CylinderGeometry(1, 1, 1, 64, 48, true);
    const innerGeo = new THREE.CylinderGeometry(1, 1, 1, 48, 40, true);

    this.outerMat = new THREE.ShaderMaterial({
      vertexShader: BRIDGE_VERT,
      fragmentShader: BRIDGE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uBridgeLength: { value: 2.0 },
        uTime: { value: 0 },
        uShellRadius: { value: 0.72 },
        uIntensity: { value: 0 },
        uRocheFactor: { value: 0 },
        uTwist: { value: 1.85 },
        uIsCore: { value: 0.0 }
      }
    });

    this.innerMat = new THREE.ShaderMaterial({
      vertexShader: BRIDGE_VERT,
      fragmentShader: BRIDGE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uBridgeLength: { value: 2.0 },
        uTime: { value: 0 },
        uShellRadius: { value: 0.36 },
        uIntensity: { value: 0 },
        uRocheFactor: { value: 0 },
        uTwist: { value: -2.6 },
        uIsCore: { value: 1.0 }
      }
    });

    this.outerMesh = new THREE.Mesh(outerGeo, this.outerMat);
    this.innerMesh = new THREE.Mesh(innerGeo, this.innerMat);
    this.outerMesh.renderOrder = 4;
    this.innerMesh.renderOrder = 5;

    this.group.add(this.outerMesh, this.innerMesh);
    this.group.visible = false;
  }

  public update(snap: SimulationSnapshot, visualTime: number): void {
    const intensity = snap.plasmaBridgeIntensity;
    if (intensity < 0.005 || snap.distance < 0.6) {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;

    // Position centered between Earth A and Earth B, aligned along posA -> posB
    this.midPoint.copy(snap.posA).add(snap.posB).multiplyScalar(0.5);
    this.group.position.copy(this.midPoint);

    this.axisDir.copy(snap.posB).sub(snap.posA).normalize();
    this.quat.setFromUnitVectors(this.upAxis, this.axisDir);
    this.group.quaternion.copy(this.quat);

    // Bridge spans cleanly inside both facing Roche lobes
    const bridgeLen = Math.max(0.8, snap.distance - 1.15);
    const outerRadius = THREE.MathUtils.lerp(0.62, 0.96, snap.rocheFactor);
    const innerRadius = THREE.MathUtils.lerp(0.24, 0.56, snap.rocheFactor);

    this.outerMat.uniforms.uBridgeLength.value = bridgeLen;
    this.outerMat.uniforms.uShellRadius.value = outerRadius;
    this.outerMat.uniforms.uTime.value = visualTime;
    this.outerMat.uniforms.uIntensity.value = intensity;
    this.outerMat.uniforms.uRocheFactor.value = snap.rocheFactor;

    this.innerMat.uniforms.uBridgeLength.value = bridgeLen;
    this.innerMat.uniforms.uShellRadius.value = innerRadius;
    this.innerMat.uniforms.uTime.value = visualTime;
    this.innerMat.uniforms.uIntensity.value = intensity;
    this.innerMat.uniforms.uRocheFactor.value = snap.rocheFactor;
  }

  public dispose(): void {
    this.outerMesh.geometry.dispose();
    this.innerMesh.geometry.dispose();
    this.outerMat.dispose();
    this.innerMat.dispose();
  }
}
