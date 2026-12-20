import * as THREE from 'three';
import './style.css';

import {
  CameraPresetId,
  QUALITY_PRESETS,
  QualityConfig,
  QualityPresetId
} from './types';
import { CollisionPhysics } from './physics/CollisionPhysics';
import {
  generateProceduralAssets,
  ProceduralAssetBundle
} from './textures/ProceduralTextures';
import { EarthPlanet } from './scene/EarthPlanet';
import { SpaceEnvironment } from './effects/SpaceEnvironment';
import { PlasmaBridge } from './effects/PlasmaBridge';
import { ImpactEffects } from './effects/ImpactEffects';
import { GPGPUParticles } from './particles/GPGPUParticles';
import { CinemaComposer } from './postprocessing/CinemaComposer';
import { CinemaDirector } from './camera/CinemaDirector';
import { ProceduralAudio } from './audio/ProceduralAudio';
import { VideoExporter } from './export/VideoExporter';
import { HudController } from './ui/HudController';

/**
 * TERRACIDE — Two Earths Colliding
 * Main real-time WebGL2 cinema simulation orchestrator.
 */
class EarthCollisionApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunDirection = new THREE.Vector3(0.86, 0.26, 0.44).normalize();

  private readonly physics: CollisionPhysics;
  private readonly director: CinemaDirector;
  private readonly audio: ProceduralAudio;
  private readonly exporter: VideoExporter;
  private readonly hud: HudController;

  private quality: QualityConfig = QUALITY_PRESETS.ultra;
  private assets: ProceduralAssetBundle | null = null;
  private spaceEnv: SpaceEnvironment | null = null;
  private earthA: EarthPlanet | null = null;
  private earthB: EarthPlanet | null = null;
  private plasmaBridge: PlasmaBridge | null = null;
  private impactEffects: ImpactEffects | null = null;
  private particles: GPGPUParticles | null = null;
  private composer: CinemaComposer | null = null;

  // Simulation playback state
  private simTime = 0;
  private visualTime = 0;
  private userTimeScale = 1.0;
  private isPlaying = true;
  private isScrubbing = false;
  private wasPlayingBeforeScrub = true;
  private ready = false;
  private rebuildingQuality = false;

  // Performance monitoring
  private lastFrameMs = performance.now();
  private fpsSmooth = 60;

  constructor() {
    this.canvas = document.getElementById('sim-canvas') as HTMLCanvasElement;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false, // handled cleanly at HDR pixel ratio inside EffectComposer
      powerPreference: 'high-performance',
      alpha: false,
      preserveDrawingBuffer: false
    });

    // CinemaComposer owns ACES Filmic ToneMapping + Linear->sRGB encoding in HDR HalfFloat pipeline
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.autoClear = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);

    this.camera = new THREE.PerspectiveCamera(
      42,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.08,
      700
    );

    this.physics = new CollisionPhysics({
      approachSpeedKms: 8.0,
      impactAngleDeg: 18
    });

    this.director = new CinemaDirector(this.camera, this.canvas);
    this.audio = new ProceduralAudio();
    this.exporter = new VideoExporter(this.canvas);

    this.hud = new HudController({
      onTogglePlay: () => {
        this.isPlaying = !this.isPlaying;
        this.hud.setPlayingState(this.isPlaying);
      },
      onRestart: () => {
        this.simTime = 0;
        this.isPlaying = true;
        this.hud.setPlayingState(true);
        this.particles?.requestReseed();
        const snap = this.physics.sample(0);
        this.director.snapToCurrentShot(snap);
      },
      onScrubStart: () => {
        this.isScrubbing = true;
        this.wasPlayingBeforeScrub = this.isPlaying;
        this.isPlaying = false;
        this.hud.setPlayingState(false);
      },
      onScrubMove: (progress: number) => {
        this.simTime = progress * this.physics.totalDuration;
        this.particles?.requestReseed();
      },
      onScrubEnd: () => {
        this.isScrubbing = false;
        this.isPlaying = this.wasPlayingBeforeScrub;
        this.hud.setPlayingState(this.isPlaying);
      },
      onTimeScaleChange: (scale: number) => {
        this.userTimeScale = scale;
      },
      onPhysicsChange: (params) => {
        this.physics.setParams(params);
        this.particles?.requestReseed();
      },
      onCameraPreset: (preset: CameraPresetId) => {
        const snap = this.physics.sample(this.simTime);
        this.director.setPreset(preset, snap);
      },
      onQualityChange: (qualityId: QualityPresetId) => {
        if (qualityId === this.quality.id || this.rebuildingQuality) return;
        void this.applyQualityPreset(qualityId);
      },
      onToggleAudio: () => this.audio.toggle(),
      onToggleRecord: () => this.exporter.toggle()
    });

    this.director.onModeChange = (mode) => {
      this.hud.setCameraPresetUI(mode);
    };

    this.exporter.onStateChange = (recording, elapsed) => {
      this.hud.setRecordingUI(recording, elapsed);
    };

    window.addEventListener('resize', () => this.handleResize());

    // Pick initial quality preset (defaults to RTX 5070 Ti Ultra when GPU supports 4K textures!)
    const maxTexSize = this.renderer.capabilities.maxTextureSize;
    const initialQuality: QualityPresetId = maxTexSize >= 4096 ? 'ultra' : 'medium';
    this.hud.setQualityUI(initialQuality);

    void this.initScene(initialQuality);
  }

  private async initScene(qualityId: QualityPresetId): Promise<void> {
    this.rebuildingQuality = true;
    this.quality = QUALITY_PRESETS[qualityId];
    this.hud.setQualityUI(qualityId);
    this.hud.setLoading(true, 4, `Configuring ${this.quality.label} WebGL2 Pipeline...`);

    const pixelRatio = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

    // Dispose any prior GPU resources cleanly when switching quality preset
    this.disposeSceneObjects();

    // 1. Bake 100% offline procedural 4K Earth & Milky Way textures directly on GPU
    this.assets = await generateProceduralAssets(
      this.renderer,
      this.quality,
      (pct, status) => this.hud.setLoading(true, pct, status)
    );

    // 2. Deep-Space Milky Way, 3D Starfield & Solar Corona
    this.hud.setLoading(true, 84, 'Assembling Deep-Space Environment & Solar Corona...');
    await this.yieldFrame();
    this.spaceEnv = new SpaceEnvironment(this.assets.skyMap, this.quality, this.sunDirection);
    this.scene.add(this.spaceEnv.group);

    // 3. Two Multi-Layered Custom-Shader Earths
    this.hud.setLoading(true, 88, 'Compiling Planetary Crust, Cloud & Rayleigh Shaders...');
    await this.yieldFrame();
    this.earthA = new EarthPlanet(true, this.assets.planetA, this.quality, this.sunDirection);
    this.earthB = new EarthPlanet(false, this.assets.planetB, this.quality, this.sunDirection);
    this.scene.add(this.earthA.group, this.earthB.group);

    // 4. Phase 2 Roche Ionized Plasma Bridge & Phase 3/4 Impact/Accretion Effects
    this.plasmaBridge = new PlasmaBridge();
    this.impactEffects = new ImpactEffects();
    this.scene.add(this.plasmaBridge.group, this.impactEffects.group);

    // 5. GPGPU Floating-Point Particle Physics System (65K – 160K GPU particles!)
    const kCount = Math.round((this.quality.particleTexSize ** 2) / 1000);
    this.hud.setLoading(true, 93, `Initializing ${kCount},000 GPGPU N-Body Particle Engine...`);
    await this.yieldFrame();
    this.particles = new GPGPUParticles(this.renderer, this.quality, this.sunDirection);
    this.scene.add(this.particles.points);

    // 6. HDR Half-Float Post-Processing (UnrealBloom + Anamorphic Flare + ACES Filmic)
    this.hud.setLoading(true, 97, 'Calibrating HDR ACES Filmic Post-Processing...');
    await this.yieldFrame();
    this.composer = new CinemaComposer(this.renderer, this.scene, this.camera, this.quality);

    // Pre-warm shaders & frame Shot 01 immediately
    const initialSnap = this.physics.sample(this.simTime);
    this.director.snapToCurrentShot(initialSnap);
    this.updateScene(initialSnap, 0.016);
    this.composer.updateAndRender(initialSnap, 0.016, this.visualTime);

    this.hud.setLoading(false);
    this.rebuildingQuality = false;

    if (!this.ready) {
      this.ready = true;
      this.lastFrameMs = performance.now();
      requestAnimationFrame((t) => this.animate(t));
    }
  }

  private async applyQualityPreset(qualityId: QualityPresetId): Promise<void> {
    await this.initScene(qualityId);
  }

  private yieldFrame(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  private disposeSceneObjects(): void {
    if (this.spaceEnv) {
      this.scene.remove(this.spaceEnv.group);
      this.spaceEnv.dispose();
      this.spaceEnv = null;
    }
    if (this.earthA) {
      this.scene.remove(this.earthA.group);
      this.earthA.dispose();
      this.earthA = null;
    }
    if (this.earthB) {
      this.scene.remove(this.earthB.group);
      this.earthB.dispose();
      this.earthB = null;
    }
    if (this.plasmaBridge) {
      this.scene.remove(this.plasmaBridge.group);
      this.plasmaBridge.dispose();
      this.plasmaBridge = null;
    }
    if (this.impactEffects) {
      this.scene.remove(this.impactEffects.group);
      this.impactEffects.dispose();
      this.impactEffects = null;
    }
    if (this.particles) {
      this.scene.remove(this.particles.points);
      this.particles.dispose();
      this.particles = null;
    }
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
    }
    if (this.assets) {
      this.assets.dispose();
      this.assets = null;
    }
  }

  private handleResize(): void {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    const pr = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h, pr, this.quality);
  }

  private updateScene(snap: ReturnType<CollisionPhysics['sample']>, dtReal: number): void {
    const pr = this.renderer.getPixelRatio();
    const viewH = window.innerHeight * pr;

    this.earthA?.update(snap, this.visualTime);
    this.earthB?.update(snap, this.visualTime);
    this.plasmaBridge?.update(snap, this.visualTime);
    this.impactEffects?.update(snap, this.visualTime);
    this.particles?.update(snap, this.visualTime, pr, viewH);

    const caption = this.director.update(snap, dtReal, this.visualTime, this.isScrubbing);
    this.spaceEnv?.update(this.camera, this.visualTime, pr);

    const effectiveScale =
      this.director.mode === 'director'
        ? this.userTimeScale * snap.directorTimeScale
        : this.userTimeScale;
    this.audio.update(snap, dtReal, this.isPlaying, effectiveScale);

    this.hud.updateTelemetry(
      snap,
      caption,
      this.fpsSmooth,
      this.particles?.particleCount ?? 0,
      this.exporter.isRecording(),
      this.exporter.getElapsedSeconds()
    );
  }

  private animate(nowMs: number): void {
    requestAnimationFrame((t) => this.animate(t));
    if (this.rebuildingQuality || !this.composer) return;

    const dtReal = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    const instantFps = 1.0 / dtReal;
    this.fpsSmooth = this.fpsSmooth * 0.92 + instantFps * 0.08;

    // Sample current snapshot to obtain auto-director bullet-time dilation factor
    const preSnap = this.physics.sample(this.simTime);
    const effectiveTimeScale =
      this.director.mode === 'director'
        ? this.userTimeScale * preSnap.directorTimeScale
        : this.userTimeScale;

    if (this.isPlaying && !this.isScrubbing) {
      this.simTime += dtReal * effectiveTimeScale;
      if (this.simTime >= this.physics.totalDuration) {
        // Loop seamlessly back to deep-space approach for continuous cinema playback
        this.simTime = 0;
        this.particles?.requestReseed();
        const restartSnap = this.physics.sample(0);
        this.director.snapToCurrentShot(restartSnap);
      }
      this.visualTime += dtReal * Math.max(0.18, effectiveTimeScale);
    } else if (!this.isScrubbing) {
      // Subtle living shimmer on stars/corona even when paused
      this.visualTime += dtReal * 0.08;
    }

    const snap = this.physics.sample(this.simTime);
    this.updateScene(snap, dtReal);
    this.composer.updateAndRender(snap, dtReal, this.visualTime);
  }
}

// Launch experience
window.addEventListener('DOMContentLoaded', () => {
  new EarthCollisionApp();
});
