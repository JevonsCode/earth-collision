import { GLSL_BLACKBODY, GLSL_NOISE } from './glslCommon';

/**
 * Shared physically grounded vertex deformation GLSL applied in lockstep across
 * Planet Surface, Cloud Deck, and Atmospheric Shell:
 * - Quadrupole spherical harmonic Y_2^0 (5%-11% radial bulge) along lagged tidal axis
 * - Authentic secondary antipodal bulge & subtle Roche near-side P_3 asymmetry (ZERO cartoon eggs!)
 * - Ocean tidal heaping + megatsunami swell relief
 * - Tectonic rift trench carving & sub-companion crustal slab upheaval
 * - Supersonic global seismic shockwave lip + antipodal magma breakout dome
 * - Phase IV fast-spinning oblate molten synestia remnant
 */
const PLANET_DEFORM_GLSL = /* glsl */ `
uniform vec3 uDirToOtherLocal;    // Exact unit vector in local space toward companion
uniform vec3 uTidalAxisLocal;     // Lagged quadrupole tidal bulge axis in local space
uniform vec3 uImpactNormalLocal;  // Unit vector in local space toward impact contact site
uniform float uTidalStretch;      // Quadrupole Y_2^0 amplitude (0..0.102 -> 5-11% realistic bulge)
uniform float uRocheFactor;       // Roche proximity intensity (0..1)
uniform float uRiftIntensity;     // Progressive lithospheric fracturing (0..1)
uniform float uOceanBoil;         // Facing-side ocean heating & megatsunami intensity (0..1)
uniform float uCrustLift;         // Sub-companion crustal slab lift-off intensity (0..1)
uniform float uShockwaveAngle;    // Expanding seismic shockwave front (0..PI+0.7)
uniform float uAntipodalBreakout; // Converging antipodal magma breakout intensity (0..1)
uniform float uImpactElapsed;     // Seconds since exact contact
uniform float uCoalescence;       // 0 (distinct planet) -> 1 (merged synestia remnant)
uniform float uObliquity;         // Impact obliquity sin(angle)
uniform float uTime;              // Continuous visual time

vec3 computePlanetDeformation(
  vec3 unitPos,
  float oceanMask,
  float elevation,
  float tectonicEdge,
  float layerScale,
  out float outTidalStress,
  out float outShockCrest
) {
  vec3 n = normalize(unitPos);
  vec3 tidalAxis = normalize(uTidalAxisLocal);
  vec3 dirOther  = normalize(uDirToOtherLocal);

  float cTide = dot(n, tidalAxis);
  float cSub  = dot(n, dirOther);

  // Physically grounded spherical harmonic Y_2^0 quadrupole tidal potential:
  //   P2 = 0.5 * (3 * cos^2(theta) - 1) -> +1.0 at sub-companion & antipode, -0.5 at tidal equator
  // Subtle octupole P3 asymmetry (~14% of P2) captures finite-separation Roche L1 pull without egg distortion!
  float p2 = 0.5 * (3.0 * cTide * cTide - 1.0);
  float p3 = 0.5 * (5.0 * cTide * cTide * cTide - 3.0 * cTide);

  // Liquid oceans respond ~28% more strongly than solid continental lithosphere (planetary ocean tidal heaping)
  float oceanHeapBoost = 1.0 + oceanMask * 0.28 * uRocheFactor;
  float tidalDisp = (p2 * uTidalStretch + p3 * uTidalStretch * 0.15) * oceanHeapBoost;

  // Facing-side ocean megatsunami swell trains radiating from sub-companion zenith
  float nearCone = smoothstep(0.15, 0.96, cSub);
  float tsunamiSwell = oceanMask * uOceanBoil * nearCone * (1.0 - uCoalescence)
                     * sin(acos(clamp(cSub, -1.0, 1.0)) * 28.0 - uTime * 3.8) * 0.0055;

  // Lithospheric fracture trenching & sub-companion crustal slab buckling/uplift
  float subCaldera = pow(max(0.0, cSub), 3.6);
  float riftTrench = -tectonicEdge * uRiftIntensity * (0.35 + 0.65 * nearCone) * 0.011 * (1.0 - uCoalescence);
  float slabUpheaval = (1.0 - tectonicEdge) * (1.0 - oceanMask * 0.6) * subCaldera * uCrustLift * 0.022;

  // Local tidal tensile stress (peaks strongly at sub-companion zenith + secondary antipodal stress dome)
  float antiDome = pow(max(0.0, -cTide), 3.0) * 0.48;
  outTidalStress = clamp((max(0.0, cSub) * 0.85 + antiDome + abs(p2) * 0.35) * uRocheFactor, 0.0, 1.0);

  // --- Phase III: Impact Contact Compression, Supersonic Seismic Wave & Antipodal Breakout ---
  float impactCos = clamp(dot(n, normalize(uImpactNormalLocal)), -1.0, 1.0);
  float impactAngle = acos(impactCos);
  float impactDisp = 0.0;
  outShockCrest = 0.0;

  if (uImpactElapsed > -0.15) {
    float activeImpact = smoothstep(-0.15, 0.55, uImpactElapsed) * (1.0 - smoothstep(14.5, 26.0, uImpactElapsed));
    // Deep hydro-crater compression at exact contact zone before full synestia coalescence
    float craterZone = exp(-pow(impactAngle / 0.58, 2.0));
    float craterDepth = -0.16 * craterZone * smoothstep(0.0, 2.4, uImpactElapsed) * (1.0 - uCoalescence * 0.85);

    // Expanding supersonic seismic crustal wave sweeping 0 -> PI across both globes
    float ringDist = impactAngle - uShockwaveAngle;
    float shockLip = exp(-pow(ringDist / 0.13, 2.0)) * activeImpact;
    float seismicRipple = sin(ringDist * 28.0 - uTime * 9.0) * exp(-abs(ringDist) * 5.2) * 0.017 * activeImpact;
    outShockCrest = shockLip;

    // Antipodal magma breakout dome when converging spherical shockwave focuses at impactAngle -> PI!
    float antiFocus = exp(-pow((3.14159265 - impactAngle) / 0.38, 2.0));
    float antiDomeUplift = antiFocus * uAntipodalBreakout * 0.075 * (1.0 - uCoalescence * 0.7);

    impactDisp = craterDepth + shockLip * 0.064 + seismicRipple + antiDomeUplift;
  }

  // --- Phase IV: Fast-Spinning Oblate Molten Synestia Remnant ---
  float oblateFactor = uCoalescence * (0.055 + uObliquity * 0.125);
  float oblateDisp = oblateFactor * (1.0 - 3.0 * n.y * n.y) * 0.5;
  float magmaSwell = uCoalescence * 0.017 * sin(n.x * 7.5 + uTime * 0.72) * cos(n.z * 7.5 - uTime * 0.58);

  // Micro continental mountain relief
  float terrainRelief = max(0.0, elevation - 0.5) * 0.019 * (1.0 - uCoalescence * 0.78);

  float finalRadius = layerScale * (
    1.0 + tidalDisp + tsunamiSwell + riftTrench + slabUpheaval + impactDisp + oblateDisp + magmaSwell + terrainRelief
  );
  return n * max(0.45, finalRadius);
}
`;

export const PLANET_SURFACE_VERT = /* glsl */ `
precision highp float;

uniform sampler2D uDataMap;
${PLANET_DEFORM_GLSL}

varying vec2 vUv;
varying vec3 vUnitLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec3 vWorldBitangent;
varying float vTidalStress;
varying float vShockCrest;

void main() {
  vUv = uv;
  vec3 unitP = normalize(position);
  vUnitLocal = unitP;

  vec4 data = texture2D(uDataMap, uv);
  float elev = data.r;
  float ocean = data.g;
  float tec = data.a;

  float tidalStress = 0.0;
  float shockCrest = 0.0;
  vec3 deformed = computePlanetDeformation(unitP, ocean, elev, tec, 1.0, tidalStress, shockCrest);
  vTidalStress = tidalStress;
  vShockCrest = shockCrest;

  // Compute exact deformed normal via finite differences in spherical tangent space
  vec3 upRef = abs(unitP.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangentLocal = normalize(cross(upRef, unitP));
  vec3 bitangentLocal = normalize(cross(unitP, tangentLocal));

  float eps = 0.012;
  float dummy1, dummy2;
  vec3 pT = computePlanetDeformation(normalize(unitP + tangentLocal * eps), ocean, elev, tec, 1.0, dummy1, dummy2);
  vec3 pB = computePlanetDeformation(normalize(unitP + bitangentLocal * eps), ocean, elev, tec, 1.0, dummy1, dummy2);

  vec3 defNormalLocal = normalize(cross(pT - deformed, pB - deformed));
  if (dot(defNormalLocal, unitP) < 0.0) defNormalLocal = -defNormalLocal;

  vec4 worldPosition = modelMatrix * vec4(deformed, 1.0);
  vWorldPos = worldPosition.xyz;

  mat3 normalMat = mat3(modelMatrix);
  vWorldNormal = normalize(normalMat * defNormalLocal);
  vWorldTangent = normalize(normalMat * tangentLocal);
  vWorldBitangent = normalize(normalMat * bitangentLocal);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

export const PLANET_SURFACE_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uAlbedoMap;
uniform sampler2D uDataMap;
uniform sampler2D uNormalMap;
uniform sampler2D uCloudMap;

uniform vec3 uSunDir;
uniform vec3 uImpactPointWorld;
uniform vec3 uImpactNormalLocal;
uniform vec3 uDirToOtherLocal;
uniform vec3 uTidalAxisLocal;
uniform vec3 uCompanionPosWorld;

uniform float uTime;
uniform float uCloudOffset;
uniform float uRocheFactor;
uniform float uRiftIntensity;
uniform float uOceanBoil;
uniform float uCrustLift;
uniform float uImpactElapsed;
uniform float uImpactFlash;
uniform float uShockwaveAngle;
uniform float uAntipodalBreakout;
uniform float uMeltProgress;
uniform float uCoalescence;
uniform float uCoolingProgress;
uniform float uOpacity;

// Up to 4 localized secondary debris impact flashes on molten proto-planet (xyz=local dir, w=intensity)
uniform vec4 uSecondaryFlashes[4];
uniform float uSecondaryRadii[4];

varying vec2 vUv;
varying vec3 vUnitLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec3 vWorldBitangent;
varying float vTidalStress;
varying float vShockCrest;

${GLSL_NOISE}
${GLSL_BLACKBODY}

// Multi-scale procedural lithospheric fracture network evaluator (radial stress lines + branching Voronoi rifts)
float evalFractureNetwork(vec3 p, vec3 stressAxis, float bakedTec, float stressMag, out float fineCracks) {
  // Build local radial/azimuthal warp aligned with the sub-companion tensile stress axis
  vec3 upRef = abs(stressAxis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 sT = normalize(cross(upRef, stressAxis));
  vec3 sB = cross(stressAxis, sT);
  float px = dot(p, sT);
  float py = dot(p, sB);
  float pz = dot(p, stressAxis);
  float az = atan(py, px);
  float polar = acos(clamp(pz, -1.0, 1.0));

  // Radial tensile stress spoke lines fanning out from sub-companion zenith (cracking continents outward!)
  float spokeWarp = fbm4(p * 6.5) * 0.55;
  float radialSpokes = ridgedFbm5(vec3(cos(az * 3.0 + spokeWarp) * 2.4, sin(az * 3.0 + spokeWarp) * 2.4, polar * 3.6));
  float concentricArcs = 1.0 - abs(sin(polar * 11.5 + spokeWarp * 4.2));
  concentricArcs = pow(concentricArcs, 4.5);

  // Multi-scale 3D Voronoi crustal slabs + branching magma fissures
  vec3 warp = vec3(
    snoise(p * 5.2),
    snoise(p * 5.2 + vec3(7.3, 2.1, 4.9)),
    snoise(p * 5.2 + vec3(3.1, 9.4, 6.2))
  );
  vec3 vMedium = voronoi3D(p * 7.8 + warp * 0.42);
  float medFissure = 1.0 - smoothstep(0.0, mix(0.075, 0.165, stressMag), vMedium.y);

  // Razor-sharp fine branching tributary cracks via high-frequency ridged multifractal
  float fineRidge = ridgedFbm5(p * 19.5 + warp * 0.85);
  fineCracks = smoothstep(mix(0.76, 0.46, stressMag), 0.94, fineRidge);

  // Combine baked continental faults + radial tidal stress spokes + medium Voronoi slabs + concentric caldera rings
  float calderaRing = exp(-pow((polar - 0.34) / 0.28, 2.0)) * concentricArcs * 0.72;
  float macroRift = clamp(bakedTec * 0.78 + medFissure * 0.82 + pow(radialSpokes, 2.6) * 0.65 + calderaRing, 0.0, 1.0);
  return macroRift;
}

void main() {
  vec3 unitP = normalize(vUnitLocal);
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 sunDir = normalize(uSunDir);
  vec3 dirOther = normalize(uDirToOtherLocal);
  vec3 tidalAxis = normalize(uTidalAxisLocal);

  // Sample 4K baked planetary maps
  vec3 albedo = texture2D(uAlbedoMap, vUv).rgb;
  vec4 data = texture2D(uDataMap, vUv);
  float elevation = data.r;
  float oceanMask = data.g;
  float cityMask  = data.b;
  float tectonic  = data.a;

  // Tangent-space mountain relief normal
  vec3 mapN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
  vec3 geomN = normalize(vWorldNormal);
  vec3 T = normalize(vWorldTangent);
  vec3 B = normalize(vWorldBitangent);
  vec3 surfaceN = normalize(T * mapN.x + B * mapN.y + geomN * mapN.z);
  vec3 N = normalize(mix(surfaceN, geomN, uMeltProgress * 0.72));

  // Animated cloud shadow projection onto surface
  vec2 cloudUv = vec2(vUv.x + uCloudOffset, vUv.y);
  float sunProjT = dot(sunDir, T);
  float sunProjB = dot(sunDir, B);
  vec2 shadowUv = vec2(cloudUv.x - sunProjT * 0.0045, clamp(cloudUv.y - sunProjB * 0.0045, 0.002, 0.998));
  float cloudShadowDensity = texture2D(uCloudMap, shadowUv).b * (1.0 - smoothstep(0.1, 0.85, uMeltProgress));

  // --- Impact Shockwave & Antipodal Breakout Geometry ---
  float impactCos = clamp(dot(unitP, normalize(uImpactNormalLocal)), -1.0, 1.0);
  float impactAng = acos(impactCos);

  float shockNoise = (uImpactElapsed > -0.2)
    ? fbm4(unitP * 8.5 + vec3(uTime * 0.25, -uTime * 0.18, uTime * 0.12))
    : 0.0;
  float noisyShockAngle = uShockwaveAngle + shockNoise * 0.15;

  // 1.0 behind shockwave (devastated), 0.0 ahead (still intact Earth)
  float behindShock = uImpactElapsed > -0.1
    ? (1.0 - smoothstep(noisyShockAngle - 0.17, noisyShockAngle + 0.05, impactAng)) * smoothstep(-0.1, 0.45, uImpactElapsed)
    : 0.0;

  // Blinding incandescent seismic thermal shock front racing 0 -> PI across both globes!
  float shockFrontWidth = 0.085 + 0.048 * smoothstep(0.0, 2.5, uShockwaveAngle);
  float shockFront = uImpactElapsed > 0.0
    ? exp(-pow((impactAng - noisyShockAngle) / shockFrontWidth, 2.0))
      * smoothstep(0.0, 0.30, uImpactElapsed)
      * (1.0 - smoothstep(3.05, 3.72, uShockwaveAngle))
    : 0.0;

  // Precursor supersonic seismic fracture zone cracking crust just AHEAD of the thermal wave!
  float precursorDist = impactAng - noisyShockAngle;
  float precursorBand = (uImpactElapsed > 0.0 && precursorDist > -0.02 && precursorDist < 0.44)
    ? smoothstep(0.44, 0.06, precursorDist) * smoothstep(-0.02, 0.05, precursorDist)
      * (1.0 - smoothstep(2.95, 3.55, uShockwaveAngle))
    : 0.0;

  // Antipodal magma breakout when spherical seismic waves converge at impactAng -> PI!
  float antiAngle = 3.14159265 - impactAng;
  float antiZone = (uAntipodalBreakout > 0.005 && antiAngle < 0.85)
    ? exp(-pow(antiAngle / (0.28 + 0.26 * uAntipodalBreakout), 2.0)) * uAntipodalBreakout
    : 0.0;

  // --- Phase II: Progressive Multi-Scale Lithospheric Fracturing & Mantle Upwelling ---
  float subDot = dot(unitP, dirOther);
  float tideDot = dot(unitP, tidalAxis);
  float nearStress = smoothstep(-0.18, 0.95, subDot);
  float antiStress = pow(max(0.0, -tideDot), 3.4) * 0.55;
  float subCaldera = smoothstep(0.55, 0.98, subDot);

  float localStress = clamp(
    (nearStress * 0.92 + antiStress + vTidalStress * 0.45) * uRiftIntensity
    + precursorBand * 0.92
    + antiZone * 1.15,
    0.0,
    1.0
  );

  float riftMask = 0.0;
  float riftCore = 0.0;
  float fineCrackMask = 0.0;
  float subOceanGlowMask = 0.0;
  vec3 riftGlow = vec3(0.0);

  if (localStress > 0.025 || behindShock > 0.02) {
    float stressForNet = clamp(localStress + behindShock * 0.55, 0.0, 1.0);
    float fineC = 0.0;
    float macroNet = evalFractureNetwork(unitP, tidalAxis, tectonic, stressForNet, fineC);

  // Progressive threshold: starts at sub-companion zenith as razor-crisp crimson cracks, widening dramatically!
    float openDrive = clamp(localStress * (0.38 + 0.76 * nearStress + 0.42 * subCaldera) + precursorBand * 0.85 + antiZone, 0.0, 1.0);
    float thresh = mix(0.94, 0.52, openDrive);
    float majorRift = smoothstep(thresh, thresh + 0.12, macroNet) * smoothstep(0.05, 0.34, openDrive);
    fineCrackMask = fineC * smoothstep(0.08, 0.62, openDrive) * (0.32 + 0.68 * nearStress + precursorBand);

    // Sub-companion fracture caldera shatters into dark lifting slabs over blazing mantle!
    float calderaMelt = subCaldera * uCrustLift * smoothstep(0.46, 0.84, macroNet) * 0.88;
    riftMask = clamp(max(max(majorRift, fineCrackMask * 0.78), calderaMelt), 0.0, 1.0);

    // Analytical tangent relief perturbation along rift escarpments so cracks look deeply carved!
    float fineDummy;
    float epsN = 0.008;
    vec3 localUpRef = abs(unitP.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 localTan = normalize(cross(localUpRef, unitP));
    float mT = evalFractureNetwork(normalize(unitP + localTan * epsN), tidalAxis, tectonic, stressForNet, fineDummy);
    float riftSlope = clamp((mT - macroNet) * 16.0, -1.0, 1.0) * smoothstep(0.02, 0.35, riftMask) * (1.0 - riftMask * 0.65);
    N = normalize(N + T * riftSlope * 0.60 + B * (fineC - 0.5) * riftMask * 0.38);

    // High-contrast fiery volcanic magma upwelling (deep crimson margins -> blazing lava-orange -> gold core!)
    float magmaPulse = 0.88 + 0.12 * sin(uTime * 3.8 + macroNet * 11.0 + fineC * 7.0);
    riftCore = pow(riftMask, 2.2);
    float riftTemp = mix(1140.0, 3050.0, clamp(riftCore * 0.88 + subCaldera * uCrustLift * 0.25 + antiZone * 0.50, 0.0, 1.0))
                   + shockFront * 1450.0 + precursorBand * 650.0;

    // Beneath fractured ocean crust: magma glows deep volcanic ruby/orange through churning boiling seas!
    float oceanCover = oceanMask * (1.0 - smoothstep(0.40, 0.94, uOceanBoil * nearStress)) * (1.0 - behindShock);
    subOceanGlowMask = riftMask * oceanCover;
    float exposedRift = riftMask * (1.0 - oceanCover * 0.72);

    vec3 exposedCol = blackbodyColor(riftTemp) * exposedRift * (0.52 + 0.44 * riftCore) * magmaPulse;
    vec3 subOceanCol = mix(vec3(1.45, 0.07, 0.008), vec3(2.85, 0.42, 0.025), riftCore) * subOceanGlowMask * 0.62 * magmaPulse;
    riftGlow = exposedCol + subOceanCol;
  }

  // --- Phase I & II: Photorealistic Living Earth Lighting ---
  float NdotL = dot(N, sunDir);
  float geomNdotL = dot(geomN, sunDir);
  float dayFactor = smoothstep(-0.14, 0.18, geomNdotL);
  float diffuse = max(0.0, NdotL);

  float shadowAtten = 1.0 - cloudShadowDensity * 0.46;

  // Rayleigh twilight atmospheric refraction across day/night terminator
  float terminatorBand = exp(-pow((geomNdotL + 0.025) / 0.13, 2.0));
  vec3 twilightTint = vec3(1.22, 0.46, 0.16) * terminatorBand * 0.30;

  vec3 sunRadiance = vec3(2.85, 2.75, 2.58);
  vec3 dayColor = albedo * sunRadiance * (diffuse * shadowAtten + twilightTint);
  vec3 earthshine = albedo * vec3(0.015, 0.023, 0.042);

  // --- Ocean GGX Specular, Megatsunami Foam Ridges & Boiling Hydrothermal Zones ---
  float intactOcean = oceanMask * (1.0 - smoothstep(0.08, 0.62, behindShock)) * (1.0 - uMeltProgress);
  if (intactOcean > 0.01) {
    float boilLocal = uOceanBoil * (0.25 + 0.75 * nearStress);
    // Sheared tsunami wave normal perturbation increases sharply during Roche tidal heaping
    float waveFreq = mix(105.0, 52.0, boilLocal);
    float waveAmp = mix(0.024, 0.135, boilLocal);
    float waveN1 = snoise(unitP * waveFreq + vec3(uTime * 0.45, -uTime * 0.32, uTime * 0.28));
    float waveN2 = snoise(unitP * waveFreq * 1.9 - vec3(uTime * 0.85)) * 0.5;
    vec3 oceanN = normalize(geomN + T * (waveN1 * waveAmp) + B * (waveN2 * waveAmp));

    vec3 H = normalize(sunDir + viewDir);
    float NdotH = max(0.0, dot(oceanN, H));
    float VdotH = max(0.0, dot(viewDir, H));
    float NdotV = max(0.001, dot(oceanN, viewDir));

    float fresnel = 0.02 + 0.98 * pow(1.0 - VdotH, 5.0);
    // Roughness rises as tranquil mirror oceans churn into violent megatsunami froth
    float rough = mix(0.16, 0.38, boilLocal);
    float a2 = rough * rough * rough * rough;
    float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
    float D = a2 / (3.14159265 * denom * denom + 1e-5);
    float spec = D * fresnel * 0.48 * max(0.0, dot(oceanN, sunDir)) * shadowAtten;

    float skyRefl = pow(1.0 - NdotV, 4.0) * dayFactor * 0.17;
    dayColor += intactOcean * (vec3(1.0, 0.95, 0.86) * spec + vec3(0.16, 0.44, 0.82) * skyRefl);

    // Megatsunami whitecap surges along coastal shelves & tidal wave crests!
    if (boilLocal > 0.05) {
      float coastalSurge = smoothstep(0.36, 0.495, elevation);
      float tsunamiRidges = smoothstep(0.42, 0.84, ridgedFbm5(unitP * 24.0 + vec3(uTime * 0.55, 0.0, -uTime * 0.45)));
      float foam = clamp((tsunamiRidges * 0.65 + coastalSurge * 0.85 * (0.4 + 0.6 * tsunamiRidges)) * boilLocal, 0.0, 1.0);
      vec3 foamCol = mix(vec3(0.16, 0.36, 0.48), vec3(1.18, 1.24, 1.28), dayFactor * shadowAtten + 0.12);
      // Boiling steam foam rings glowing warm white/amber right around sub-ocean magma vents
      float ventBoil = smoothstep(0.05, 0.55, subOceanGlowMask) * (1.0 - riftCore * 0.7);
      dayColor = mix(dayColor, foamCol * 0.72, foam * intactOcean * 0.52);
      dayColor += vec3(0.85, 0.78, 0.72) * ventBoil * (0.35 + 0.65 * dayFactor) * 0.48;
    }
  }

  // Limb Rayleigh atmospheric scatter integrated over lit surface
  float rimNdotV = max(0.0, dot(geomN, viewDir));
  float atmoFresnel = pow(1.0 - rimNdotV, 3.5);
  vec3 atmoDayRim = mix(vec3(0.22, 0.56, 1.0), vec3(1.0, 0.44, 0.15), terminatorBand)
                  * atmoFresnel * smoothstep(-0.24, 0.34, geomNdotL) * 0.64 * (1.0 - uMeltProgress * 0.85);

  // --- Night-Side Golden City Lights (Flicker & Black Out as Crust Fractures!) ---
  float nightSide = smoothstep(0.08, -0.22, geomNdotL);
  float gridStress = clamp(riftMask * 2.6 + behindShock * 1.9 + precursorBand * 1.6 + vTidalStress * 0.55, 0.0, 1.0);
  float flickerHash = snoise(unitP * 48.0 + vec3(floor(uTime * 11.0) * 1.37));
  float powerFlicker = gridStress > 0.22
    ? smoothstep(0.14, 0.56, flickerHash + (1.0 - gridStress) * 0.76)
    : 1.0;
  float citySurvival = (1.0 - smoothstep(0.05, 0.55, behindShock))
                     * (1.0 - smoothstep(0.10, 0.58, riftMask))
                     * (1.0 - smoothstep(0.1, 0.4, uMeltProgress))
                     * powerFlicker;

  float cloudDim = 1.0 - cloudShadowDensity * 0.58;
  vec3 cityTint = mix(vec3(1.0, 0.58, 0.18), vec3(1.0, 0.86, 0.52), clamp(cityMask * 1.4, 0.0, 1.0));
  vec3 cityGlow = cityTint * pow(cityMask, 0.88) * nightSide * citySurvival * cloudDim * 2.15;

  // Combine intact Earth color (bold charred volcanic basalt border right beside torn magma rifts!)
  float riftChar = smoothstep(0.015, 0.32, riftMask);
  vec3 earthColor = (dayColor + earthshine) * (1.0 - riftChar * 0.88) + atmoDayRim + cityGlow;

  // Bounce illumination from impact core & luminous L1 Rayleigh/plasma bridge onto facing hemisphere
  vec3 toImpact = uImpactPointWorld - vWorldPos;
  float distImpact = max(0.45, length(toImpact));
  vec3 impactLightDir = toImpact / distImpact;
  float impactNdotL = max(0.0, dot(geomN, impactLightDir));
  vec3 impactBounce = albedo * vec3(2.3, 1.12, 0.42) * impactNdotL * min(1.0, uImpactFlash) / (0.82 + distImpact * distImpact * 0.62);

  // Subtle companion earthshine + electric-cyan atmospheric L1 overflow bounce on facing hemisphere
  float companionFace = pow(max(0.0, subDot), 2.0) * uRocheFactor * (1.0 - uMeltProgress);
  vec3 bridgeBounce = mix(vec3(0.14, 0.48, 0.96), vec3(0.35, 0.82, 1.38), uCrustLift) * companionFace * 0.42;
  earthColor += impactBounce + bridgeBounce;

  // --- Phase III & IV: Molten Mantle, Churning Magma Rivers & Dark Cooling Basalt Plates ---
  vec3 magmaSurface = vec3(0.0);
  float survivingSlabs = 0.0;
  float secondaryFlashBoost = 0.0;

  if (behindShock > 0.005 || uMeltProgress > 0.005 || antiZone > 0.01) {
    vec3 flowP = unitP * 4.4 + vec3(uTime * 0.042, -uTime * 0.025, uTime * 0.034);
    vec3 magmaWarp = vec3(
      fbm4(flowP),
      fbm4(flowP + vec3(5.3, 1.9, 8.1)),
      fbm4(flowP + vec3(9.7, 6.2, 3.4))
    );
    vec3 convP = unitP * 5.6 + magmaWarp * 0.82 + vec3(uTime * 0.025, 0.0, -uTime * 0.022);
    vec3 plates = voronoi3D(convP);
    vec3 finePlates = voronoi3D(convP * 2.6 + vec3(3.1));

    float majorRiver = 1.0 - smoothstep(0.0, mix(0.20, 0.10, uCoolingProgress), plates.y);
    float minorCrack = 1.0 - smoothstep(0.0, mix(0.16, 0.075, uCoolingProgress), finePlates.y);
    float magmaTurb  = fbm4(convP * 3.2) * 0.5 + 0.5;

    // Bold dark solidifying obsidian/basalt crust plates for jaw-dropping fiery lava contrast in Phase III & IV!
    float plateInterior = smoothstep(0.03, mix(0.22, 0.12, uCoolingProgress), plates.y);
    float darkCrustPlate = clamp(plateInterior * (0.58 + 0.42 * uCoolingProgress) * (0.76 + 0.36 * magmaTurb), 0.0, 1.0);
    float fissureHeat = clamp(majorRiver * 1.12 + minorCrack * 0.48 * (1.0 - uCoolingProgress * 0.35), 0.0, 1.0);

    float crustTempK = mix(1280.0, 540.0, darkCrustPlate);
    float riverTempK = mix(1480.0, 3150.0, clamp(fissureHeat * (0.62 + 0.42 * magmaTurb), 0.0, 1.0));
    float localMagmaK = max(crustTempK, riverTempK);

    // Peak blue-white/yellow-white heat right at impact core & antipodal breakout!
    float impactCoreHeat = exp(-pow(impactAng / 0.62, 2.0)) * min(1.0, uImpactFlash) * 2900.0;
    localMagmaK += impactCoreHeat + antiZone * 2400.0;

    for (int i = 0; i < 4; i++) {
      vec4 sf = uSecondaryFlashes[i];
      if (sf.w > 0.001) {
        float ang = acos(clamp(dot(unitP, normalize(sf.xyz)), -1.0, 1.0));
        float r = max(0.03, uSecondaryRadii[i]);
        float core = exp(-pow(ang / (r * 0.42), 2.0));
        float ring = exp(-pow((ang - r * 0.78) / (r * 0.18), 2.0)) * 0.85;
        secondaryFlashBoost += (core * 1.25 + ring) * sf.w;
      }
    }
    localMagmaK += secondaryFlashBoost * 4000.0;

    float plateDarkening = mix(1.0, 0.11, darkCrustPlate * (1.0 - fissureHeat));
    vec3 basaltLit = vec3(0.048, 0.036, 0.032) * sunRadiance * max(0.0, NdotL) * darkCrustPlate;
    vec3 magmaEmission = blackbodyColor(localMagmaK) * (0.28 + 0.56 * fissureHeat + 0.12 * magmaTurb) * plateDarkening;
    magmaSurface = magmaEmission + basaltLit;

    // Glowing silicate vapor limb on molten synestia
    vec3 magmaRim = vec3(1.18, 0.30, 0.05) * pow(1.0 - rimNdotV, 3.3) * (0.36 + 0.46 * (1.0 - uCoolingProgress * 0.5));
    magmaSurface += magmaRim;

    survivingSlabs = (1.0 - oceanMask) * smoothstep(0.32, 0.65, plates.y + 0.18) * (1.0 - uMeltProgress);
  }

  // --- Blend Intact Earth -> Fractured Rifting World -> Shocked Molten Synestia ---
  float devastation = clamp(max(max(behindShock * 0.95, uMeltProgress), antiZone * 0.88), 0.0, 1.0);
  vec3 scorchedEarth = earthColor * mix(1.0, 0.16, devastation) + riftGlow;
  vec3 finalColor = mix(scorchedEarth, magmaSurface, smoothstep(0.07, 0.85, devastation) * (1.0 - survivingSlabs * 0.38));

  // Blazing supersonic seismic shockwave crest racing from impact site to antipode!
  if (shockFront > 0.002) {
    float crestTurb = 0.62 + 0.65 * (fbm4(unitP * 22.0 - vec3(uTime * 1.9)) * 0.5 + 0.5);
    vec3 shockCol = blackbodyColor(3000.0 + shockFront * 2400.0) * shockFront * crestTurb * 0.54;
    vec3 steamFlash = vec3(2.25, 0.78, 0.24) * shockFront * oceanMask * 0.42;
    finalColor += shockCol + steamFlash;
  }

  // Antipodal magma breakout eruption glow!
  if (antiZone > 0.02) {
    float antiTurb = 0.55 + 0.55 * (fbm4(unitP * 18.0 + vec3(uTime * 1.5)) * 0.5 + 0.5);
    finalColor += blackbodyColor(2300.0 + antiZone * 1950.0) * antiZone * antiTurb * 0.42;
  }

  if (secondaryFlashBoost > 0.01) {
    finalColor += blackbodyColor(6200.0) * secondaryFlashBoost * 0.56;
  }

  gl_FragColor = vec4(finalColor, uOpacity);
}
`;

export const PLANET_CLOUDS_VERT = /* glsl */ `
precision highp float;

uniform sampler2D uDataMap;
${PLANET_DEFORM_GLSL}

varying vec2 vUv;
varying vec3 vUnitLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;
  vec3 unitP = normalize(position);
  vUnitLocal = unitP;

  vec4 data = texture2D(uDataMap, uv);
  float dummy1, dummy2;
  // Clouds lift noticeably higher on the facing Roche hemisphere as atmosphere peels toward L1!
  float subPull = max(0.0, dot(unitP, normalize(uDirToOtherLocal)));
  float cloudHeight = 1.0095 + uRocheFactor * (0.008 + pow(subPull, 2.5) * 0.026);
  vec3 deformed = computePlanetDeformation(unitP, data.g, data.r, data.a, cloudHeight, dummy1, dummy2);

  vec4 worldPosition = modelMatrix * vec4(deformed, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * unitP);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

export const PLANET_CLOUDS_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uCloudMap;
uniform sampler2D uDataMap;
uniform vec3 uSunDir;
uniform vec3 uDirToOtherLocal;
uniform vec3 uImpactNormalLocal;
uniform float uTime;
uniform float uCloudOffset;
uniform float uRocheFactor;
uniform float uRiftIntensity;
uniform float uOceanBoil;
uniform float uCoriolisSign;
uniform float uImpactElapsed;
uniform float uImpactFlash;
uniform float uShockwaveAngle;
uniform float uMeltProgress;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vUnitLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

${GLSL_NOISE}

void main() {
  vec3 unitP = normalize(vUnitLocal);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  // --- Violently Sheared Super-Cyclonic Cloud Spirals Pulled Toward L1! ---
  // Project 3D spherical inflow + Coriolis cyclone curl cleanly onto local (East, North) UV frame -> ZERO seams!
  vec3 dirOther = normalize(uDirToOtherLocal);
  float pullDot = dot(unitP, dirOther);
  float nearHem = smoothstep(-0.15, 0.95, pullDot);

  // Tangent vector pointing along surface toward sub-companion point
  vec3 toSub = dirOther - unitP * pullDot;
  float toSubLen = length(toSub);
  vec3 inflowDir = toSubLen > 0.001 ? toSub / toSubLen : vec3(0.0);
  // Super-cyclonic Coriolis spiral curl around the sub-companion L1 vortex
  vec3 spiralDir = normalize(cross(dirOther, unitP) + vec3(0.0001)) * uCoriolisSign;

  float vortexRing = sin(clamp(toSubLen, 0.0, 1.0) * 3.14159265) * nearHem;
  float swirlStrength = uRocheFactor * (0.045 + 0.16 * vortexRing);
  vec3 flow3D = spiralDir * swirlStrength * 1.45 - inflowDir * (uRocheFactor * nearHem * 0.09);

  // Local East (increasing uv.x) and North (increasing uv.y) basis on unit sphere
  float xzLen = length(unitP.xz);
  vec3 ePhi = xzLen > 0.01 ? vec3(unitP.z, 0.0, -unitP.x) / xzLen : vec3(0.0, 0.0, 1.0);
  vec3 eNorth = normalize(vec3(-unitP.x * unitP.y, max(0.001, 1.0 - unitP.y * unitP.y), -unitP.z * unitP.y));

  vec2 dUv = vec2(
    dot(flow3D, ePhi) / (6.2831853 * max(0.24, xzLen)),
    dot(flow3D, eNorth) / 3.14159265
  );

  // Add swirling procedural spiral streamers inside the L1 suction zone
  float spiralAng = atan(dot(toSub, eNorth), dot(toSub, ePhi));
  float superCycloneArms = smoothstep(0.25, 0.85,
    fbm4(vec3(cos(spiralAng * 2.0 + toSubLen * 7.5 - uTime * 0.9) * 2.2,
              sin(spiralAng * 2.0 + toSubLen * 7.5 - uTime * 0.9) * 2.2,
              toSubLen * 5.0 - uTime * 0.5)) * 0.5 + 0.5
  ) * vortexRing * uRocheFactor;

  vec2 uvCumulus = vec2(vUv.x + uCloudOffset + dUv.x, clamp(vUv.y + dUv.y, 0.004, 0.996));
  vec2 uvCirrus  = vec2(vUv.x + uCloudOffset * 1.48 + dUv.x * 1.55, clamp(vUv.y + dUv.y * 1.45, 0.004, 0.996));

  vec4 cLow  = texture2D(uCloudMap, uvCumulus);
  vec4 cHigh = texture2D(uCloudMap, uvCirrus);
  vec4 pData = texture2D(uDataMap, vUv);
  float oceanMask = pData.g;
  float tectonic  = pData.a;

  // Cloud top relief self-shadowing
  vec2 uvSunStep = vec2(uvCumulus.x + 0.0022, clamp(uvCumulus.y + 0.0012, 0.003, 0.997));
  float hSelf = texture2D(uCloudMap, uvSunStep).r;
  float billowSlope = clamp((cLow.r - hSelf) * 3.5, -0.35, 0.45);

  float cloudDensity = clamp(cLow.r * 0.86 + cHigh.g * 0.44 + superCycloneArms * 0.46, 0.0, 1.0);

  // --- Phase II: Flash-Boiling Ocean Steam Plumes Rising Over Fractured Seas ---
  float boilSteamNoise = fbm4(unitP * 14.0 + vec3(uTime * 0.35, -uTime * 0.28, uTime * 0.22)) * 0.5 + 0.5;
  float preBoilPlume = oceanMask * uOceanBoil * nearHem
                     * smoothstep(0.28, 0.78, boilSteamNoise + tectonic * 0.35)
                     * (1.0 - smoothstep(0.15, 0.85, uMeltProgress));

  // --- Phase III: Impact Shockwave Cloud Blast & Towering Oceanic Steam Wall ---
  float impactAng = acos(clamp(dot(unitP, normalize(uImpactNormalLocal)), -1.0, 1.0));
  float shockTurb = (uImpactElapsed > -0.1) ? fbm4(unitP * 9.0 + vec3(uTime * 0.35)) * 0.16 : 0.0;
  float behindShock = uImpactElapsed > 0.0
    ? (1.0 - smoothstep(uShockwaveAngle + shockTurb - 0.22, uShockwaveAngle + shockTurb + 0.08, impactAng))
    : 0.0;
  float shockRing = uImpactElapsed > 0.0
    ? exp(-pow((impactAng - (uShockwaveAngle + shockTurb)) / 0.15, 2.0)) * (1.0 - smoothstep(2.9, 3.65, uShockwaveAngle))
    : 0.0;

  float impactSteamNoise = fbm4(unitP * 11.5 - vec3(uTime * 0.45, uTime * 0.22, -uTime * 0.3)) * 0.5 + 0.5;
  float impactSteam = (oceanMask * 0.88 + 0.32) * behindShock * smoothstep(0.24, 0.76, impactSteamNoise)
                    * (1.0 - smoothstep(0.35, 0.95, uMeltProgress));

  // Burn openings in cloud deck directly over blazing sub-companion magma rifts so volcanic fire pops cleanly!
  float riftThermalBurn = smoothstep(0.32, 0.85, tectonic * uRiftIntensity * nearHem);
  float intactClouds = cloudDensity * (1.0 - riftThermalBurn * 0.58) * (1.0 - behindShock * 0.78) * (1.0 - smoothstep(0.22, 0.82, uMeltProgress));
  float totalAlpha = clamp(intactClouds * 0.84 + preBoilPlume * 0.56 + impactSteam * 0.78 + shockRing * 0.56, 0.0, 0.92);

  if (totalAlpha < 0.005) discard;

  // Cloud lighting: sunlit silver-white, golden-rose sunset terminator, deep night blue-grey
  float NdotL = dot(N, L);
  float lit = smoothstep(-0.18, 0.28, NdotL + billowSlope * 0.25);
  float sunsetBand = exp(-pow((NdotL + 0.03) / 0.14, 2.0));

  vec3 dayCloud = vec3(1.18, 1.19, 1.22) * (0.68 + 0.32 * (0.5 + billowSlope));
  vec3 sunsetCloud = vec3(1.26, 0.50, 0.20);
  vec3 nightCloud = vec3(0.015, 0.022, 0.042);

  vec3 cloudCol = mix(nightCloud, dayCloud, lit);
  cloudCol = mix(cloudCol, sunsetCloud, sunsetBand * 0.62 * (0.4 + 0.6 * cLow.b));

  // Saturated fiery volcanic under-illumination of cloud decks from opening magma rifts below!
  float underGlow = clamp((pow(tectonic, 1.5) * 0.80 + nearHem * 0.38) * uRiftIntensity * 0.72 + behindShock * 0.55, 0.0, 0.95);
  vec3 magmaUnderLit = vec3(2.15, 0.22, 0.015) * underGlow * (0.40 + 0.60 * cLow.b);
  vec3 flashUnderLit = vec3(2.05, 0.88, 0.28) * min(1.0, uImpactFlash) * (0.25 + 0.75 * max(0.0, dot(unitP, normalize(uImpactNormalLocal))));

  // Boiling ocean steam plumes: sunlit luminous water-vapor tops + deep fiery volcanic underglow
  vec3 boilSteamCol = mix(vec3(0.18, 0.22, 0.28), vec3(1.18, 1.24, 1.30), lit)
                    + vec3(1.85, 0.24, 0.02) * uRiftIntensity * (0.30 + 0.65 * tectonic);
  // Subtle ionized cyan Rayleigh glow on super-cyclonic clouds peeling toward L1
  vec3 l1IonTint = vec3(0.28, 0.78, 1.42) * superCycloneArms * 0.42;

  vec3 baseCol = mix(cloudCol + magmaUnderLit + flashUnderLit + l1IonTint, boilSteamCol, clamp(preBoilPlume * 0.95, 0.0, 1.0));

  // Superheated ash/vapor plumes behind Phase III shockwave
  vec3 impactSteamCol = mix(vec3(0.32, 0.24, 0.20), vec3(1.70, 0.65, 0.20), clamp(impactSteamNoise * 0.85 + min(1.0, uImpactFlash) * 0.35, 0.0, 1.0));
  vec3 finalCol = mix(baseCol, impactSteamCol, clamp(impactSteam * 1.15, 0.0, 1.0));

  // Incandescent rim on expanding shockwave cloud wall
  finalCol += vec3(2.45, 1.22, 0.46) * shockRing * (0.6 + 0.45 * impactSteamNoise);

  float limbFade = smoothstep(0.02, 0.25, max(0.0, dot(N, V)));
  gl_FragColor = vec4(finalCol, totalAlpha * limbFade * uOpacity);
}
`;

export const PLANET_ATMO_VERT = /* glsl */ `
precision highp float;

uniform sampler2D uDataMap;
${PLANET_DEFORM_GLSL}

varying vec3 vWorldPos;
varying vec3 vLocalDir;
varying vec3 vWorldNormal;

void main() {
  vec3 unitP = normalize(position);
  vLocalDir = unitP;

  // Outer atmosphere expands slightly on the facing hemisphere where tidal gravity reduces g_eff (Roche-lobe swelling!)
  float subPull = pow(max(0.0, dot(unitP, normalize(uDirToOtherLocal))), 2.2);
  float dummy1, dummy2;
  float atmoScale = 1.084 + uRocheFactor * (0.022 + subPull * 0.042) + uCoalescence * 0.018;
  vec3 deformed = computePlanetDeformation(unitP, 0.5, 0.5, 0.0, atmoScale, dummy1, dummy2);

  vec4 worldPosition = modelMatrix * vec4(deformed, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * unitP);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

export const PLANET_ATMO_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform vec3 uSunDir;
uniform vec3 uDirToOtherWorld;
uniform vec3 uTidalAxisWorld;
uniform vec3 uPlanetUpWorld;
uniform float uTidalStretch;
uniform float uRocheFactor;
uniform float uAuroraIntensity;
uniform float uImpactFlash;
uniform float uMeltProgress;
uniform float uCoolingProgress;
uniform float uTime;
uniform float uOpacity;

varying vec3 vWorldPos;
varying vec3 vLocalDir;
varying vec3 vWorldNormal;

${GLSL_NOISE}

vec2 raySphere(vec3 ro, vec3 rd, float radius) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - radius * radius;
  float h = b * b - c;
  if (h < 0.0) return vec2(1e6, -1e6);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

// Inverse quadrupole ellipsoid map aligned with lagged tidal axis so raymarched atmosphere
// hugs the 5%-11% quadrupole deformed surface with mathematical precision!
vec3 invQuadrupole(vec3 v, vec3 axis, float stretch) {
  float sPar  = 1.0 + stretch * 1.08;
  float sPerp = 1.0 - stretch * 0.48;
  float vPar = dot(v, axis);
  vec3 parVec = axis * vPar;
  vec3 perpVec = v - parVec;
  return parVec / sPar + perpVec / sPerp;
}

void main() {
  vec3 roWorld = cameraPosition;
  vec3 rdWorld = normalize(vWorldPos - cameraPosition);
  vec3 sunDir  = normalize(uSunDir);
  vec3 tidalAx = normalize(uTidalAxisWorld);
  vec3 dirOther = normalize(uDirToOtherWorld);
  vec3 magPole = normalize(uPlanetUpWorld + vec3(0.14, 0.0, -0.10));

  // Map ray into inverse-quadrupole space where the deformed planet is an exact sphere!
  vec3 oc = invQuadrupole(roWorld - uPlanetCenter, tidalAx, uTidalStretch);
  vec3 rdQRaw = invQuadrupole(rdWorld, tidalAx, uTidalStretch);
  float rdScale = length(rdQRaw);
  vec3 rdQ = rdQRaw / max(1e-5, rdScale);

  float rInner = uPlanetRadius * 0.992;
  float rOuter = uPlanetRadius * (1.085 + uRocheFactor * 0.044);
  float atmoThickness = rOuter - rInner;

  vec2 hitOuter = raySphere(oc, rdQ, rOuter);
  if (hitOuter.y < 0.0) discard;

  float tStart = max(0.0, hitOuter.x);
  float tEnd = hitOuter.y;

  vec2 hitInner = raySphere(oc, rdQ, rInner);
  if (hitInner.x > 0.0) {
    tEnd = min(tEnd, hitInner.x);
  }

  float pathLen = max(0.0, tEnd - tStart);
  if (pathLen <= 0.0001) discard;

  // Convert back to physical path length along world ray
  float worldPathLen = pathLen / max(1e-5, rdScale);

  const int STEPS = 14;
  float stepLenQ = pathLen / float(STEPS);
  float stepLenW = worldPathLen / float(STEPS);
  // Subtle per-pixel dither jitter eliminates concentric raymarch stepping rings around bright horizons!
  float rayJitter = hash21(gl_FragCoord.xy + fract(uTime) * 19.3);

  // Rayleigh scattering coefficients (vivid Earth azure -> incandescent orange silicate vapor post-impact)
  vec3 betaEarth = vec3(0.24, 0.59, 1.36);
  vec3 betaMagma = vec3(1.58, 0.44, 0.11);
  vec3 betaR = mix(betaEarth, betaMagma, uMeltProgress);

  float mu = dot(rdWorld, sunDir);
  float phaseR = 0.75 * (1.0 + mu * mu);
  // Forward Mie scattering for limb refraction & twilight sun halo
  float g = 0.78;
  float phaseM = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));

  vec3 totalScatter = vec3(0.0);
  float opticalDepthView = 0.0;

  // Tangent basis around magnetic pole for vertical auroral curtains
  vec3 magRef = abs(magPole.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
  vec3 magT = normalize(cross(magRef, magPole));
  vec3 magB = cross(magPole, magT);

  for (int i = 0; i < STEPS; i++) {
    float tQ = tStart + (float(i) + rayJitter) * stepLenQ;
    vec3 relQ = oc + rdQ * tQ;
    float rQ = length(relQ);
    vec3 up = relQ / max(1e-5, rQ);

    float h = clamp((rQ - rInner) / atmoThickness, 0.0, 1.0);

    // Atmospheric scale-height swells organically on facing Roche lobe as tidal gravity lifts the exosphere!
    float rocheFace = max(0.0, dot(up, dirOther));
    float scaleFalloff = mix(4.5, 2.75, pow(rocheFace, 2.0) * uRocheFactor);
    float density = exp(-h * scaleFalloff) * pow(1.0 - h, 1.65);
    opticalDepthView += density * stepLenW;

    float sunCos = dot(up, sunDir);
    float sunVis = smoothstep(-0.28, 0.24, sunCos);

    // Limb atmospheric refraction & deep orange-crimson sunset transmittance along the terminator!
    float sunDepth = exp(-h * 2.55) * (1.28 - sunCos) * 1.52;
    vec3 transmittance = exp(-betaR * (opticalDepthView * 2.75 + sunDepth * 1.72));
    float refractRim = exp(-pow((sunCos + 0.08) / 0.14, 2.0)) * exp(-h * 5.2) * (1.0 - uMeltProgress);
    vec3 limbRefract = vec3(1.55, 0.48, 0.14) * refractRim * 0.45;

    // Rayleigh-scattered atmospheric Roche-lobe overflow glow peeling off facing limb
    float rocheSide = pow(rocheFace, 2.3);
    vec3 rocheIon = vec3(0.28, 0.78, 1.62) * rocheSide * uRocheFactor * (0.55 + 0.55 * sunVis) * 0.78 * (1.0 - uMeltProgress);

    // --- Auroral Magnetosphere Reconnection Curtains (Polar Ovals + Facing Reconnection Arcs!) ---
    vec3 auroraEmit = vec3(0.0);
    if (uAuroraIntensity > 0.01 && uMeltProgress < 0.85) {
      float absMagLat = abs(dot(up, magPole));
      // Polar auroral oval expands equatorward during geomagnetic storm (sin(67°)=0.92 -> sin(52°)=0.79)
      float ovalCenter = mix(0.92, 0.81, uAuroraIntensity);
      float ovalWidth = mix(0.045, 0.095, uAuroraIntensity);
      float polarOval = exp(-pow((absMagLat - ovalCenter) / ovalWidth, 2.0));

      // Sub-companion magnetopause reconnection curtain wrapping the facing hemisphere!
      float reconArc = exp(-pow((rocheFace - 0.74) / 0.22, 2.0)) * smoothstep(0.15, 0.75, uRocheFactor);
      float auroraEnvelope = max(polarOval, reconArc * 0.85);

      if (auroraEnvelope > 0.02) {
        float magLon = atan(dot(up, magB), dot(up, magT));
        float curtainWave = snoise(vec3(cos(magLon) * 5.5, sin(magLon) * 5.5, uTime * 0.42 + absMagLat * 6.0));
        float fineRays = snoise(vec3(cos(magLon) * 18.0 + curtainWave * 1.4, sin(magLon) * 18.0, uTime * 0.85));
        float ribbon = smoothstep(-0.15, 0.65, curtainWave) * (0.45 + 0.55 * smoothstep(-0.2, 0.7, fineRays));

        // Altitude stratification: emerald oxygen (557.7nm) low -> crimson oxygen (630nm) + violet nitrogen high!
        float altBand = exp(-pow((h - 0.34) / 0.24, 2.0));
        vec3 greenO2  = vec3(0.10, 1.55, 0.62);
        vec3 cyanN2   = vec3(0.20, 0.95, 1.85);
        vec3 violetHi = vec3(0.88, 0.22, 1.35);
        vec3 aurCol = mix(greenO2, mix(cyanN2, violetHi, smoothstep(0.32, 0.72, h)), smoothstep(0.16, 0.55, h));

        auroraEmit = aurCol * auroraEnvelope * ribbon * altBand * uAuroraIntensity * (1.0 - uMeltProgress) * 1.65;
      }
    }

    // Incandescent silicate vapor atmosphere during Phase III/IV
    vec3 magmaVapor = vec3(2.25, 0.54, 0.11) * (uMeltProgress * (0.56 - 0.24 * uCoolingProgress) + uImpactFlash * 0.92);

    vec3 stepLight = (betaR * phaseR * 1.15 + vec3(0.88, 0.90, 1.0) * phaseM * 0.36) * sunVis * transmittance;
    totalScatter += (stepLight * 2.18 + limbRefract + rocheIon + magmaVapor * 0.42) * density * stepLenW
                  + auroraEmit * stepLenW * 0.85;
  }

  vec3 color = totalScatter * (2.6 / max(0.5, uPlanetRadius));
  float alpha = clamp(length(color) * 0.86, 0.0, 1.0) * uOpacity;

  gl_FragColor = vec4(color, alpha);
}
`;
