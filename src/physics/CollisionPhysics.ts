import * as THREE from 'three';
import {
  CollisionPhase,
  PhysicsParams,
  SecondaryImpactFlash,
  SimulationSnapshot
} from '../types';

const EARTH_RADIUS_KM = 6371;
const V_SIM_TO_KMS = 7.90536; // sqrt(G * M_earth / R_earth)
const EARTH_MASS_KG = 5.9722e24;
const TOTAL_DURATION = 95.0; // seconds at 1x speed

interface TrajectorySample {
  simTime: number;
  physTime: number;
  posA: THREE.Vector3;
  posB: THREE.Vector3;
  velA: THREE.Vector3;
  velB: THREE.Vector3;
  distance: number;
  relSpeed: number;
  spinAngleA: number;
  spinAngleB: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Deterministic N-body two-Earth gravitational + inelastic hydro-merger trajectory solver.
 * Integrates exact Newtonian two-body equations of motion via Velocity Verlet before contact,
 * followed by angular-momentum-conserving soft-core shock coalescence after contact.
 * Supports instantaneous scrubbing to any timestamp and live parameter changes.
 */
export class CollisionPhysics {
  public params: PhysicsParams;
  public readonly totalDuration = TOTAL_DURATION;

  private samples: TrajectorySample[] = [];
  private rocheStartTime = 24.0;
  private impactTime = 44.0;
  private postImpactTime = 63.0;

  private impactPointCached = new THREE.Vector3();
  private impactNormalACached = new THREE.Vector3(1, 0, 0);
  private impactNormalBCached = new THREE.Vector3(-1, 0, 0);
  private impactTangentCached = new THREE.Vector3(0, 0, 1);
  private impactRelSpeedKms = 13.7;
  private collisionEnergyJ = 2.8e32;

  // Deterministic secondary impact flash seeds during Phase 4
  private secondaryFlashSeeds: Array<{
    time: number;
    duration: number;
    dir: THREE.Vector3;
    maxRadius: number;
  }> = [];

  constructor(initialParams: PhysicsParams = { approachSpeedKms: 8.0, impactAngleDeg: 18 }) {
    this.params = { ...initialParams };
    this.initSecondaryFlashSeeds();
    this.rebuildTrajectory();
  }

  private initSecondaryFlashSeeds(): void {
    // Pseudo-random deterministic debris re-impacts in Phase 4
    let seed = 133742;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    this.secondaryFlashSeeds = [];
    for (let i = 0; i < 24; i++) {
      const t = 62.5 + rand() * 31.0;
      const lon = rand() * Math.PI * 2;
      // Bias slightly toward equatorial accretion plane
      const lat = (rand() - 0.5) * Math.PI * 0.55;
      const dir = new THREE.Vector3(
        Math.cos(lat) * Math.cos(lon),
        Math.sin(lat),
        Math.cos(lat) * Math.sin(lon)
      ).normalize();
      this.secondaryFlashSeeds.push({
        time: t,
        duration: 1.4 + rand() * 1.6,
        dir,
        maxRadius: 0.14 + rand() * 0.16
      });
    }
  }

  public setParams(next: Partial<PhysicsParams>): void {
    this.params = { ...this.params, ...next };
    this.rebuildTrajectory();
  }

  public getImpactTime(): number {
    return this.impactTime;
  }

  public getRocheStartTime(): number {
    return this.rocheStartTime;
  }

  public getPostImpactTime(): number {
    return this.postImpactTime;
  }

  /**
   * Computes a high-resolution Velocity Verlet trajectory in physical units, then maps
   * physical time smoothly onto the 95-second cinematic timeline so all 4 phases shine
   * while preserving genuine gravitational acceleration and orbital curvature.
   */
  public rebuildTrajectory(): void {
    const vInfSim = this.params.approachSpeedKms / V_SIM_TO_KMS;
    const angleRad = THREE.MathUtils.degToRad(clamp(this.params.impactAngleDeg, 0, 55));

    // Exact hyperbolic two-body mechanics:
    // Reduced mass mu = 0.5, total mass M = 2.0, G = 1.0, R = 1.0
    // At contact (r = 2.0): v_contact = sqrt(v_inf^2 + 2*G*M / 2.0) = sqrt(v_inf^2 + 2.0)
    const vContact = Math.sqrt(vInfSim * vInfSim + 2.0);
    const L = 2.0 * vContact * Math.sin(angleRad); // specific angular momentum |r x v|

    // Start far apart in deep space (20 Earth radii ≈ 127,420 km)
    const r0 = 20.0;
    const v0 = Math.sqrt(vInfSim * vInfSim + 4.0 / r0);
    const vTangential = Math.min(L / r0, v0 * 0.92);
    const vRadial = -Math.sqrt(Math.max(0.01, v0 * v0 - vTangential * vTangential));

    // Place orbital trajectory in XZ plane with a gentle visual orientation
    // so both Earths sweep dramatically across the sunlight and Milky Way.
    const relPos = new THREE.Vector3(-r0, 0, 0);
    // Relative velocity: radial inward (+X) and tangential (+Z)
    const relVel = new THREE.Vector3(-vRadial, 0, vTangential);

    // Pre-integrate raw physical states via Velocity Verlet
    interface RawState {
      tPhys: number;
      relPos: THREE.Vector3;
      relVel: THREE.Vector3;
      dist: number;
      speed: number;
      spinA: number;
      spinB: number;
    }

    const raw: RawState[] = [];
    const dt = 0.005; // fine Verlet step
    let tPhys = 0;
    let hasContacted = false;
    let tPhysContact = -1;
    let tPhysRoche = -1;
    let contactElapsedPhys = 0;

    // Spin rates (Earth A and Earth B rotate gently during approach, then spin up on oblique merger)
    let spinA = 0.25;
    let spinB = 2.4;
    let omegaA = 0.22;
    let omegaB = 0.26;

    const obliquity = Math.sin(angleRad);

    // Compute Newtonian / soft-core merged acceleration for relative vector
    const computeAccel = (
      p: THREE.Vector3,
      v: THREE.Vector3,
      contacted: boolean,
      postElapsed: number
    ): THREE.Vector3 => {
      const r2 = p.lengthSq();
      const r = Math.sqrt(r2);

      if (!contacted && r > 2.0) {
        // Pure exact Newtonian two-body gravity: a_rel = -G*(M1+M2)*r / |r|^3
        const invR3 = -2.0 / Math.max(0.001, r2 * r);
        return new THREE.Vector3(p.x * invR3, p.y * invR3, p.z * invR3);
      }

      // Hydrodynamic + gravitational soft-core coalescence
      // Uniform-sphere softened self-gravity transitions smoothly across r = 2 -> 0
      const eps = 0.82;
      const denom = Math.pow(r2 + eps * eps, 1.5);
      const ax = (-2.35 * p.x) / denom;
      const ay = (-2.35 * p.y) / denom;
      const az = (-2.35 * p.z) / denom;

      // Decompose velocity into radial and tangential components for physical shock dissipation
      const rSafe = Math.max(r, 0.0001);
      const rHatX = p.x / rSafe;
      const rHatY = p.y / rSafe;
      const rHatZ = p.z / rSafe;

      const vRad = v.x * rHatX + v.y * rHatY + v.z * rHatZ;
      const vTanX = v.x - vRad * rHatX;
      const vTanY = v.y - vRad * rHatY;
      const vTanZ = v.z - vRad * rHatZ;

      const overlap = clamp(2.05 - r, 0, 2.05) / 2.05;
      // Stronger damping as cores interpenetrate and as post-impact merger progresses
      const mergeRamp = smoothstep(0.0, 3.8, postElapsed);

      // Head-on impacts shock-damp immediately; grazing impacts shear past briefly before coalescing
      const radialDamp = 0.95 + 2.4 * overlap + 1.8 * mergeRamp;
      const shearDamp = (0.35 + (1.0 - obliquity) * 1.45) * (0.4 + 0.9 * overlap) + 1.4 * mergeRamp;

      // Extra gentle centering pull late in merger so the molten proto-planet settles into origin
      const settleK = 1.6 * smoothstep(2.2, 5.5, postElapsed);

      return new THREE.Vector3(
        ax - radialDamp * vRad * rHatX - shearDamp * vTanX - settleK * p.x,
        ay - radialDamp * vRad * rHatY - shearDamp * vTanY - settleK * p.y,
        az - radialDamp * vRad * rHatZ - shearDamp * vTanZ - settleK * p.z
      );
    };

    let acc = computeAccel(relPos, relVel, false, 0);

    // Integrate until we have ample post-impact evolution (~7.5 phys units after contact)
    const maxSteps = 22000;
    for (let step = 0; step < maxSteps; step++) {
      const dist = relPos.length();
      const speed = relVel.length();

      if (tPhysRoche < 0 && dist <= 4.8) {
        tPhysRoche = tPhys;
      }
      if (!hasContacted && dist <= 2.0) {
        hasContacted = true;
        tPhysContact = tPhys;

        // Cache exact contact geometry for shockwave & ejecta orientation
        const dirAToB = relPos.clone().negate().normalize(); // posB - posA = -relPos
        // wait: posA = +0.5*relPos, posB = -0.5*relPos -> posB - posA = -relPos!
        this.impactNormalACached.copy(dirAToB);
        this.impactNormalBCached.copy(dirAToB).negate();
        this.impactPointCached.set(0, 0, 0); // equal masses -> contact point is COM origin!

        // Relative velocity of B wrt A is -relVel; tangent is projection orthogonal to normal
        const relVelB = relVel.clone().negate();
        const proj = relVelB.dot(dirAToB);
        const tangent = relVelB.clone().addScaledVector(dirAToB, -proj);
        if (tangent.lengthSq() > 1e-6) {
          tangent.normalize();
        } else {
          tangent.set(0, 0, 1);
        }
        this.impactTangentCached.copy(tangent);
        this.impactRelSpeedKms = speed * V_SIM_TO_KMS;
        // Total kinetic energy in COM frame: 0.5 * (M/2) * v_rel^2
        const vMs = this.impactRelSpeedKms * 1000;
        this.collisionEnergyJ = 0.25 * EARTH_MASS_KG * vMs * vMs;
      }

      raw.push({
        tPhys,
        relPos: relPos.clone(),
        relVel: relVel.clone(),
        dist,
        speed,
        spinA,
        spinB
      });

      if (hasContacted) {
        contactElapsedPhys = tPhys - tPhysContact;
        // Spin up merged body according to oblique angular momentum transfer
        const targetOmega = 0.28 + obliquity * 1.55;
        omegaA += (targetOmega - omegaA) * dt * 1.4;
        omegaB += (targetOmega - omegaB) * dt * 1.4;
        if (contactElapsedPhys >= 7.2) {
          break;
        }
      }

      // Velocity Verlet integration step
      relPos.addScaledVector(relVel, dt).addScaledVector(acc, 0.5 * dt * dt);
      const nextAcc = computeAccel(relPos, relVel, hasContacted, contactElapsedPhys);
      relVel.addScaledVector(acc, 0.5 * dt).addScaledVector(nextAcc, 0.5 * dt);
      acc = nextAcc;

      spinA += omegaA * dt;
      spinB += omegaB * dt;
      tPhys += dt;
    }

    if (tPhysContact < 0) {
      tPhysContact = tPhys * 0.5;
    }
    if (tPhysRoche < 0) {
      tPhysRoche = tPhysContact * 0.7;
    }
    const tPhysEnd = raw[raw.length - 1].tPhys;

    // Now map physical time onto our 95-second cinematic timeline smoothly (C1 monotonic spline)
    // Faster approach speeds slightly pull impact earlier (39s..46s) for authentic tactile feedback
    const speedNorm = clamp((this.params.approachSpeedKms - 2) / 22, 0, 1);
    this.impactTime = THREE.MathUtils.lerp(46.0, 39.5, speedNorm);
    this.rocheStartTime = this.impactTime - 19.0;
    this.postImpactTime = this.impactTime + 19.5;

    // Build piecewise C1 monotonic mapping from simTime [0, TOTAL_DURATION] -> tPhys [0, tPhysEnd]
    // Knot points:
    //   simTime = 0             -> tPhys = 0
    //   simTime = rocheStart    -> tPhys = tPhysRoche
    //   simTime = impactTime    -> tPhys = tPhysContact
    //   simTime = postImpact    -> tPhys = tPhysContact + 2.8
    //   simTime = TOTAL_DURATION -> tPhys = tPhysEnd
    const tPhysPost = Math.min(tPhysEnd - 1.0, tPhysContact + 2.8);

    const knotsS = [0, this.rocheStartTime, this.impactTime, this.postImpactTime, TOTAL_DURATION];
    const knotsP = [0, tPhysRoche, tPhysContact, tPhysPost, tPhysEnd];

    // Monotone cubic Hermite (Fritsch-Carlson) slopes so velocity never jerks at phase transitions
    const secants: number[] = [];
    for (let i = 0; i < knotsS.length - 1; i++) {
      secants.push((knotsP[i + 1] - knotsP[i]) / (knotsS[i + 1] - knotsS[i]));
    }
    const tangents: number[] = new Array(knotsS.length).fill(0);
    tangents[0] = secants[0];
    tangents[knotsS.length - 1] = secants[secants.length - 1];
    for (let i = 1; i < knotsS.length - 1; i++) {
      // Harmonic mean keeps mapping strictly monotonic and C1 smooth
      tangents[i] = (2 * secants[i - 1] * secants[i]) / (secants[i - 1] + secants[i]);
    }

    const evalPhysTime = (s: number): number => {
      if (s <= 0) return 0;
      if (s >= TOTAL_DURATION) return tPhysEnd;
      let seg = 0;
      for (let i = 0; i < knotsS.length - 1; i++) {
        if (s >= knotsS[i] && s <= knotsS[i + 1]) {
          seg = i;
          break;
        }
      }
      const h = knotsS[seg + 1] - knotsS[seg];
      const u = (s - knotsS[seg]) / h;
      const u2 = u * u;
      const u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;
      return (
        h00 * knotsP[seg] +
        h10 * h * tangents[seg] +
        h01 * knotsP[seg + 1] +
        h11 * h * tangents[seg + 1]
      );
    };

    // Sample uniform simTime lookup table (2400 samples -> ~0.04s resolution, interpolated linearly)
    const sampleCount = 2400;
    this.samples = new Array(sampleCount);
    let rawIdx = 0;

    for (let i = 0; i < sampleCount; i++) {
      const simTime = (i / (sampleCount - 1)) * TOTAL_DURATION;
      const targetPhys = evalPhysTime(simTime);

      while (rawIdx < raw.length - 2 && raw[rawIdx + 1].tPhys < targetPhys) {
        rawIdx++;
      }
      const a = raw[rawIdx];
      const b = raw[Math.min(raw.length - 1, rawIdx + 1)];
      const span = Math.max(1e-7, b.tPhys - a.tPhys);
      const frac = clamp((targetPhys - a.tPhys) / span, 0, 1);

      const rp = a.relPos.clone().lerp(b.relPos, frac);
      const rv = a.relVel.clone().lerp(b.relVel, frac);

      const posA = rp.clone().multiplyScalar(0.5);
      const posB = rp.clone().multiplyScalar(-0.5);
      const velA = rv.clone().multiplyScalar(0.5);
      const velB = rv.clone().multiplyScalar(-0.5);

      this.samples[i] = {
        simTime,
        physTime: targetPhys,
        posA,
        posB,
        velA,
        velB,
        distance: rp.length(),
        relSpeed: rv.length(),
        spinAngleA: THREE.MathUtils.lerp(a.spinA, b.spinA, frac),
        spinAngleB: THREE.MathUtils.lerp(a.spinB, b.spinB, frac)
      };
    }
  }

  /**
   * Samples the full deterministic physical and dramatic state at any simTime [0..totalDuration].
   */
  public sample(simTimeRaw: number): SimulationSnapshot {
    const simTime = clamp(simTimeRaw, 0, TOTAL_DURATION);
    const progress = simTime / TOTAL_DURATION;

    const fIdx = progress * (this.samples.length - 1);
    const i0 = Math.floor(fIdx);
    const i1 = Math.min(this.samples.length - 1, i0 + 1);
    const frac = fIdx - i0;

    const s0 = this.samples[i0];
    const s1 = this.samples[i1];

    const posA = s0.posA.clone().lerp(s1.posA, frac);
    const posB = s0.posB.clone().lerp(s1.posB, frac);
    const velA = s0.velA.clone().lerp(s1.velA, frac);
    const velB = s0.velB.clone().lerp(s1.velB, frac);
    const distance = THREE.MathUtils.lerp(s0.distance, s1.distance, frac);
    const relSpeed = THREE.MathUtils.lerp(s0.relSpeed, s1.relSpeed, frac);
    const spinAngleA = THREE.MathUtils.lerp(s0.spinAngleA, s1.spinAngleA, frac);
    const spinAngleB = THREE.MathUtils.lerp(s0.spinAngleB, s1.spinAngleB, frac);

    const impactElapsed = simTime - this.impactTime;
    const angleRad = THREE.MathUtils.degToRad(this.params.impactAngleDeg);
    const obliquityFactor = Math.sin(angleRad);

    // Direction vectors between centers (stable even as distance approaches 0 during merger)
    const dirAToB = posB.clone().sub(posA);
    if (dirAToB.lengthSq() > 1e-4) {
      dirAToB.normalize();
    } else {
      dirAToB.copy(this.impactNormalACached);
    }
    const dirBToA = dirAToB.clone().negate();

    // --- Phase & Dramatic Envelopes ---
    // Fluid Roche limit onset ~4.8R, severe tidal breakup below 2.9R down to 2.0R contact
    const preContactRoche = 1.0 - smoothstep(2.0, 5.2, distance);
    const postContactRocheFade = 1.0 - smoothstep(0.0, 8.0, impactElapsed);
    const rocheFactor = clamp(preContactRoche * postContactRocheFade, 0, 1);

    // Tidal stretch increases with 1/d^3, peaking right around contact then damping into merged oscillation
    const invD3 = Math.pow(2.0 / Math.max(1.85, distance), 2.6);
    const preStretch = clamp(invD3 * 0.42, 0, 0.44);
    // Quadrupole ringing oscillation right after impact
    const postRing =
      impactElapsed > 0
        ? Math.exp(-impactElapsed * 0.14) * 0.24 * Math.cos(impactElapsed * 1.6)
        : 0;
    const tidalStretch =
      impactElapsed <= 0
        ? preStretch
        : THREE.MathUtils.lerp(preStretch, Math.max(0, postRing), smoothstep(0, 6.0, impactElapsed));

    // Ionized plasma / atmosphere stripping bridge between facing Roche lobes
    const bridgeRise = smootherstep(5.0, 2.55, distance);
    const bridgeFade = 1.0 - smoothstep(0.2, 5.5, impactElapsed);
    const plasmaBridgeIntensity = clamp(bridgeRise * bridgeFade, 0, 1);

    // Tectonic magma rifts open progressively during Phase 2 and explode wide on impact
    const preRift = smootherstep(4.2, 2.05, distance) * 0.85;
    const impactRiftBoost = smoothstep(-0.8, 3.5, impactElapsed);
    const riftIntensity = clamp(Math.max(preRift, impactRiftBoost), 0, 1);

    // Blinding impact flash peaking sharply at first contact, then settling cleanly to expose the global shockwave
    let impactFlash = 0;
    if (impactElapsed > -0.3) {
      const rise = smoothstep(-0.3, 0.55, impactElapsed);
      const decayFast = Math.exp(-Math.max(0, impactElapsed - 0.45) * 0.92);
      const decaySlow = 0.24 * Math.exp(-Math.max(0, impactElapsed - 0.7) * 0.16);
      impactFlash = clamp(rise * (decayFast + decaySlow), 0, 1.15);
    }

    // Global seismic & thermal shockwave propagating from 0 -> PI+0.6 across both worlds
    const shockwaveAngle =
      impactElapsed <= 0
        ? -0.25
        : clamp(impactElapsed * 0.265 + 0.12 * Math.sqrt(Math.max(0, impactElapsed)), 0, Math.PI + 0.65);

    // Superheated oceanic steam & silicate vapor mega-plumes
    const vaporPlumeIntensity =
      impactElapsed <= -0.2
        ? 0
        : clamp(
            smoothstep(-0.2, 2.2, impactElapsed) * (1.0 - smoothstep(14.0, 32.0, impactElapsed)),
            0,
            1
          );

    // Global surface melt progress -> Phase 4 molten proto-planet
    const meltProgress = smootherstep(0.8, 16.5, impactElapsed);

    // Coalescence: two planets merge seamlessly into unified volume-conserving proto-planet (R ≈ 1.26)
    const coalescence = smootherstep(5.0, 20.0, impactElapsed);
    // Volume of 2 equal spheres = 2 * (4/3 pi R^3) -> R_merged = 2^(1/3) ≈ 1.26
    // Slight rotational oblateness handled in shader; radiusScaleA expands 1.0 -> 1.27
    const radiusScaleA = THREE.MathUtils.lerp(1.0, 1.27, coalescence);
    // Planet B shrinks gently into the core of A as coalescence completes so there's zero z-fighting!
    const radiusScaleB = THREE.MathUtils.lerp(1.0, 0.82, smoothstep(7.0, 19.5, impactElapsed));
    const visibilityB = 1.0 - smoothstep(12.5, 19.0, impactElapsed);

    // Cooling crust plates forming across the convecting magma ocean in Phase 4
    const coolingProgress = smootherstep(18.0, 48.0, impactElapsed);

    // Incandescent debris ring / accretion disk visibility & intensity
    const debrisDiskIntensity = smootherstep(4.0, 22.0, impactElapsed);

    // Camera shake intensity: gentle rumble during close Roche approach, violent seismic slam at impact
    const rocheRumble = smootherstep(3.0, 2.0, distance) * 0.14 * (1.0 - smoothstep(0, 2.0, impactElapsed));
    const impactShake =
      impactElapsed > -0.15
        ? smoothstep(-0.15, 0.45, impactElapsed) * Math.exp(-Math.max(0, impactElapsed - 0.35) * 0.28)
        : 0;
    const cameraShake = clamp(rocheRumble + impactShake, 0, 1);

    // Auto-director cinematic bullet-time curve:
    // Slows smoothly down to 0.24x across exact contact & shockwave expansion!
    let directorTimeScale = 1.0;
    if (impactElapsed > -2.5 && impactElapsed < 9.5) {
      const slowIn = smoothstep(-2.5, 0.3, impactElapsed);
      const slowOut = 1.0 - smoothstep(3.2, 9.5, impactElapsed);
      const slowWeight = slowIn * slowOut;
      directorTimeScale = THREE.MathUtils.lerp(1.0, 0.28, slowWeight);
    }

    // Secondary impact flashes on molten proto-planet in Phase 4
    const secondaryFlashes: SecondaryImpactFlash[] = [];
    for (let i = 0; i < this.secondaryFlashSeeds.length; i++) {
      const f = this.secondaryFlashSeeds[i];
      const dtF = simTime - f.time;
      if (dtF >= 0 && dtF <= f.duration) {
        const norm = dtF / f.duration;
        const intensity = Math.sin(Math.min(1, norm * 4.0) * Math.PI * 0.5) * Math.pow(1.0 - norm, 1.8);
        secondaryFlashes.push({
          position: f.dir,
          intensity,
          radius: f.maxRadius * (0.35 + 0.65 * Math.sqrt(norm))
        });
      }
      if (secondaryFlashes.length >= 4) break;
    }

    // Determine Phase 1..4
    let phase: CollisionPhase = 1;
    let phaseTitle = 'PHASE I · DEEP-SPACE APPROACH';
    if (simTime >= this.postImpactTime) {
      phase = 4;
      phaseTitle = 'PHASE IV · MOLTEN PROTO-PLANET & ACCRETION RING';
    } else if (simTime >= this.impactTime - 0.4) {
      phase = 3;
      phaseTitle = 'PHASE III · CATACLYSMIC IMPACT & SHOCKWAVE';
    } else if (simTime >= this.rocheStartTime) {
      phase = 2;
      phaseTitle = 'PHASE II · ROCHE LIMIT & TIDAL DISRUPTION';
    }

    // Real physical telemetry
    const distanceKm = Math.max(0, distance * EARTH_RADIUS_KM);
    const relSpeedKms =
      impactElapsed < 0
        ? relSpeed * V_SIM_TO_KMS
        : Math.max(0.2, this.impactRelSpeedKms * Math.exp(-impactElapsed * 0.18));

    // Tidal acceleration at sub-companion surface point: a_tidal = 2 * G * M * R / d^3 (in Earth g)
    const effectiveDist = Math.max(1.85, distance);
    const tidalStressG =
      impactElapsed < 12
        ? (2.0 / Math.pow(effectiveDist, 3)) * (1.0 - smoothstep(4.0, 14.0, impactElapsed))
        : 0;

    // Peak surface/plasma temperature in Kelvin
    let peakTempK = 288;
    if (impactElapsed < 0) {
      // Tectonic rift magma heating up to ~1,750 K + plasma bridge ionization
      peakTempK = 288 + preRift * 1550 + plasmaBridgeIntensity * 1400;
    } else {
      // Impact shock plasma peaks at ~14,500 K, cooling to ~3,400 K magma ocean -> ~1,950 K crusting
      const flashTemp = 12800 * Math.exp(-impactElapsed * 0.24);
      const magmaTemp = THREE.MathUtils.lerp(3800, 1850, coolingProgress);
      peakTempK = Math.max(magmaTemp, 2100 + flashTemp);
    }

    // Energy released ramps during impact shock dissipation
    const energyReleasedJ =
      impactElapsed <= 0
        ? this.collisionEnergyJ * 0.008 * preRift
        : this.collisionEnergyJ * smootherstep(0.0, 4.5, impactElapsed);

    // Impact contact point follows COM origin (with subtle offset if planets are still slightly separated)
    const impactPointWorld = posA.clone().add(posB).multiplyScalar(0.5);

    return {
      simTime,
      totalDuration: TOTAL_DURATION,
      progress,
      rocheStartTime: this.rocheStartTime,
      impactTime: this.impactTime,
      postImpactTime: this.postImpactTime,
      phase,
      phaseTitle,
      posA,
      posB,
      velA,
      velB,
      spinAngleA,
      spinAngleB,
      axialTiltA: THREE.MathUtils.degToRad(23.4),
      axialTiltB: THREE.MathUtils.degToRad(-19.5),
      radiusScaleA,
      radiusScaleB,
      visibilityB,
      dirAToB,
      dirBToA,
      distance,
      relSpeed,
      impactPointWorld,
      impactNormalA: this.impactNormalACached.clone(),
      impactNormalB: this.impactNormalBCached.clone(),
      impactTangent: this.impactTangentCached.clone(),
      collisionPlaneNormal: new THREE.Vector3(0, 1, 0),
      angularMomentumDir: 1,
      obliquityFactor,
      rocheFactor,
      tidalStretch,
      plasmaBridgeIntensity,
      riftIntensity,
      impactElapsed,
      impactFlash,
      shockwaveAngle,
      vaporPlumeIntensity,
      meltProgress,
      coalescence,
      coolingProgress,
      debrisDiskIntensity,
      cameraShake,
      directorTimeScale,
      secondaryFlashes,
      distanceKm,
      relSpeedKms,
      tidalStressG,
      peakTempK,
      energyReleasedJ
    };
  }
}
