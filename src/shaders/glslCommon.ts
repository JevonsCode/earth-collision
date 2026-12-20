/**
 * Shared GLSL utility functions: 3D Simplex noise, 2D noise/fBm for procedural particles,
 * 3D fBm, ridged multifractal, 3D Voronoi cellular noise (for multi-scale tectonic fracture
 * networks & cooling lava plates), and physically calibrated Planckian blackbody color mapping.
 */

export const GLSL_NOISE = /* glsl */ `
// --- Fast 2D Hash & Value/Simplex Noise (for custom particle rock & dust-puff silhouettes) ---
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2D4(vec2 p) {
  float f = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    f += amp * noise2D(p);
    p = rot * p * 2.08 + vec2(13.1, 7.7);
    amp *= 0.5;
  }
  return f;
}

// --- Hash & 3D Simplex Noise (Ashima / Gustavson, seam-free on unit sphere) ---
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = mod289(i);
  vec4 p = permute(permute(permute(
             i.z + vec4(0.0, i1.z, i2.z, 1.0))
           + i.y + vec4(0.0, i1.y, i2.y, 1.0))
           + i.x + vec4(0.0, i1.x, i2.x, 1.0));

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbm4(vec3 p) {
  float f = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    f += amp * snoise(p);
    p = p * 2.04 + vec3(17.1, 31.7, 11.3);
    amp *= 0.5;
  }
  return f;
}

float fbm6(vec3 p) {
  float f = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 6; i++) {
    f += amp * snoise(p);
    p = p * 2.03 + vec3(13.7, 29.3, 7.1);
    amp *= 0.5;
  }
  return f;
}

float ridgedFbm5(vec3 p) {
  float f = 0.0;
  float amp = 0.5;
  float weight = 1.0;
  for (int i = 0; i < 5; i++) {
    float n = 1.0 - abs(snoise(p));
    n = n * n * weight;
    weight = clamp(n * 1.8, 0.0, 1.0);
    f += n * amp;
    p = p * 2.12 + vec3(9.2, 21.4, 15.8);
    amp *= 0.5;
  }
  return f;
}

vec3 hash33(vec3 p) {
  p = vec3(
    dot(p, vec3(127.1, 311.7, 74.7)),
    dot(p, vec3(269.5, 183.3, 246.1)),
    dot(p, vec3(113.5, 271.9, 124.6))
  );
  return fract(sin(p) * 43758.5453123);
}

// Returns vec3(F1, F2 - F1 edge distance, cellHash)
vec3 voronoi3D(vec3 x) {
  vec3 n = floor(x);
  vec3 f = fract(x);

  float md1 = 8.0;
  float md2 = 8.0;
  float cellId = 0.0;

  for (int k = -1; k <= 1; k++) {
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec3 g = vec3(float(i), float(j), float(k));
        vec3 o = hash33(n + g);
        vec3 r = g + o - f;
        float d = dot(r, r);
        if (d < md1) {
          md2 = md1;
          md1 = d;
          cellId = o.x;
        } else if (d < md2) {
          md2 = d;
        }
      }
    }
  }
  float d1 = sqrt(md1);
  float d2 = sqrt(md2);
  return vec3(d1, d2 - d1, cellId);
}
`;

export const GLSL_BLACKBODY = /* glsl */ `
// Physically calibrated Planckian blackbody chromaticity + HDR radiance ramp for ACES Filmic:
//   700 K  -> cooling dark basaltic rock
//  1200 K  -> deep volcanic crimson
//  2400 K  -> blazing golden-orange magma
//  4200 K  -> incandescent yellow-white
//  6500 K  -> dazzling blue-white impact flash
// 11500 K+ -> ionized shock plasma blue-white
vec3 blackbodyColor(float tempK) {
  float t = clamp(tempK, 500.0, 14500.0);

  // Linear-HDR stops calibrated specifically for ACES Filmic + sRGB gamma 2.2
  // so 1200K-3300K magma stays richly saturated volcanic crimson -> fiery orange -> gold (never pale peach!)
  vec3 cBasalt  = vec3(0.022, 0.004, 0.003);  //   700 K  dark basaltic rock
  vec3 cCrimson = vec3(1.18,  0.024, 0.003);  //  1200 K  deep volcanic crimson
  vec3 cMagma   = vec3(3.15,  0.34,  0.012);  //  2400 K  fiery golden-orange magma
  vec3 cGold    = vec3(4.35,  1.22,  0.085);  //  3300 K  incandescent molten gold
  vec3 cYellowW = vec3(5.25,  3.75,  1.85);   //  4200 K  incandescent yellow-white
  vec3 cBlueW   = vec3(7.10,  7.85,  10.20);  //  6500 K  blue-white impact flash
  vec3 cPlasma  = vec3(8.50,  9.80,  14.80);  // 11500 K  ionized shock plasma

  if (t < 1200.0) {
    return mix(cBasalt, cCrimson, smoothstep(650.0, 1200.0, t));
  } else if (t < 2400.0) {
    return mix(cCrimson, cMagma, smoothstep(1200.0, 2400.0, t));
  } else if (t < 3300.0) {
    return mix(cMagma, cGold, smoothstep(2400.0, 3300.0, t));
  } else if (t < 4200.0) {
    return mix(cGold, cYellowW, smoothstep(3300.0, 4200.0, t));
  } else if (t < 6500.0) {
    return mix(cYellowW, cBlueW, smoothstep(4200.0, 6500.0, t));
  }
  return mix(cBlueW, cPlasma, smoothstep(6500.0, 11500.0, t));
}
`;
