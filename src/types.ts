import * as THREE from 'three';

export type QualityPresetId = 'medium' | 'high' | 'ultra';

export interface QualityConfig {
  id: QualityPresetId;
  label: string;
  particleTexSize: number; // particleCount = particleTexSize^2
  planetTexWidth: number;
  planetTexHeight: number;
  skyTexWidth: number;
  skyTexHeight: number;
  sphereSegmentsW: number;
  sphereSegmentsH: number;
  starCount: number;
  maxPixelRatio: number;
  bloomScale: number;
}

export const QUALITY_PRESETS: Record<QualityPresetId, QualityConfig> = {
  medium: {
    id: 'medium',
    label: 'Cinema Medium',
    particleTexSize: 256, // 65,536 particles
    planetTexWidth: 2048,
    planetTexHeight: 1024,
    skyTexWidth: 2048,
    skyTexHeight: 1024,
    sphereSegmentsW: 128,
    sphereSegmentsH: 64,
    starCount: 16000,
    maxPixelRatio: 1.5,
    bloomScale: 0.75
  },
  high: {
    id: 'high',
    label: 'Cinema High',
    particleTexSize: 320, // 102,400 particles
    planetTexWidth: 4096,
    planetTexHeight: 2048,
    skyTexWidth: 4096,
    skyTexHeight: 2048,
    sphereSegmentsW: 160,
    sphereSegmentsH: 80,
    starCount: 24000,
    maxPixelRatio: 2.0,
    bloomScale: 1.0
  },
  ultra: {
    id: 'ultra',
    label: 'RTX 5070 Ti Ultra',
    particleTexSize: 400, // 160,000 particles
    planetTexWidth: 4096,
    planetTexHeight: 2048,
    skyTexWidth: 4096,
    skyTexHeight: 2048,
    sphereSegmentsW: 192,
    sphereSegmentsH: 96,
    starCount: 32000,
    maxPixelRatio: 2.0,
    bloomScale: 1.0
  }
};

export type CameraPresetId = 'director' | 'wide' | 'terminator' | 'roche' | 'impact' | 'ring';

export type CollisionPhase = 1 | 2 | 3 | 4;

export interface PhysicsParams {
  approachSpeedKms: number; // 2..24 km/s
  impactAngleDeg: number; // 0..55 deg
}

export interface SecondaryImpactFlash {
  position: THREE.Vector3; // unit direction on merged planet surface
  intensity: number; // 0..1
  radius: number; // angular radius
}

export interface SimulationSnapshot {
  simTime: number;
  totalDuration: number;
  progress: number; // 0..1

  // Key milestone timestamps (in simTime seconds)
  rocheStartTime: number;
  impactTime: number;
  postImpactTime: number;

  // Phase metadata
  phase: CollisionPhase;
  phaseTitle: string;

  // Planetary kinematics (sim units where R_earth = 1.0)
  posA: THREE.Vector3;
  posB: THREE.Vector3;
  velA: THREE.Vector3;
  velB: THREE.Vector3;
  spinAngleA: number;
  spinAngleB: number;
  axialTiltA: number;
  axialTiltB: number;
  radiusScaleA: number;
  radiusScaleB: number;
  visibilityB: number; // fades smoothly as B fully coalesces into merged proto-planet A

  // Relative vectors & collision geometry
  dirAToB: THREE.Vector3; // unit vector from A to B
  dirBToA: THREE.Vector3; // unit vector from B to A
  tidalAxisA: THREE.Vector3; // unit quadrupole tidal bulge axis for A (with orbital tidal lag)
  tidalAxisB: THREE.Vector3; // unit quadrupole tidal bulge axis for B (with orbital tidal lag)
  tidalLagRad: number; // tidal bulge lag angle in radians from orbital torque
  orbitalTangentDir: THREE.Vector3; // unit tangent perpendicular to dirAToB in orbital plane
  orbitalAngularVel: number; // instantaneous |r x v| / r^2
  coriolisCurvature: number; // signed S-curve Coriolis deflection factor for L1 stream
  distance: number; // center-to-center in Earth radii
  relSpeed: number; // sim units (1 = 7.905 km/s)
  impactPointWorld: THREE.Vector3; // contact point in world space
  impactNormalA: THREE.Vector3; // unit normal on A pointing to impact site
  impactNormalB: THREE.Vector3; // unit normal on B pointing to impact site
  impactTangent: THREE.Vector3; // shear tangent direction at contact
  collisionPlaneNormal: THREE.Vector3; // angular momentum axis (Y-up-ish)
  angularMomentumDir: number; // +1 or -1
  obliquityFactor: number; // sin(impactAngle), 0..0.82

  // Normalized dramatic & physical phase envelopes (0..1)
  rocheFactor: number; // ramps as separation drops from 4.6R to 2.0R
  tidalStretch: number; // physically grounded quadrupole Y_2^0 amplitude (0..0.11)
  plasmaBridgeIntensity: number; // ionized atmosphere/plasma bridge intensity
  riftIntensity: number; // glowing magma rifts along tidal fault lines
  oceanBoilFactor: number; // facing-side ocean heating, megatsunami & steam boil intensity
  auroraIntensity: number; // magnetospheric reconnection & polar auroral curtains intensity
  crustLiftFactor: number; // lithospheric crustal slab lift-off toward L1 (0..1)
  impactElapsed: number; // seconds since exact contact (< 0 before impact)
  impactFlash: number; // blinding flash envelope (peaks sharply right after contact)
  shockwaveAngle: number; // 0..PI+0.6 angular propagation across surfaces
  antipodalBreakout: number; // antipodal magma eruption intensity when shock converges at PI
  vaporPlumeIntensity: number; // superheated oceanic steam & vapor plume intensity
  meltProgress: number; // 0 (intact Earth) -> 1 (fully molten mantle)
  coalescence: number; // 0 (two distinct planets) -> 1 (unified proto-planet)
  coolingProgress: number; // 0 (white/orange hot magma ocean) -> 1 (convecting crust plates)
  debrisDiskIntensity: number; // 0 -> 1 accretion ring density/brightness
  cameraShake: number; // 0..1 shockwave shake impulse
  directorTimeScale: number; // recommended auto-director bullet-time multiplier

  // Secondary impact flashes on molten proto-planet during Phase 4
  secondaryFlashes: SecondaryImpactFlash[];

  // Real physical telemetry for HUD
  distanceKm: number;
  relSpeedKms: number;
  tidalStressG: number;
  peakTempK: number;
  energyReleasedJ: number; // Joules
}
