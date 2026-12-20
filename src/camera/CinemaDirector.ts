import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CameraPresetId, SimulationSnapshot } from '../types';

export interface ShotCaption {
  shotLabel: string;
  description: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Choreographed Cinema Auto-Director + Smooth Interactive OrbitControls.
 * Drives 5 weighty, IMAX-grade shots across all 4 astrophysical phases:
 *   1. Grand Deep-Space Establishing (both detailed Earths against Milky Way)
 *   2. Sweeping Orbital Parallax & Gravitational Acceleration
 *   3. Intimate L1 S-Curved Roche Bridge, Fracturing Continents & Lifting Slabs Skim
 *   4. Wide-Angle Hypervelocity Impact, Slow-Mo Shock Dome & Global Seismic Wave
 *   5. Sweeping Orbital Pull-Back Over Molten Synestia & Multi-Scale Keplerian Ring
 */
export class CinemaDirector {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  public mode: CameraPresetId = 'director';
  public onModeChange?: (mode: CameraPresetId) => void;

  private readonly desiredPos = new THREE.Vector3(0, 6, 20);
  private readonly desiredTarget = new THREE.Vector3(0, 0, 0);
  private desiredFov = 41;

  private readonly baseCamPos = new THREE.Vector3(0, 6, 20);
  private readonly baseTarget = new THREE.Vector3(0, 0, 0);
  private readonly shakeOffset = new THREE.Vector3();
  private readonly lastShotIdx = { value: -1 };
  private snappedOnce = false;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.9;
    this.controls.panSpeed = 0.7;
    this.controls.minDistance = 1.65;
    this.controls.maxDistance = 85.0;

    this.controls.addEventListener('start', () => {
      if (this.mode === 'director') {
        this.mode = 'wide';
        this.onModeChange?.(this.mode);
      }
    });
  }

  public setPreset(preset: CameraPresetId, snap?: SimulationSnapshot): void {
    this.mode = preset;
    this.onModeChange?.(preset);
    if (snap) {
      if (preset === 'director') {
        this.snapToCurrentShot(snap);
      } else {
        this.applyStaticPreset(preset, snap);
      }
    }
  }

  public snapToCurrentShot(snap: SimulationSnapshot): void {
    if (this.mode !== 'director') {
      this.applyStaticPreset(this.mode, snap);
      return;
    }
    this.computeDirectorShot(snap);
    this.baseCamPos.copy(this.desiredPos);
    this.baseTarget.copy(this.desiredTarget);
    this.camera.position.copy(this.baseCamPos);
    this.controls.target.copy(this.baseTarget);
    this.camera.fov = this.desiredFov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.snappedOnce = true;
  }

  private applyStaticPreset(preset: CameraPresetId, snap: SimulationSnapshot): void {
    const mid = snap.posA.clone().add(snap.posB).multiplyScalar(0.5);
    const sep = Math.max(2.4, snap.distance);
    const axis = snap.dirAToB;
    const side = snap.orbitalTangentDir;

    switch (preset) {
      case 'wide':
        this.desiredTarget.copy(mid);
        this.desiredPos
          .copy(mid)
          .addScaledVector(side, Math.max(11.5, sep * 1.15))
          .addScaledVector(axis, -sep * 0.28)
          .add(new THREE.Vector3(0, Math.max(4.0, sep * 0.28), 0));
        this.desiredFov = 41;
        break;
      case 'terminator':
        this.desiredTarget.copy(snap.posA).lerp(snap.posB, 0.34).add(new THREE.Vector3(0, 0.2, 0));
        this.desiredPos
          .copy(snap.posA)
          .addScaledVector(axis, -2.15)
          .addScaledVector(side, -1.65)
          .add(new THREE.Vector3(0, 1.18, 0));
        this.desiredFov = 39;
        break;
      case 'roche':
        // Elevated oblique close-up showcasing the S-curved L1 bridge, cracking continents & lifting slabs!
        this.desiredTarget.copy(mid);
        this.desiredPos
          .copy(mid)
          .addScaledVector(side, Math.max(3.4, sep * 1.05))
          .addScaledVector(axis, 0.45)
          .add(new THREE.Vector3(0, 1.45, 0));
        this.desiredFov = 40;
        break;
      case 'impact':
        this.desiredTarget.copy(snap.impactPointWorld);
        this.desiredPos
          .copy(snap.impactPointWorld)
          .addScaledVector(side, 4.85)
          .addScaledVector(axis, 1.65)
          .add(new THREE.Vector3(0, 1.65, 0));
        this.desiredFov = 46;
        break;
      case 'ring':
        this.desiredTarget.copy(mid);
        this.desiredPos.copy(mid).add(new THREE.Vector3(3.8, 6.2, 11.4));
        this.desiredFov = 43;
        break;
      default:
        return;
    }

    this.camera.position.copy(this.desiredPos);
    this.controls.target.copy(this.desiredTarget);
    this.camera.fov = this.desiredFov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  /**
   * Computes the choreographed 5-shot filmic sequence directly from SimulationSnapshot.
   */
  private computeDirectorShot(snap: SimulationSnapshot): ShotCaption {
    const t = snap.simTime;
    const mid = snap.posA.clone().add(snap.posB).multiplyScalar(0.5);
    const axis = snap.dirAToB;
    const side = snap.orbitalTangentDir;

    const tShot1End = snap.rocheStartTime * 0.44;
    const tShot2End = snap.rocheStartTime + 0.5;
    const tShot3End = snap.impactTime - 1.45;
    const tShot4End = snap.postImpactTime - 1.5;

    if (t < tShot1End) {
      // SHOT 1: Grand Deep-Space Establishing Shot — Both detailed Earths framed against the Milky Way
      const u = clamp(t / Math.max(0.1, tShot1End), 0, 1);
      const su = smoothstep(0, 1, u);
      const dollyDist = THREE.MathUtils.lerp(18.2, 14.2, su);
      const panAngle = THREE.MathUtils.lerp(-0.56, -0.30, su);
      const elev = THREE.MathUtils.lerp(3.1, 2.0, su);

      this.desiredTarget.copy(mid).addScaledVector(axis, 0.85);
      this.desiredPos
        .copy(mid)
        .addScaledVector(side, Math.cos(panAngle) * dollyDist)
        .addScaledVector(axis, Math.sin(panAngle) * dollyDist)
        .add(new THREE.Vector3(0, elev, 0));
      this.desiredFov = 41;
      this.lastShotIdx.value = 0;

      return {
        shotLabel: 'SHOT 01 · DEEP-SPACE ESTABLISHING',
        description: 'Two terrestrial worlds locked in mutual Newtonian gravity across the Milky Way'
      };
    }

    if (t < tShot2End) {
      // SHOT 2: Sweeping Orbital Parallax as Newtonian 1/r^2 Acceleration Kicks In & Aurorae Ignite
      const u = clamp((t - tShot1End) / Math.max(0.1, tShot2End - tShot1End), 0, 1);
      const su = smoothstep(0, 1, u);

      const aimTowardB = THREE.MathUtils.lerp(0.26, 0.54, su);
      this.desiredTarget
        .copy(snap.posA)
        .lerp(snap.posB, aimTowardB)
        .add(new THREE.Vector3(0, 0.24, 0));

      const flyBack = THREE.MathUtils.lerp(-2.55, -2.05, su);
      const flySide = THREE.MathUtils.lerp(-1.95, 1.15, su);
      const flyY = THREE.MathUtils.lerp(1.48, 1.05, su);

      this.desiredPos
        .copy(snap.posA)
        .addScaledVector(axis, flyBack)
        .addScaledVector(side, flySide)
        .add(new THREE.Vector3(0, flyY, 0));
      this.desiredFov = THREE.MathUtils.lerp(39.5, 42.0, su);
      this.lastShotIdx.value = 1;

      return {
        shotLabel: 'SHOT 02 · GRAVITATIONAL INSPIRAL PARALLAX',
        description: 'Exponential 1/r² acceleration curves both worlds inward as magnetospheres ignite'
      };
    }

    if (t < tShot3End) {
      // SHOT 3: Dramatic Close-Up Skimming the S-Curved L1 Overflow Bridge, Cracking Continents & Lifting Slabs!
      const u = clamp((t - tShot2End) / Math.max(0.1, tShot3End - tShot2End), 0, 1);
      const su = smoothstep(0, 1, u);

      // Sweeps gracefully from a slightly elevated oblique angle (revealing the Coriolis S-curve clearly!)
      // down into a thrilling skim past the fracturing sub-companion calderas and lifting crustal plates!
      const orbitAng = THREE.MathUtils.lerp(0.36, -0.32, su);
      const zoomDist = THREE.MathUtils.lerp(Math.max(4.6, snap.distance * 1.16), 3.95, su);
      const yLift = THREE.MathUtils.lerp(1.75, 0.92, su);

      this.desiredTarget.copy(mid).addScaledVector(axis, THREE.MathUtils.lerp(0.22, -0.08, su));
      this.desiredPos
        .copy(mid)
        .addScaledVector(side, Math.cos(orbitAng) * zoomDist)
        .addScaledVector(axis, Math.sin(orbitAng) * zoomDist)
        .add(new THREE.Vector3(0, yLift, 0));
      this.desiredFov = THREE.MathUtils.lerp(40.5, 43.5, su);
      this.lastShotIdx.value = 2;

      return {
        shotLabel: 'SHOT 03 · ROCHE L1 OVERFLOW & CRUSTAL RIFTING',
        description: 'Coriolis-curved atmospheric overflow, magma rifts, boiling seas, and lifting lithospheric slabs'
      };
    }

    if (t < tShot4End) {
      // SHOT 4: Jaw-Dropping Wide-Angle Hypervelocity Impact, Slow-Mo Shock Dome & Seismic Fracture Wave
      const u = clamp((t - tShot3End) / Math.max(0.1, tShot4End - tShot3End), 0, 1);
      const su = smoothstep(0, 1, u);

      const sweepAng = THREE.MathUtils.lerp(-0.34, 0.96, su);
      const dist = THREE.MathUtils.lerp(5.25, 8.95, su);
      const yElev = THREE.MathUtils.lerp(1.42, 3.25, su);

      this.desiredTarget.copy(snap.impactPointWorld);
      this.desiredPos
        .copy(snap.impactPointWorld)
        .addScaledVector(side, Math.cos(sweepAng) * dist)
        .addScaledVector(axis, Math.sin(sweepAng) * dist)
        .add(new THREE.Vector3(0, yElev, 0));
      this.desiredFov = THREE.MathUtils.lerp(45.0, 48.0, Math.sin(u * Math.PI));
      this.lastShotIdx.value = 3;

      return {
        shotLabel: 'SHOT 04 · HYPERVELOCITY IMPACT & SHOCK DOME',
        description: 'Bullet-time contact unleashes a vaporized-silicate shock dome and global seismic wave'
      };
    }

    // SHOT 5: Sweeping Orbital Pull-Back Around the Incandescent Synestia & Multi-Scale Keplerian Ring
    const u = clamp((t - tShot4End) / Math.max(0.1, snap.totalDuration - tShot4End), 0, 1);
    const su = smoothstep(0, 1, u);

    const orbitAngle = THREE.MathUtils.lerp(0.96, 2.65, u);
    const radius = THREE.MathUtils.lerp(7.35, 14.0, su);
    const height = THREE.MathUtils.lerp(2.55, 6.65, su);

    this.desiredTarget.copy(mid);
    this.desiredPos.set(
      mid.x + Math.cos(orbitAngle) * radius,
      mid.y + height,
      mid.z + Math.sin(orbitAngle) * radius
    );
    this.desiredFov = THREE.MathUtils.lerp(45.5, 41.5, su);
    this.lastShotIdx.value = 4;

    return {
      shotLabel: 'SHOT 05 · SYNESTIA & KEPLERIAN DEBRIS RING',
      description: 'An oblate molten synestia coalesces inside glowing silicate dust and proto-lunar ringlets'
    };
  }

  public update(
    snap: SimulationSnapshot,
    dtReal: number,
    visualTime: number,
    isScrubbing: boolean
  ): ShotCaption {
    let caption: ShotCaption = {
      shotLabel: `FREE ORBIT · ${this.mode.toUpperCase()}`,
      description: 'Drag to orbit · Scroll to zoom · Click Auto-Director to resume choreography'
    };

    if (this.mode === 'director') {
      const prevShot = this.lastShotIdx.value;
      caption = this.computeDirectorShot(snap);
      const cutOccurred = prevShot !== -1 && prevShot !== this.lastShotIdx.value;

      if (!this.snappedOnce || isScrubbing || cutOccurred) {
        this.baseCamPos.copy(this.desiredPos);
        this.baseTarget.copy(this.desiredTarget);
        this.camera.fov = this.desiredFov;
        this.camera.updateProjectionMatrix();
        this.snappedOnce = true;
      } else {
        const damp = 1.0 - Math.exp(-dtReal * 4.5);
        this.baseCamPos.lerp(this.desiredPos, damp);
        this.baseTarget.lerp(this.desiredTarget, damp);
        this.camera.fov += (this.desiredFov - this.camera.fov) * damp;
        this.camera.updateProjectionMatrix();
      }

      if (snap.cameraShake > 0.004) {
        const amp = snap.cameraShake * 0.16;
        const sx =
          Math.sin(visualTime * 37.0) * 0.55 +
          Math.sin(visualTime * 61.0 + 1.3) * 0.30 +
          Math.cos(visualTime * 97.0) * 0.15;
        const sy =
          Math.cos(visualTime * 43.0 + 0.7) * 0.55 +
          Math.sin(visualTime * 71.0 + 2.1) * 0.30 +
          Math.sin(visualTime * 103.0) * 0.15;
        const sz = Math.sin(visualTime * 29.0 + 3.4) * 0.35;
        this.shakeOffset.set(sx * amp, sy * amp, sz * amp);
      } else {
        this.shakeOffset.set(0, 0, 0);
      }

      this.camera.position.copy(this.baseCamPos).add(this.shakeOffset);
      this.controls.target.copy(this.baseTarget);
      this.camera.lookAt(this.baseTarget);
      this.controls.update();
    } else {
      this.controls.update();
      if (snap.cameraShake > 0.02) {
        const amp = snap.cameraShake * 0.055;
        this.camera.position.x += Math.sin(visualTime * 48.0) * amp * dtReal * 10.0;
        this.camera.position.y += Math.cos(visualTime * 53.0) * amp * dtReal * 10.0;
      }
    }

    return caption;
  }

  public dispose(): void {
    this.controls.dispose();
  }
}
