import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { QualityConfig, SimulationSnapshot } from '../types';

const CINEMA_FINISH_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CINEMA_FINISH_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uExposure;
uniform float uChromaticAberration;
uniform float uAnamorphicStrength;
uniform float uTime;

varying vec2 vUv;

// Fitted Stephen Hill ACES RRT + ODT Filmic Tone Mapping
vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 ACESFitted(vec3 color) {
  const mat3 ACESInputMat = mat3(
    0.59719, 0.07600, 0.02840,
    0.35458, 0.90834, 0.13383,
    0.04823, 0.01566, 0.83777
  );
  const mat3 ACESOutputMat = mat3(
     1.60475, -0.10208, -0.00327,
    -0.53108,  1.10813, -0.07276,
    -0.07367, -0.00605,  1.07602
  );
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 centered = vUv - 0.5;
  float r2 = dot(centered, centered);

  // 1. Subtle Optical Shockwave Chromatic Aberration (tasteful cinema lens stress without rainbow splits)
  vec2 caOffset = centered * (0.0005 + uChromaticAberration * 0.0042) * (0.35 + r2 * 2.0);
  float colR = texture2D(tDiffuse, clamp(vUv + caOffset, 0.001, 0.999)).r;
  float colG = texture2D(tDiffuse, vUv).g;
  float colB = texture2D(tDiffuse, clamp(vUv - caOffset, 0.001, 0.999)).b;
  vec3 hdr = vec3(colR, colG, colB);

  // 2. Cinema Horizontal Anamorphic Flare Streak extracted from ultra-bright HDR highlights (Sun & Impact Core)
  if (uAnamorphicStrength > 0.005) {
    vec3 streak = vec3(0.0);
    float texelX = 1.0 / max(640.0, uResolution.x);
    for (int i = -6; i <= 6; i++) {
      float fi = float(i);
      float w = exp(-abs(fi) * 0.34);
      vec2 suv = vec2(clamp(vUv.x + fi * texelX * 14.0, 0.001, 0.999), vUv.y);
      vec3 s = texture2D(tDiffuse, suv).rgb;
      float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
      float bright = max(0.0, lum - 1.55);
      streak += s * (bright / max(0.001, lum)) * w;
    }
    // Subtle anamorphic cool-cyan + warm-gold optical coating tint
    hdr += streak * vec3(0.75, 0.88, 1.15) * (0.042 * uAnamorphicStrength);
  }

  // 3. Dynamic Exposure Adaptation (auto-dips during blinding impact flash to preserve plasma structure)
  hdr *= uExposure;

  // 4. ACES Filmic Tone Mapping
  vec3 color = ACESFitted(hdr);

  // 5. Subtle Theatrical IMAX Vignette
  float vig = 1.0 - smoothstep(0.32, 1.05, sqrt(r2) * 1.18) * 0.30;
  color *= vig;

  // 6. Linear -> sRGB Encoding
  color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));

  // 7. Micro-Dither / Subtle Cinema Film Grain (eliminates deep-space 8-bit color banding)
  float grain = (hash12(gl_FragCoord.xy + fract(uTime * 17.3) * 100.0) - 0.5) * 0.014;
  color = clamp(color + grain, 0.0, 1.0);

  gl_FragColor = vec4(color, 1.0);
}
`;

/**
 * Full Linear HDR Post-Processing Pipeline:
 * HalfFloat HDR RenderTarget -> Multi-Pass UnrealBloom -> Anamorphic Flare + Auto-Exposure
 * + Shockwave Chromatic Aberration + Fitted ACES Filmic Tone Mapping + Vignette/Grain.
 */
export class CinemaComposer {
  public readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly finishPass: ShaderPass;
  private currentExposure = 1.06;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    quality: QualityConfig
  ) {
    const size = renderer.getSize(new THREE.Vector2());
    const pixelRatio = renderer.getPixelRatio();

    // Linear Half-Float HDR render target preserves >1.0 emissive luminance through Bloom & ACES!
    const hdrTarget = new THREE.WebGLRenderTarget(
      Math.max(2, Math.floor(size.x * pixelRatio)),
      Math.max(2, Math.floor(size.y * pixelRatio)),
      {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false
      }
    );

    this.composer = new EffectComposer(renderer, hdrTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(size.x, size.y);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    // Calibrated HDR threshold (~1.18) so crisp lit clouds stay detailed while city lights,
    // magma rifts, plasma bridge, solar corona, and impact flash radiate crisp cinematic bloom!
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(size.x * quality.bloomScale, size.y * quality.bloomScale),
      0.42, // strength
      0.56, // radius
      1.18  // threshold
    );
    this.composer.addPass(this.bloomPass);

    this.finishPass = new ShaderPass({
      vertexShader: CINEMA_FINISH_VERT,
      fragmentShader: CINEMA_FINISH_FRAG,
      uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(size.x * pixelRatio, size.y * pixelRatio) },
        uExposure: { value: 1.06 },
        uChromaticAberration: { value: 0.0 },
        uAnamorphicStrength: { value: 0.75 },
        uTime: { value: 0.0 }
      }
    });
    this.composer.addPass(this.finishPass);
  }

  public setSize(width: number, height: number, pixelRatio: number, quality: QualityConfig): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width * quality.bloomScale, height * quality.bloomScale);
    this.finishPass.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
  }

  private computeTargetExposure(snap: SimulationSnapshot): number {
    return (
      1.04 -
      Math.min(0.48, snap.impactFlash * 0.40) -
      snap.plasmaBridgeIntensity * 0.05 +
      snap.coolingProgress * 0.08
    );
  }

  public snapExposure(snap: SimulationSnapshot): void {
    this.currentExposure = this.computeTargetExposure(snap);
  }

  public updateAndRender(snap: SimulationSnapshot, dtReal: number, visualTime: number): void {
    // Dynamic Cinema Auto-Exposure Adaptation:
    // Smoothly stops down aperture during the blinding impact flash to reveal fiery detail inside the blast,
    // then gently opens up again in Phase 4 as the molten proto-planet cools!
    const targetExposure = this.computeTargetExposure(snap);

    const adaptRate = targetExposure < this.currentExposure ? 8.5 : 2.2;
    this.currentExposure += (targetExposure - this.currentExposure) * Math.min(1, dtReal * adaptRate);

    // Dynamically modulate bloom & anamorphic lens flare during impact flash (crisp, never milky!)
    this.bloomPass.strength = 0.40 + Math.min(0.28, snap.impactFlash * 0.24) + snap.plasmaBridgeIntensity * 0.09;
    this.bloomPass.radius = 0.54 + Math.min(0.18, snap.impactFlash * 0.14);

    const fu = this.finishPass.uniforms;
    fu.uExposure.value = this.currentExposure;
    fu.uChromaticAberration.value = snap.cameraShake * 0.78 + snap.impactFlash * 0.18;
    fu.uAnamorphicStrength.value = 0.65 + Math.min(1.0, snap.impactFlash * 0.85) + snap.plasmaBridgeIntensity * 0.28;
    fu.uTime.value = visualTime;

    this.composer.render();
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.composer.dispose();
  }
}
