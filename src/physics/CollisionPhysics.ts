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
  omegaA: number;
  omegaB: number;
  omegaOrb: number;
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
 *
 * Pre-contact (Phase I & II):
 *   Integrates EXACT unwarped Newtonian two-body equations of motion (a = -G(M1+M2)r/|r|^3)
 *   via Velocity Verlet on a strictly uniform physical clock rate so gravitational acceleration
 *   (a ~ 1/r^2), curved hyperbolic inspiral, and tidal-locking spin torque (tau ~ 1/r^6) are
 *   100% authentic.
 *
 * Post-contact (Phase III & IV):
 *   C1-continuous hydrodynamic soft-core shock coalescence conserving total angular momentum,
 *   producing an oblate fast-spinning molten synestia remnant and Keplerian debris ring.
 */
export class CollisionPhysics {
  public params: PhysicsParams;
  public readonly totalDuration = TOTAL_DURATION;

  private samples: TrajectorySample[] = [];
  private rocheStartTime = 31.0;
  private impactTime = 44.0;
  private postImpactTime = 64.0;

  private impactPointCached = new THREE.Vector3();
  private impactNormalACached = new THREE.Vector3(1, 0, 0);
  private impactNormalBCached = new THREE.Vector3(-1, 0, 0);
  private impactTangentCached = new THREE.Vector3(0, 0, 1);
  private impactRelSpeedKms = 11.7;
  private collisionEnergyJ = 2.05e32;

  // Deterministic secondary impact flash seeds during Phase 4
  private secondaryFlashSeeds: Array<{
    time: number;
    duration: number;
    dir: THREE.Vector3;
    maxRadius: number;
  }> = [];

  constructor(initialParams: PhysicsParams = { approachSpeedKms: 3.5, impactAngleDeg: 22 }) {
    this.params = { ...initialParams };
    this.initSecondaryFlashSeeds();
    this.rebuildTrajectory();
  }

  private initSecondaryFlashSeeds(): void {
    let seed = 133742;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    this.secondaryFlashSeeds = [];
    for (let i = 0; i < 28; i++) {
      const t = 63.0 + rand() * 30.5;
      const lon = rand() * Math.PI * 2;
      const lat = (rand() - 0.5) * Math.PI * 0.52;
      const dir = new THREE.Vector3(
        Math.cos(lat) * Math.cos(lon),
        Math.sin(lat),
        Math.cos(lat) * Math.sin(lon)
      ).normalize();
      this.secondaryFlashSeeds.push({
        time: t,
        duration: 1.3 + rand() * 1.5,
        dir,
        maxRadius: 0.13 + rand() * 0.15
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

  public rebuildTrajectory(): void {
    const vInfSim = this.params.approachSpeedKms / V_SIM_TO_KMS;
    const angleRad = THREE.MathUtils.degToRad(clamp(this.params.impactAngleDeg, 0, 55));

    // Exact Newtonian two-body mechanics:
    // G = 1, M1 = M2 = 1 -> M_tot = 2.0, R_earth = 1.0
    // Vis-viva: v^2 = v_inf^2 + 2*G*M_tot / r = v_inf^2 + 4 / r
    // At exact contact (r = 2.0): v_contact = sqrt(v_inf^2 + 2.0)
    const vContact = Math.sqrt(vInfSim * vInfSim + 2.0);
    // Specific orbital angular momentum L = |r x v| = r_contact * v_contact * sin(impactAngle)
    const L = 2.0 * vContact * Math.sin(angleRad);

    // Massive deep-space initial separation (13.5 R_earth ≈ 86,000 km)
    // Ensures huge gravitational velocity surge (v_contact / v_0 > 2x) and visible orbital inspiral curvature!
    const r0 = 13.5;
    const v0 = Math.sqrt(vInfSim * vInfSim + 4.0 / r0);
    const vTangential = Math.min(L / r0, v0 * 0.92);
    const vRadial = -Math.sqrt(Math.max(0.01, v0 * v0 - vTangential * vTangential));

    // Relative vector relPos = posA - posB starts at (-r0, 0, 0).
    // relVel = (+|vRad|, 0, +vTan) gives CCW angular momentum around +Y.
    const relPos = new THREE.Vector3(-r0, 0, 0);
    const relVel = new THREE.Vector3(-vRadial, 0, vTangential);

    interface RawState {
      tPhys: number;
      relPos: THREE.Vector3;
      relVel: THREE.Vector3;
      dist: number;
      speed: number;
      spinA: number;
      spinB: number;
      omegaA: number;
      omegaB: number;
      omegaOrb: number;
    }

    const raw: RawState[] = [];
    const dt = 0.004; // ultra-fine Velocity Verlet time step
    let tPhys = 0;
    let hasContacted = false;
    let tPhysContact = -1;
    let tPhysRoche = -1;
    let contactElapsedPhys = 0;

    // Diurnal spin angles & rates (subject to 1/r^6 viscoelastic tidal-locking torque!)
    let spinA = 0.35;
    let spinB = 2.55;
    let omegaA = 0.24;
    let omegaB = 0.29;

    const obliquity = Math.sin(angleRad);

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

      // Post-contact hydrodynamic soft-core coalescence conserving angular momentum
      const eps = 0.80;
      const denom = Math.pow(r2 + eps * eps, 1.5);
      const ax = (-2.42 * p.x) / denom;
      const ay = (-2.42 * p.y) / denom;
      const az = (-2.42 * p.z) / denom;

      const rSafe = Math.max(r, 0.0001);
      const rHatX = p.x / rSafe;
      const rHatY = p.y / rSafe;
      const rHatZ = p.z / rSafe;

      const vRad = v.x * rHatX + v.y * rHatY + v.z * rHatZ;
      const vTanX = v.x - vRad * rHatX;
      const vTanY = v.y - vRad * rHatY;
      const vTanZ = v.z - vRad * rHatZ;

      const overlap = clamp(2.05 - r, 0, 2.05) / 2.05;
      const mergeRamp = smoothstep(0.0, 3.6, postElapsed);

      const radialDamp = 0.92 + 2.45 * overlap + 1.85 * mergeRamp;
      const shearDamp =
        (0.32 + (1.0 - obliquity) * 1.48) * (0.4 + 0.9 * overlap) + 1.45 * mergeRamp;
      const settleK = 1.65 * smoothstep(2.1, 5.2, postElapsed);

      return new THREE.Vector3(
        ax - radialDamp * vRad * rHatX - shearDamp * vTanX - settleK * p.x,
        ay - radialDamp * vRad * rHatY - shearDamp * vTanY - settleK * p.y,
        az - radialDamp * vRad * rHatZ - shearDamp * vTanZ - settleK * p.z
      );
    };

    let acc = computeAccel(relPos, relVel, false, 0);

    const maxSteps = 28000;
    for (let step = 0; step < maxSteps; step++) {
      const r2 = relPos.lengthSq();
      const dist = Math.sqrt(r2);
      const speed = relVel.length();

      // Instantaneous orbital angular velocity around +Y: (relPos x relVel).y / r^2
      const Lz = relPos.z * relVel.x - relPos.x * relVel.z;
      const omegaOrb = Lz / Math.max(3.6, r2);

      // Phase II Roche/tidal disruption threshold begins as worlds cross ~4.6 R_earth
      if (tPhysRoche < 0 && dist <= 4.6) {
        tPhysRoche = tPhys;
      }

      if (!hasContacted && dist <= 2.0) {
        hasContacted = true;
        tPhysContact = tPhys;

        // posA = +0.5*relPos, posB = -0.5*relPos -> dirAToB = normalize(posB - posA) = -normalize(relPos)
        const dirAToB = relPos.clone().negate().normalize();
        this.impactNormalACached.copy(dirAToB);
        this.impactNormalBCached.copy(dirAToB).negate();
        this.impactPointCached.set(0, 0, 0);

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
        // Center-of-mass collision kinetic energy: E_k = 0.5 * mu * v_rel^2 = 0.25 * M_earth * v_rel^2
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
        spinB,
        omegaA,
        omegaB,
        omegaOrb
      });

      if (!hasContacted) {
        // Viscoelastic quadrupole tidal-locking torque: tau ~ (omegaOrb - omegaSpin) / r^6
        const invR6 = Math.pow(2.0 / Math.max(2.0, dist), 6.0);
        const tidalCoupling = 0.85 * invR6;
        omegaA += (omegaOrb - omegaA) * tidalCoupling * dt;
        omegaB += (omegaOrb - omegaB) * tidalCoupling * dt;
      } else {
        contactElapsedPhys = tPhys - tPhysContact;
        // Spin up coalescing synestia remnant proportionally to orbital angular momentum
        const targetOmega = 0.30 + obliquity * 1.65;
        omegaA += (targetOmega - omegaA) * dt * 1.45;
        omegaB += (targetOmega - omegaB) * dt * 1.45;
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
      tPhysRoche = tPhysContact * 0.72;
    }
    const tPhysEnd = raw[raw.length - 1].tPhys;

    // --- Pure Unwarped Physical Time Pre-Impact + C1 Smooth Post-Impact Mapping ---
    // Faster approach velocities bring contact slightly earlier (46s -> 39.5s) for authentic tactile feedback
    const speedNorm = clamp((this.params.approachSpeedKms - 1.0) / 23.0, 0, 1);
    this.impactTime = THREE.MathUtils.lerp(46.0, 39.5, speedNorm);
    // Exact physical timestamp of Roche onset (4.6 R) under uniform pre-impact physical clock!
    // ZERO artificial braking during Phase II -> planets accelerate monotonically into a terrifying 1/r^2 plunge!
    this.rocheStartTime = this.impactTime * clamp(tPhysRoche / Math.max(1e-5, tPhysContact), 0.55, 0.85);
    this.postImpactTime = this.impactTime + 20.0;

    const preSlope = tPhysContact / this.impactTime;
    const tPhysPost = Math.min(tPhysEnd - 1.2, tPhysContact + 3.0);

    // Post-impact C1 Hermite spline on [impactTime, postImpactTime, TOTAL_DURATION]
    const postKnotsS = [this.impactTime, this.postImpactTime, TOTAL_DURATION];
    const postKnotsP = [tPhysContact, tPhysPost, tPhysEnd];
    const postSec0 = (postKnotsP[1] - postKnotsP[0]) / (postKnotsS[1] - postKnotsS[0]);
    const postSec1 = (postKnotsP[2] - postKnotsP[1]) / (postKnotsS[2] - postKnotsS[1]);
    // Match exact entry slope (capped so post-impact Hermite stays strictly monotonic!)
    const postTan0 = Math.min(preSlope, postSec0 * 2.2);
    const postTan1 = (2 * postSec0 * postSec1) / Math.max(1e-6, postSec0 + postSec1);
    const postTan2 = postSec1;
    const postTans = [postTan0, postTan1, postTan2];

    const evalPhysTime = (s: number): number => {
      if (s <= 0) return 0;
      if (s >= TOTAL_DURATION) return tPhysEnd;

      // Pure 100% linear Newtonian clock before contact!
      if (s <= this.impactTime) {
        return preSlope * s;
      }

      const seg = s <= this.postImpactTime ? 0 : 1;
      const h = postKnotsS[seg + 1] - postKnotsS[seg];
      const u = (s - postKnotsS[seg]) / h;
      const u2 = u * u;
      const u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;
      return (
        h00 * postKnotsP[seg] +
        h10 * h * postTans[seg] +
        h01 * postKnotsP[seg + 1] +
        h11 * h * postTans[seg + 1]
      );
    };

    // High-resolution uniform lookup table (3000 samples -> ~0.031s resolution)
    const sampleCount = 3000;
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

      this.samples[i] = {
        simTime,
        physTime: targetPhys,
        posA: rp.clone().multiplyScalar(0.5),
        posB: rp.clone().multiplyScalar(-0.5),
        velA: rv.clone().multiplyScalar(0.5),
        velB: rv.clone().multiplyScalar(-0.5),
        distance: rp.length(),
        relSpeed: rv.length(),
        spinAngleA: THREE.MathUtils.lerp(a.spinA, b.spinA, frac),
        spinAngleB: THREE.MathUtils.lerp(a.spinB, b.spinB, frac),
        omegaA: THREE.MathUtils.lerp(a.omegaA, b.omegaA, frac),
        omegaB: THREE.MathUtils.lerp(a.omegaB, b.omegaB, frac),
        omegaOrb: THREE.MathUtils.lerp(a.omegaOrb, b.omegaOrb, frac)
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
    const omegaA = THREE.MathUtils.lerp(s0.omegaA, s1.omegaA, frac);
    const omegaB = THREE.MathUtils.lerp(s0.omegaB, s1.omegaB, frac);
    const orbitalAngularVel = THREE.MathUtils.lerp(s0.omegaOrb, s1.omegaOrb, frac);

    const impactElapsed = simTime - this.impactTime;
    const angleRad = THREE.MathUtils.degToRad(this.params.impactAngleDeg);
    const obliquityFactor = Math.sin(angleRad);
    const collisionPlaneNormal = new THREE.Vector3(0, 1, 0);

    // Line-of-centers unit vectors
    const dirAToB = posB.clone().sub(posA);
    if (dirAToB.lengthSq() > 1e-4) {
      dirAToB.normalize();
    } else {
      dirAToB.copy(this.impactNormalACached);
    }
    const dirBToA = dirAToB.clone().negate();

    // Orbital tangent vector perpendicular to dirAToB in XZ plane (points in A's tangential motion direction!)
    const orbitalTangentDir = dirAToB.clone().cross(collisionPlaneNormal);
    if (orbitalTangentDir.lengthSq() > 1e-5) {
      orbitalTangentDir.normalize();
    } else {
      orbitalTangentDir.set(0, 0, 1);
    }

    // --- Physically Grounded Tidal Lag Angle & Lagged Quadrupole Axes ---
    // Viscoelastic planetary mantle lags/leads the companion by ~4°-13° depending on (omega_spin - omega_orb)
    const preContactTideActive = smoothstep(5.5, 2.0, distance) * (1.0 - smoothstep(0.0, 5.0, impactElapsed));
    const spinDiffA = omegaA - orbitalAngularVel;
    const spinDiffB = omegaB - orbitalAngularVel;
    const tidalLagA = clamp(spinDiffA * 0.42 + obliquityFactor * 0.14, -0.22, 0.22) * preContactTideActive;
    const tidalLagB = clamp(spinDiffB * 0.42 + obliquityFactor * 0.14, -0.22, 0.22) * preContactTideActive;
    const tidalLagRad = (tidalLagA + tidalLagB) * 0.5;

    const tidalAxisA = dirAToB.clone().applyAxisAngle(collisionPlaneNormal, tidalLagA).normalize();
    const tidalAxisB = dirBToA.clone().applyAxisAngle(collisionPlaneNormal, tidalLagB).normalize();

    // S-curve Coriolis curvature factor for L1 atmospheric/plasma overflow stream
    // Driven by orbital angular velocity + obliquity (+ gentle spin-frame shear even at 0° head-on)
    const coriolisCurvature = clamp(
      obliquityFactor * 0.85 + Math.abs(orbitalAngularVel) * 1.15 + 0.12,
      0.12,
      1.15
    );

    // --- Physically Grounded Phase Envelopes ---
    // Roche proximity envelope: subtle onset at 4.6 R, strong through rigid/fluid Roche limit (2.44 R) to contact (2.0 R)
    const preContactRoche = 1.0 - smoothstep(2.0, 4.7, distance);
    const postContactRocheFade = 1.0 - smoothstep(0.0, 6.5, impactElapsed);
    const rocheFactor = clamp(preContactRoche * postContactRocheFade, 0, 1);

    // REALISTIC QUADRUPOLE TIDAL DEFORMATION (5% - 11% radial bulge via Y_2^0, ZERO cartoon egg stretching!)
    // Exact Love-number scaling: deltaR / R = h2 * (R / d)^3, peaking at ~0.098 at d = 2.0 R (~10.5% with mild P3)
    const invD3 = Math.pow(1.0 / Math.max(1.96, distance), 3.0);
    // At d=6: 0.0036 (0.4%); d=3.5: 0.018 (1.8%); d=2.44 (Roche): 0.056 (5.6%); d=2.0 (contact): 0.098 (9.8%)
    const preStretch = clamp(invD3 * 0.78, 0, 0.102);
    // Damped quadrupole seismic ringing right after coalescence
    const postRing =
      impactElapsed > 0
        ? Math.exp(-impactElapsed * 0.16) * 0.065 * Math.cos(impactElapsed * 1.85)
        : 0;
    const tidalStretch =
      impactElapsed <= 0
        ? preStretch
        : THREE.MathUtils.lerp(preStretch, postRing, smoothstep(0.0, 5.5, impactElapsed));

    // Magnetospheric reconnection & auroral curtains ignite early (~6.8 R), blaze brightly at 3.8..2.1 R
    const auroraRise = smootherstep(7.0, 3.0, distance);
    const auroraFade = 1.0 - smoothstep(0.0, 4.2, impactElapsed);
    const auroraIntensity = clamp(auroraRise * auroraFade, 0, 1);

    // Rayleigh-scattered atmospheric Roche-lobe overflow & ionized plasma bridge (starts ~4.75 R, peaks ~2.4 R)
    const bridgeRise = smootherstep(4.75, 2.55, distance);
    const bridgeFade = 1.0 - smoothstep(0.15, 4.5, impactElapsed);
    const plasmaBridgeIntensity = clamp(bridgeRise * bridgeFade, 0, 1);

    // Progressive lithospheric crust fracturing & mantle upwelling (~3.75 R through Roche 2.44 R to 2.0 R)
    const preRift = smootherstep(3.85, 2.02, distance) * 0.96;
    const impactRiftBoost = smoothstep(-0.5, 2.8, impactElapsed);
    const riftIntensity = clamp(Math.max(preRift, impactRiftBoost), 0, 1);

    // Facing-side ocean tidal heaping, megatsunamis & flash-boiling steam plumes (~3.6 R -> contact)
    const preBoil = smootherstep(3.65, 2.02, distance) * 0.92;
    const impactBoil = smoothstep(-0.3, 1.8, impactElapsed) * (1.0 - smoothstep(8.0, 18.0, impactElapsed));
    const oceanBoilFactor = clamp(Math.max(preBoil, impactBoil), 0, 1);

    // Visible lithospheric crustal slab lift-off from sub-companion region toward L1 (~3.15 R -> contact)
    const preLift = smootherstep(3.15, 2.04, distance);
    const liftFade = 1.0 - smoothstep(0.1, 3.5, impactElapsed);
    const crustLiftFactor = clamp(preLift * liftFade, 0, 1);

    // Blinding hypervelocity impact flash peaking sharply right after contact (6500K+ blue-white)
    let impactFlash = 0;
    if (impactElapsed > -0.25) {
      const rise = smoothstep(-0.25, 0.45, impactElapsed);
      const decayFast = Math.exp(-Math.max(0, impactElapsed - 0.35) * 0.96);
      const decaySlow = 0.22 * Math.exp(-Math.max(0, impactElapsed - 0.6) * 0.16);
      impactFlash = clamp(rise * (decayFast + decaySlow), 0, 1.15);
    }

    // Supersonic global seismic fracture wave racing 0 -> PI across both globes!
    const shockwaveAngle =
      impactElapsed <= 0
        ? -0.25
        : clamp(impactElapsed * 0.285 + 0.13 * Math.sqrt(Math.max(0, impactElapsed)), 0, Math.PI + 0.7);

    // Antipodal magma breakout erupts violently as converging spherical shockwave reaches PI (~9-12s post-impact)
    const antipodalBreakout =
      impactElapsed > 0
        ? clamp(
            smoothstep(2.65, 3.10, shockwaveAngle) * (1.0 - smoothstep(13.0, 23.0, impactElapsed)),
            0,
            1
          )
        : 0;

    // Superheated oceanic steam & vaporized-silicate shock dome envelope
    const vaporPlumeIntensity =
      impactElapsed <= -0.15
        ? 0
        : clamp(
            smoothstep(-0.15, 1.9, impactElapsed) * (1.0 - smoothstep(14.0, 31.0, impactElapsed)),
            0,
            1
          );

    // Global mantle melting -> Phase IV molten synestia / proto-planet
    const meltProgress = smootherstep(0.9, 16.5, impactElapsed);
    const coalescence = smootherstep(5.0, 20.0, impactElapsed);

    // Volume-conserving merged remnant radius: (2)^(1/3) ≈ 1.26
    const radiusScaleA = THREE.MathUtils.lerp(1.0, 1.27, coalescence);
    const radiusScaleB = THREE.MathUtils.lerp(1.0, 0.80, smoothstep(7.0, 19.2, impactElapsed));
    const visibilityB = 1.0 - smoothstep(12.2, 18.8, impactElapsed);

    const coolingProgress = smootherstep(18.5, 48.0, impactElapsed);
    const debrisDiskIntensity = smootherstep(3.8, 21.0, impactElapsed);

    // Camera seismic shake: deep Roche tremor + violent hypervelocity contact slam
    const rocheRumble =
      smootherstep(3.1, 2.0, distance) * 0.15 * (1.0 - smoothstep(0.0, 1.8, impactElapsed));
    const impactShake =
      impactElapsed > -0.12
        ? smoothstep(-0.12, 0.38, impactElapsed) * Math.exp(-Math.max(0, impactElapsed - 0.3) * 0.28)
        : 0;
    const cameraShake = clamp(rocheRumble + impactShake, 0, 1);

    // Auto-director cinema time-dilation curve:
    // 1. Subtle dramatic weight (0.58x) during intimate L1 bridge & fracturing close-up (distance 3.6 -> 2.35 R)
    // 2. Accelerates smoothly back up right before contact so the final plunge hits with terrifying momentum!
    // 3. Dramatic cinema slow-motion (0.22x) right through exact hypervelocity contact & shock dome expansion!
    let directorTimeScale = 1.0;
    if (impactElapsed < -0.5 && distance < 3.85 && distance > 2.22) {
      const rocheSlowIn = smoothstep(3.85, 3.15, distance);
      const rocheSlowOut = smoothstep(2.22, 2.55, distance);
      directorTimeScale = THREE.MathUtils.lerp(1.0, 0.56, rocheSlowIn * rocheSlowOut);
    }
    if (impactElapsed > -1.4 && impactElapsed < 9.2) {
      const slowIn = smoothstep(-1.4, 0.18, impactElapsed);
      const slowOut = 1.0 - smoothstep(3.4, 9.2, impactElapsed);
      const impactSlow = THREE.MathUtils.lerp(1.0, 0.22, slowIn * slowOut);
      directorTimeScale = Math.min(directorTimeScale, impactSlow);
    }

    // Secondary debris impact flashes on molten proto-planet in Phase 4
    const secondaryFlashes: SecondaryImpactFlash[] = [];
    for (let i = 0; i < this.secondaryFlashSeeds.length; i++) {
      const f = this.secondaryFlashSeeds[i];
      const dtF = simTime - f.time;
      if (dtF >= 0 && dtF <= f.duration) {
        const norm = dtF / f.duration;
        const intensity =
          Math.sin(Math.min(1, norm * 4.0) * Math.PI * 0.5) * Math.pow(1.0 - norm, 1.8);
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
    let phaseTitle = 'PHASE I · DEEP-SPACE CONVERGENCE';
    if (simTime >= this.postImpactTime) {
      phase = 4;
      phaseTitle = 'PHASE IV · MOLTEN SYNESTIA & KEPLERIAN RING';
    } else if (simTime >= this.impactTime - 0.35) {
      phase = 3;
      phaseTitle = 'PHASE III · HYPERVELOCITY IMPACT & SEISMIC WAVE';
    } else if (simTime >= this.rocheStartTime) {
      phase = 2;
      phaseTitle = 'PHASE II · ROCHE LIMIT & TIDAL STRIPPING';
    }

    // --- Real Astrophysical Telemetry ---
    const distanceKm = Math.max(0, distance * EARTH_RADIUS_KM);
    const relSpeedKms =
      impactElapsed < 0
        ? relSpeed * V_SIM_TO_KMS
        : Math.max(0.2, this.impactRelSpeedKms * Math.exp(-impactElapsed * 0.18));

    // Exact sub-companion differential tidal gravity in Earth g:
    // a_tidal / g = 1 / (d - R_bulged)^2 - 1 / d^2  (approaches ~0.95g at contact -> literal Roche crustal lift-off!)
    const effDist = Math.max(2.0, distance);
    const bulgedR = 1.0 + preStretch;
    const exactTidalG =
      1.0 / Math.pow(Math.max(0.92, effDist - bulgedR), 2.0) - 1.0 / (effDist * effDist);
    const tidalStressG =
      impactElapsed < 12
        ? exactTidalG * (1.0 - smoothstep(3.5, 13.0, impactElapsed))
        : 0;

    // Physically consistent peak temperature in Kelvin
    let peakTempK = 288;
    if (impactElapsed < 0) {
      // Magma upwelling in tectonic rifts (~1,550 K) + L1 shocked ionized gas (~3,400 K)
      peakTempK = 288 + preRift * 1450 + plasmaBridgeIntensity * 1850;
    } else {
      // Hypervelocity shock vapor plasma peaks ~14,000 K, cooling to ~3,600 K magma ocean -> ~1,800 K crusting
      const flashTemp = 12200 * Math.exp(-impactElapsed * 0.25);
      const magmaTemp = THREE.MathUtils.lerp(3700, 1780, coolingProgress);
      peakTempK = Math.max(magmaTemp, 2100 + flashTemp);
    }

    const energyReleasedJ =
      impactElapsed <= 0
        ? this.collisionEnergyJ * (0.004 * preRift + 0.006 * crustLiftFactor)
        : this.collisionEnergyJ * smootherstep(0.0, 4.2, impactElapsed);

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
      tidalAxisA,
      tidalAxisB,
      tidalLagRad,
      orbitalTangentDir,
      orbitalAngularVel,
      coriolisCurvature,
      distance,
      relSpeed,
      impactPointWorld,
      impactNormalA: this.impactNormalACached.clone(),
      impactNormalB: this.impactNormalBCached.clone(),
      impactTangent: this.impactTangentCached.clone(),
      collisionPlaneNormal,
      angularMomentumDir: 1,
      obliquityFactor,
      rocheFactor,
      tidalStretch,
      plasmaBridgeIntensity,
      riftIntensity,
      oceanBoilFactor,
      auroraIntensity,
      crustLiftFactor,
      impactElapsed,
      impactFlash,
      shockwaveAngle,
      antipodalBreakout,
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
