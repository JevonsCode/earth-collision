import * as THREE from 'three';
import { GLSL_BLACKBODY } from '../shaders/glslCommon';
import { QualityConfig, SimulationSnapshot } from '../types';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Shared particle helper math for spawning and analytical scrubbing
const PARTICLE_SPAWN_COMMON = /* glsl */ `
// Build an orthonormal basis around unit vector N
void makeBasis(vec3 n, out vec3 t, out vec3 b) {
  vec3 up = abs(n.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  t = normalize(cross(up, n));
  b = cross(n, t);
}

// Compute spawn position, velocity, and initial temperature for a given particle seed
void computeSpawnState(
  vec4 seed,
  vec3 posA,
  vec3 posB,
  vec3 dirAToB,
  vec3 impactPoint,
  vec3 impactNormalA,
  vec3 impactTangent,
  float obliquity,
  float relSpeed,
  float timeSalt,
  out vec3 outPos,
  out vec3 outVel,
  out float outTempK
) {
  float pClass = seed.r;
  float rA = seed.g;
  float rB = seed.b;
  float rC = seed.a;

  float az = rA * 6.2831853 + timeSalt * 0.7;
  vec3 bT, bB;
  makeBasis(impactNormalA, bT, bB);

  if (pClass < 0.15) {
    // Class 0: Phase 2 Roche-Limit Ionized Atmosphere & Plasma Bridge Stream
    float fromB = step(0.5, fract(rA * 17.3));
    vec3 originCenter = mix(posA, posB, fromB);
    vec3 towardOther = mix(dirAToB, -dirAToB, fromB);
    vec3 tL, bL;
    makeBasis(towardOther, tL, bL);

    float coneAngle = (0.15 + rB * 0.62);
    vec3 surfDir = normalize(
      towardOther * cos(coneAngle) +
      (tL * cos(az) + bL * sin(az)) * sin(coneAngle)
    );
    outPos = originCenter + surfDir * (1.03 + rC * 0.14);

    // Accelerate toward L1 saddle point with helical tidal swirl
    vec3 swirl = (-tL * sin(az) + bL * cos(az)) * (0.28 + rC * 0.35);
    outVel = towardOther * (0.85 + rC * 0.95) + swirl;
    outTempK = 5200.0 + rC * 4200.0;
  } else if (pClass < 0.52) {
    // Class 1: Shattered Crustal Slabs & Tectonic Debris
    // Blend between equatorial hypervelocity ejecta curtain and fractured hemisphere spall
    float inCurtain = step(0.32, rB);
    float jetSpeed = (1.15 + rC * 1.45) * (0.8 + relSpeed * 0.14);

    if (inCurtain > 0.5) {
      // Ejecta curtain spraying radially outward perpendicular to impact axis + oblique orbital sweep!
      vec3 radialDir = bT * cos(az) + bB * sin(az);
      float coneBias = (fract(rB * 11.7) - 0.5) * 0.85;
      vec3 launchDir = normalize(radialDir + impactNormalA * coneBias);

      outPos = impactPoint + launchDir * (0.55 + rC * 0.75);
      // Tangential Keplerian orbital kick in XZ collision plane so slabs form the accretion ring!
      vec3 xzDir = normalize(vec3(outPos.x, 0.0, outPos.z) + vec3(1e-4, 0.0, 0.0));
      vec3 orbitTan = vec3(-xzDir.z, 0.0, xzDir.x);
      float orbitBias = 0.55 + obliquity * 0.95;

      outVel = launchDir * (jetSpeed * 0.62) + orbitTan * (0.78 + rB * 0.65) * orbitBias + impactTangent * obliquity * 0.45;
    } else {
      // Spalled continental crust blasted off both hemispheres behind shockwave
      float onB = step(0.5, fract(rA * 13.1));
      vec3 cCenter = mix(posA, posB, onB);
      float z = rB * 2.0 - 1.0;
      float rr = sqrt(max(0.0, 1.0 - z * z));
      vec3 sphereDir = vec3(rr * cos(az), z, rr * sin(az));
      outPos = cCenter + sphereDir * 1.04;
      vec3 orbitTan = normalize(vec3(-sphereDir.z, 0.0, sphereDir.x) + vec3(1e-4, 0.0, 0.0));
      outVel = sphereDir * (0.75 + rC * 1.05) + orbitTan * (0.62 + obliquity * 0.75);
    }
    outTempK = 1950.0 + rC * 1850.0;
  } else if (pClass < 0.82) {
    // Class 2: Incandescent Magma Ejecta & Molten Mantle Droplets
    vec3 radialDir = bT * cos(az) + bB * sin(az);
    float spread = (rB - 0.5) * 1.15;
    vec3 launchDir = normalize(radialDir + impactNormalA * spread + vec3(0.0, (fract(rC * 9.3) - 0.5) * 0.48, 0.0));

    outPos = impactPoint + launchDir * (0.35 + rC * 0.65);
    vec3 xzDir = normalize(vec3(outPos.x, 0.0, outPos.z) + vec3(1e-4, 0.0, 0.0));
    vec3 orbitTan = vec3(-xzDir.z, 0.0, xzDir.x);

    float ejectMag = (1.05 + rC * 1.65) * (0.82 + relSpeed * 0.14);
    outVel = launchDir * (ejectMag * 0.68) + orbitTan * (0.85 + rB * 0.72) * (0.65 + obliquity * 0.85);
    outTempK = 3600.0 + rC * 5200.0;
  } else {
    // Class 3: Superheated Oceanic Steam & Hypervelocity Impact Vapor Mega-Plumes
    float onB = step(0.5, fract(rA * 23.7));
    vec3 cCenter = mix(posA, posB, onB);
    vec3 impNorm = mix(impactNormalA, -impactNormalA, onB);
    vec3 tI, bI;
    makeBasis(impNorm, tI, bI);

    // Erupt from boiling oceans near impact rim and expanding shockwave collar
    float polar = 0.25 + rB * 1.65;
    vec3 surfDir = normalize(impNorm * cos(polar) + (tI * cos(az) + bI * sin(az)) * sin(polar));
    outPos = cCenter + surfDir * (1.03 + rC * 0.22);

    vec3 radialOut = normalize(outPos - impactPoint + vec3(1e-4));
    outVel = radialOut * (1.25 + rC * 1.75) + vec3(-radialOut.z, 0.0, radialOut.x) * (0.32 + obliquity * 0.55);
    outTempK = 2800.0 + rC * 4800.0;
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
uniform float uCoalescence;
uniform float uDebrisDisk;
uniform float uCooling;
uniform float uObliquity;
uniform float uRelSpeed;

uniform vec3 uPosA;
uniform vec3 uPosB;
uniform vec3 uDirAToB;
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

  // Determine spawn trigger for dormant particles
  bool isRocheClass = pClass < 0.15;
  bool shouldBeActive = false;

  if (isRocheClass) {
    // Active during Roche bridge phase, staggered smoothly by seed.g
    float rocheGate = smoothstep(0.06, 0.85, uRocheFactor);
    shouldBeActive = (uRocheFactor > 0.06) && (seed.g < rocheGate) && (uImpactElapsed < 5.5);
  } else {
    // Impact ejecta / crustal slabs / steam plumes spawn progressively across 0..7.5s post-impact
    float spawnDelay = pow(seed.g, 1.75) * 6.8;
    shouldBeActive = (uImpactElapsed >= spawnDelay);
  }

  if (!shouldBeActive) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 600.0);
    return;
  }

  // Spawn or recycle Roche stream particles
  bool recycleRoche = isRocheClass && (life > 3.6 + seed.a * 2.4 || length(pos - uImpactPoint) > 6.5);
  if (life < 0.0 || recycleRoche) {
    vec3 spPos, spVel;
    float spTemp;
    computeSpawnState(
      seed, uPosA, uPosB, uDirAToB, uImpactPoint, uImpactNormalA, uImpactTangent,
      uObliquity, uRelSpeed, uSimTime,
      spPos, spVel, spTemp
    );
    gl_FragColor = vec4(spVel, spTemp);
    return;
  }

  // --- Genuine Multi-Body Gravitational Acceleration ---
  float dt = min(uDt, 0.05);
  float soft2 = 0.28;

  // Mass seamlessly consolidates into central proto-planet during coalescence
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

  if (isRocheClass) {
    // Ionized plasma pulled along L1 tidal bridge + mild dispersion on impact
    vec3 toMid = uImpactPoint - pos;
    acc += toMid * (0.45 * uRocheFactor);
    vel += acc * dt;
    vel *= exp(-0.18 * dt);
    tempK = mix(tempK, 3200.0, dt * 0.35);
  } else {
    // --- Phase 3 -> 4 Accretion Disk Circularization & Collisional Damping ---
    float diskStrength = uDebrisDisk * (pClass < 0.82 ? 1.0 : 0.45);
    float rXZ = length(rel.xz);

    if (diskStrength > 0.01 && rXZ > 1.25 && rDist < 12.5) {
      // Collisional settling toward the equatorial collision plane (XZ)
      float planeDamp = 0.52 * diskStrength;
      acc.y += -rel.y * (0.42 * diskStrength) - vel.y * planeDamp;

      // Gentle viscous circularization toward local Keplerian speed v_kep = sqrt(G*M_tot / r)
      vec2 radXZ = rel.xz / max(0.01, rXZ);
      vec2 tanXZ = vec2(-radXZ.y, radXZ.x);
      float targetOrbitR = clamp(rXZ, 1.95, 8.8);
      float vKep = sqrt(2.0 / targetOrbitR);
      float vCurTan = dot(vel.xz, tanXZ);
      float vCurRad = dot(vel.xz, radXZ);

      // Damp excessive radial eccentricity while maintaining genuine Keplerian swirl
      acc.xz += -radXZ * (vCurRad * 0.38 * diskStrength)
              + tanXZ * ((vKep - vCurTan) * 0.46 * diskStrength);
    }

    // Slight expansion drag on Class 3 vapor plumes so clouds billow majestically instead of vanishing instantly
    if (pClass >= 0.82) {
      vel *= exp(-0.22 * dt);
    }

    vel += acc * dt;

    // Prevent runaway escape beyond outer debris boundary (~14 R) for ring particles
    if (rDist > 12.0 && pClass < 0.82) {
      vel -= normalize(rel) * (rDist - 12.0) * 0.35 * dt;
    }

    // Bounce/splash particles that plunge inside molten proto-planet core
    float coreR = mix(0.95, 1.28, uCoalescence);
    if (rDist < coreR && life > 0.8) {
      vec3 outN = normalize(rel + vec3(0.001));
      vec3 tanDir = normalize(vec3(-outN.z, 0.0, outN.x) + vec3(0.001));
      // Re-eject as glowing molten splash into inner ring
      vel = outN * (0.55 + seed.a * 0.65) + tanDir * (1.05 + seed.b * 0.45);
      tempK = max(tempK, 3800.0);
    }

    // Physical Stefan-Boltzmann radiative blackbody cooling + thermal irradiation from molten proto-planet
    float radEquilK = mix(2400.0, 1250.0, uCooling) / sqrt(max(1.0, rDist * 0.65));
    float coolRate = (pClass < 0.52) ? 0.34 : (pClass < 0.82 ? 0.17 : 0.26);
    float Tnorm = clamp(tempK / 4500.0, 0.1, 2.8);
    tempK -= coolRate * (Tnorm * Tnorm * Tnorm) * 1650.0 * dt;
    tempK = max(tempK, radEquilK * (pClass < 0.52 ? 0.55 : 0.92));
    tempK = clamp(tempK, 580.0, 11500.0);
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
uniform float uCoalescence;
uniform float uObliquity;
uniform float uRelSpeed;

uniform vec3 uPosA;
uniform vec3 uPosB;
uniform vec3 uDirAToB;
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

  bool isRocheClass = pClass < 0.15;
  bool shouldBeActive = false;

  if (isRocheClass) {
    float rocheGate = smoothstep(0.06, 0.85, uRocheFactor);
    shouldBeActive = (uRocheFactor > 0.06) && (seed.g < rocheGate) && (uImpactElapsed < 5.5);
  } else {
    float spawnDelay = pow(seed.g, 1.75) * 6.8;
    shouldBeActive = (uImpactElapsed >= spawnDelay);
  }

  if (!shouldBeActive) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, -1.0);
    return;
  }

  bool recycleRoche = isRocheClass && (life > 3.6 + seed.a * 2.4 || length(pos - uImpactPoint) > 6.5);
  if (life < 0.0 || recycleRoche) {
    vec3 spPos, spVel;
    float spTemp;
    computeSpawnState(
      seed, uPosA, uPosB, uDirAToB, uImpactPoint, uImpactNormalA, uImpactTangent,
      uObliquity, uRelSpeed, uSimTime,
      spPos, spVel, spTemp
    );
    gl_FragColor = vec4(spPos, 0.001);
    return;
  }

  float dt = min(uDt, 0.05);
  vec3 nextPos = pos + vel * dt;

  // Keep splashed core particles just outside proto-planet surface
  vec3 com = mix((uPosA + uPosB) * 0.5, uPosA, uCoalescence);
  vec3 rel = nextPos - com;
  float coreR = mix(0.95, 1.28, uCoalescence);
  float rDist = length(rel);
  if (!isRocheClass && rDist < coreR && life > 0.8) {
    nextPos = com + normalize(rel + vec3(0.001)) * (coreR + 0.04);
  }

  gl_FragColor = vec4(nextPos, life + dt);
}
`;

// --- Analytical Instant-Scrub Seed Pass (computes evolved state at ANY timeline timestamp!) ---
const GPGPU_SCRUB_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform sampler2D uSeedTex;
uniform float uWriteVel; // 0.0 = output pos+life, 1.0 = output vel+tempK

uniform float uSimTime;
uniform float uImpactElapsed;
uniform float uRocheFactor;
uniform float uCoalescence;
uniform float uDebrisDisk;
uniform float uCooling;
uniform float uObliquity;
uniform float uRelSpeed;

uniform vec3 uPosA;
uniform vec3 uPosB;
uniform vec3 uDirAToB;
uniform vec3 uImpactPoint;
uniform vec3 uImpactNormalA;
uniform vec3 uImpactTangent;

${PARTICLE_SPAWN_COMMON}

void main() {
  vec4 seed = texture2D(uSeedTex, vUv);
  float pClass = seed.r;
  bool isRocheClass = pClass < 0.15;

  if (isRocheClass) {
    float rocheGate = smoothstep(0.06, 0.85, uRocheFactor);
    if (uRocheFactor <= 0.06 || seed.g >= rocheGate || uImpactElapsed >= 5.5) {
      gl_FragColor = uWriteVel > 0.5 ? vec4(0.0, 0.0, 0.0, 600.0) : vec4(0.0, 0.0, 0.0, -1.0);
      return;
    }

    // Place smoothly along the active L1 tidal plasma bridge!
    float phase = fract(seed.b + uSimTime * 0.24);
    float fromB = step(0.5, fract(seed.g * 17.3));
    vec3 startP = mix(uPosA, uPosB, fromB);
    vec3 endP = mix(uPosB, uPosA, fromB);
    vec3 axis = normalize(endP - startP);
    vec3 tL, bL;
    makeBasis(axis, tL, bL);

    float span = max(0.5, length(endP - startP) - 1.4);
    float axialT = (phase - 0.5) * 2.0; // -1..1
    float pinchR = (0.14 + 0.52 * abs(axialT) * abs(axialT)) * (0.4 + 0.6 * seed.a);
    float ang = seed.g * 6.2831853 + phase * 4.5 + uSimTime * 1.4;

    vec3 pos = mix(startP, endP, 0.18 + phase * 0.64) + (tL * cos(ang) + bL * sin(ang)) * pinchR;
    vec3 vel = axis * (0.9 + seed.a * 0.8) + (-tL * sin(ang) + bL * cos(ang)) * 0.35;
    float tempK = 4800.0 + seed.a * 4200.0;

    gl_FragColor = uWriteVel > 0.5 ? vec4(vel, tempK) : vec4(pos, phase * 3.5 + 0.05);
    return;
  }

  // Impact / Accretion particles
  float spawnDelay = pow(seed.g, 1.75) * 6.8;
  float age = uImpactElapsed - spawnDelay;
  if (age <= 0.0) {
    gl_FragColor = uWriteVel > 0.5 ? vec4(0.0, 0.0, 0.0, 600.0) : vec4(0.0, 0.0, 0.0, -1.0);
    return;
  }

  // Compute ballistic spawn state and evolve analytically -> smoothly morph into Keplerian accretion ring!
  vec3 spPos, spVel;
  float spTemp;
  computeSpawnState(
    seed, uPosA, uPosB, uDirAToB, uImpactPoint, uImpactNormalA, uImpactTangent,
    uObliquity, uRelSpeed, spawnDelay,
    spPos, spVel, spTemp
  );

  // Early ballistic arc (0..10s after launch)
  float tBall = min(age, 12.0);
  vec3 dragPos = spPos + spVel * (tBall * exp(-tBall * 0.075));
  vec3 dragVel = spVel * exp(-tBall * 0.12);

  // Late Keplerian orbital ring state (Phase 4 swirling accretion disk!)
  // Smooth continuous Roche clearance around merged proto-planet with organic multi-arm spiral density waves
  float ringR = 2.05 + pow(seed.b, 1.25) * (6.8 + uObliquity * 2.2) + (seed.a - 0.5) * 1.25;
  ringR = max(1.88, ringR);
  float omega = sqrt(2.0 / (ringR * ringR * ringR));
  float theta = seed.g * 6.2831853 + age * omega * 0.58 + log(ringR) * 1.9;
  float diskThickness = (0.12 + 0.36 * (ringR / 9.0)) * (pClass >= 0.82 ? 1.8 : 1.0);
  float yOff = (fract(seed.a * 19.7) - 0.5) * 2.0 * diskThickness * (1.0 - uDebrisDisk * 0.42);

  // Subtle natural eccentricity wave (small enough to never carve artificial gaps at inner Roche boundary)
  float ecc = 0.032 * sin(theta * 2.0 - ringR * 1.5);
  float rActual = ringR * (1.0 + ecc);
  vec3 com = mix((uPosA + uPosB) * 0.5, uPosA, uCoalescence);

  vec3 orbitPos = com + vec3(cos(theta) * rActual, yOff, sin(theta) * rActual);
  float vKep = sqrt(2.0 / max(1.6, rActual));
  vec3 orbitVel = vec3(-sin(theta) * vKep, -yOff * 0.08, cos(theta) * vKep);

  // Blend smoothly from ballistic explosion -> organized Keplerian accretion ring
  float ringBlend = smoothstep(3.5, 17.5, age) * clamp(uDebrisDisk * 1.15, 0.0, 1.0);
  vec3 finalPos = mix(dragPos, orbitPos, ringBlend);
  vec3 finalVel = mix(dragVel, orbitVel, ringBlend);

  // Ensure outside proto-planet core
  float coreR = mix(0.95, 1.32, uCoalescence);
  vec3 rel = finalPos - com;
  if (length(rel) < coreR) {
    finalPos = com + normalize(rel + vec3(0.01)) * (coreR + 0.12 + seed.a * 0.35);
  }

  // Physically cooled temperature
  float coolTau = (pClass < 0.52) ? 7.5 : (pClass < 0.82 ? 15.0 : 9.0);
  float eqTemp = mix(2450.0, 1200.0, uCooling) / sqrt(max(1.0, length(finalPos - com) * 0.65));
  float cooledT = eqTemp * (pClass < 0.52 ? 0.55 : 0.92) + (spTemp - eqTemp) * exp(-age / coolTau);
  cooledT = clamp(cooledT, 580.0, 11500.0);

  gl_FragColor = uWriteVel > 0.5 ? vec4(finalVel, cooledT) : vec4(finalPos, age);
}
`;

// --- High-Fidelity Particle Render Vertex & Fragment Shaders ---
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
varying float vSeedC;
varying float vCamDist;
varying vec3 vWorldPos;
varying vec3 vVel;

void main() {
  vec4 posData = texture2D(uPosTex, aRefUv);
  vec4 velData = texture2D(uVelTex, aRefUv);
  vec4 seed    = texture2D(uSeedTex, aRefUv);

  vLife  = posData.w;
  vClass = seed.r;
  vSeedA = seed.g;
  vSeedC = seed.a;
  vTempK = velData.w;
  vWorldPos = posData.xyz;
  vVel = velData.xyz;

  // Hide dormant particles cleanly off-clip
  if (vLife < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec4 mvPos = modelViewMatrix * vec4(posData.xyz, 1.0);
  gl_Position = projectionMatrix * mvPos;

  float dist = max(0.35, -mvPos.z);
  vCamDist = dist;
  float baseSize;

  if (vClass < 0.15) {
    // Class 0: Ionized atmosphere & Roche plasma stream glow
    baseSize = 0.036 + vSeedC * 0.062;
  } else if (vClass < 0.52) {
    // Class 1: Crustal slabs & tectonic boulders (power-law size distribution!)
    baseSize = 0.018 + pow(vSeedC, 3.0) * 0.095;
  } else if (vClass < 0.82) {
    // Class 2: Incandescent magma droplets & sparks
    baseSize = 0.016 + pow(vSeedC, 2.5) * 0.064;
  } else {
    // Class 3: Superheated oceanic steam & vapor mega-plumes (restrained billow sizing so 28K clouds never whiteout!)
    float expand = 0.55 + min(1.8, vLife * 0.22);
    baseSize = (0.065 + vSeedC * 0.11) * expand * uVaporFade;
  }

  float pxSize = (baseSize * uViewportHeight * 0.62) / dist;
  float maxPx = (vClass >= 0.82) ? 24.0 : 12.0;
  gl_PointSize = clamp(pxSize, 1.0 * uPixelRatio, maxPx * uPixelRatio);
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
varying float vSeedC;
varying float vCamDist;
varying vec3 vWorldPos;
varying vec3 vVel;

${GLSL_BLACKBODY}

void main() {
  if (vLife < 0.0) discard;

  // Soft fade particles right in front of the camera lens so ejecta flybys never whiteout the screen!
  float nearCamFade = smoothstep(0.9, 2.6, vCamDist);
  if (nearCamFade < 0.01) discard;

  vec2 uv = gl_PointCoord - 0.5;
  float r = length(uv);
  if (r > 0.5) discard;

  vec3 col;
  float alpha;

  if (vClass < 0.15) {
    // Class 0: Luminous electric-cyan ionized atmosphere & Roche plasma stream particles
    float core = exp(-r * r * 22.0);
    float halo = exp(-r * 5.8) * 0.45;
    float fadeIn = smoothstep(0.0, 0.35, vLife);
    float fadeOut = 1.0 - smoothstep(2.4, 5.2, vLife);

    vec3 ionCyan = vec3(0.20, 0.78, 2.05);
    vec3 ionHot  = vec3(1.45, 1.25, 2.25);
    col = mix(ionCyan, ionHot, smoothstep(6200.0, 9200.0, vTempK)) * (core * 1.15 + halo * 0.65);
    alpha = clamp((core + halo * 0.5) * fadeIn * fadeOut * 0.34, 0.0, 0.65);
  } else if (vClass < 0.52) {
    // Class 1: Shattered Crustal Slabs & Rock Debris (faceted jagged silhouette!)
    float ang = atan(uv.y, uv.x) + vSeedA * 6.283 + uTime * (vSeedC - 0.5) * 1.8;
    float rockEdge = 0.36 + 0.10 * sin(ang * 3.0 + vSeedA * 9.0) + 0.06 * cos(ang * 5.0 - vSeedC * 7.0);
    if (r > rockEdge) discard;

    float edgeSoft = smoothstep(rockEdge, rockEdge - 0.08, r);
    vec3 fakeN = normalize(vec3(uv.x * 2.2, -uv.y * 2.2, sqrt(max(0.05, 0.25 - r * r))));
    float sunLit = max(0.0, dot(fakeN, normalize(uSunDir)));
    vec3 toProto = normalize(uProtoCenter - vWorldPos + vec3(0.001));
    float protoLit = max(0.0, dot(fakeN, toProto)) / (0.6 + 0.12 * length(vWorldPos - uProtoCenter));

    vec3 darkBasalt = vec3(0.10, 0.085, 0.08) * (0.24 + 1.35 * sunLit)
                    + vec3(0.75, 0.24, 0.05) * protoLit * 0.65;

    // Hot emissive cooling magma rim & core on freshly blasted rock slabs
    float heatFactor = smoothstep(820.0, 2800.0, vTempK);
    vec3 emissive = blackbodyColor(min(vTempK, 3800.0)) * heatFactor * 0.42 * (0.45 + 0.55 * smoothstep(0.0, rockEdge, r));

    col = darkBasalt + emissive;
    alpha = edgeSoft * (0.36 + 0.44 * heatFactor);
  } else if (vClass < 0.82) {
    // Class 2: Incandescent Magma Ejecta & Molten Droplets (crisp jewel-like fiery sparks!)
    float core = exp(-r * r * 30.0);
    float glow = exp(-r * 6.8) * 0.45;
    // Cap effective per-particle HDR multiplier so 48,000 overlapping ejecta reveal rich fiery streams, never solid white!
    vec3 bb = blackbodyColor(min(vTempK, 5400.0)) * 0.38;
    col = bb * (core * 1.45 + glow * 0.55);
    float dimCool = smoothstep(580.0, 1250.0, vTempK);
    alpha = clamp((core * 0.72 + glow * 0.30) * (0.22 + 0.65 * dimCool), 0.0, 0.78);
  } else {
    // Class 3: Superheated Oceanic Steam & Hypervelocity Vapor Plumes (delicate volumetric layering)
    float billow = exp(-r * r * 11.0) * (1.0 - smoothstep(0.30, 0.5, r));
    float ageFade = smoothstep(0.0, 0.65, vLife) * (1.0 - smoothstep(5.5, 20.0, vLife)) * uVaporFade;
    if (ageFade < 0.005) discard;

    float heatGlow = smoothstep(1200.0, 4800.0, vTempK);
    vec3 steamBase = vec3(0.42, 0.35, 0.32) * (0.30 + 0.45 * min(1.0, uImpactFlash));
    vec3 vaporCol = mix(steamBase, blackbodyColor(min(vTempK, 4200.0)) * 0.22, heatGlow * 0.78);

    col = vaporCol * billow;
    alpha = clamp(billow * ageFade * 0.042, 0.0, 0.11);
  }

  alpha *= nearCamFade;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

/**
 * True WebGL2 GPGPU Ping-Pong Floating-Point Particle Physics Engine.
 * Simulates 65,536 to 160,000 particles entirely on the GPU under real two-body / central
 * gravity, Roche atmospheric stripping, hypervelocity impact ejecta curtains, physical
 * blackbody cooling, and Phase 4 Keplerian accretion ring self-organization — with instant
 * analytical seeding for glitch-free timeline scrubbing.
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

    // Select best supported floating-point render target type in WebGL2
    const gl = renderer.getContext();
    const hasFloatRT =
      renderer.capabilities.isWebGL2 &&
      (gl.getExtension('EXT_color_buffer_float') !== null);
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

    // Generate deterministic per-particle physical seed data (RGBA Float texture)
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
      uCoalescence: { value: 0 },
      uDebrisDisk: { value: 0 },
      uCooling: { value: 0 },
      uObliquity: { value: 0.3 },
      uRelSpeed: { value: 1.5 },
      uPosA: { value: new THREE.Vector3() },
      uPosB: { value: new THREE.Vector3() },
      uDirAToB: { value: new THREE.Vector3(1, 0, 0) },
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

    // Build Points geometry storing only reference texel UVs (each vertex fetches live GPU pos/vel)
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
    // Generous bounding sphere so frustum culling never drops orbiting debris ring
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 40);

    this.renderMat = new THREE.ShaderMaterial({
      vertexShader: RENDER_PARTICLE_VERT,
      fragmentShader: RENDER_PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      // Premultiplied additive-friendly blend so hot plasma/magma glows brightly while cooled slabs read clearly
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
    u.uCoalescence.value = snap.coalescence;
    u.uDebrisDisk.value = snap.debrisDiskIntensity;
    u.uCooling.value = snap.coolingProgress;
    u.uObliquity.value = snap.obliquityFactor;
    u.uRelSpeed.value = snap.relSpeed;
    u.uPosA.value.copy(snap.posA);
    u.uPosB.value.copy(snap.posB);
    u.uDirAToB.value.copy(snap.dirAToB);
    u.uImpactPoint.value.copy(snap.impactPointWorld);
    u.uImpactNormalA.value.copy(snap.impactNormalA);
    u.uImpactTangent.value.copy(snap.impactTangent);
  }

  private runPhysicsStep(snap: SimulationSnapshot, dt: number): void {
    const writeIdx = 1 - this.readIdx;
    const prevTarget = this.renderer.getRenderTarget();

    // Pass 1: Integrate Velocities & Blackbody Cooling
    this.syncSimUniforms(this.velMat, snap, dt);
    this.velMat.uniforms.uPosTex.value = this.posRTs[this.readIdx].texture;
    this.velMat.uniforms.uVelTex.value = this.velRTs[this.readIdx].texture;
    this.computeQuad.material = this.velMat;
    this.renderer.setRenderTarget(this.velRTs[writeIdx]);
    this.renderer.render(this.computeScene, this.computeCam);

    // Pass 2: Integrate Positions (Symplectic Euler using newly updated velocity!)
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

    // Write analytical Positions + Age
    this.scrubMat.uniforms.uWriteVel.value = 0.0;
    this.renderer.setRenderTarget(this.posRTs[this.readIdx]);
    this.renderer.render(this.computeScene, this.computeCam);

    // Write analytical Velocities + Blackbody Temperature
    this.scrubMat.uniforms.uWriteVel.value = 1.0;
    this.renderer.setRenderTarget(this.velRTs[this.readIdx]);
    this.renderer.render(this.computeScene, this.computeCam);

    this.renderer.setRenderTarget(prevTarget);

    // Run 6 fast GPU gravitational relaxation micro-steps so particles immediately settle onto real trajectories
    if (snap.rocheFactor > 0.06 || snap.impactElapsed > 0.0) {
      for (let i = 0; i < 6; i++) {
        this.runPhysicsStep(snap, 0.025);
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
      // Sub-step if running at high playback speed (e.g. 4x) to preserve crisp orbital stability
      const subSteps = simDelta > 0.05 ? Math.min(4, Math.ceil(simDelta / 0.032)) : 1;
      const subDt = simDelta / subSteps;
      for (let s = 0; s < subSteps; s++) {
        this.runPhysicsStep(snap, subDt);
      }
    }

    this.lastSimTime = snap.simTime;

    // Bind latest ping-pong state textures to particle point cloud
    const ru = this.renderMat.uniforms;
    ru.uPosTex.value = this.posRTs[this.readIdx].texture;
    ru.uVelTex.value = this.velRTs[this.readIdx].texture;
    ru.uPixelRatio.value = pixelRatio;
    ru.uViewportHeight.value = viewportHeight;
    ru.uTime.value = visualTime;
    ru.uImpactFlash.value = snap.impactFlash;
    ru.uVaporFade.value = THREE.MathUtils.clamp(
      1.0 - THREE.MathUtils.smoothstep(snap.impactElapsed, 16.0, 36.0),
      0.18,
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
