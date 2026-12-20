import { GLSL_BLACKBODY, GLSL_NOISE } from './glslCommon';

/**
 * Shared vertex deformation GLSL applied consistently across Planet Surface,
 * Cloud Deck, and Atmospheric Shell so all three layers deform in lockstep
 * during Roche tidal stretching, impact compression, and proto-planet coalescence.
 */
const PLANET_DEFORM_GLSL = /* glsl */ `
uniform vec3 uDirToOtherLocal;    // Unit vector in local space pointing toward companion planet
uniform vec3 uImpactNormalLocal;  // Unit vector in local space pointing toward impact contact site
uniform float uTidalStretch;      // Quadrupole/octupole tidal elongation (0..0.45)
uniform float uRocheFactor;       // Roche proximity intensity (0..1)
uniform float uShockwaveAngle;    // Expanding shockwave angular front from impact site (0..PI+0.6)
uniform float uImpactElapsed;     // Seconds since contact
uniform float uCoalescence;       // 0 (distinct planet) -> 1 (merged proto-planet)
uniform float uObliquity;         // Impact obliquity factor (0..0.82)
uniform float uTime;              // Continuous animation time

// Compute physically motivated planetary vertex displacement along radial normal
vec3 computePlanetDeformation(
  vec3 unitPos,
  float oceanMask,
  float elevation,
  float layerScale,
  out float outTidalStress,
  out float outShockCrest
) {
  vec3 n = normalize(unitPos);
  float cTide = dot(n, normalize(uDirToOtherLocal));

  // Real tidal potential Legendre polynomials:
  // P2 = 0.5*(3*cos^2 - 1) quadrupole bulge along line of centers
  // P3 = 0.5*(5*cos^3 - 3*cos) octupole asymmetry (near side pulls toward L1!)
  float p2 = 0.5 * (3.0 * cTide * cTide - 1.0);
  float p3 = 0.5 * (5.0 * cTide * cTide * cTide - 3.0 * cTide);

  // Near-side Roche lobe funnel pulling sharply toward L1 saddle point
  float nearLobe = pow(max(0.0, cTide), 4.0) * uRocheFactor * 0.20;

  // Oceans bulge noticeably higher than solid continental lithosphere
  float oceanTideBoost = 1.0 + oceanMask * 0.24 * uRocheFactor;
  float tidalDisp = (p2 * uTidalStretch + p3 * uTidalStretch * 0.34 + nearLobe) * oceanTideBoost;

  // Compute tectonic shear stress magnitude (peaks at near/far bulges & 45-deg shear collars)
  outTidalStress = clamp((abs(p2) * 0.65 + max(0.0, cTide) * 0.75) * uRocheFactor, 0.0, 1.0);

  // --- Impact Contact Compression & Expanding Seismic Shockwave Lip ---
  float impactCos = clamp(dot(n, normalize(uImpactNormalLocal)), -1.0, 1.0);
  float impactAngle = acos(impactCos);
  float impactDisp = 0.0;
  outShockCrest = 0.0;

  if (uImpactElapsed > -0.15) {
    float activeImpact = smoothstep(-0.15, 0.6, uImpactElapsed) * (1.0 - smoothstep(14.0, 26.0, uImpactElapsed));
    // Crater compression right at contact zone before full coalescence
    float craterZone = exp(-pow(impactAngle / 0.62, 2.0));
    float craterDepth = -0.17 * craterZone * smoothstep(0.0, 2.5, uImpactElapsed) * (1.0 - uCoalescence * 0.85);

    // Expanding hypervelocity shockwave ridge sweeping 0 -> PI across globe
    float ringDist = impactAngle - uShockwaveAngle;
    float shockLip = exp(-pow(ringDist / 0.14, 2.0)) * activeImpact;
    float seismicBuckle = sin(ringDist * 26.0 - uTime * 8.0) * exp(-abs(ringDist) * 5.0) * 0.018 * activeImpact;
    outShockCrest = shockLip;

    impactDisp = craterDepth + shockLip * 0.068 + seismicBuckle;
  }

  // --- Phase 4 Oblate Spinning Molten Proto-Planet Shape ---
  // Conserves angular momentum: fast spinning proto-planet flattens at poles & bulges at equator
  float oblateFactor = uCoalescence * (0.045 + uObliquity * 0.095);
  float oblateDisp = oblateFactor * (1.0 - 3.0 * n.y * n.y) * 0.5;
  // Subtle churning convection swell on molten surface
  float magmaSwell = uCoalescence * 0.018 * sin(n.x * 7.0 + uTime * 0.7) * cos(n.z * 7.0 - uTime * 0.55);

  // Micro topographic relief on continents
  float terrainRelief = max(0.0, elevation - 0.5) * 0.018 * (1.0 - uCoalescence * 0.75);

  float finalRadius = layerScale * (1.0 + tidalDisp + impactDisp + oblateDisp + magmaSwell + terrainRelief);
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

  float tidalStress = 0.0;
  float shockCrest = 0.0;
  vec3 deformed = computePlanetDeformation(unitP, ocean, elev, 1.0, tidalStress, shockCrest);
  vTidalStress = tidalStress;
  vShockCrest = shockCrest;

  // Approximate deformed normal via finite differences in spherical tangent space
  vec3 upRef = abs(unitP.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangentLocal = normalize(cross(upRef, unitP));
  vec3 bitangentLocal = normalize(cross(unitP, tangentLocal));

  float eps = 0.012;
  float dummy1, dummy2;
  vec3 pT = computePlanetDeformation(normalize(unitP + tangentLocal * eps), ocean, elev, 1.0, dummy1, dummy2);
  vec3 pB = computePlanetDeformation(normalize(unitP + bitangentLocal * eps), ocean, elev, 1.0, dummy1, dummy2);

  vec3 defNormalLocal = normalize(cross(pT - deformed, pB - deformed));
  // Ensure outward normal orientation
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
uniform vec3 uCompanionPosWorld;

uniform float uTime;
uniform float uCloudOffset;
uniform float uRocheFactor;
uniform float uRiftIntensity;
uniform float uImpactElapsed;
uniform float uImpactFlash;
uniform float uShockwaveAngle;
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

void main() {
  vec3 unitP = normalize(vUnitLocal);
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 sunDir = normalize(uSunDir);

  // Sample high-res baked planetary textures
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
  // Smooth out continental relief as surface melts into magma ocean
  vec3 N = normalize(mix(surfaceN, geomN, uMeltProgress * 0.72));

  // Animated cloud shadow projection onto surface
  vec2 cloudUv = vec2(fract(vUv.x + uCloudOffset), vUv.y);
  // Offset slightly opposite sun direction for subtle physical parallax cloud shadows
  float sunProjT = dot(sunDir, T);
  float sunProjB = dot(sunDir, B);
  vec2 shadowUv = vec2(fract(cloudUv.x - sunProjT * 0.0045), clamp(cloudUv.y - sunProjB * 0.0045, 0.002, 0.998));
  float cloudShadowDensity = texture2D(uCloudMap, shadowUv).b * (1.0 - smoothstep(0.1, 0.85, uMeltProgress));

  // --- Impact Shockwave Spherical Geometry ---
  float impactCos = clamp(dot(unitP, normalize(uImpactNormalLocal)), -1.0, 1.0);
  float impactAng = acos(impactCos);

  // Add turbulent fractal fingering to the shockwave edge for cinematic realism
  float shockNoise = fbm4(unitP * 8.5 + vec3(uTime * 0.25, -uTime * 0.18, uTime * 0.12));
  float noisyShockAngle = uShockwaveAngle + shockNoise * 0.16;

  // 1.0 behind the shockwave (devastated), 0.0 ahead (still intact Earth)
  float behindShock = uImpactElapsed > -0.1
    ? (1.0 - smoothstep(noisyShockAngle - 0.18, noisyShockAngle + 0.05, impactAng)) * smoothstep(-0.1, 0.45, uImpactElapsed)
    : 0.0;

  // Blinding incandescent shock front band right at alpha ≈ uShockwaveAngle
  float shockFrontWidth = 0.095 + 0.05 * smoothstep(0.0, 2.5, uShockwaveAngle);
  float shockFront = uImpactElapsed > 0.0
    ? exp(-pow((impactAng - noisyShockAngle) / shockFrontWidth, 2.0))
      * smoothstep(0.0, 0.35, uImpactElapsed)
      * (1.0 - smoothstep(2.95, 3.65, uShockwaveAngle))
    : 0.0;

  // --- Phase 1 & 2: Photorealistic Living Earth Lighting ---
  float NdotL = dot(N, sunDir);
  float geomNdotL = dot(geomN, sunDir);
  float dayFactor = smoothstep(-0.14, 0.18, geomNdotL);
  float diffuse = max(0.0, NdotL);

  // Subtle shadow attenuation by cloud deck
  float shadowAtten = 1.0 - cloudShadowDensity * 0.46;

  // Physically inspired Rayleigh twilight scattering right across the day/night terminator
  float terminatorBand = exp(-pow((geomNdotL + 0.02) / 0.13, 2.0));
  vec3 twilightTint = vec3(1.18, 0.48, 0.18) * terminatorBand * 0.28;

  // Day-side surface illumination
  vec3 sunRadiance = vec3(2.85, 2.75, 2.58);
  vec3 dayColor = albedo * sunRadiance * (diffuse * shadowAtten + twilightTint);

  // Subtle deep-space starlight / companion earthshine ambient on night side
  vec3 earthshine = albedo * vec3(0.014, 0.022, 0.040);

  // --- Ocean Fresnel GGX Specular Sun-Glint ---
  // Oceans flash-boil away behind the impact shockwave!
  float intactOcean = oceanMask * (1.0 - smoothstep(0.08, 0.62, behindShock)) * (1.0 - uMeltProgress);
  if (intactOcean > 0.01) {
    // Micro wave normal perturbation
    float waveN = snoise(unitP * 110.0 + vec3(uTime * 0.35)) * 0.025;
    vec3 oceanN = normalize(geomN + T * waveN + B * waveN);
    vec3 H = normalize(sunDir + viewDir);
    float NdotH = max(0.0, dot(oceanN, H));
    float VdotH = max(0.0, dot(viewDir, H));
    float NdotV = max(0.001, dot(oceanN, viewDir));

    // Schlick Fresnel (F0 = 0.02 for water)
    float fresnel = 0.02 + 0.98 * pow(1.0 - VdotH, 5.0);
    // Crisp GGX lobe
    float rough = 0.165;
    float a2 = rough * rough * rough * rough;
    float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
    float D = a2 / (3.14159265 * denom * denom + 1e-5);
    float spec = D * fresnel * 0.48 * max(0.0, dot(oceanN, sunDir)) * shadowAtten;

    // Grazing atmospheric sky reflection on ocean limbs
    float skyRefl = pow(1.0 - NdotV, 4.0) * dayFactor * 0.16;
    dayColor += intactOcean * (vec3(1.0, 0.95, 0.86) * spec + vec3(0.16, 0.42, 0.78) * skyRefl);
  }

  // Subtle limb Rayleigh atmospheric scatter integrated over the lit surface
  float rimNdotV = max(0.0, dot(geomN, viewDir));
  float atmoFresnel = pow(1.0 - rimNdotV, 3.6);
  vec3 atmoDayRim = mix(vec3(0.22, 0.56, 1.0), vec3(1.0, 0.45, 0.16), terminatorBand)
                  * atmoFresnel * smoothstep(-0.22, 0.35, geomNdotL) * 0.62 * (1.0 - uMeltProgress * 0.85);

  // --- Phase 2: Razor-Sharp Glowing Tectonic Magma Rifts along Tidal Stress Lines ---
  float riftNoise = fbm4(unitP * 16.0 + vec3(0.4, 1.2, 2.7));
  float nearSideBias = smoothstep(-0.25, 0.90, dot(unitP, normalize(uDirToOtherLocal)));
  float stressField = clamp(vTidalStress * 0.65 + nearSideBias * uRocheFactor * 0.75 + behindShock * 0.95, 0.0, 1.0);

  // Keep rifts razor-sharp & dramatic so intact sapphire oceans and green continents remain richly visible!
  float faultRaw = tectonic * (0.58 + 0.48 * (riftNoise * 0.5 + 0.5));
  float riftOpen = clamp(uRiftIntensity * (0.35 + 0.85 * stressField), 0.0, 1.0);
  float riftThreshold = mix(0.95, 0.56, riftOpen);
  float riftMask = smoothstep(riftThreshold, riftThreshold + 0.14, faultRaw) * smoothstep(0.08, 0.45, uRiftIntensity);

  // Deep crimson edges -> blazing molten orange-gold core fissures (high contrast, zero milky whiteout!)
  float riftCore = pow(riftMask, 2.2);
  float riftTemp = mix(1150.0, 3050.0, riftCore) + shockFront * 1800.0;
  vec3 riftGlow = blackbodyColor(riftTemp) * riftMask * 0.72 * (0.90 + 0.10 * sin(uTime * 3.5 + riftNoise * 9.0));

  // --- Night-Side Golden City Lights (Flicker & Black Out as Crust Fractures!) ---
  float nightSide = smoothstep(0.08, -0.22, geomNdotL);
  // Cities fail near opening magma rifts and vanish behind the seismic shockwave!
  float gridStress = clamp(riftMask * 2.5 + behindShock * 1.9 + vTidalStress * 0.55, 0.0, 1.0);
  float flickerHash = snoise(unitP * 48.0 + vec3(floor(uTime * 11.0) * 1.37));
  float powerFlicker = gridStress > 0.25
    ? smoothstep(0.15, 0.55, flickerHash + (1.0 - gridStress) * 0.75)
    : 1.0;
  float citySurvival = (1.0 - smoothstep(0.05, 0.55, behindShock))
                     * (1.0 - smoothstep(0.12, 0.65, riftMask))
                     * (1.0 - smoothstep(0.1, 0.4, uMeltProgress))
                     * powerFlicker;

  // Clouds gently blur/attenuate city glow like real orbital photography
  float cloudDim = 1.0 - cloudShadowDensity * 0.58;
  vec3 cityTint = mix(vec3(1.0, 0.58, 0.18), vec3(1.0, 0.86, 0.52), clamp(cityMask * 1.4, 0.0, 1.0));
  vec3 cityGlow = cityTint * pow(cityMask, 0.88) * nightSide * citySurvival * cloudDim * 2.15;

  // Combine intact Earth color (darken crust slightly along torn rift rims for volcanic char contrast)
  vec3 earthColor = (dayColor + earthshine) * (1.0 - riftMask * 0.72) + atmoDayRim + cityGlow;

  // Warm dramatic bounce illumination on intact continents from the impact flash & L1 plasma bridge
  vec3 toImpact = uImpactPointWorld - vWorldPos;
  float distImpact = max(0.45, length(toImpact));
  vec3 impactLightDir = toImpact / distImpact;
  float impactNdotL = max(0.0, dot(geomN, impactLightDir));
  vec3 impactBounce = albedo * vec3(2.2, 1.05, 0.35) * impactNdotL * min(1.0, uImpactFlash) / (0.85 + distImpact * distImpact * 0.65);
  // Subtle electric cyan rim light from the Roche plasma bridge onto facing hemispheres!
  float rocheBridgeLit = pow(max(0.0, dot(unitP, normalize(uDirToOtherLocal))), 2.2) * uRocheFactor * (1.0 - uMeltProgress);
  vec3 bridgeBounce = vec3(0.18, 0.62, 1.25) * rocheBridgeLit * 0.55;
  earthColor += impactBounce + bridgeBounce;

  // --- Phase 3 & 4: High-Contrast Molten Mantle, Churning Magma Rivers & Dark Cooling Crust Plates ---
  vec3 flowP = unitP * 4.4 + vec3(uTime * 0.042, -uTime * 0.025, uTime * 0.034);
  vec3 magmaWarp = vec3(
    fbm4(flowP),
    fbm4(flowP + vec3(5.3, 1.9, 8.1)),
    fbm4(flowP + vec3(9.7, 6.2, 3.4))
  );
  vec3 convP = unitP * 5.6 + magmaWarp * 0.82 + vec3(uTime * 0.025, 0.0, -uTime * 0.022);
  vec3 plates = voronoi3D(convP);
  vec3 finePlates = voronoi3D(convP * 2.6 + vec3(3.1));

  // Crisp glowing magma convection rivers between dark basaltic plates!
  float majorRiver = 1.0 - smoothstep(0.0, mix(0.22, 0.11, uCoolingProgress), plates.y);
  float minorCrack = 1.0 - smoothstep(0.0, mix(0.18, 0.08, uCoolingProgress), finePlates.y);
  float magmaTurb  = fbm4(convP * 3.2) * 0.5 + 0.5;

  // Dark solidifying basalt crust plates dominate plate interiors in Phase 4 for jaw-dropping contrast!
  float plateInterior = smoothstep(0.04, mix(0.28, 0.14, uCoolingProgress), plates.y);
  float darkCrustPlate = clamp(plateInterior * (0.42 + 0.58 * uCoolingProgress) * (0.72 + 0.40 * magmaTurb), 0.0, 1.0);

  // Active incandescent upwelling veins
  float fissureHeat = clamp(majorRiver * 1.15 + minorCrack * 0.52 * (1.0 - uCoolingProgress * 0.35), 0.0, 1.0);

  // Calibrated Kelvin field: dark solidifying obsidian plates (550K..820K) vs blazing molten rivers (1750K..3400K)!
  float crustTempK = mix(1450.0, 540.0, darkCrustPlate);
  float riverTempK = mix(1600.0, 3450.0, clamp(fissureHeat * (0.65 + 0.45 * magmaTurb), 0.0, 1.0));
  float localMagmaK = max(crustTempK, riverTempK);

  // Extra blazing heat right at impact core during Phase 3, cooling naturally by Phase 4
  float impactCoreHeat = exp(-pow(impactAng / 0.72, 2.0)) * min(1.0, uImpactFlash) * 2600.0;
  localMagmaK += impactCoreHeat;

  // Secondary debris impact flashes slamming back into the molten proto-planet in Phase 4!
  float secondaryFlashBoost = 0.0;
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
  localMagmaK += secondaryFlashBoost * 4200.0;

  // Dark basalt crust plates catch crisp directional sunlight + sculptural dark obsidian contrast!
  float plateDarkening = mix(1.0, 0.16, darkCrustPlate * (1.0 - fissureHeat));
  vec3 basaltLit = vec3(0.042, 0.032, 0.028) * sunRadiance * max(0.0, NdotL) * darkCrustPlate;
  vec3 magmaEmission = blackbodyColor(localMagmaK) * (0.34 + 0.56 * fissureHeat + 0.14 * magmaTurb) * plateDarkening;
  vec3 magmaSurface = magmaEmission + basaltLit;

  // Fiery glowing silicate atmosphere limb on molten proto-planet
  vec3 magmaRim = vec3(1.15, 0.28, 0.05) * pow(1.0 - rimNdotV, 3.4) * (0.35 + 0.45 * (1.0 - uCoolingProgress * 0.5));
  magmaSurface += magmaRim;

  // --- Blend Intact Earth -> Fractured Crust -> Shocked Molten World ---
  float devastation = clamp(max(behindShock * 0.94, uMeltProgress), 0.0, 1.0);
  float survivingSlabs = (1.0 - oceanMask) * smoothstep(0.32, 0.65, plates.y + 0.18) * (1.0 - uMeltProgress);
  vec3 scorchedEarth = earthColor * mix(1.0, 0.18, devastation) + riftGlow;

  vec3 finalColor = mix(scorchedEarth, magmaSurface, smoothstep(0.08, 0.86, devastation) * (1.0 - survivingSlabs * 0.40));

  // Blazing hypervelocity thermal shockwave crest racing across continents & flash-boiling oceans!
  if (shockFront > 0.002) {
    float crestTurb = 0.65 + 0.65 * (fbm4(unitP * 22.0 - vec3(uTime * 1.8)) * 0.5 + 0.5);
    vec3 shockCol = blackbodyColor(3600.0 + shockFront * 2800.0) * shockFront * crestTurb * 0.72;
    vec3 steamFlash = vec3(1.85, 1.15, 0.62) * shockFront * oceanMask * 0.45;
    finalColor += shockCol + steamFlash;
  }

  // Secondary impact plasma ring flash
  if (secondaryFlashBoost > 0.01) {
    finalColor += blackbodyColor(5800.0) * secondaryFlashBoost * 0.55;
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
  // Clouds float subtly above the surface at 1.0095 R (lifting slightly higher into Roche bulge)
  float cloudHeight = 1.0095 + uRocheFactor * 0.009;
  vec3 deformed = computePlanetDeformation(unitP, data.g, data.r, cloudHeight, dummy1, dummy2);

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

  // Differential rotation: tropospheric cumulus drifts slightly faster than high cirrus
  // During Roche limit, clouds stretch and swirl toward companion L1 point!
  vec3 dirOther = normalize(uDirToOtherLocal);
  float pullDot = max(0.0, dot(unitP, dirOther));
  float tidalSwirl = pullDot * pullDot * uRocheFactor * 0.08;

  vec2 uvCumulus = vec2(fract(vUv.x + uCloudOffset + tidalSwirl), vUv.y);
  vec2 uvCirrus  = vec2(fract(vUv.x + uCloudOffset * 1.48 - tidalSwirl * 0.6), vUv.y);

  vec4 cLow  = texture2D(uCloudMap, uvCumulus);
  vec4 cHigh = texture2D(uCloudMap, uvCirrus);
  float oceanMask = texture2D(uDataMap, vUv).g;
  float tectonic  = texture2D(uDataMap, vUv).a;

  // Approximate cloud top self-shadowing relief by sampling neighbor toward sun
  vec2 uvSunStep = vec2(fract(uvCumulus.x + 0.0022), clamp(uvCumulus.y + 0.0012, 0.002, 0.998));
  float hSelf = texture2D(uCloudMap, uvSunStep).r;
  float billowSlope = clamp((cLow.r - hSelf) * 3.5, -0.35, 0.45);

  float cloudDensity = clamp(cLow.r * 0.88 + cHigh.g * 0.42, 0.0, 1.0);

  // Shockwave blasts clouds apart & turns boiling oceans into towering incandescent steam mega-plumes!
  float impactAng = acos(clamp(dot(unitP, normalize(uImpactNormalLocal)), -1.0, 1.0));
  float shockTurb = fbm4(unitP * 9.0 + vec3(uTime * 0.35)) * 0.18;
  float behindShock = uImpactElapsed > 0.0
    ? (1.0 - smoothstep(uShockwaveAngle + shockTurb - 0.22, uShockwaveAngle + shockTurb + 0.08, impactAng))
    : 0.0;
  float shockRing = uImpactElapsed > 0.0
    ? exp(-pow((impactAng - (uShockwaveAngle + shockTurb)) / 0.16, 2.0)) * (1.0 - smoothstep(2.8, 3.6, uShockwaveAngle))
    : 0.0;

  // Superheated oceanic steam & ash mega-plumes surging up behind the shockwave
  float steamNoise = fbm4(unitP * 11.5 - vec3(uTime * 0.45, uTime * 0.22, -uTime * 0.3)) * 0.5 + 0.5;
  float steamPlume = (oceanMask * 0.85 + 0.35) * behindShock * smoothstep(0.25, 0.78, steamNoise)
                   * (1.0 - smoothstep(0.35, 0.96, uMeltProgress));

  // Normal white clouds blow away & evaporate as global melt completes
  float intactClouds = cloudDensity * (1.0 - behindShock * 0.75) * (1.0 - smoothstep(0.22, 0.82, uMeltProgress));
  float totalAlpha = clamp(intactClouds * 0.86 + steamPlume * 0.82 + shockRing * 0.58, 0.0, 0.94);

  if (totalAlpha < 0.005) discard;

  // Cloud lighting: crisp white day tops, golden-pink sunset terminator, dark blue-grey night
  float NdotL = dot(N, L);
  float lit = smoothstep(-0.18, 0.28, NdotL + billowSlope * 0.25);
  float sunsetBand = exp(-pow((NdotL + 0.03) / 0.14, 2.0));

  vec3 dayCloud = vec3(1.18, 1.19, 1.22) * (0.68 + 0.32 * (0.5 + billowSlope));
  vec3 sunsetCloud = vec3(1.25, 0.52, 0.22);
  vec3 nightCloud = vec3(0.015, 0.022, 0.042);

  vec3 cloudCol = mix(nightCloud, dayCloud, lit);
  cloudCol = mix(cloudCol, sunsetCloud, sunsetBand * 0.62 * (0.4 + 0.6 * cLow.b));

  // Under-illumination of cloud decks from opening magma rifts & impact flash (restrained for crisp contrast!)
  float underGlow = clamp(pow(tectonic, 2.0) * uRiftIntensity * 0.65 + behindShock * 0.55, 0.0, 0.95);
  vec3 magmaUnderLit = vec3(1.45, 0.34, 0.05) * underGlow * (0.45 + 0.55 * cLow.b);
  vec3 flashUnderLit = vec3(1.85, 0.95, 0.38) * min(1.0, uImpactFlash) * (0.25 + 0.75 * max(0.0, dot(unitP, normalize(uImpactNormalLocal))));

  // Glowing superheated steam/ash cloud color
  vec3 steamCol = mix(vec3(0.32, 0.24, 0.20), vec3(1.65, 0.62, 0.18), clamp(steamNoise * 0.85 + min(1.0, uImpactFlash) * 0.35, 0.0, 1.0));
  vec3 finalCol = mix(cloudCol + magmaUnderLit + flashUnderLit, steamCol, clamp(steamPlume * 1.15, 0.0, 1.0));

  // Incandescent rim on the expanding shockwave cloud wall
  finalCol += vec3(2.4, 1.15, 0.42) * shockRing * (0.6 + 0.45 * steamNoise);

  // Fade gently near grazing limb so Rayleigh atmosphere shell dominates cleanly
  float limbFade = smoothstep(0.02, 0.26, max(0.0, dot(N, V)));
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

  // Deform atmosphere shell in sync with the planet's Roche tidal elongation (1.076 R outer shell)
  float dummy1, dummy2;
  float atmoScale = 1.076 + uRocheFactor * 0.028 + uCoalescence * 0.015;
  vec3 deformed = computePlanetDeformation(unitP, 0.5, 0.5, atmoScale, dummy1, dummy2);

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
uniform float uRocheFactor;
uniform float uImpactFlash;
uniform float uMeltProgress;
uniform float uCoolingProgress;
uniform float uOpacity;

varying vec3 vWorldPos;
varying vec3 vLocalDir;
varying vec3 vWorldNormal;

// Ray-sphere intersection returning (tNear, tFar)
vec2 raySphere(vec3 ro, vec3 rd, vec3 center, float radius) {
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - radius * radius;
  float h = b * b - c;
  if (h < 0.0) return vec2(1e6, -1e6);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

void main() {
  // Rendered on BackSide of outer atmosphere shell: ray marches from camera (or shell entry) to back shell / planet surface
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorldPos - cameraPosition);
  vec3 sunDir = normalize(uSunDir);

  float rInner = uPlanetRadius * 0.992;
  float rOuter = uPlanetRadius * (1.078 + uRocheFactor * 0.026);
  float atmoThickness = rOuter - rInner;

  vec2 hitOuter = raySphere(ro, rd, uPlanetCenter, rOuter);
  if (hitOuter.y < 0.0) discard;

  float tStart = max(0.0, hitOuter.x);
  float tEnd = hitOuter.y;

  // Clip ray against inner solid planet sphere so atmosphere cleanly wraps the horizon
  vec2 hitInner = raySphere(ro, rd, uPlanetCenter, rInner);
  if (hitInner.x > 0.0) {
    tEnd = min(tEnd, hitInner.x);
  }

  float pathLen = max(0.0, tEnd - tStart);
  if (pathLen <= 0.0001) discard;

  // Physically inspired Rayleigh + Mie single-scattering 8-step optical depth integration
  const int STEPS = 8;
  float stepLen = pathLen / float(STEPS);

  // Wavelength-dependent Rayleigh coefficients (Earth blue sky -> shifts fiery orange silicate vapor in Phase 4)
  vec3 betaEarth = vec3(0.24, 0.58, 1.32);
  vec3 betaMagma = vec3(1.55, 0.42, 0.10);
  vec3 betaR = mix(betaEarth, betaMagma, uMeltProgress);

  float mu = dot(rd, sunDir);
  // Rayleigh phase function
  float phaseR = 0.75 * (1.0 + mu * mu);
  // Henyey-Greenstein Mie forward-scattering phase (g = 0.76)
  float g = 0.76;
  float phaseM = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));

  vec3 totalScatter = vec3(0.0);
  float opticalDepthView = 0.0;

  for (int i = 0; i < STEPS; i++) {
    float t = tStart + (float(i) + 0.5) * stepLen;
    vec3 samplePos = ro + rd * t;
    vec3 rel = samplePos - uPlanetCenter;
    float h = clamp((length(rel) - rInner) / atmoThickness, 0.0, 1.0);

    float density = exp(-h * 4.4) * (1.0 - h);
    opticalDepthView += density * stepLen;

    // Sun angle & twilight transmittance along terminator
    vec3 up = normalize(rel);
    float sunCos = dot(up, sunDir);
    float sunVis = smoothstep(-0.26, 0.24, sunCos);

    // Optical depth toward sun creates authentic orange-red sunset transition!
    float sunDepth = exp(-h * 2.6) * (1.25 - sunCos) * 1.45;
    vec3 transmittance = exp(-betaR * (opticalDepthView * 2.8 + sunDepth * 1.65));

    // Ionized cyan-violet auroral / Roche plasma glow on the side facing the companion planet
    float rocheSide = pow(max(0.0, dot(up, normalize(uDirToOtherWorld))), 2.5);
    vec3 rocheIon = vec3(0.32, 0.82, 1.65) * rocheSide * uRocheFactor * 0.75 * (1.0 - uMeltProgress);

    // Self-emissive incandescent silicate vapor glow during Phase 3/4
    vec3 magmaVapor = vec3(2.2, 0.52, 0.11) * (uMeltProgress * (0.55 - 0.24 * uCoolingProgress) + uImpactFlash * 0.9);

    vec3 stepLight = (betaR * phaseR * 1.15 + vec3(0.85, 0.88, 1.0) * phaseM * 0.34) * sunVis * transmittance;
    totalScatter += (stepLight * 2.15 + rocheIon + magmaVapor * 0.42) * density * stepLen;
  }

  // Scale gracefully with radius
  vec3 color = totalScatter * (2.6 / max(0.5, uPlanetRadius));
  float alpha = clamp(length(color) * 0.85, 0.0, 1.0) * uOpacity;

  gl_FragColor = vec4(color, alpha);
}
`;
