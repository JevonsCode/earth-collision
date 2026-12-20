import * as THREE from 'three';
import { GLSL_BLACKBODY, GLSL_NOISE } from '../shaders/glslCommon';
import { QualityConfig, SimulationSnapshot } from '../types';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Shared particle spawn math for live GPGPU stepping & instant analytical scrubbing
const PARTICLE_SPAWN_COMMON = /* glsl */ `
void makeBasis(vec3 n, out vec3 t, out vec3 b) {
  vec3 up = abs(n.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  t = normalize(cross(up, n));
  b = cross(n, t);
}

// Decorrelated hash helpers so spawn-delay/gate (seed.g) NEVER biases spatial angles!
float seedHash(vec3 s, vec3 k) {
  return fract(sin(dot(s, k)) * 43758.5453123);
}

void computeSpawnState(
  vec4 seed,
  vec3 posA,
  vec3 posB,
  vec3 dirAToB,
  vec3 orbitalTan,
  vec3 impactPoint,
  vec3 impactNormalA,
  vec3 impactTangent,
  float coriolisAmp,
  float obliquity,
  float relSpeed,
  float timeSalt,
  out vec3 outPos,
  out vec3 outVel,
  out float outTempK
) {
  float pClass = seed.r;
  // Independent decorrelated random variables in [0, 1) — NEVER coupled to spawn gate seed.g!
  float rAz   = seedHash(seed.gba, vec3(127.1, 311.7, 74.7));
  float rPol  = seedHash(seed.gba, vec3(269.5, 183.3, 246.1));
  float rSpd  = seedHash(seed.gba, vec3(113.5, 271.9, 124.6));
  float rSide = seedHash(seed.gba, vec3(419.2, 171.3, 331.9));
  float rC    = seed.a;

  float az = rAz * 6.2831853 + timeSalt * 0.65;
  vec3 bT, bB;
  makeBasis(impactNormalA, bT, bB);

  if (pClass < 0.16) {
    // Class 0: Phase II S-Curved Coriolis Atmospheric Roche-Lobe Overflow & Ionized Plasma Stream
    float fromB = step(0.5, rSide);
    vec3 originCenter = mix(posA, posB, fromB);
    vec3 towardOther = mix(dirAToB, -dirAToB, fromB);
    vec3 coriolisPush = mix(orbitalTan, -orbitalTan, fromB);
    vec3 tL, bL;
    makeBasis(towardOther, tL, bL);

    float coneAngle = 0.10 + rPol * 0.62;
    vec3 surfDir = normalize(
      towardOther * cos(coneAngle) +
      (tL * cos(az) + bL * sin(az)) * sin(coneAngle)
    );
    outPos = originCenter + surfDir * (1.04 + rSpd * 0.14);

    // Launch with Coriolis forward orbital momentum + helical spiral shear toward L1!
    vec3 swirl = (-tL * sin(az) + bL * cos(az)) * (0.24 + rSpd * 0.34);
    outVel = towardOther * (0.95 + rSpd * 1.05)
           + coriolisPush * (coriolisAmp * 2.65)
           + swirl;
    outTempK = 4600.0 + rC * 4400.0;
  } else if (pClass < 0.24) {
    // Class 1: Pre-Impact Boiling Ocean Steam Plumes & Lifted Crustal Spall (360° organic distribution!)
    float fromB = step(0.5, rSide);
    vec3 originCenter = mix(posA, posB, fromB);
    vec3 towardOther = mix(dirAToB, -dirAToB, fromB);
    vec3 coriolisPush = mix(orbitalTan, -orbitalTan, fromB);
    vec3 tL, bL;
    makeBasis(towardOther, tL, bL);

    float coneAngle = 0.10 + rPol * 0.78;
    vec3 surfDir = normalize(
      towardOther * cos(coneAngle) +
      (tL * cos(az) + bL * sin(az)) * sin(coneAngle)
    );
    outPos = originCenter + surfDir * (1.02 + rSpd * 0.08);
    outVel = surfDir * (0.28 + rSpd * 0.36) + towardOther * (0.32 + rC * 0.42) + coriolisPush * (coriolisAmp * 0.95);
    outTempK = 1550.0 + rC * 1650.0;
  } else if (pClass < 0.54) {
    // Class 2: Shattered Crustal Slabs & Cooling Proto-Lunar Boulders (full 360° curtain!)
    float inCurtain = step(0.28, rPol);
    float jetSpeed = (1.12 + rSpd * 1.48) * (0.8 + relSpeed * 0.14);

    if (inCurtain > 0.5) {
      vec3 radialDir = bT * cos(az) + bB * sin(az);
      float coneBias = (rSide - 0.5) * 0.88;
      vec3 launchDir = normalize(radialDir + impactNormalA * coneBias);

      outPos = impactPoint + launchDir * (0.55 + rSpd * 0.72);
      vec3 xzDir = normalize(vec3(outPos.x, 0.0, outPos.z) + vec3(1e-4, 0.0, 0.0));
      vec3 orbitTan = vec3(-xzDir.z, 0.0, xzDir.x);
      float orbitBias = 0.58 + obliquity * 0.96;

      outVel = launchDir * (jetSpeed * 0.62)
             + orbitTan * (0.80 + rPol * 0.66) * orbitBias
             + impactTangent * obliquity * 0.45;
    } else {
      float onB = step(0.5, rSide);
      vec3 cCenter = mix(posA, posB, onB);
      float z = rPol * 2.0 - 1.0;
      float rr = sqrt(max(0.0, 1.0 - z * z));
      vec3 sphereDir = vec3(rr * cos(az), z, rr * sin(az));
      outPos = cCenter + sphereDir * 1.04;
      vec3 orbitTan = normalize(vec3(-sphereDir.z, 0.0, sphereDir.x) + vec3(1e-4, 0.0, 0.0));
      outVel = sphereDir * (0.76 + rSpd * 1.04) + orbitTan * (0.64 + obliquity * 0.76);
    }
    outTempK = 1850.0 + rC * 2150.0;
  } else if (pClass < 0.82) {
    // Class 3: Hypervelocity Incandescent Molten Ejecta Streaks & Boulder Streams (full 360°!)
    vec3 radialDir = bT * cos(az) + bB * sin(az);
    float spread = (rPol - 0.5) * 1.12;
    vec3 launchDir = normalize(radialDir + impactNormalA * spread + vec3(0.0, (rSide - 0.5) * 0.48, 0.0));

    outPos = impactPoint + launchDir * (0.36 + rSpd * 0.64);
    vec3 xzDir = normalize(vec3(outPos.x, 0.0, outPos.z) + vec3(1e-4, 0.0, 0.0));
    vec3 orbitTan = vec3(-xzDir.z, 0.0, xzDir.x);

    float ejectMag = (1.12 + rSpd * 1.65) * (0.84 + relSpeed * 0.14);
    outVel = launchDir * (ejectMag * 0.66) + orbitTan * (0.86 + rPol * 0.70) * (0.66 + obliquity * 0.86);
    outTempK = 3200.0 + rC * 4200.0;
  } else {
    // Class 4: Soft Volumetric Silicate Vapor Plumes & Phase IV Glowing Dust Veil (full 360°!)
    float onB = step(0.5, rSide);
    vec3 cCenter = mix(posA, posB, onB);
    vec3 impNorm = mix(impactNormalA, -impactNormalA, onB);
    vec3 tI, bI;
    makeBasis(impNorm, tI, bI);

    float polar = 0.22 + rPol * 1.68;
    vec3 surfDir = normalize(impNorm * cos(polar) + (tI * cos(az) + bI * sin(az)) * sin(polar));
    outPos = cCenter + surfDir * (1.03 + rSpd * 0.22);

    vec3 radialOut = normalize(outPos - impactPoint + vec3(1e-4));
    outVel = radialOut * (1.18 + rSpd * 1.62) + vec3(-radialOut.z, 0.0, radialOut.x) * (0.36 + obliquity * 0.58);
    outTempK = 2600.0 + rC * 3800.0;
  }
}
`;

// --- GPGPU Velocity & Temperature Integration Pass ---
const GPGPU_VEL_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform sampler2D uPosTex;
uniform sampler2D uVelTex;
uniform sampler2D uSeedTex;

uniform float uDt;
uniform float uSimTime;
uniform float uImpactElapsed;
uniform float uRocheFactor;
uniform float uOceanBoil;
uniform float uCoriolisAmp;
uniform float uCoalescence;
uniform float uDebrisDisk;
uniform float uCooling;
uniform float uObliquity;
uniform float uRelSpeed;

uniform vec3 uPosA;
uniform vec3 uPosB;
uniform vec3 uDirAToB;
uniform vec3 uOrbitalTan;
uniform vec3 uImpactPoint;
uniform vec3 uImpactNormalA;
uniform vec3 uImpactTangent;

${PARTICLE_SPAWN_COMMON}

void main() {
  vec4 posData = texture2D(uPosTex, vUv);
  vec4 velData = texture2D(uVelTex, vUv);
  vec4 seed    = texture2D(uSeedTex, vUv);

  float pClass = seed.r;
  float life   = posData.w;
  vec3 pos     = posData.xyz;
  vec3 vel     = velData.xyz;
  float tempK  = velData.w;

  bool isRocheClass = pClass < 0.16;
  bool isBoilClass  = pClass >= 0.16 && pClass < 0.24;
  bool shouldBeActive = false;

  if (isRocheClass) {
    float rocheGate = smoothstep(0.05, 0.86, uRocheFactor);
    shouldBeActive = (uRocheFactor > 0.05) && (seed.g < rocheGate) && (uImpactElapsed < 5.0);
  } else if (isBoilClass) {
    float boilGate = smoothstep(0.08, 0.90, uOceanBoil);
    shouldBeActive = ((uOceanBoil > 0.08 && seed.g < boilGate) || uImpactElapsed >= 0.0) && (uImpactElapsed < 14.0);
  } else {
    float spawnDelay = pow(seed.g, 1.72) * 6.5;
    shouldBeActive = (uImpactElapsed >= spawnDelay);
  }

  if (!shouldBeActive) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 600.0);
    return;
  }

  bool recyclePre = (isRocheClass || isBoilClass)
    && (life > (isRocheClass ? 3.2 : 2.8) + seed.a * 2.0 || length(pos - uImpactPoint) > 6.5);

  if (life < 0.0 || recyclePre) {
    vec3 spPos, spVel;
    float spTemp;
    computeSpawnState(
      seed, uPosA, uPosB, uDirAToB, uOrbitalTan, uImpactPoint, uImpactNormalA, uImpactTangent,
      uCoriolisAmp, uObliquity, uRelSpeed, uSimTime,
      spPos, spVel, spTemp
    );
    gl_FragColor = vec4(spVel, spTemp);
    return;
  }

  // Genuine Two-Body -> Coalesced Central Gravity
  float dt = min(uDt, 0.05);
  float soft2 = 0.26;
  float mA = mix(1.0, 2.0, uCoalescence);
  float mB = mix(1.0, 0.0, uCoalescence);

  vec3 dA = uPosA - pos;
  float rA2 = dot(dA, dA) + soft2;
  vec3 acc = dA * (mA / (rA2 * sqrt(rA2)));

  if (mB > 0.001) {
    vec3 dB = uPosB - pos;
    float rB2 = dot(dB, dB) + soft2;
    acc += dB * (mB / (rB2 * sqrt(rB2)));
  }

  vec3 com = mix((uPosA + uPosB) * 0.5, uPosA, uCoalescence);
  vec3 rel = pos - com;
  float rDist = length(rel);

  if (isRocheClass || isBoilClass) {
    // Guide atmospheric overflow & boiling plumes along the S-curved L1 Coriolis channel!
    float axialProj = dot(rel, uDirAToB);
    float halfSpan = max(0.5, length(uPosB - uPosA) * 0.5);
    float axialT = clamp(axialProj / halfSpan, -1.0, 1.0);
    float targetZ = -sin(axialT * 3.14159265) * uCoriolisAmp * max(0.9, halfSpan * 2.0 - 0.9);
    vec3 spineTarget = com + uDirAToB * (axialProj * 0.82) + uOrbitalTan * targetZ;

    acc += (spineTarget - pos) * (isRocheClass ? 1.15 : 0.45) * max(0.15, uRocheFactor);
    vel += acc * dt;
    vel *= exp((isRocheClass ? -0.22 : -0.35) * dt);
    tempK = mix(tempK, isRocheClass ? 3400.0 : 1550.0, dt * 0.35);
  } else {
    // Phase III -> IV Multi-Scale Keplerian Accretion Disk Circularization & Proto-Lunar Ringlets!
    float diskStrength = uDebrisDisk * (pClass < 0.82 ? 1.0 : 0.62);
    float rXZ = length(rel.xz);

    if (diskStrength > 0.01 && rXZ > 1.25 && rDist < 12.8) {
      float planeDamp = (pClass >= 0.82 ? 0.34 : 0.55) * diskStrength;
      acc.y += -rel.y * ((pClass >= 0.82 ? 0.25 : 0.46) * diskStrength) - vel.y * planeDamp;

      vec2 radXZ = rel.xz / max(0.01, rXZ);
      vec2 tanXZ = vec2(-radXZ.y, radXZ.x);
      float targetOrbitR = clamp(rXZ, 1.98, 9.2);
      float vKep = sqrt(2.0 / targetOrbitR);
      float vCurTan = dot(vel.xz, tanXZ);
      float vCurRad = dot(vel.xz, radXZ);

      acc.xz += -radXZ * (vCurRad * 0.40 * diskStrength)
              + tanXZ * ((vKep - vCurTan) * 0.48 * diskStrength);
    }

    if (pClass >= 0.82) {
      vel *= exp(-0.18 * dt);
    }

    vel += acc * dt;

    if (rDist > 12.2 && pClass < 0.82) {
      vel -= normalize(rel) * (rDist - 12.2) * 0.35 * dt;
    }

    float coreR = mix(0.95, 1.30, uCoalescence);
    if (rDist < coreR && life > 0.8) {
      vec3 outN = normalize(rel + vec3(0.001));
      vec3 tanDir = normalize(vec3(-outN.z, 0.0, outN.x) + vec3(0.001));
      vel = outN * (0.55 + seed.a * 0.65) + tanDir * (1.08 + seed.b * 0.45);
      tempK = max(tempK, 3900.0);
    }

    // Physical radiative blackbody cooling + synestia thermal irradiation
    float radEquilK = mix(2450.0, 1220.0, uCooling) / sqrt(max(1.0, rDist * 0.64));
    float coolRate = (pClass < 0.54) ? 0.36 : (pClass < 0.82 ? 0.18 : 0.25);
    float Tnorm = clamp(tempK / 4500.0, 0.1, 2.8);
    tempK -= coolRate * (Tnorm * Tnorm * Tnorm) * 1620.0 * dt;
    tempK = max(tempK, radEquilK * (pClass < 0.54 ? 0.52 : 0.90));
    tempK = clamp(tempK, 560.0, 11500.0);
  }

  gl_FragColor = vec4(vel, tempK);
}
`;

// --- GPGPU Position Update Pass ---
const GPGPU_POS_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform sampler2D uPosTex;
uniform sampler2D uVelTex;
uniform sampler2D uSeedTex;

uniform float uDt;
uniform float uSimTime;
uniform float uImpactElapsed;
uniform float uRocheFactor;
uniform float uOceanBoil;
uniform float uCoriolisAmp;
uniform float uCoalescence;
uniform float uObliquity;
uniform float uRelSpeed;

uniform vec3 uPosA;
uniform vec3 uPosB;
uniform vec3 uDirAToB;
uniform vec3 uOrbitalTan;
uniform vec3 uImpactPoint;
uniform vec3 uImpactNormalA;
uniform vec3 uImpactTangent;

${PARTICLE_SPAWN_COMMON}

void main() {
  vec4 posData = texture2D(uPosTex, vUv);
  vec4 velData = texture2D(uVelTex, vUv);
  vec4 seed    = texture2D(uSeedTex, vUv);

  float pClass = seed.r;
  float life   = posData.w;
  vec3 pos     = posData.xyz;
  vec3 vel     = velData.xyz;

  bool isRocheClass = pClass < 0.16;
  bool isBoilClass  = pClass >= 0.16 && pClass < 0.24;
  bool shouldBeActive = false;

  if (isRocheClass) {
    float rocheGate = smoothstep(0.05, 0.86, uRocheFactor);
    shouldBeActive = (uRocheFactor > 0.05) && (seed.g < rocheGate) && (uImpactElapsed < 5.0);
  } else if (isBoilClass) {
    float boilGate = smoothstep(0.08, 0.90, uOceanBoil);
    shouldBeActive = ((uOceanBoil > 0.08 && seed.g < boilGate) || uImpactElapsed >= 0.0) && (uImpactElapsed < 14.0);
  } else {
    float spawnDelay = pow(seed.g, 1.72) * 6.5;
    shouldBeActive = (uImpactElapsed >= spawnDelay);
  }

  if (!shouldBeActive) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, -1.0);
    return;
  }

  bool recyclePre = (isRocheClass || isBoilClass)
    && (life > (isRocheClass ? 3.2 : 2.8) + seed.a * 2.0 || length(pos - uImpactPoint) > 6.5);

  if (life < 0.0 || recyclePre) {
    vec3 spPos, spVel;
    float spTemp;
    computeSpawnState(
      seed, uPosA, uPosB, uDirAToB, uOrbitalTan, uImpactPoint, uImpactNormalA, uImpactTangent,
      uCoriolisAmp, uObliquity, uRelSpeed, uSimTime,
      spPos, spVel, spTemp
    );
    gl_FragColor = vec4(spPos, 0.001);
    return;
  }

  float dt = min(uDt, 0.05);
  vec3 nextPos = pos + vel * dt;

  vec3 com = mix((uPosA + uPosB) * 0.5, uPosA, uCoalescence);
  vec3 rel = nextPos - com;
  float coreR = mix(0.95, 1.30, uCoalescence);
  float rDist = length(rel);
  if (!isRocheClass && !isBoilClass && rDist < coreR && life > 0.8) {
    nextPos = com + normalize(rel + vec3(0.001)) * (coreR + 0.04);
  }

  gl_FragColor = vec4(nextPos, life + dt);
}
`;

// --- Analytical Instant-Scrub Seed Pass (for deterministic jumping & scrubbing!) ---
const GPGPU_SCRUB_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform sampler2D uSeedTex;
uniform float uWriteVel; // 0 = pos+life, 1 = vel+tempK

uniform float uSimTime;
uniform float uImpactElapsed;
uniform float uRocheFactor;
uniform float uOceanBoil;
uniform float uCoriolisAmp;
uniform float uCoalescence;
uniform float uDebrisDisk;
uniform float uCooling;
uniform float uObliquity;
uniform float uRelSpeed;

uniform vec3 uPosA;
uniform vec3 uPosB;
uniform vec3 uDirAToB;
uniform vec3 uOrbitalTan;
uniform vec3 uImpactPoint;
uniform vec3 uImpactNormalA;
uniform vec3 uImpactTangent;

${PARTICLE_SPAWN_COMMON}

void main() {
  vec4 seed = texture2D(uSeedTex, vUv);
  float pClass = seed.r;
  bool isRocheClass = pClass < 0.16;
  bool isBoilClass  = pClass >= 0.16 && pClass < 0.24;

  if (isRocheClass) {
    float rocheGate = smoothstep(0.05, 0.86, uRocheFactor);
    if (uRocheFactor <= 0.05 || seed.g >= rocheGate || uImpactElapsed >= 5.0) {
      gl_FragColor = uWriteVel > 0.5 ? vec4(0.0, 0.0, 0.0, 600.0) : vec4(0.0, 0.0, 0.0, -1.0);
      return;
    }

    // Place smoothly along the S-curved Coriolis L1 atmospheric/plasma bridge (100% decorrelated hashes!)
    float hPhase = seedHash(seed.gba, vec3(91.7, 217.3, 149.1));
    float hAng   = seedHash(seed.gba, vec3(127.1, 311.7, 74.7));
    float hRad   = seedHash(seed.gba, vec3(269.5, 183.3, 246.1));
    float hSide  = seedHash(seed.gba, vec3(419.2, 171.3, 331.9));

    float phase = fract(hPhase + uSimTime * 0.24);
    float fromB = step(0.5, hSide);
    float signSide = fromB > 0.5 ? 1.0 : -1.0;

    // Axial coordinate t along bridge: -1 at Planet A -> 0 at L1 <- +1 at Planet B
    float axialT = signSide * (1.0 - phase * 1.08);
    vec3 com = (uPosA + uPosB) * 0.5;
    float bridgeLen = max(0.8, length(uPosB - uPosA) - 0.95);
    float sCurveZ = -sin(axialT * 3.14159265) * (1.0 - 0.14 * axialT * axialT) * uCoriolisAmp * bridgeLen;
    float dCurveDt = -3.14159265 * cos(axialT * 3.14159265) * uCoriolisAmp * bridgeLen;

    vec3 spine = com + uDirAToB * (axialT * 0.5 * bridgeLen) + uOrbitalTan * sCurveZ;
    vec3 tangent = normalize(uDirAToB * (0.5 * bridgeLen) + uOrbitalTan * dCurveDt) * (-signSide);
    vec3 tL, bL;
    makeBasis(tangent, tL, bL);

    float pinchR = (0.16 + 0.62 * abs(axialT) * abs(axialT)) * sqrt(hRad);
    float ang = hAng * 6.2831853 + phase * 3.8 + uSimTime * 1.15;

    vec3 pos = spine + (tL * cos(ang) + bL * sin(ang)) * pinchR;
    vec3 vel = tangent * (1.05 + seed.a * 0.85) + (-tL * sin(ang) + bL * cos(ang)) * 0.30;
    float tempK = 4600.0 + seed.a * 4200.0;

    gl_FragColor = uWriteVel > 0.5 ? vec4(vel, tempK) : vec4(pos, phase * 3.2 + 0.05);
    return;
  }

  if (isBoilClass) {
    float boilGate = smoothstep(0.08, 0.90, uOceanBoil);
    if (((uOceanBoil <= 0.08 || seed.g >= boilGate) && uImpactElapsed < 0.0) || uImpactElapsed >= 14.0) {
      gl_FragColor = uWriteVel > 0.5 ? vec4(0.0, 0.0, 0.0, 600.0) : vec4(0.0, 0.0, 0.0, -1.0);
      return;
    }

    // Fully decorrelated organic boiling steam plumes hugging the fractured facing hemispheres!
    float hPhase = seedHash(seed.gba, vec3(91.7, 217.3, 149.1));
    float hAz    = seedHash(seed.gba, vec3(127.1, 311.7, 74.7));
    float hPol   = seedHash(seed.gba, vec3(269.5, 183.3, 246.1));
    float hSide  = seedHash(seed.gba, vec3(419.2, 171.3, 331.9));

    float phase = fract(hPhase + uSimTime * 0.20);
    float fromB = step(0.5, hSide);
    vec3 originCenter = mix(uPosA, uPosB, fromB);
    vec3 towardOther = mix(uDirAToB, -uDirAToB, fromB);
    vec3 coriolisPush = mix(uOrbitalTan, -uOrbitalTan, fromB);
    vec3 tL, bL;
    makeBasis(towardOther, tL, bL);

    float az = hAz * 6.2831853;
    float coneAng = 0.06 + hPol * 0.62;
    vec3 surfDir = normalize(towardOther * cos(coneAng) + (tL * cos(az) + bL * sin(az)) * sin(coneAng));
    // Hug close to the boiling sub-companion oceans & fractured lithosphere (never drift far into space!)
    float lift = 1.015 + phase * (0.06 + 0.09 * uRocheFactor);
    vec3 pos = originCenter + surfDir * lift + coriolisPush * (phase * uCoriolisAmp * 0.14);
    vec3 vel = surfDir * 0.16 + towardOther * 0.24 + coriolisPush * (uCoriolisAmp * 0.55);
    float tempK = 1450.0 + seed.a * 1650.0;

    gl_FragColor = uWriteVel > 0.5 ? vec4(vel, tempK) : vec4(pos, phase * 2.6 + 0.05);
    return;
  }

  // Phase III & IV Impact Ejecta -> Multi-Scale Keplerian Accretion Ring
  float spawnDelay = pow(seed.g, 1.72) * 6.5;
  float age = uImpactElapsed - spawnDelay;
  if (age <= 0.0) {
    gl_FragColor = uWriteVel > 0.5 ? vec4(0.0, 0.0, 0.0, 600.0) : vec4(0.0, 0.0, 0.0, -1.0);
    return;
  }

  vec3 spPos, spVel;
  float spTemp;
  computeSpawnState(
    seed, uPosA, uPosB, uDirAToB, uOrbitalTan, uImpactPoint, uImpactNormalA, uImpactTangent,
    uCoriolisAmp, uObliquity, uRelSpeed, spawnDelay,
    spPos, spVel, spTemp
  );

  float tBall = min(age, 12.0);
  vec3 dragPos = spPos + spVel * (tBall * exp(-tBall * 0.074));
  vec3 dragVel = spVel * exp(-tBall * 0.115);

  // Multi-scale Keplerian debris ring with resonant proto-lunar ringlets + broad silicate dust veil!
  float ringR;
  if (pClass < 0.54 && fract(seed.b * 7.3) < 0.42) {
    // Cluster ~42% of crustal boulders into 3 resonant proto-lunar aggregation ringlets!
    float rPick = floor(fract(seed.a * 11.9) * 3.0);
    float bandCenter = rPick < 0.5 ? 2.68 : (rPick < 1.5 ? 4.18 : 5.88);
    ringR = bandCenter + (seed.b - 0.5) * 0.52;
  } else {
    ringR = 2.02 + pow(seed.b, 1.22) * (6.9 + uObliquity * 2.2) + (seed.a - 0.5) * 1.15;
  }
  ringR = max(1.90, ringR);

  float omega = sqrt(2.0 / (ringR * ringR * ringR));
  float hOrbitAz = seedHash(seed.gba, vec3(127.1, 311.7, 74.7));
  float theta = hOrbitAz * 6.2831853 + age * omega * 0.58 + log(ringR) * 1.95;
  float diskThickness = (0.10 + 0.34 * (ringR / 9.0)) * (pClass >= 0.82 ? 1.95 : 1.0);
  float yOff = (fract(seed.a * 19.7) - 0.5) * 2.0 * diskThickness * (1.0 - uDebrisDisk * 0.40);

  float ecc = 0.032 * sin(theta * 2.0 - ringR * 1.5);
  float rActual = ringR * (1.0 + ecc);
  vec3 com = mix((uPosA + uPosB) * 0.5, uPosA, uCoalescence);

  vec3 orbitPos = com + vec3(cos(theta) * rActual, yOff, sin(theta) * rActual);
  float vKep = sqrt(2.0 / max(1.6, rActual));
  vec3 orbitVel = vec3(-sin(theta) * vKep, -yOff * 0.08, cos(theta) * vKep);

  float ringBlend = smoothstep(3.4, 17.0, age) * clamp(uDebrisDisk * 1.15, 0.0, 1.0);
  vec3 finalPos = mix(dragPos, orbitPos, ringBlend);
  vec3 finalVel = mix(dragVel, orbitVel, ringBlend);

  float coreR = mix(0.95, 1.32, uCoalescence);
  vec3 rel = finalPos - com;
  if (length(rel) < coreR) {
    finalPos = com + normalize(rel + vec3(0.01)) * (coreR + 0.12 + seed.a * 0.35);
  }

  float coolTau = (pClass < 0.54) ? 7.5 : (pClass < 0.82 ? 14.5 : 9.0);
  float eqTemp = mix(2450.0, 1180.0, uCooling) / sqrt(max(1.0, length(finalPos - com) * 0.65));
  float cooledT = eqTemp * (pClass < 0.54 ? 0.52 : 0.90) + (spTemp - eqTemp) * exp(-age / coolTau);
  cooledT = clamp(cooledT, 560.0, 11500.0);

  gl_FragColor = uWriteVel > 0.5 ? vec4(finalVel, cooledT) : vec4(finalPos, age);
}
`;

// --- Cinema-Grade Zero-Square Particle Render Vertex & Fragment Shaders ---
const RENDER_PARTICLE_VERT = /* glsl */ `
precision highp float;

attribute vec2 aRefUv;

uniform sampler2D uPosTex;
uniform sampler2D uVelTex;
uniform sampler2D uSeedTex;

uniform float uPixelRatio;
uniform float uViewportHeight;
uniform float uImpactFlash;
uniform float uVaporFade;

varying float vClass;
varying float vTempK;
varying float vLife;
varying float vSeedA;
varying float vSeedB;
varying float vSeedC;
varying float vCamDist;
varying float vPointSizePx;
varying vec2  vScreenDir;   // True screen-space velocity unit direction in gl_PointCoord space!
varying float vStreakMag;   // Projected motion-streak elongation (0..1)
varying vec3  vWorldPos;

void main() {
  vec4 posData = texture2D(uPosTex, aRefUv);
  vec4 velData = texture2D(uVelTex, aRefUv);
  vec4 seed    = texture2D(uSeedTex, aRefUv);

  vLife  = posData.w;
  vClass = seed.r;
  vSeedA = seed.g;
  vSeedB = seed.b;
  vSeedC = seed.a;
  vTempK = velData.w;
  vWorldPos = posData.xyz;

  if (vLife < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vPointSizePx = 0.0;
    vScreenDir = vec2(1.0, 0.0);
    vStreakMag = 0.0;
    vCamDist = 100.0;
    return;
  }

  vec4 mvPos = modelViewMatrix * vec4(posData.xyz, 1.0);
  vec4 clipPos = projectionMatrix * mvPos;
  gl_Position = clipPos;

  float dist = max(0.35, -mvPos.z);
  vCamDist = dist;

  // Project velocity vector into screen space for true motion-aligned velocity streaks!
  vec3 vel = velData.xyz;
  float speed = length(vel);
  vec4 clipNext = projectionMatrix * (modelViewMatrix * vec4(posData.xyz + vel * 0.08, 1.0));
  vec2 ndcNow  = clipPos.xy / max(0.0001, clipPos.w);
  vec2 ndcNext = clipNext.xy / max(0.0001, clipNext.w);
  vec2 screenVel = ndcNext - ndcNow;
  float screenSpeed = length(screenVel);
  if (screenSpeed > 1e-5) {
    // Flip Y because gl_PointCoord.y increases downward while NDC.y increases upward!
    vScreenDir = normalize(vec2(screenVel.x, -screenVel.y));
  } else {
    vScreenDir = vec2(cos(vSeedA * 6.283), sin(vSeedA * 6.283));
  }
  vStreakMag = clamp(speed * 0.42 * smoothstep(0.0005, 0.018, screenSpeed), 0.0, 1.0);

  float baseSize;
  float maxPx;

  if (vClass < 0.16) {
    // Class 0: S-curved L1 ionized atmosphere & plasma streak filaments
    baseSize = (0.044 + vSeedC * 0.068) * (1.0 + vStreakMag * 0.65);
    maxPx = 18.0;
  } else if (vClass < 0.24) {
    // Class 1: Pre-impact boiling ocean steam puffs & lifted regolith mist
    float puffGrow = 0.65 + min(1.5, vLife * 0.28);
    baseSize = (0.058 + vSeedC * 0.088) * puffGrow;
    maxPx = 22.0;
  } else if (vClass < 0.54) {
    // Class 2: Shattered crustal slabs & proto-lunar asteroids (irregular rocky silhouettes!)
    baseSize = 0.024 + pow(vSeedC, 2.7) * 0.115;
    maxPx = 16.0;
  } else if (vClass < 0.82) {
    // Class 3: Hypervelocity molten ejecta sparks -> elongated velocity streaks!
    baseSize = (0.026 + pow(vSeedC, 2.2) * 0.072) * (1.0 + vStreakMag * 1.15);
    maxPx = 22.0;
  } else {
    // Class 4: Volumetric silicate vapor plumes & glowing dust veil puffs
    float expand = 0.62 + min(1.8, vLife * 0.22);
    baseSize = (0.085 + vSeedC * 0.135) * expand * uVaporFade;
    maxPx = 30.0;
  }

  float pxSize = (baseSize * uViewportHeight * 0.64) / dist;
  // Minimum 2.4 * pixelRatio guarantees smooth anti-aliased silhouettes — NEVER raw 1px square blocks!
  float finalPx = clamp(pxSize, 2.4 * uPixelRatio, maxPx * uPixelRatio);
  gl_PointSize = finalPx;
  vPointSizePx = finalPx;
}
`;

const RENDER_PARTICLE_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uProtoCenter;
uniform float uTime;
uniform float uVaporFade;
uniform float uImpactFlash;

varying float vClass;
varying float vTempK;
varying float vLife;
varying float vSeedA;
varying float vSeedB;
varying float vSeedC;
varying float vCamDist;
varying float vPointSizePx;
varying vec2  vScreenDir;
varying float vStreakMag;
varying vec3  vWorldPos;

${GLSL_NOISE}
${GLSL_BLACKBODY}

void main() {
  if (vLife < 0.0 || vPointSizePx < 0.5) discard;

  float nearCamFade = smoothstep(0.95, 2.65, vCamDist);
  if (nearCamFade < 0.01) discard;

  vec2 uv = gl_PointCoord - 0.5;
  float r = length(uv);
  // Strict circular outer clip well inside the 0.5 quad border -> ZERO square corners EVER!
  if (r >= 0.495) discard;

  // Resolution-adaptive anti-aliasing width so even small distant particles are silky smooth
  float aa = max(0.065, 1.35 / max(2.4, vPointSizePx));
  // Smooth radial guard ensuring alpha ALWAYS reaches 0.0 before touching the point-sprite border
  float quadGuard = smoothstep(0.495, 0.34, r);

  // Align coordinates along projected screen-space velocity vector for motion streaks
  vec2 vPerp = vec2(-vScreenDir.y, vScreenDir.x);
  float along  = dot(uv, vScreenDir);
  float across = dot(uv, vPerp);

  vec3 col = vec3(0.0);
  float alpha = 0.0;

  if (vClass < 0.16) {
    // =========================================================================
    // CLASS 0: S-CURVED L1 ATMOSPHERIC OVERFLOW & IONIZED PLASMA MIST WISPS
    // =========================================================================
    float stretch = mix(1.0, 2.35, vStreakMag);
    float dStreak = length(vec2(along / stretch, across * 1.45));
    float wisp = 0.55 + 0.65 * fbm2D4(vec2(along * 3.8 - uTime * 1.1, across * 4.5) + vec2(vSeedA * 17.0, vSeedB * 13.0));
    float core = exp(-dStreak * dStreak * 7.5);
    float halo = exp(-dStreak * 3.6) * 0.55 * wisp;

    float fadeIn = smoothstep(0.0, 0.38, vLife);
    float fadeOut = 1.0 - smoothstep(2.0, 4.5, vLife);

    vec3 rayleighBlue = vec3(0.14, 0.56, 1.75);
    vec3 ionCyan      = vec3(0.38, 0.98, 2.20);
    vec3 auroralViol  = vec3(0.95, 0.56, 2.05);
    vec3 baseIon = mix(rayleighBlue, ionCyan, smoothstep(5000.0, 7400.0, vTempK));
    baseIon = mix(baseIon, auroralViol, smoothstep(7400.0, 9200.0, vTempK) * 0.60);

    col = baseIon * (core * 0.68 + halo * 0.52);
    alpha = clamp((core * 0.36 + halo * 0.28) * quadGuard * fadeIn * fadeOut * 0.17, 0.0, 0.30);
  } else if (vClass < 0.24) {
    // =========================================================================
    // CLASS 1: LUMINOUS BOILING OCEAN STEAM PLUMES (Soft Silver/Amber fBm Puffs!)
    // =========================================================================
    float rot = vSeedA * 6.283 + uTime * (vSeedC - 0.5) * 0.45;
    float ca = cos(rot), sa = sin(rot);
    vec2 ruv = vec2(uv.x * ca - uv.y * sa, uv.x * sa + uv.y * ca);

    float puffNoise = fbm2D4(ruv * 5.0 + vec2(vSeedA * 29.0, vSeedB * 19.0));
    float radialMask = pow(clamp(1.0 - r / 0.49, 0.0, 1.0), 1.8);
    float puff = smoothstep(0.20, 0.80, puffNoise * 0.68 + radialMask * 0.56) * radialMask;

    float fadeIn = smoothstep(0.0, 0.38, vLife);
    float fadeOut = 1.0 - smoothstep(1.6, 3.8, vLife);

    // Luminous sunlit steam tops with volcanic ember under-glow
    float heat = smoothstep(1400.0, 3100.0, vTempK);
    vec3 steamLit = vec3(0.82, 0.92, 1.08) * (0.48 + 0.52 * puffNoise);
    vec3 riftLit  = blackbodyColor(min(vTempK, 2800.0)) * 0.22;
    col = mix(steamLit, riftLit, heat * 0.42) * puff;
    alpha = clamp(puff * fadeIn * fadeOut * 0.11, 0.0, 0.20);
  } else if (vClass < 0.54) {
    // =========================================================================
    // CLASS 2: IRREGULAR PROCEDURAL MOLTEN-ROCK / JAGGED ASTEROID SILHOUETTES
    // =========================================================================
    float rot = vSeedA * 6.283 + uTime * (vSeedC - 0.5) * 1.45;
    float ca = cos(rot), sa = sin(rot);
    vec2 ruv = vec2(uv.x * ca - uv.y * sa, uv.x * sa + uv.y * ca);
    float ang = atan(ruv.y, ruv.x);

    // Organic irregular jagged silhouette combining multi-harmonic facets + 2D fBm edge noise!
    float fbmEdge = fbm2D4(vec2(cos(ang), sin(ang)) * 1.85 + vec2(vSeedA * 23.0, vSeedB * 31.0));
    float rockEdge = 0.24
                   + 0.085 * sin(ang * 3.0 + vSeedA * 11.0)
                   + 0.055 * cos(ang * 5.0 - vSeedC * 9.0)
                   + 0.085 * (fbmEdge - 0.45);
    rockEdge = clamp(rockEdge, 0.14, 0.43);

    // Resolution-adaptive silky smooth edge falloff (NEVER jagged square pixels!)
    float silMask = smoothstep(rockEdge + aa, rockEdge - aa * 0.85, r) * quadGuard;
    if (silMask < 0.004) discard;

    // 2D procedural rocky bump & glowing internal magma fissure lines across dark basalt!
    float rockSurf = fbm2D4(ruv * 7.5 + vec2(vSeedB * 17.0, vSeedC * 27.0));
    float fissureRaw = 1.0 - abs(rockSurf * 2.0 - 1.0);
    float fissures = pow(clamp(fissureRaw, 0.0, 1.0), 4.2);

    vec3 fakeN = normalize(vec3(
      uv.x * 2.1 + (rockSurf - 0.5) * 0.65,
      -uv.y * 2.1 + (fbmEdge - 0.5) * 0.65,
      sqrt(max(0.06, 0.26 - r * r))
    ));
    float sunLit = max(0.0, dot(fakeN, normalize(uSunDir)));
    vec3 toProto = normalize(uProtoCenter - vWorldPos + vec3(0.001));
    float protoLit = max(0.0, dot(fakeN, toProto)) / (0.65 + 0.13 * length(vWorldPos - uProtoCenter));

    // Cooling dark basaltic rock lit by sun + warm synestia bounce
    vec3 darkBasalt = vec3(0.095, 0.082, 0.076) * (0.20 + 1.48 * sunLit)
                    + vec3(0.82, 0.26, 0.05) * protoLit * 0.68;

    // Incandescent magma fissures & hot sheared rim following true blackbody cooling!
    float heatFactor = smoothstep(740.0, 2900.0, vTempK);
    float hotZone = clamp(fissures * 1.15 + smoothstep(0.0, rockEdge, r) * 0.52, 0.0, 1.0);
    vec3 emissive = blackbodyColor(min(vTempK, 4200.0)) * heatFactor * hotZone * 0.42;

    col = darkBasalt + emissive;
    // Fade distant tiny sub-pixel rock specks gently so they read as refined asteroid dust
    float sizeSoft = smoothstep(1.8, 4.5, vPointSizePx);
    alpha = silMask * (0.34 + 0.48 * heatFactor) * (0.45 + 0.55 * sizeSoft);
  } else if (vClass < 0.82) {
    // =========================================================================
    // CLASS 3: HYPERVELOCITY MOLTEN EJECTA — MOTION-ALIGNED VELOCITY STREAKS!
    // =========================================================================
    // Elongate along screen-space velocity vector with a blazing head & tapered trailing spark wake!
    float stretch = mix(1.05, 3.15, vStreakMag);
    // Shift glowing head slightly forward (+along) so wake trails naturally behind velocity!
    float headAlong = along - 0.06 * vStreakMag;
    float tailTaper = mix(1.0, 1.75, smoothstep(0.18, -0.32, along) * vStreakMag);
    float dStreak = length(vec2(headAlong / stretch, across * 2.25 * tailTaper));

    // Organic irregular molten-droplet flicker along wake
    float trailNoise = 0.78 + 0.44 * noise2D(vec2(along * 9.0, across * 9.0) + vec2(vSeedA * 31.0, uTime * 2.0));
    float core = exp(-dStreak * dStreak * 28.0);
    float tail = exp(-dStreak * 6.2) * 0.46 * trailNoise;

    // True blackbody color: 6500K blue-white impact flash -> 4200K yellow-white -> 2400K orange -> 1200K crimson!
    // Trail cools smoothly behind the blazing droplet head; restrained multiplier prevents whiteout during early impact!
    float localTemp = vTempK * mix(1.0, 0.68, smoothstep(0.08, -0.28, along) * vStreakMag);
    vec3 bb = blackbodyColor(min(localTemp, 6200.0)) * 0.30;

    col = bb * (core * 1.38 + tail * 0.52);
    float dimCool = smoothstep(580.0, 1300.0, vTempK);
    alpha = clamp((core * 0.64 + tail * 0.26) * quadGuard * (0.20 + 0.64 * dimCool), 0.0, 0.68);
  } else {
    // =========================================================================
    // CLASS 4: SOFT VOLUMETRIC SILICATE VAPOR & DUST VEIL PUFFS (fBm Clouds!)
    // =========================================================================
    float rot = vSeedA * 6.283 + uTime * (vSeedC - 0.5) * 0.32;
    float ca = cos(rot), sa = sin(rot);
    vec2 ruv = vec2(uv.x * ca - uv.y * sa, uv.x * sa + uv.y * ca);

    // Subtle velocity elongation for hypervelocity silicate vapor trails!
    vec2 stretchedUv = vec2(along / mix(1.0, 1.55, vStreakMag), across * mix(1.0, 1.25, vStreakMag));
    float rEllip = length(stretchedUv);
    float cloudNoise = fbm2D4(ruv * 4.4 + vec2(vSeedA * 19.0, vSeedB * 37.0));
    float radialEnv = pow(clamp(1.0 - rEllip / 0.48, 0.0, 1.0), 1.85);
    float puff = smoothstep(0.14, 0.82, cloudNoise * 0.68 + radialEnv * 0.58) * radialEnv * quadGuard;

    float ageFade = smoothstep(0.0, 0.65, vLife) * uVaporFade;
    if (ageFade < 0.005 || puff < 0.004) discard;

    float heatGlow = smoothstep(950.0, 4400.0, vTempK);
    vec3 dustBase = vec3(0.36, 0.28, 0.24) * (0.32 + 0.45 * min(1.0, uImpactFlash));
    vec3 vaporCol = mix(dustBase, blackbodyColor(min(vTempK, 4600.0)) * 0.22, heatGlow * 0.82);

    col = vaporCol * puff;
    alpha = clamp(puff * ageFade * 0.046, 0.0, 0.11);
  }

  alpha *= nearCamFade;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

/**
 * WebGL2 GPGPU Ping-Pong Floating-Point Particle Physics Engine (65K – 160K particles).
 * Features:
 * - Zero square/blocky point sprites anywhere (procedural jagged rock silhouettes,
 *   motion-aligned velocity streaks, and multi-octave fBm volumetric dust puffs!)
 * - Coriolis S-curved L1 atmospheric overflow stream in Phase II
 * - Boiling ocean steam plumes & spall
 * - Multi-scale Keplerian accretion disk (dust veil + boulder streams + proto-lunar ringlets)
 * - Instant analytical scrubbing & deterministic query-param jumping
 */
export class GPGPUParticles {
  public readonly points: THREE.Points;
  public readonly particleCount: number;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly texSize: number;
  private readonly seedTex: THREE.DataTexture;

  private posRTs: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private velRTs: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readIdx = 0;

  private readonly computeScene = new THREE.Scene();
  private readonly computeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly computeQuad: THREE.Mesh;

  private readonly velMat: THREE.ShaderMaterial;
  private readonly posMat: THREE.ShaderMaterial;
  private readonly scrubMat: THREE.ShaderMaterial;
  private readonly renderMat: THREE.ShaderMaterial;

  private lastSimTime = -999;
  private forceReseed = true;

  constructor(
    renderer: THREE.WebGLRenderer,
    quality: QualityConfig,
    sunDir: THREE.Vector3
  ) {
    this.renderer = renderer;
    this.texSize = quality.particleTexSize;
    this.particleCount = this.texSize * this.texSize;

    const gl = renderer.getContext();
    const hasFloatRT =
      renderer.capabilities.isWebGL2 &&
      gl.getExtension('EXT_color_buffer_float') !== null;
    const rtType = hasFloatRT ? THREE.FloatType : THREE.HalfFloatType;

    const rtOpts: THREE.RenderTargetOptions = {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false
    };

    this.posRTs = [
      new THREE.WebGLRenderTarget(this.texSize, this.texSize, rtOpts),
      new THREE.WebGLRenderTarget(this.texSize, this.texSize, rtOpts)
    ];
    this.velRTs = [
      new THREE.WebGLRenderTarget(this.texSize, this.texSize, rtOpts),
      new THREE.WebGLRenderTarget(this.texSize, this.texSize, rtOpts)
    ];

    const seedData = new Float32Array(this.particleCount * 4);
    let rng = 4207771;
    const rand = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return rng / 4294967296;
    };
    for (let i = 0; i < this.particleCount; i++) {
      seedData[i * 4 + 0] = rand(); // class selector
      seedData[i * 4 + 1] = rand(); // azimuth / spawn delay
      seedData[i * 4 + 2] = rand(); // elevation / orbital radius
      seedData[i * 4 + 3] = rand(); // size / speed variance
    }

    this.seedTex = new THREE.DataTexture(
      seedData,
      this.texSize,
      this.texSize,
      THREE.RGBAFormat,
      THREE.FloatType
    );
    this.seedTex.minFilter = THREE.NearestFilter;
    this.seedTex.magFilter = THREE.NearestFilter;
    this.seedTex.needsUpdate = true;

    const sharedSimUniforms = () => ({
      uPosTex: { value: this.posRTs[0].texture },
      uVelTex: { value: this.velRTs[0].texture },
      uSeedTex: { value: this.seedTex },
      uDt: { value: 0.016 },
      uSimTime: { value: 0 },
      uImpactElapsed: { value: -44 },
      uRocheFactor: { value: 0 },
      uOceanBoil: { value: 0 },
      uCoriolisAmp: { value: 0.14 },
      uCoalescence: { value: 0 },
      uDebrisDisk: { value: 0 },
      uCooling: { value: 0 },
      uObliquity: { value: 0.35 },
      uRelSpeed: { value: 1.5 },
      uPosA: { value: new THREE.Vector3() },
      uPosB: { value: new THREE.Vector3() },
      uDirAToB: { value: new THREE.Vector3(1, 0, 0) },
      uOrbitalTan: { value: new THREE.Vector3(0, 0, 1) },
      uImpactPoint: { value: new THREE.Vector3() },
      uImpactNormalA: { value: new THREE.Vector3(1, 0, 0) },
      uImpactTangent: { value: new THREE.Vector3(0, 0, 1) }
    });

    this.velMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: GPGPU_VEL_FRAG,
      uniforms: sharedSimUniforms(),
      depthTest: false,
      depthWrite: false
    });

    this.posMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: GPGPU_POS_FRAG,
      uniforms: sharedSimUniforms(),
      depthTest: false,
      depthWrite: false
    });

    this.scrubMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: GPGPU_SCRUB_FRAG,
      uniforms: {
        ...sharedSimUniforms(),
        uWriteVel: { value: 0 }
      },
      depthTest: false,
      depthWrite: false
    });

    this.computeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.velMat);
    this.computeScene.add(this.computeQuad);

    const refUvs = new Float32Array(this.particleCount * 2);
    const dummyPositions = new Float32Array(this.particleCount * 3);
    let idx = 0;
    for (let y = 0; y < this.texSize; y++) {
      for (let x = 0; x < this.texSize; x++) {
        refUvs[idx * 2 + 0] = (x + 0.5) / this.texSize;
        refUvs[idx * 2 + 1] = (y + 0.5) / this.texSize;
        idx++;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(dummyPositions, 3));
    geo.setAttribute('aRefUv', new THREE.BufferAttribute(refUvs, 2));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 42);

    this.renderMat = new THREE.ShaderMaterial({
      vertexShader: RENDER_PARTICLE_VERT,
      fragmentShader: RENDER_PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uPosTex: { value: this.posRTs[0].texture },
        uVelTex: { value: this.velRTs[0].texture },
        uSeedTex: { value: this.seedTex },
        uSunDir: { value: sunDir.clone().normalize() },
        uProtoCenter: { value: new THREE.Vector3() },
        uPixelRatio: { value: 1 },
        uViewportHeight: { value: 1080 },
        uTime: { value: 0 },
        uImpactFlash: { value: 0 },
        uVaporFade: { value: 1 }
      }
    });

    this.points = new THREE.Points(geo, this.renderMat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  public requestReseed(): void {
    this.forceReseed = true;
  }

  private syncSimUniforms(mat: THREE.ShaderMaterial, snap: SimulationSnapshot, dt: number): void {
    const u = mat.uniforms;
    u.uDt.value = dt;
    u.uSimTime.value = snap.simTime;
    u.uImpactElapsed.value = snap.impactElapsed;
    u.uRocheFactor.value = snap.rocheFactor;
    u.uOceanBoil.value = snap.oceanBoilFactor;
    u.uCoriolisAmp.value = THREE.MathUtils.clamp(0.08 + snap.coriolisCurvature * 0.16, 0.08, 0.26);
    u.uCoalescence.value = snap.coalescence;
    u.uDebrisDisk.value = snap.debrisDiskIntensity;
    u.uCooling.value = snap.coolingProgress;
    u.uObliquity.value = snap.obliquityFactor;
    u.uRelSpeed.value = snap.relSpeed;
    u.uPosA.value.copy(snap.posA);
    u.uPosB.value.copy(snap.posB);
    u.uDirAToB.value.copy(snap.dirAToB);
    u.uOrbitalTan.value.copy(snap.orbitalTangentDir);
    u.uImpactPoint.value.copy(snap.impactPointWorld);
    u.uImpactNormalA.value.copy(snap.impactNormalA);
    u.uImpactTangent.value.copy(snap.impactTangent);
  }

  private runPhysicsStep(snap: SimulationSnapshot, dt: number): void {
    const writeIdx = 1 - this.readIdx;
    const prevTarget = this.renderer.getRenderTarget();

    this.syncSimUniforms(this.velMat, snap, dt);
    this.velMat.uniforms.uPosTex.value = this.posRTs[this.readIdx].texture;
    this.velMat.uniforms.uVelTex.value = this.velRTs[this.readIdx].texture;
    this.computeQuad.material = this.velMat;
    this.renderer.setRenderTarget(this.velRTs[writeIdx]);
    this.renderer.render(this.computeScene, this.computeCam);

    this.syncSimUniforms(this.posMat, snap, dt);
    this.posMat.uniforms.uPosTex.value = this.posRTs[this.readIdx].texture;
    this.posMat.uniforms.uVelTex.value = this.velRTs[writeIdx].texture;
    this.computeQuad.material = this.posMat;
    this.renderer.setRenderTarget(this.posRTs[writeIdx]);
    this.renderer.render(this.computeScene, this.computeCam);

    this.renderer.setRenderTarget(prevTarget);
    this.readIdx = writeIdx;
  }

  private runAnalyticalScrub(snap: SimulationSnapshot): void {
    const prevTarget = this.renderer.getRenderTarget();
    this.syncSimUniforms(this.scrubMat, snap, 0.016);
    this.computeQuad.material = this.scrubMat;

    this.scrubMat.uniforms.uWriteVel.value = 0.0;
    this.renderer.setRenderTarget(this.posRTs[this.readIdx]);
    this.renderer.render(this.computeScene, this.computeCam);

    this.scrubMat.uniforms.uWriteVel.value = 1.0;
    this.renderer.setRenderTarget(this.velRTs[this.readIdx]);
    this.renderer.render(this.computeScene, this.computeCam);

    this.renderer.setRenderTarget(prevTarget);

    if (snap.rocheFactor > 0.05 || snap.oceanBoilFactor > 0.08 || snap.impactElapsed > 0.0) {
      for (let i = 0; i < 6; i++) {
        this.runPhysicsStep(snap, 0.024);
      }
    }
  }

  public update(
    snap: SimulationSnapshot,
    visualTime: number,
    pixelRatio: number,
    viewportHeight: number
  ): void {
    const simDelta = snap.simTime - this.lastSimTime;
    const isScrubOrJump =
      this.forceReseed ||
      this.lastSimTime < -100 ||
      simDelta < -0.001 ||
      simDelta > 0.65;

    if (isScrubOrJump) {
      this.runAnalyticalScrub(snap);
      this.forceReseed = false;
    } else if (simDelta > 0.0001) {
      const subSteps = simDelta > 0.05 ? Math.min(4, Math.ceil(simDelta / 0.032)) : 1;
      const subDt = simDelta / subSteps;
      for (let s = 0; s < subSteps; s++) {
        this.runPhysicsStep(snap, subDt);
      }
    }

    this.lastSimTime = snap.simTime;

    const ru = this.renderMat.uniforms;
    ru.uPosTex.value = this.posRTs[this.readIdx].texture;
    ru.uVelTex.value = this.velRTs[this.readIdx].texture;
    ru.uPixelRatio.value = pixelRatio;
    ru.uViewportHeight.value = viewportHeight;
    ru.uTime.value = visualTime;
    ru.uImpactFlash.value = snap.impactFlash;
    // Keep soft glowing silicate dust veil softly visible in Phase IV while impact steam dissipates!
    ru.uVaporFade.value = THREE.MathUtils.clamp(
      1.0 - THREE.MathUtils.smoothstep(snap.impactElapsed, 14.0, 34.0) * 0.68,
      0.30,
      1.0
    );
    ru.uProtoCenter.value
      .copy(snap.posA)
      .lerp(snap.posB, 0.5 * (1.0 - snap.coalescence));
  }

  public dispose(): void {
    this.posRTs[0].dispose();
    this.posRTs[1].dispose();
    this.velRTs[0].dispose();
    this.velRTs[1].dispose();
    this.seedTex.dispose();
    this.computeQuad.geometry.dispose();
    this.velMat.dispose();
    this.posMat.dispose();
    this.scrubMat.dispose();
    this.points.geometry.dispose();
    this.renderMat.dispose();
  }
}
