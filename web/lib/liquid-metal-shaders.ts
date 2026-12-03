/**
 * The liquid-metal effect's shaders (components/LiquidMetal.tsx), after the owner's reference button: a scalar
 * field painted through a soft plateau once per wavelength, so every band's edge fringes into a spectrum (the
 * metal, shown while the pointer is on the shape); a travelling chromatic highlight round the outline (the rim,
 * always); a ripple from each press; a well that follows the cursor and drags the metal; and a bloom.
 *
 * Changed from the reference so that one set of shaders serves buttons and cards of any size:
 *   - the shape is a rounded rectangle of any corner radius (uRad), not only a pill, and the rim's arc length
 *     runs round all four sides; where the page draws its corners as squircles (corner-shape: squircle, a
 *     superellipse of exponent 4), uSq makes the corners here the same, or the rim would part from the edge;
 *   - lengths are in units of uS (a button's height; a card's, capped), not of the shape's own height;
 *   - textures are larger than one shape's stage and shared by every shape, so each pass is told how its
 *     fragment maps to the texture it reads (uMap, uMap2, the uK* scales);
 *   - uMetal scales the metal (cards, which carry text, show less of it) and uCard swaps the button's scrim,
 *     across the label's band, for one over the card's whole inside;
 *   - the light enters from above, or for a tall shape from one side (uSide: 1 the left, -1 the right): the rim is
 *     brightest on that side, the metal is lit on it (for a button, its lower part), and the shadow that bites
 *     the bloom falls away from it, so that a rail's light spills from its side.
 */

export const VERT = `#version 300 es
in vec2 position; void main(){ gl_Position = vec4(position,0.,1.); }`;

const HEAD = `#version 300 es
precision highp float;
out vec4 o;

uniform vec2  uC;        // the shape's centre, device px, in its stage
uniform vec2  uHalf;     // its half extent, device px
uniform float uRad;      // its corner radius, device px
uniform float uSq;       // 1 where the corners are squircles (|x|^4 + |y|^4 = 1 within the corner), 0 circular
uniform float uS;        // the unit of length, device px
uniform float uT;        // seconds
uniform float uHover;    // 0..1
uniform float uPress;    // 0..1, eased
uniform vec4  uRip[3];   // xy centre (units, +y down), z start, w live
uniform vec4  uRipK;     // speed, ring width, decay, amplitude
uniform vec4  uRipK2;    // facet depth, facet count, crest sharpness, emission
uniform vec4  uPtr;      // xy trailing cursor, z strength, w normalised speed
uniform vec4  uPtrK;     // radius, base amplitude, speed amplitude, rim lift
uniform float uSide;     // where the light enters: 0 from above, 1 from the left, -1 from the right (a tall shape's side)

#define PI 3.14159265

float sdBox(vec2 p, vec2 b, float r){
  vec2 q = abs(p) - b + r;
  if(uSq > 0.5 && q.x > 0. && q.y > 0. && r > 0.){
    vec2 n = q / r;                                   // within the corner's box, 0..1 at the edge
    return (pow(pow(n.x, 4.) + pow(n.y, 4.), 0.25) - 1.) * r;
  }
  return min(max(q.x,q.y),0.) + length(max(q,0.)) - r;
}

// an expanding, faceted ring from each press, with a cusp for a crest: a crease in sheet metal, not a swell
float ripple(vec2 p, float t){
  float sum = 0.;
  for(int i = 0; i < 3; i++){
    if(uRip[i].w < 0.5) continue;
    float age = t - uRip[i].z;
    if(age < 0. || age > 4.) continue;
    vec2  rp = p - uRip[i].xy;
    float facet = 1. + uRipK2.x * cos(uRipK2.y * atan(rp.y, rp.x) + age * 2.1 + float(i) * 2.4);
    float x = (length(rp) - age * uRipK.x * facet) / uRipK.y;
    sum += exp(-pow(abs(x) + 1e-4, uRipK2.z)) * exp(-age * uRipK.z);
  }
  return sum;
}

// a soft well under the cursor, trailing it and swelling with its speed
float pointerW(vec2 p){
  if(uPtr.z < 0.001) return 0.;
  float d = length(p - uPtr.xy) / uPtrK.x;
  return exp(-d*d) * uPtr.z;
}
vec2 pointerWarp(vec2 p){
  float w = pointerW(p);
  if(w <= 0.) return vec2(0.);
  return normalize(p - uPtr.xy + vec2(1e-5)) * w * (uPtrK.y + uPtrK.z * uPtr.w);
}
`;

/** The travelling rim, in its own pass so that the blur never touches it. */
export const FRAG_RIM = HEAD + `
uniform float uBw;       // stroke half-width, device px
uniform float uE[8];     // base, hot, chroma across, chroma along, speed, top bias, press lift, ripple lift

// arc-length position round the rounded rectangle, 0..1, from the middle of its right side, counter-clockwise
float perim(vec2 d, vec2 hb, float r){
  float a = max(hb.x - r, 0.), b = max(hb.y - r, 0.);
  float P = 4.*a + 4.*b + 2.*PI*r;
  float s;
  if(d.x >= a && d.y >= b){
    s = b + r * clamp(atan(d.y - b, d.x - a), 0., PI*0.5);
  } else if(d.x <= -a && d.y >= b){
    s = b + r*PI*0.5 + 2.*a + r * (clamp(atan(d.y - b, d.x + a), PI*0.5, PI) - PI*0.5);
  } else if(d.x <= -a && d.y <= -b){
    float th = atan(d.y + b, d.x + a); if(th < 0.) th += 2.*PI;
    s = 3.*b + r*PI + 2.*a + r * (clamp(th, PI, 1.5*PI) - PI);
  } else if(d.x >= a && d.y <= -b){
    float th = atan(d.y + b, d.x - a); if(th < 0.) th += 2.*PI;
    s = 3.*b + r*1.5*PI + 4.*a + r * (clamp(th, 1.5*PI, 2.*PI) - 1.5*PI);
  } else {
    float dr = hb.x - d.x, dl = hb.x + d.x, dt = hb.y - d.y, db = hb.y + d.y;
    float m = min(min(dr, dl), min(dt, db));
    if(m == dr)      s = d.y >= 0. ? d.y : P + d.y;
    else if(m == dt) s = b + r*PI*0.5 + (a - d.x);
    else if(m == dl) s = b + r*PI + 2.*a + (b - d.y);
    else             s = 3.*b + r*PI*1.5 + 2.*a + (d.x + a);
  }
  return s / P;
}
float pb(float u, float w){ u = fract(u); float x = min(u, 1.-u); return exp(-(x*x)/(w*w)); }
// three highlights at different speeds and widths, which never quite re-align
float rimHot(float s, float t){
  float v = uE[0];
  v += 0.62 * pb(s - t*uE[4],             0.075);
  v += 0.44 * pb(s + t*uE[4]*0.63 + 0.41, 0.135);
  v += 0.30 * pb(s - t*uE[4]*0.34 + 0.73, 0.200);
  return v;
}
float rimBand(float sd, float off){ return 1. - smoothstep(0., uBw*1.05, abs(sd + uBw*0.55 + off)); }

void main(){
  vec2  d  = gl_FragCoord.xy - uC;
  float sd = sdBox(d, uHalf, uRad);
  if(sd > uBw*2.5 || sd < -uBw*3.5){ o = vec4(0.); return; }
  float s = perim(d, uHalf, uRad);
  float along = mix(d.y / uHalf.y, -uSide * d.x / uHalf.x, abs(uSide));
  float top = mix(1., 0.5 + 0.5 * along, mix(uE[5], 0.75, abs(uSide)));
  vec2  p   = vec2(d.x, -d.y) / uS;
  float lift = 1. + uPress * uE[6] + ripple(p, uT) * uE[7] + pointerW(p) * uPtrK.w;
  o = vec4(vec3(
    rimBand(sd,  uE[2]) * rimHot(s + uE[3], uT),
    rimBand(sd,  0.   ) * rimHot(s,         uT),
    rimBand(sd, -uE[2]) * rimHot(s - uE[3], uT)
  ) * uE[1] * top * lift, 1.);
}`;

/** The metal: a family of parallel bands, dispersed per wavelength, lit only while the pointer is on the shape. */
export const FRAG_SCENE = HEAD + `
uniform float uP[21];
uniform float uMetal;

float h21(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.-2.*f);
  float a = h21(i), b = h21(i+vec2(1,0)), c = h21(i+vec2(0,1)), d = h21(i+vec2(1,1));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y) * 2. - 1.;
}
float fbm(vec2 p, float g){
  float s = 0., a = 1., n = 0.;
  for(int i=0;i<4;i++){ s += a*vn(p); n += a; p = p*2.03 + 11.7; a *= g; }
  return s / n;
}
float wig(float x, float t, float seed){
  return vn(vec2(x,          t*0.150 + seed)) * 0.60
       + vn(vec2(x*2.07 + 4., t*0.105 + seed)) * 0.27
       + vn(vec2(x*4.30 - 7., t*0.080 + seed)) * 0.13;
}
float valleyAt(vec2 p, float t){ return wig(p.x*uP[0], t, 0.0) * uP[1]; }
float densAt  (vec2 p, float t){ return uP[2] * exp(uP[3] * wig(p.x*uP[4] + 9.0, t, 2.7)); }
float surface(vec2 p, float t){
  float V = (p.y - valleyAt(p,t)) * densAt(p,t);
  V += uP[5] * fbm(p*vec2(0.8, 1.7)*uP[6] + vec2(t*0.05, -t*0.03), uP[17]);
  return V - uP[7];
}
float tone(float v){
  float u = fract(v);
  float e = uP[9], W = uP[10] * 0.5;
  return smoothstep(0.5-W-e, 0.5-W, u) * (1. - smoothstep(0.5+W, 0.5+W+e, u));
}
vec3 spec(float t){ return clamp(vec3(1.5) - abs(4.*t - vec3(3.,2.,1.)), 0., 1.); }

void main(){
  vec2  d  = gl_FragCoord.xy - uC;
  float sd = sdBox(d, uHalf, uRad);
  float pill = 1. - smoothstep(-1., 1., sd);
  float t = uT;
  if(uHover <= 0.0015 || pill <= 0.0015){ o = vec4(0., 0., 0., pill); return; }

  vec2  p = vec2(d.x, -d.y) / uS;
  vec2  q = p + pointerWarp(p);
  float h0 = surface(q, t);
  vec2  gp = vec2(dFdx(h0), -dFdy(h0)) * uS;
  float V  = surface(q - gp * uP[8] / max(uP[2], .001), t);
  vec2  gd = normalize(gp + vec2(1e-5));
  V += uP[13] * fbm(vec2(dot(q,gd)*uP[14], dot(q, vec2(-gd.y,gd.x))*uP[14]*0.04) + vec2(0., t*0.06), 0.5);
  float rip  = ripple(p, t);
  float well = pointerW(p);
  V += rip * uRipK.w;

  const int N = 21;
  float mid = 1. - pow(0.5, uP[12]);
  vec3 col = vec3(0.), wsum = vec3(0.);
  for(int i=0;i<N;i++){
    float k = float(i)/float(N-1);
    vec3  w = spec(k);
    col  += w * tone(V + ((1. - pow(1. - k, uP[12])) - mid) * uP[11]);
    wsum += w;
  }
  col /= wsum;
  col = pow(col, vec3(uP[15]));
  vec2  qs  = mix(q, vec2(q.y, -uSide * q.x), abs(uSide));   // the light's frame: across is down, or towards the side
  float lit = smoothstep(uP[18], uP[19], qs.y - valleyAt(qs, t));
  lit *= mix(1., lit, 0.55);
  col *= uP[16] * lit;
  col = col * (1. + rip * 1.15 + well * 0.60);
  o = vec4(col * pill * uHover * uMetal, pill);
}`;

/** Downsample by averaging four taps; uMap takes this pass's fragment to the source's uv, uMap2 to the second
 *  source's (the rim, folded into the bloom's input). */
export const FRAG_DOWN = `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uTex, uTex2;
uniform vec2 uMap, uMap2;
uniform float uAdd;
void main(){
  vec2 uv = gl_FragCoord.xy * uMap;
  vec2 e = uMap * 0.25;
  vec4 s = texture(uTex, uv + vec2(-e.x,-e.y)) + texture(uTex, uv + vec2( e.x,-e.y))
         + texture(uTex, uv + vec2(-e.x, e.y)) + texture(uTex, uv + vec2( e.x, e.y));
  s *= 0.25;
  if(uAdd > 0.5){
    vec2 uv2 = gl_FragCoord.xy * uMap2, e2 = uMap2 * 0.25;
    vec4 r = texture(uTex2, uv2 + vec2(-e2.x,-e2.y)) + texture(uTex2, uv2 + vec2( e2.x,-e2.y))
           + texture(uTex2, uv2 + vec2(-e2.x, e2.y)) + texture(uTex2, uv2 + vec2( e2.x, e2.y));
    s.rgb += r.rgb * 0.25;
  }
  o = s;
}`;

/** One direction of a separable gaussian; source and destination are the same size. */
export const FRAG_BLUR = `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uTex; uniform vec2 uTexel; uniform vec2 uDir; uniform float uR;
void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec2 st = uTexel * uDir * uR;
  vec4 s = texture(uTex, uv) * 0.1964;
  s += (texture(uTex, uv + st*1.4118) + texture(uTex, uv - st*1.4118)) * 0.2969;
  s += (texture(uTex, uv + st*3.2941) + texture(uTex, uv - st*3.2941)) * 0.0944;
  s += (texture(uTex, uv + st*5.1765) + texture(uTex, uv - st*5.1765)) * 0.0104;
  o = s;
}`;

/** Put the softened metal, the crisp rim, the ripple's own light and the bloom together, premultiplied. */
export const FRAG_COMP = HEAD + `
uniform sampler2D uSoft, uRim, uGlow;
uniform vec2  uKSoft, uKRim, uKGlow;   // fragment to each texture's uv
uniform float uGlowGain, uGlowIn, uOccl, uDim, uPunch, uCard;

void main(){
  vec2 f = gl_FragCoord.xy;
  vec3 glow = texture(uGlow, f * uKGlow).rgb;
  vec2  d    = f - uC;
  float sd   = sdBox(d, uHalf, uRad);
  float pill = 1. - smoothstep(-1., 1., sd);
  vec4 m = texture(uSoft, f * uKSoft);

  // the scrim: a button's across the band of its label; a card's over all its inside, where its text is
  float veilButton = 1. - smoothstep(0.46, 0.88, abs(d.y) / uHalf.y);
  float veilCard   = smoothstep(uS * 0.10, uS * 0.42, -sd);
  float veil = mix(veilButton, veilCard, uCard);

  vec3 metal = pow(max(m.rgb / max(m.a, 1e-3), 0.), vec3(uPunch));
  vec3 core = metal * pill * mix(1., uDim, veil) + texture(uRim, f * uKRim).rgb;

  float rip = ripple(vec2(d.x, -d.y) / uS, uT);
  core += vec3(rip * rip) * uRipK2.w * pill * mix(1., 0.42, veil);

  float sdSh = sdBox(d + mix(vec2(0., uS * 0.31), vec2(-uSide * uS * 0.31, 0.), abs(uSide)), uHalf * 0.94, uRad * 0.94);
  float occl = uOccl * exp(-max(sdSh, 0.) / (uS * 0.375));
  vec3 rgb = core + glow * uGlowGain * mix(1., uGlowIn, pill) * (1. - occl * (1. - pill));

  float a = clamp(max(rgb.r, max(rgb.g, rgb.b)), 0., 1.);
  o = vec4(min(rgb, vec3(1.)), a);
}`;
