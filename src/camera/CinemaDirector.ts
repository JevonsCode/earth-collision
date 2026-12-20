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
 * Drives 5 seamless filmic shots across the 4 phases (with dynamic FOV breathing
 * and physically damped impact shockwave camera shake) while allowing instant
 * interactive mouse/touch takeover and 6 dedicated camera presets.
 */
export class CinemaDirector {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  public mode: CameraPresetId = 'director';
  public onModeChange?: (mode: CameraPresetId) => void;

  private readonly desiredPos = new THREE.Vector3(0, 6, 22);
  private readonly desiredTarget = new THREE.Vector3(0, 0, 0);
  private desiredFov = 42;

  private readonly baseCamPos = new THREE.Vector3(0, 6, 22);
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

    // If user drags/zooms while Auto-Director or a dynamic preset is running, smoothly hand off to free orbit
    this.controls.addEventListener('start', () => {
      if (this.mode === 'director') {
        this.mode = 'wide'; // switch out of auto-director into manual free orbit
        this.onModeChange?.(this.mode);
      }
    });
  }

  public setPreset(preset: CameraPresetId, snap?: SimulationSnapshot): void {
    this.mode = preset;
    this.onModeChange?.(preset);
    if (snap && preset !== 'director') {
      this.applyStaticPreset(preset, snap);
    }
  }

  public snapToCurrentShot(snap: SimulationSnapshot): void {
    if (this.mode !== 'director') return;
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
    const sep = Math.max(2.5, snap.distance);

    switch (preset) {
      case 'wide':
        this.desiredTarget.copy(mid);
        this.desiredPos.set(mid.x - sep * 0.2, Math.max(5.5, sep * 0.34), Math.max(13.5, sep * 1.15));
        this.desiredFov = 42;
        break;
      case 'terminator':
        // Intimate low orbital view across Earth A's twilight city-lights terminator toward Earth B
        this.desiredTarget.copy(snap.posA).lerp(snap.posB, 0.25);
        this.desiredPos.copy(snap.posA).add(new THREE.Vector3(-1.85, 0.78, -2.05));
        this.desiredFov = 38;
        break;
      case 'roche':
        // Dramatic close-up framing the L1 plasma bridge & elongating worlds
        this.desiredTarget.copy(mid);
        this.desiredPos.copy(mid).add(new THREE.Vector3(0.45, 0.85, Math.max(3.6, sep * 1.12)));
        this.desiredFov = 40;
        break;
      case 'impact':
        // Low-angle rim shot beside the collision contact horizon
        this.desiredTarget.copy(snap.impactPointWorld);
        this.desiredPos.copy(snap.impactPointWorld).add(new THREE.Vector3(1.8, 1.35, 4.65));
        this.desiredFov = 46;
        break;
      case 'ring':
        // Sweeping elevated hero view overlooking the molten proto-planet & accretion disk
        this.desiredTarget.copy(mid);
        this.desiredPos.copy(mid).add(new THREE.Vector3(3.8, 6.4, 11.2));
        this.desiredFov = 44;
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
   * Returns the current shot caption for the cinema HUD.
   */
  private computeDirectorShot(snap: SimulationSnapshot): ShotCaption {
    const t = snap.simTime;
    const mid = snap.posA.clone().add(snap.posB).multiplyScalar(0.5);
    const axis = snap.dirAToB.clone();
    // Side vector perpendicular to line of centers in horizontal plane
    const side = new THREE.Vector3(-axis.z, 0, axis.x).normalize();

    const tShot1End = snap.rocheStartTime * 0.48;
    const tShot2End = snap.rocheStartTime + 1.0;
    const tShot3End = snap.impactTime - 1.8;
    const tShot4End = snap.postImpactTime - 1.5;

    if (t < tShot1End) {
      // SHOT 1: Deep-Space Wide Diagonal Establishing Shot framing BOTH Earths clearly across the Milky Way
      const u = clamp(t / Math.max(0.1, tShot1End), 0, 1);
      const su = smoothstep(0, 1, u);
      const dollyDist = THREE.MathUtils.lerp(22.5, 16.5, su);
      // Diagonal 3/4 cosmic vista keeps both Earth A (left-mid) and Earth B (upper-center-right) clear of HUD edges!
      const panAngle = THREE.MathUtils.lerp(-0.62, -0.34, su);
      const elev = THREE.MathUtils.lerp(3.6, 2.2, su);

      this.desiredTarget.copy(mid).addScaledVector(axis, 1.25);
      this.desiredPos
        .copy(mid)
        .addScaledVector(side, Math.cos(panAngle) * dollyDist)
        .addScaledVector(axis, Math.sin(panAngle) * dollyDist)
        .add(new THREE.Vector3(0, elev, 0));
      this.desiredFov = 42;
      this.lastShotIdx.value = 0;

      return {
        shotLabel: 'SHOT 01 · DEEP-SPACE ESTABLISHING',
        description: 'Two terrestrial worlds converging across deep space under mutual gravity'
      };
    }

    if (t < tShot2End) {
      // SHOT 2: Rule-of-Thirds Orbital Terminator Flyby — Earth A's city-lit limb foreground, Earth B looming ahead!
      const u = clamp((t - tShot1End) / Math.max(0.1, tShot2End - tShot1End), 0, 1);
      const su = smoothstep(0, 1, u);

      // Aim slightly past Earth A's upper-right horizon straight toward approaching Earth B!
      const aimTowardB = THREE.MathUtils.lerp(0.28, 0.56, su);
      this.desiredTarget
        .copy(snap.posA)
        .lerp(snap.posB, aimTowardB)
        .add(new THREE.Vector3(0, 0.35, 0));

      // Offset cleanly above and behind Earth A's dark/twilight limb so Earth B rises majestically above the horizon!
      const flyBack = THREE.MathUtils.lerp(-2.45, -1.95, su);
      const flySide = THREE.MathUtils.lerp(-1.90, -0.85, su);
      const flyY = THREE.MathUtils.lerp(1.42, 1.15, su);

      this.desiredPos
        .copy(snap.posA)
        .addScaledVector(axis, flyBack)
        .addScaledVector(side, flySide)
        .add(new THREE.Vector3(0, flyY, 0));
      this.desiredFov = THREE.MathUtils.lerp(40, 42, su);
      this.lastShotIdx.value = 1;

      return {
        shotLabel: 'SHOT 02 · ORBITAL TERMINATOR FLYBY',
        description: 'Skimming Earth Prime’s twilight horizon as its twin looms ever closer'
      };
    }

    if (t < tShot3End) {
      // SHOT 3: Roche Limit Plasma-Bridge Close-Up framing both stretched worlds + luminous ionized bridge
      const u = clamp((t - tShot2End) / Math.max(0.1, tShot3End - tShot2End), 0, 1);
      const su = smoothstep(0, 1, u);

      const orbitAng = THREE.MathUtils.lerp(0.32, -0.26, su);
      const zoomDist = THREE.MathUtils.lerp(Math.max(5.8, snap.distance * 1.32), 4.95, su);
      const yLift = THREE.MathUtils.lerp(1.25, 0.65, su);

      this.desiredTarget.copy(mid).addScaledVector(axis, 0.35);
      this.desiredPos
        .copy(mid)
        .addScaledVector(side, Math.cos(orbitAng) * zoomDist)
        .addScaledVector(axis, Math.sin(orbitAng) * zoomDist)
        .add(new THREE.Vector3(0, yLift, 0));
      this.desiredFov = THREE.MathUtils.lerp(42, 44, su);
      this.lastShotIdx.value = 2;

      return {
        shotLabel: 'SHOT 03 · ROCHE LIMIT & PLASMA BRIDGE',
        description: 'Tidal forces tear magma rifts across continents and strip an ionized atmospheric bridge'
      };
    }

    if (t < tShot4End) {
      // SHOT 4: Bullet-Time Slow-Motion Impact & Global Shockwave Sweep (framed clearly outside the blast core!)
      const u = clamp((t - tShot3End) / Math.max(0.1, tShot4End - tShot3End), 0, 1);
      const su = smoothstep(0, 1, u);

      const sweepAng = THREE.MathUtils.lerp(-0.28, 0.92, su);
      const dist = THREE.MathUtils.lerp(5.55, 8.75, su);
      const yElev = THREE.MathUtils.lerp(1.45, 3.05, su);

      this.desiredTarget.copy(snap.impactPointWorld);
      this.desiredPos
        .copy(snap.impactPointWorld)
        .addScaledVector(side, Math.cos(sweepAng) * dist)
        .addScaledVector(axis, Math.sin(sweepAng) * dist)
        .add(new THREE.Vector3(0, yElev, 0));
      this.desiredFov = THREE.MathUtils.lerp(45, 47, Math.sin(u * Math.PI));
      this.lastShotIdx.value = 3;

      return {
        shotLabel: 'SHOT 04 · BULLET-TIME IMPACT SHOCKWAVE',
        description: 'Cataclysmic contact unleashes a global thermal shockwave and hypervelocity ejecta curtain'
      };
    }

    // SHOT 5: Sweeping Ascending Pull-Back Over the Molten Proto-Planet & Incandescent Accretion Disk
    const u = clamp((t - tShot4End) / Math.max(0.1, snap.totalDuration - tShot4End), 0, 1);
    const su = smoothstep(0, 1, u);

    const orbitAngle = THREE.MathUtils.lerp(0.92, 2.55, u);
    const radius = THREE.MathUtils.lerp(7.2, 13.8, su);
    const height = THREE.MathUtils.lerp(2.45, 6.45, su);

    this.desiredTarget.copy(mid);
    this.desiredPos.set(
      mid.x + Math.cos(orbitAngle) * radius,
      mid.y + height,
      mid.z + Math.sin(orbitAngle) * radius
    );
    this.desiredFov = THREE.MathUtils.lerp(46, 42, su);
    this.lastShotIdx.value = 4;

    return {
      shotLabel: 'SHOT 05 · PROTO-PLANET & ACCRETION RING',
      description: 'A coalescing magma ocean world emerges inside a swirling incandescent debris ring'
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
        // Crisp cinema cut between major shot beats (and instant framing on timeline scrub)
        this.baseCamPos.copy(this.desiredPos);
        this.baseTarget.copy(this.desiredTarget);
        this.camera.fov = this.desiredFov;
        this.camera.updateProjectionMatrix();
        this.snappedOnce = true;
      } else {
        // Silky critically damped tracking within each shot
        const damp = 1.0 - Math.exp(-dtReal * 4.5);
        this.baseCamPos.lerp(this.desiredPos, damp);
        this.baseTarget.lerp(this.desiredTarget, damp);
        this.camera.fov += (this.desiredFov - this.camera.fov) * damp;
        this.camera.updateProjectionMatrix();
      }

      // Apply organic multi-octave shockwave camera shake during Roche stress & Impact!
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
      // Smooth interactive user OrbitControls + subtle shockwave shake feedback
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
