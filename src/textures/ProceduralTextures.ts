import * as THREE from 'three';
import { GLSL_NOISE } from '../shaders/glslCommon';
import { QualityConfig } from '../types';

export interface PlanetTextureSet {
  albedoMap: THREE.Texture;
  dataMap: THREE.Texture; // R: elevation, G: ocean mask, B: city lights, A: tectonic plate edge
  normalMap: THREE.Texture;
  cloudMap: THREE.Texture; // R: cumulus, G: cirrus, B: cloud optical depth, A: storm micro-detail
  dispose: () => void;
}

export interface ProceduralAssetBundle {
  planetA: PlanetTextureSet;
  planetB: PlanetTextureSet;
  skyMap: THREE.Texture;
  dispose: () => void;
}

const BAKE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Reusable spherical coordinate & Earth continent macro-geography GLSL
const EARTH_GEOGRAPHY_GLSL = /* glsl */ `
// Convert equirectangular UV to unit sphere direction matching Three.js SphereGeometry
vec3 uvToSphere(vec2 uv) {
  float phi = uv.x * 6.28318530718; // longitude 0..2PI
  float theta = (1.0 - uv.y) * 3.14159265359; // colatitude 0..PI (north pole at uv.y=1)
  float sinT = sin(theta);
  return vec3(
    -cos(phi) * sinT,
    cos(theta),
    sin(phi) * sinT
  );
}

// Smooth spherical Gaussian blob at (latDeg, lonDeg) with anisotropic angular radii
float geoBlob(vec3 p, float latDeg, float lonDeg, float rLat, float rLon, float tilt) {
  float lat = radians(latDeg);
  float lon = radians(lonDeg);
  // Center direction matching uvToSphere convention (lon=0 at -X, east +Z)
  float cLat = cos(lat);
  vec3 center = vec3(cos(lon) * cLat, sin(lat), sin(lon) * cLat);

  // Tangent basis at center
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 east = normalize(cross(up, center));
  vec3 north = cross(center, east);

  // Tangent-plane projection
  float dDot = dot(p, center);
  if (dDot < -0.2) return 0.0;
  vec3 diff = p - center * dDot;
  float x = dot(diff, east);
  float y = dot(diff, north);

  float ct = cos(tilt);
  float st = sin(tilt);
  float rx = (x * ct - y * st) / rLon;
  float ry = (x * st + y * ct) / rLat;

  float d2 = rx * rx + ry * ry + max(0.0, 1.0 - dDot) * 1.4;
  return exp(-d2 * 2.15);
}

// Macro-scale Earth-like continent potential field (Americas, Eurasia, Africa, Australia, Antarctica, Greenland)
float earthMacroContinents(vec3 p, float variant) {
  // For Planet B (variant > 0.5), rotate longitude & gently morph layout so it is a recognizable twin Earth
  if (variant > 0.5) {
    float a = 2.05;
    float ca = cos(a);
    float sa = sin(a);
    p = vec3(p.x * ca - p.z * sa, -p.y * 0.12 + p.y * 0.99, p.x * sa + p.z * ca);
    p = normalize(p);
  }

  float c = 0.0;

  // North America
  c += 1.05 * geoBlob(p, 48.0, -102.0, 0.34, 0.46, 0.25);
  c += 0.80 * geoBlob(p, 62.0, -138.0, 0.18, 0.30, -0.1);
  c += 0.68 * geoBlob(p, 26.0, -100.0, 0.19, 0.18, -0.55);
  c += 0.45 * geoBlob(p, 15.0, -86.0, 0.09, 0.15, -0.6);

  // Greenland
  c += 0.85 * geoBlob(p, 73.0, -42.0, 0.16, 0.20, 0.2);

  // South America
  c += 1.05 * geoBlob(p, -12.0, -58.0, 0.30, 0.26, -0.2);
  c += 0.82 * geoBlob(p, -36.0, -67.0, 0.27, 0.14, 0.15);

  // Europe
  c += 0.88 * geoBlob(p, 51.0, 14.0, 0.18, 0.28, 0.15);
  c += 0.68 * geoBlob(p, 63.0, 18.0, 0.14, 0.16, 0.5);
  c += 0.55 * geoBlob(p, 41.0, -4.0, 0.10, 0.12, 0.0);
  // Carve Mediterranean Sea
  c -= 0.72 * geoBlob(p, 35.5, 16.0, 0.085, 0.24, -0.1);

  // Africa
  c += 1.12 * geoBlob(p, 16.0, 14.0, 0.28, 0.36, -0.05);
  c += 0.98 * geoBlob(p, -12.0, 24.0, 0.32, 0.22, 0.1);
  c += 0.55 * geoBlob(p, -19.0, 46.5, 0.11, 0.06, 0.2); // Madagascar
  // Carve Red Sea
  c -= 0.48 * geoBlob(p, 21.0, 38.0, 0.14, 0.045, -0.45);

  // Asia
  c += 1.18 * geoBlob(p, 56.0, 82.0, 0.30, 0.68, 0.05);
  c += 1.05 * geoBlob(p, 34.0, 102.0, 0.26, 0.36, -0.15);
  c += 0.88 * geoBlob(p, 22.0, 78.0, 0.21, 0.16, 0.05); // India
  c += 0.82 * geoBlob(p, 25.0, 46.0, 0.16, 0.18, -0.35); // Arabia
  c += 0.68 * geoBlob(p, 16.0, 102.0, 0.15, 0.12, -0.2); // SE Asia
  c += 0.55 * geoBlob(p, 37.0, 138.0, 0.12, 0.06, 0.55); // Japan
  c += 0.56 * geoBlob(p, -2.0, 118.0, 0.12, 0.24, -0.15); // Indonesia

  // Australia
  c += 1.02 * geoBlob(p, -25.0, 134.0, 0.20, 0.27, -0.1);

  // Antarctica
  c += 1.18 * smoothstep(-0.88, -0.955, p.y);
  c += 0.42 * geoBlob(p, -72.0, -60.0, 0.12, 0.10, 0.3);

  return c;
}

// Shared full elevation + biome structure evaluator
struct EarthSample {
  float elevation;    // 0..1 (sea level at 0.5)
  float landMask;     // 0 ocean, 1 land
  float mountain;     // 0..1 mountain ridge strength
  float moisture;     // 0..1 humidity
  float aridity;      // 0..1 desert factor
  float iceMask;      // 0..1 glacial/sea ice
  float tectonicEdge; // 0..1 sharp tectonic plate boundary
  float cityRaw;      // 0..1 raw city light density
};

EarthSample evaluateEarth(vec3 p, float seedOffset, float variant) {
  EarthSample s;

  // Domain-warp sphere coordinates for organic, rugged Earth coastlines
  vec3 warpShift = vec3(seedOffset * 7.3, seedOffset * 3.1, seedOffset * 11.9);
  vec3 w1 = vec3(
    fbm4(p * 2.4 + warpShift),
    fbm4(p * 2.4 + warpShift + vec3(5.2, 1.3, 8.7)),
    fbm4(p * 2.4 + warpShift + vec3(9.1, 6.4, 2.9))
  );
  vec3 pWarped = normalize(p + w1 * 0.135);

  float macro = earthMacroContinents(pWarped, variant);

  // Add multi-scale coastline detail, island arcs, and inland seas
  float detail = fbm6(p * 4.8 + warpShift * 0.5) * 0.24
               + fbm4(p * 16.0 + warpShift) * 0.075
               + snoise(p * 38.0 + warpShift) * 0.025;

  float continentField = macro + detail - 0.58;

  // Mountain ranges via ridged multifractal concentrated on land & subduction margins
  float ridgeLarge = ridgedFbm5(pWarped * 5.2 + warpShift * 0.3);
  float ridgeFine  = ridgedFbm5(p * 14.5 + warpShift * 0.7);
  float mountainBelts = smoothstep(0.05, 0.45, continentField)
                      * smoothstep(0.28, 0.78, ridgeLarge * 0.72 + ridgeFine * 0.38);

  // Boost iconic mountain zones (Himalayas/Andes/Rockies) for Earth A
  float tectonicUplift = smoothstep(0.18, 0.52, abs(snoise(pWarped * 2.7 + warpShift)));
  float mountains = mountainBelts * (0.65 + 0.55 * tectonicUplift);

  // Bathymetry (ocean trenches + mid-ocean ridges)
  float oceanDepth = fbm4(p * 5.5 + warpShift + vec3(2.0)) * 0.5 + 0.5;
  float shelf = smoothstep(-0.18, 0.0, continentField);

  float land = smoothstep(-0.008, 0.012, continentField);
  float elevLand = 0.505 + clamp(continentField * 0.36 + mountains * 0.44 + ridgeFine * 0.06, 0.0, 0.495);
  float elevOcean = 0.10 + shelf * 0.34 + oceanDepth * 0.05;

  s.elevation = mix(elevOcean, elevLand, land);
  s.landMask = land;
  s.mountain = clamp(mountains, 0.0, 1.0);

  // Climate: latitude-based Hadley cell deserts (15..35 deg) + noise moisture
  float absLat = abs(p.y); // sin(|lat|)
  float climateNoise = fbm4(pWarped * 3.4 + warpShift + vec3(14.0, 3.0, 9.0));
  float subtropicalBelt = exp(-pow((absLat - 0.38) / 0.19, 2.0));
  // Make eastern margins greener, interiors/western subtropical zones drier (like real Sahara/Arabia/Outback)
  float continentalInterior = smoothstep(0.08, 0.55, continentField);
  float desertRaw = subtropicalBelt * (0.65 + 0.55 * climateNoise) + continentalInterior * max(0.0, climateNoise) * 0.45;
  s.aridity = clamp(smoothstep(0.32, 0.82, desertRaw) * (1.0 - smoothstep(0.65, 0.85, absLat)), 0.0, 1.0);
  s.moisture = clamp(0.55 - s.aridity * 0.65 + 0.38 * exp(-pow(absLat / 0.22, 2.0)) - climateNoise * 0.28, 0.0, 1.0);

  // Polar ice caps & alpine snow
  float iceLat = smoothstep(0.84 + climateNoise * 0.08, 0.92 + climateNoise * 0.05, absLat);
  // Antarctica stronger than Arctic ocean sea ice
  float southPoleIce = smoothstep(-0.84 + climateNoise * 0.06, -0.90, p.y);
  float greenlandIce = geoBlob(pWarped, 73.0, -42.0, 0.14, 0.17, 0.2) * (variant < 0.5 ? 1.0 : 0.3);
  float alpineSnow = land * smoothstep(0.76 - absLat * 0.16, 0.87 - absLat * 0.14, s.elevation);
  s.iceMask = clamp(max(max(iceLat * (0.45 + 0.55 * land), southPoleIce), max(greenlandIce, alpineSnow)), 0.0, 1.0);

  // Tectonic plate fracture network (multi-scale Voronoi edges warped by noise)
  vec3 pTec = p * 3.6 + w1 * 0.55 + warpShift * 0.2;
  vec3 v1 = voronoi3D(pTec);
  vec3 v2 = voronoi3D(p * 9.5 + w1 * 0.8 + warpShift * 0.4);
  float majorFault = 1.0 - smoothstep(0.0, 0.11, v1.y);
  float minorFault = 1.0 - smoothstep(0.0, 0.13, v2.y);
  s.tectonicEdge = clamp(majorFault * 0.85 + minorFault * 0.42, 0.0, 1.0);

  // Night-side city lights: photorealistic ISS-style sparkling urban basins & coastal dots (zero polygon webs!)
  float habitability = land
    * (1.0 - smoothstep(0.28, 0.68, s.aridity))
    * (1.0 - smoothstep(0.45, 0.78, s.iceMask))
    * (1.0 - smoothstep(0.60, 0.75, s.elevation))
    * smoothstep(0.84, 0.42, absLat);

  float coastalZone = smoothstep(0.32, 0.015, continentField) * land;
  float regionPop = smoothstep(-0.08, 0.48, fbm4(p * 4.5 + warpShift + vec3(33.0)));

  // Multi-scale organic metropolitan clusters + sparkling pinpoint suburban scatter
  float megaBasins = smoothstep(0.22, 0.68, fbm4(p * 11.5 + warpShift * 1.1));
  vec3 hubV = voronoi3D(p * 28.0 + warpShift * 0.7);
  vec3 townV = voronoi3D(p * 74.0 + warpShift * 1.4);
  vec3 microV = voronoi3D(p * 155.0 + warpShift * 2.1);

  float metroHubs = pow(clamp(1.0 - hubV.x * 2.8, 0.0, 1.0), 4.0) * (0.45 + 0.55 * step(0.38, hubV.z));
  float towns = pow(clamp(1.0 - townV.x * 2.7, 0.0, 1.0), 3.6) * (0.4 + 0.6 * step(0.30, townV.z));
  float pinpointScatter = pow(clamp(1.0 - microV.x * 2.6, 0.0, 1.0), 3.2) * megaBasins;

  // Soft coastal corridor glow + sharp pinpoint city lights
  float coastalRibbon = smoothstep(0.06, 0.0, abs(continentField - 0.025)) * smoothstep(0.1, 0.5, fbm4(p * 18.0 + warpShift)) * 0.55;
  float citySignal = (metroHubs * 1.65 + towns * 0.95 + pinpointScatter * 0.85 + coastalRibbon)
                   * (0.38 + 0.95 * coastalZone) * regionPop;
  s.cityRaw = clamp(citySignal * habitability * 1.45, 0.0, 1.0);

  return s;
}
`;

const ALBEDO_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uSeed;
uniform float uVariant;

${GLSL_NOISE}
${EARTH_GEOGRAPHY_GLSL}

void main() {
  vec3 p = uvToSphere(vUv);
  EarthSample s = evaluateEarth(p, uSeed, uVariant);

  // --- Ocean Bathymetry Coloring (Linear RGB calibrated for ACES Filmic) ---
  float depthT = clamp((s.elevation - 0.10) / 0.40, 0.0, 1.0);
  vec3 abyssalBlue = vec3(0.010, 0.032, 0.098);
  vec3 midOcean    = vec3(0.018, 0.078, 0.210);
  vec3 shelfBlue   = vec3(0.036, 0.195, 0.360);
  vec3 coastalCyan = vec3(0.085, 0.395, 0.475);

  vec3 oceanCol = mix(abyssalBlue, midOcean, smoothstep(0.0, 0.62, depthT));
  oceanCol = mix(oceanCol, shelfBlue, smoothstep(0.62, 0.90, depthT));
  oceanCol = mix(oceanCol, coastalCyan, smoothstep(0.90, 1.0, depthT));

  // --- Rich Terrestrial Biomes (Linear RGB) ---
  float microTex = fbm4(p * 34.0 + vec3(uSeed * 4.0)) * 0.5 + 0.5;
  float absLat = abs(p.y);

  vec3 rainforest = vec3(0.032, 0.118, 0.030);
  vec3 tempForest = vec3(0.064, 0.158, 0.048);
  vec3 grassland  = vec3(0.165, 0.220, 0.082);
  vec3 savanna    = vec3(0.275, 0.245, 0.115);
  vec3 desertSand = vec3(0.540, 0.405, 0.255);
  vec3 desertRed  = vec3(0.445, 0.265, 0.155);
  vec3 tundra     = vec3(0.195, 0.205, 0.165);
  vec3 alpineRock = vec3(0.240, 0.228, 0.218);
  vec3 snowIce    = vec3(0.82, 0.88, 0.95);

  // Vegetation gradient from lush equatorial jungle -> temperate -> boreal tundra
  vec3 vegCol = mix(rainforest, tempForest, smoothstep(0.15, 0.48, absLat));
  vegCol = mix(vegCol, grassland, smoothstep(0.35, 0.72, microTex) * 0.55);
  vegCol = mix(vegCol, tundra, smoothstep(0.62, 0.84, absLat));

  // Dry / arid biomes (Sahara, Arabia, Outback, Gobi)
  vec3 aridCol = mix(desertSand, desertRed, smoothstep(0.30, 0.75, microTex));
  vec3 landCol = mix(vegCol, savanna, smoothstep(0.20, 0.55, s.aridity));
  landCol = mix(landCol, aridCol, smoothstep(0.45, 0.90, s.aridity));

  // Exposed rocky mountain slopes
  landCol = mix(landCol, alpineRock, smoothstep(0.64, 0.79, s.elevation) * (0.65 + 0.35 * microTex));

  // Subtle ambient occlusion darkening in deep valleys
  landCol *= 0.86 + 0.24 * microTex;

  // Combine ocean & land
  vec3 color = mix(oceanCol, landCol, s.landMask);

  // Polar ice caps, glaciers & high alpine peaks
  color = mix(color, snowIce, s.iceMask);

  gl_FragColor = vec4(color, 1.0);
}
`;

const DATA_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uSeed;
uniform float uVariant;

${GLSL_NOISE}
${EARTH_GEOGRAPHY_GLSL}

void main() {
  vec3 p = uvToSphere(vUv);
  EarthSample s = evaluateEarth(p, uSeed, uVariant);

  // G channel: liquid ocean mask (excludes ice-covered seas)
  float oceanMask = (1.0 - s.landMask) * (1.0 - s.iceMask);

  gl_FragColor = vec4(
    clamp(s.elevation, 0.0, 1.0),
    clamp(oceanMask, 0.0, 1.0),
    clamp(s.cityRaw, 0.0, 1.0),
    clamp(s.tectonicEdge, 0.0, 1.0)
  );
}
`;

const NORMAL_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uDataMap;
uniform vec2 uTexelSize;
uniform float uStrength;

void main() {
  float lat = (vUv.y - 0.5) * 3.14159265359;
  float cosLat = max(0.18, cos(lat));

  vec2 dx = vec2(uTexelSize.x, 0.0);
  vec2 dy = vec2(0.0, uTexelSize.y);

  // Sobel 3x3 height filter with horizontal wrap
  float hTL = texture2D(uDataMap, vec2(fract(vUv.x - dx.x), clamp(vUv.y + dy.y, 0.001, 0.999))).r;
  float hT  = texture2D(uDataMap, vec2(vUv.x,                clamp(vUv.y + dy.y, 0.001, 0.999))).r;
  float hTR = texture2D(uDataMap, vec2(fract(vUv.x + dx.x), clamp(vUv.y + dy.y, 0.001, 0.999))).r;
  float hL  = texture2D(uDataMap, vec2(fract(vUv.x - dx.x), vUv.y)).r;
  float hR  = texture2D(uDataMap, vec2(fract(vUv.x + dx.x), vUv.y)).r;
  float hBL = texture2D(uDataMap, vec2(fract(vUv.x - dx.x), clamp(vUv.y - dy.y, 0.001, 0.999))).r;
  float hB  = texture2D(uDataMap, vec2(vUv.x,                clamp(vUv.y - dy.y, 0.001, 0.999))).r;
  float hBR = texture2D(uDataMap, vec2(fract(vUv.x + dx.x), clamp(vUv.y - dy.y, 0.001, 0.999))).r;

  float ocean = texture2D(uDataMap, vUv).g;

  float dX = ((hTR + 2.0 * hR + hBR) - (hTL + 2.0 * hL + hBL)) / cosLat;
  float dY = (hTL + 2.0 * hT + hTR) - (hBL + 2.0 * hB + hBR);

  // Keep oceans calm and crisp while mountains cast dramatic relief shadows
  float bumpScale = uStrength * (1.0 - ocean * 0.94);
  vec3 n = normalize(vec3(-dX * bumpScale, -dY * bumpScale, 1.0));
  gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
}
`;

const CLOUDS_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uSeed;

${GLSL_NOISE}

vec3 uvToSphere(vec2 uv) {
  float phi = uv.x * 6.28318530718;
  float theta = (1.0 - uv.y) * 3.14159265359;
  float sinT = sin(theta);
  return vec3(-cos(phi) * sinT, cos(theta), sin(phi) * sinT);
}

// Swirl coordinates around cyclonic storm centers on the sphere
vec3 applyCyclone(vec3 p, vec3 center, float radius, float strength) {
  float d = acos(clamp(dot(p, center), -1.0, 1.0));
  if (d > radius) return p;
  float t = 1.0 - d / radius;
  float angle = strength * t * t;
  vec3 axis = center;
  float ca = cos(angle);
  float sa = sin(angle);
  return p * ca + cross(axis, p) * sa + axis * dot(axis, p) * (1.0 - ca);
}

void main() {
  vec3 p = uvToSphere(vUv);
  vec3 shift = vec3(uSeed * 13.3, uSeed * 5.7, uSeed * 19.1);

  // Apply 5 authentic spiral cyclones / mid-latitude weather systems
  vec3 pc = p;
  pc = applyCyclone(pc, normalize(vec3(0.65, 0.42, 0.62)), 0.58, 3.2 * (1.0 + uSeed * 0.15));
  pc = applyCyclone(pc, normalize(vec3(-0.72, -0.45, 0.52)), 0.62, -3.4);
  pc = applyCyclone(pc, normalize(vec3(0.18, 0.56, -0.80)), 0.54, 2.9);
  pc = applyCyclone(pc, normalize(vec3(-0.35, -0.58, -0.73)), 0.60, -3.1);
  pc = applyCyclone(pc, normalize(vec3(0.88, -0.25, -0.38)), 0.45, -2.5);

  // Coriolis trade-wind zonal stretching
  vec3 flowWarp = vec3(
    fbm4(pc * 2.6 + shift),
    fbm4(pc * 2.6 + shift + vec3(4.1, 8.3, 2.7)) * 0.45,
    fbm4(pc * 2.6 + shift + vec3(9.4, 1.9, 6.2))
  );
  vec3 pFlow = normalize(pc + flowWarp * 0.24);

  // Atmospheric weather bands: ITCZ equatorial belt + mid-latitude storm tracks (~45 deg)
  float absLat = abs(p.y);
  float itcz = exp(-pow(absLat / 0.14, 2.0)) * 0.34;
  float midLatTracks = exp(-pow((absLat - 0.68) / 0.22, 2.0)) * 0.32;
  float subTropClear = exp(-pow((absLat - 0.34) / 0.15, 2.0)) * 0.24;
  float bandBias = itcz + midLatTracks - subTropClear;

  // Low-altitude dense cumulus & frontal systems
  float nBase = fbm6(pFlow * 3.4 + shift);
  float nDetail = fbm4(pFlow * 12.5 + shift * 1.4);
  float cumulusRaw = nBase * 0.72 + nDetail * 0.28 + bandBias + 0.08;
  float cumulus = smoothstep(0.06, 0.56, cumulusRaw);

  // High-altitude wispy jet-stream cirrus streaks
  vec3 pStreak = vec3(pFlow.x * 2.2, pFlow.y * 7.5, pFlow.z * 2.2);
  float cirrusRaw = fbm4(pStreak * 2.4 + shift + flowWarp * 1.1);
  float cirrus = smoothstep(0.14, 0.65, cirrusRaw) * 0.72;

  // Cloud optical thickness (for billow highlights & surface shadows)
  float thickness = clamp(cumulus * 0.85 + cirrus * 0.35 + max(0.0, nDetail) * cumulus * 0.3, 0.0, 1.0);
  float micro = clamp(snoise(pFlow * 36.0 + shift) * 0.5 + 0.5, 0.0, 1.0);

  gl_FragColor = vec4(cumulus, cirrus, thickness, micro);
}
`;

const MILKYWAY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

${GLSL_NOISE}

vec3 uvToSphere(vec2 uv) {
  float phi = uv.x * 6.28318530718;
  float theta = (1.0 - uv.y) * 3.14159265359;
  float sinT = sin(theta);
  return vec3(-cos(phi) * sinT, cos(theta), sin(phi) * sinT);
}

void main() {
  vec3 d = uvToSphere(vUv);

  // Tilt galactic plane dramatically across the cinema frame
  float tiltX = 0.58;
  float tiltZ = -0.34;
  mat3 rotX = mat3(
    1.0, 0.0, 0.0,
    0.0, cos(tiltX), -sin(tiltX),
    0.0, sin(tiltX), cos(tiltX)
  );
  mat3 rotZ = mat3(
    cos(tiltZ), -sin(tiltZ), 0.0,
    sin(tiltZ), cos(tiltZ), 0.0,
    0.0, 0.0, 1.0
  );
  vec3 g = normalize(rotZ * rotX * d);

  // Galactic latitude & longitude toward warm galactic core (+X in galactic coords)
  float galLat = abs(g.y);
  float coreAlignment = max(0.0, dot(g, normalize(vec3(0.86, 0.02, -0.51))));

  // Galactic band envelope
  float bandWide = exp(-pow(galLat / 0.24, 2.0));
  float bandTight = exp(-pow(galLat / 0.095, 2.0));
  float coreBulge = pow(coreAlignment, 3.5) * exp(-pow(galLat / 0.28, 2.0));

  // Domain-warped star clouds & dust lanes (Great Rift)
  vec3 warp = vec3(
    fbm4(g * 3.2 + vec3(2.1)),
    fbm4(g * 3.2 + vec3(7.4, 1.2, 5.8)),
    fbm4(g * 3.2 + vec3(4.3, 9.1, 2.5))
  );
  float cloud1 = fbm6(g * 4.5 + warp * 0.45) * 0.5 + 0.5;
  float cloud2 = fbm4(g * 12.0 + warp * 0.65) * 0.5 + 0.5;

  // Intricate dark absorbing dust lanes carving down the galactic equator
  float dustNoise = ridgedFbm5(g * 5.8 + warp * 0.55);
  float dustLane = bandTight * smoothstep(0.32, 0.76, dustNoise);

  // Deep cosmic void base (not pitch zero — subtle deep astronomical indigo)
  vec3 col = vec3(0.0025, 0.0035, 0.0075);

  // Faint silver-blue outer Milky Way star cloud
  vec3 outerArmCol = vec3(0.08, 0.125, 0.21) * bandWide * smoothstep(0.28, 0.85, cloud1) * 0.72;
  // Rich warm gold-cream galactic core & Sagittarius star clouds
  vec3 coreCol = vec3(0.46, 0.33, 0.20) * (coreBulge * 1.15 + bandTight * 0.35) * (0.45 + 0.75 * cloud2);
  // Subtle H-II emission nebulae (magenta-rose & teal wisps) embedded in galactic arms
  float nebMask = bandTight * smoothstep(0.60, 0.86, fbm4(g * 9.0 + vec3(19.0, 4.0, 11.0)) * 0.5 + 0.5);
  vec3 emissionNeb = mix(vec3(0.22, 0.045, 0.11), vec3(0.04, 0.15, 0.22), cloud2) * nebMask * 0.62;

  col += (outerArmCol + coreCol + emissionNeb) * (1.0 - dustLane * 0.84);

  // Dense unresolved background micro-stars in the skybox texture (complemented by 3D hero starfield)
  vec3 cell = voronoi3D(d * 185.0);
  float microStar = pow(clamp(1.0 - cell.x * 4.8, 0.0, 1.0), 7.0);
  float starDensity = 0.25 + 1.35 * bandWide;
  vec3 starTint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.88, 0.72), cell.z);
  col += starTint * microStar * starDensity * 0.78;

  // Fine high-frequency star dust in Milky Way
  vec3 cell2 = voronoi3D(d * 340.0 + vec3(11.3));
  float faintStar = pow(clamp(1.0 - cell2.x * 4.5, 0.0, 1.0), 6.0);
  col += vec3(0.85, 0.88, 1.0) * faintStar * (0.18 + bandTight * 1.1) * (1.0 - dustLane * 0.7) * 0.45;

  gl_FragColor = vec4(col, 1.0);
}
`;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Generates all high-resolution offline procedural textures directly on the GPU
 * via fullscreen shader baking passes into WebGLRenderTargets.
 */
export async function generateProceduralAssets(
  renderer: THREE.WebGLRenderer,
  quality: QualityConfig,
  onProgress: (pct: number, status: string) => void
): Promise<ProceduralAssetBundle> {
  const bakeScene = new THREE.Scene();
  const bakeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo);
  bakeScene.add(quadMesh);

  const renderToTarget = (
    width: number,
    height: number,
    fragmentShader: string,
    uniforms: Record<string, THREE.IUniform>,
    colorSpace: THREE.ColorSpace = THREE.NoColorSpace
  ): THREE.WebGLRenderTarget => {
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      generateMipmaps: true,
      depthBuffer: false,
      stencilBuffer: false
    });
    rt.texture.colorSpace = colorSpace;
    rt.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const mat = new THREE.ShaderMaterial({
      vertexShader: BAKE_VERT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false
    });

    quadMesh.material = mat;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    renderer.render(bakeScene, bakeCamera);
    renderer.setRenderTarget(prevTarget);
    mat.dispose();
    return rt;
  };

  const w = quality.planetTexWidth;
  const h = quality.planetTexHeight;

  const bakePlanet = async (
    label: string,
    seed: number,
    variant: number,
    basePct: number
  ): Promise<PlanetTextureSet> => {
    onProgress(basePct, `Baking ${w}×${h} ${label} Albedo & Biomes...`);
    await nextFrame();
    const albedoRT = renderToTarget(
      w,
      h,
      ALBEDO_FRAG,
      { uSeed: { value: seed }, uVariant: { value: variant } },
      THREE.NoColorSpace
    );

    onProgress(basePct + 9, `Synthesizing ${label} Bathymetry, Cities & Tectonics...`);
    await nextFrame();
    const dataRT = renderToTarget(
      w,
      h,
      DATA_FRAG,
      { uSeed: { value: seed }, uVariant: { value: variant } },
      THREE.NoColorSpace
    );

    onProgress(basePct + 18, `Computing ${label} Mountain Relief Normal Map...`);
    await nextFrame();
    const normalRT = renderToTarget(
      w,
      h,
      NORMAL_FRAG,
      {
        uDataMap: { value: dataRT.texture },
        uTexelSize: { value: new THREE.Vector2(1 / w, 1 / h) },
        uStrength: { value: 6.2 }
      },
      THREE.NoColorSpace
    );

    onProgress(basePct + 26, `Generating ${label} Cyclonic Cloud Layers...`);
    await nextFrame();
    const cloudRT = renderToTarget(
      w,
      h,
      CLOUDS_FRAG,
      { uSeed: { value: seed + 4.2 } },
      THREE.NoColorSpace
    );

    return {
      albedoMap: albedoRT.texture,
      dataMap: dataRT.texture,
      normalMap: normalRT.texture,
      cloudMap: cloudRT.texture,
      dispose: () => {
        albedoRT.dispose();
        dataRT.dispose();
        normalRT.dispose();
        cloudRT.dispose();
      }
    };
  };

  const planetA = await bakePlanet('Terra Prime', 1.15, 0.0, 12);
  const planetB = await bakePlanet('Terra Alter', 7.42, 1.0, 44);

  onProgress(76, `Rendering ${quality.skyTexWidth}×${quality.skyTexHeight} Deep-Space Milky Way Panorama...`);
  await nextFrame();
  const skyRT = renderToTarget(
    quality.skyTexWidth,
    quality.skyTexHeight,
    MILKYWAY_FRAG,
    {},
    THREE.NoColorSpace
  );

  quadGeo.dispose();

  return {
    planetA,
    planetB,
    skyMap: skyRT.texture,
    dispose: () => {
      planetA.dispose();
      planetB.dispose();
      skyRT.dispose();
    }
  };
}
