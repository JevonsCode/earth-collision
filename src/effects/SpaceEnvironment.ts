import * as THREE from 'three';
import { QualityConfig } from '../types';
import { GLSL_NOISE } from '../shaders/glslCommon';

const SKY_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSkyMap;
varying vec2 vUv;
void main() {
  vec3 col = texture2D(uSkyMap, vUv).rgb;
  gl_FragColor = vec4(col, 1.0);
}
`;

const STAR_VERT = /* glsl */ `
precision highp float;
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;

uniform float uTime;
uniform float uPixelRatio;

varying vec3 vColor;
varying float vTwinkle;
varying float vSize;

void main() {
  vColor = aColor;
  vSize = aSize;
  vTwinkle = 0.86 + 0.14 * sin(uTime * (1.2 + fract(aPhase) * 2.5) + aPhase * 40.0);

  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(aSize * uPixelRatio, 1.0, 22.0);
}
`;

const STAR_FRAG = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vTwinkle;
varying float vSize;

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float r = length(uv);
  if (r > 0.5) discard;

  // Crisp Airy-disk style star core + soft halo
  float core = exp(-r * r * 38.0);
  float halo = exp(-r * 6.5) * 0.42;

  // Subtle 4-point diffraction spikes on brightest hero stars only
  float spikes = 0.0;
  if (vSize > 6.5) {
    float sx = exp(-abs(uv.y) * 32.0) * exp(-abs(uv.x) * 4.5);
    float sy = exp(-abs(uv.x) * 32.0) * exp(-abs(uv.y) * 4.5);
    spikes = (sx + sy) * 0.45 * smoothstep(6.5, 13.0, vSize);
  }

  float lum = (core * 1.65 + halo + spikes) * vTwinkle;
  gl_FragColor = vec4(vColor * lum, clamp(lum, 0.0, 1.0));
}
`;

const SUN_CORONA_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  // Screen-aligned billboard centered at mesh origin in world space
  vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec2 scale = vec2(
    length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2])),
    length(vec3(modelMatrix[1][0], modelMatrix[1][1], modelMatrix[1][2]))
  );
  mvCenter.xy += position.xy * scale;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const SUN_CORONA_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;

${GLSL_NOISE}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r > 1.0) discard;

  float ang = atan(p.y, p.x);

  // Blinding solar photosphere disc
  float disc = smoothstep(0.072, 0.048, r);
  float innerGlow = exp(-r * 7.8) * 2.4;
  float outerCorona = exp(-r * 2.8) * 0.65;

  // Animated coronal streamers radiating out from the sun
  float rayNoise = fbm4(vec3(cos(ang) * 2.5, sin(ang) * 2.5, uTime * 0.08)) * 0.5 + 0.5;
  float fineRays = sin(ang * 14.0 + uTime * 0.15) * 0.5 + 0.5;
  float rays = pow(rayNoise * 0.72 + fineRays * 0.28, 2.0) * exp(-r * 2.6) * 0.75;

  // Classic subtle cinema horizontal anamorphic optical streak
  float anamorphic = exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 1.45) * 0.55;
  // Secondary subtle vertical prism spike
  float diagSpike = exp(-abs(p.x) * 22.0) * exp(-abs(p.y) * 3.8) * 0.16;

  vec3 coreCol   = vec3(7.0, 6.6, 5.8) * disc;
  vec3 glowCol   = vec3(2.8, 2.1, 1.35) * innerGlow;
  vec3 coronaCol = vec3(1.15, 0.72, 0.36) * (outerCorona + rays);
  vec3 flareCol  = vec3(0.55, 0.78, 1.25) * anamorphic + vec3(1.0, 0.85, 0.65) * diagSpike;

  vec3 col = coreCol + glowCol + coronaCol + flareCol;
  // Soft radial edge fade so billboard bounds are completely invisible
  float edgeFade = smoothstep(1.0, 0.45, r);
  col *= edgeFade;

  gl_FragColor = vec4(col, clamp(length(col) * 0.5, 0.0, 1.0));
}
`;

/**
 * Deep-space environment: 4K procedural Milky Way sky dome, 32,000 spectral-colored
 * 3D stars with diffraction spikes, and a radiant volumetric Sun + Solar Corona.
 */
export class SpaceEnvironment {
  public readonly group = new THREE.Group();
  public readonly sunDirection: THREE.Vector3;

  private readonly skyMesh: THREE.Mesh;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly starPoints: THREE.Points;
  private readonly starMat: THREE.ShaderMaterial;
  private readonly sunBillboard: THREE.Mesh;
  private readonly sunMat: THREE.ShaderMaterial;

  constructor(skyMap: THREE.Texture, quality: QualityConfig, sunDirection: THREE.Vector3) {
    this.sunDirection = sunDirection.clone().normalize();

    // 1. Milky Way Skybox Dome
    const skyGeo = new THREE.SphereGeometry(280, 64, 32);
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        uSkyMap: { value: skyMap }
      },
      side: THREE.BackSide,
      depthWrite: false
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.renderOrder = -10;
    this.group.add(this.skyMesh);

    // 2. Crisp 3D Spectral Starfield concentrated gently along galactic plane
    const count = quality.starCount;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    // Galactic tilt matching MILKYWAY_FRAG
    const galRot = new THREE.Euler(0.58, 0, -0.34, 'XYZ');
    const galQuat = new THREE.Quaternion().setFromEuler(galRot).invert();

    // Spectral star palette (O/B blue-white, A white, F/G cream-yellow, K orange, M warm red)
    const spectralPalette = [
      new THREE.Color(0.68, 0.82, 1.0), // O/B
      new THREE.Color(0.86, 0.92, 1.0), // A
      new THREE.Color(1.0, 0.98, 0.94), // F
      new THREE.Color(1.0, 0.92, 0.78), // G
      new THREE.Color(1.0, 0.78, 0.56), // K
      new THREE.Color(1.0, 0.62, 0.44)  // M
    ];

    let seed = 987654321;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const dir = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      // 45% concentrated along the Milky Way band, 55% isotropic celestial sphere
      const inBand = rand() < 0.45;
      const lon = rand() * Math.PI * 2;
      let sinLat: number;
      if (inBand) {
        // Gaussian concentration near galactic equator
        const g1 = (rand() + rand() + rand() - 1.5) * 0.28;
        sinLat = Math.max(-0.98, Math.min(0.98, g1));
      } else {
        sinLat = rand() * 2 - 1;
      }
      const cosLat = Math.sqrt(Math.max(0, 1 - sinLat * sinLat));
      dir.set(Math.cos(lon) * cosLat, sinLat, Math.sin(lon) * cosLat);
      if (inBand) {
        dir.applyQuaternion(galQuat);
      }

      const radius = 210 + rand() * 55;
      positions[i * 3] = dir.x * radius;
      positions[i * 3 + 1] = dir.y * radius;
      positions[i * 3 + 2] = dir.z * radius;

      // Power-law stellar magnitude distribution
      const mag = Math.pow(rand(), 5.8);
      const isHero = rand() < 0.012;
      sizes[i] = isHero ? 7.5 + rand() * 7.0 : 1.1 + mag * 5.2;

      const cIdx = Math.min(
        spectralPalette.length - 1,
        Math.floor(Math.pow(rand(), 1.15) * spectralPalette.length)
      );
      const baseC = spectralPalette[cIdx];
      const brightness = isHero ? 1.55 + rand() * 1.1 : 0.35 + mag * 1.35;
      colors[i * 3] = baseC.r * brightness;
      colors[i * 3 + 1] = baseC.g * brightness;
      colors[i * 3 + 2] = baseC.b * brightness;

      phases[i] = rand() * 100.0;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio) }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.starPoints = new THREE.Points(starGeo, this.starMat);
    this.starPoints.renderOrder = -9;
    this.group.add(this.starPoints);

    // 3. Distant Sun Disc + Volumetric Corona Billboard
    const sunGeo = new THREE.PlaneGeometry(2, 2);
    this.sunMat = new THREE.ShaderMaterial({
      vertexShader: SUN_CORONA_VERT,
      fragmentShader: SUN_CORONA_FRAG,
      uniforms: {
        uTime: { value: 0 }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.sunBillboard = new THREE.Mesh(sunGeo, this.sunMat);
    this.sunBillboard.position.copy(this.sunDirection).multiplyScalar(195);
    this.sunBillboard.scale.set(52, 52, 1);
    this.sunBillboard.renderOrder = -8;
    this.group.add(this.sunBillboard);
  }

  public updateSkyMap(skyMap: THREE.Texture): void {
    this.skyMat.uniforms.uSkyMap.value = skyMap;
  }

  public update(camera: THREE.Camera, visualTime: number, pixelRatio: number): void {
    // Keep skybox centered on camera so deep space feels infinitely vast
    this.skyMesh.position.copy(camera.position);
    this.starPoints.position.copy(camera.position);
    this.sunBillboard.position.copy(camera.position).addScaledVector(this.sunDirection, 195);

    this.starMat.uniforms.uTime.value = visualTime;
    this.starMat.uniforms.uPixelRatio.value = pixelRatio;
    this.sunMat.uniforms.uTime.value = visualTime;
  }

  public dispose(): void {
    this.skyMesh.geometry.dispose();
    this.skyMat.dispose();
    this.starPoints.geometry.dispose();
    this.starMat.dispose();
    this.sunBillboard.geometry.dispose();
    this.sunMat.dispose();
  }
}
