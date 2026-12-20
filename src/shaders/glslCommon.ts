/**
 * Shared GLSL utility functions: 3D Simplex noise, fBm, ridged multifractal,
 * 3D Voronoi cellular noise (for tectonic fault lines & cooling lava plates),
 * and physically inspired Planckian blackbody color mapping.
 */

export const GLSL_NOISE = /* glsl */ `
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
// Physically inspired blackbody radiation chromaticity + HDR radiance ramp
// Input: temperature in Kelvin (e.g. 600K cooled crust -> 10000K impact plasma)
vec3 blackbodyColor(float tempK) {
  float t = clamp(tempK, 500.0, 14000.0);

  // Normalized stops for cinematic HDR accuracy under ACES Filmic
  vec3 cDark    = vec3(0.03, 0.008, 0.005);  //  700 K
  vec3 cCrimson = vec3(0.75, 0.06, 0.01);    // 1200 K
  vec3 cOrange  = vec3(1.85, 0.36, 0.03);    // 2000 K
  vec3 cGold    = vec3(3.40, 1.35, 0.18);    // 3200 K
  vec3 cWhiteY  = vec3(5.20, 3.60, 1.65);    // 5000 K
  vec3 cHotW    = vec3(7.50, 7.20, 6.80);    // 7500 K
  vec3 cPlasma  = vec3(8.50, 9.50, 13.00);   // 12000 K

  if (t < 1200.0) {
    return mix(cDark, cCrimson, smoothstep(650.0, 1200.0, t));
  } else if (t < 2000.0) {
    return mix(cCrimson, cOrange, smoothstep(1200.0, 2000.0, t));
  } else if (t < 3200.0) {
    return mix(cOrange, cGold, smoothstep(2000.0, 3200.0, t));
  } else if (t < 5000.0) {
    return mix(cGold, cWhiteY, smoothstep(3200.0, 5000.0, t));
  } else if (t < 7500.0) {
    return mix(cWhiteY, cHotW, smoothstep(5000.0, 7500.0, t));
  }
  return mix(cHotW, cPlasma, smoothstep(7500.0, 12500.0, t));
}
`;
