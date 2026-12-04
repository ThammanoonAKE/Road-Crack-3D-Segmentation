"use client";

import { PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { KeepContext } from "./KeepContext";
import * as THREE from "three";
import { roadPoints, type RoadPoints } from "@/lib/roadPoints";
import ui from "./ui.module.css";
import styles from "./MethodStage.module.css";

/**
 * The method as one three.js scene that follows the step being read. It is drawn with the points of section 2
 * (the hero's file), so every stage is shown on the real road:
 *   0 CAPTURE    a phone walks a loop round the road; the road is grey except where the phone is pointing
 *   1 SfM        the cameras appear along that loop one by one, with the sparse points they agree on
 *   2 3DGS       the road swells into the coloured model from the middle outwards, still fuzzy
 *   3 DIFIX3D+   three views the phone never took appear, and each one's pass sharpens the model
 *   4 DEEPCRACK  every second camera turns red in turn and the cracks on its side of the road turn red
 *   5 WEB        a browser frame, the model turning, and the highlight switching on and off
 * The scroll drives it: `scrub` holds the step and how far through it the page is (2.4 = 40% of the way through
 * the third), and each step's animation is at that place, forwards or backwards, as fast as the page is scrolled.
 * Loaded only on the client. `still` draws the finished state of each step, with no movement.
 */

const CAMS = 28; // cameras kept along the walk
const SECTORS = CAMS / 2; // every second camera labels the cracks on its side
const TRAIL = 160;
const FOV = 36;
const RED = "vec3(1.0, 0.271, 0.227)";

const POINT_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uSparse;  // 0..1: share of the sparse points found so far
uniform float uDense;   // 0..1: the model forming
uniform float uFix;     // 0..1: the three repair passes
uniform float uLabel;   // 0..uSectors: cameras that have carried their cracks to the road
uniform float uCrack;   // 0..1: how red the labelled cracks are
uniform float uDim;     // 0..1: how far the rest of the road is dimmed
uniform float uSpotOn;
uniform vec3 uSpot;     // where the phone is pointing: x, z, radius
uniform float uSize;    // point diameter on the road, in scene units
uniform float uScale;   // pixels per scene unit at distance 1
uniform float uSectors;
uniform vec2 uCentre;
uniform vec2 uHalf;     // half the road's extent
uniform vec2 uPath;     // radii of the walk
attribute vec4 aColour; // rgb, and the crack share in alpha
attribute vec2 aSeed;
varying vec3 vColour;
varying float vAlpha;

const float TAU = 6.2831853;

void main() {
  vec2 d = position.xz - uCentre;
  vec2 q = d / uHalf;
  float r = length(q);
  float crack = smoothstep(0.35, 0.65, aColour.a);
  float h = fract(aSeed.x * 37.0 + aSeed.y * 91.0);

  // the road before it is modelled: grey, in colour only where the phone is pointing
  float spot = uSpotOn * (1.0 - smoothstep(uSpot.z * 0.55, uSpot.z, distance(position.xz, uSpot.xy)));
  vec3 colour = mix(vec3(dot(aColour.rgb, vec3(0.299, 0.587, 0.114))) * 0.5, aColour.rgb, spot);
  float alpha = mix(0.3, 0.95, spot);
  float size = 1.0;

  // the sparse points of structure from motion
  float feature = step(aSeed.x, 0.04) * smoothstep(aSeed.y, aSeed.y + 0.03, uSparse * 1.05);
  colour = mix(colour, vec3(1.0), feature * 0.9);
  alpha = max(alpha, feature);
  size += feature * 1.6;

  // the model: each point swells, lifts and takes its colour, later the farther it is from the middle
  float e = clamp(uDense * 2.4 - r * 0.7 - aSeed.y * 0.3, 0.0, 1.0);
  e = e * e * (3.0 - 2.0 * e);
  float swell = sin(e * 3.14159);
  colour = mix(colour, aColour.rgb, e);
  alpha = mix(alpha, 1.0, e);
  size = mix(size, 1.0, e) + swell * 2.2;

  // It is fuzzy until the three repair passes have crossed it: from one side, from one end, and from above.
  float k0 = clamp(uFix * 3.0, 0.0, 1.0);
  float k1 = clamp(uFix * 3.0 - 1.0, 0.0, 1.0);
  float k2 = clamp(uFix * 3.0 - 2.0, 0.0, 1.0);
  float p0 = mix(1.5, -1.5, k0);
  float p1 = mix(-1.5, 1.5, k1);
  float p2 = mix(-0.3, 1.8, k2);
  float repaired =
    (smoothstep(p0, p0 + 0.2, q.x) + (1.0 - smoothstep(p1 - 0.2, p1, q.y)) + (1.0 - smoothstep(p2 - 0.2, p2, r))) / 3.0;
  float band =
    exp(-pow((q.x - p0) / 0.06, 2.0)) * step(0.001, k0) * step(k0, 0.999) +
    exp(-pow((q.y - p1) / 0.06, 2.0)) * step(0.001, k1) * step(k1, 0.999) +
    exp(-pow((r - p2) / 0.06, 2.0)) * step(0.001, k2) * step(k2, 0.999);
  float fuzz = e * (1.0 - repaired) * mix(0.45, 1.0, smoothstep(0.2, 0.95, r));
  float shimmer = 0.75 + 0.25 * sin(uTime * 2.6 + h * TAU);
  vec3 p = position + vec3(aSeed.x - 0.5, abs(h - 0.5) * 0.8, aSeed.y - 0.5) * 0.16 * fuzz * shimmer;
  p.y += swell * (0.04 + 0.12 * h);
  size += fuzz * 1.3;
  alpha *= 1.0 - 0.3 * fuzz;
  colour += band * 0.4 * e;

  // the cracks turn red a sector at a time, from the camera's side of the road towards the middle
  float sector = mod(floor(fract(atan(d.x / uPath.x, d.y / uPath.y) / TAU) * uSectors + 0.5), uSectors);
  float at = sector + 0.75 * (1.0 - clamp(length(d / uPath), 0.0, 1.0));
  float lit = crack * uCrack * e * smoothstep(at, at + 0.15, uLabel);
  float front = crack * uCrack * e * exp(-pow((uLabel - at - 0.08) / 0.14, 2.0));
  float pulse = 0.5 + 0.5 * sin(r * 18.0 - uTime * 2.2);
  colour *= 1.0 - uDim * 0.55 * (1.0 - crack);
  vec3 red = ${RED} * (0.82 + 0.3 * pulse);
  vColour = mix(colour, red, lit) + front * vec3(1.0, 0.62, 0.5);
  vAlpha = alpha;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, uSize * uScale / -mv.z * size * (1.0 + 0.3 * lit + 0.6 * front));
}
`;

const POINT_FRAGMENT = /* glsl */ `
varying vec3 vColour;
varying float vAlpha;

void main() {
  float a = smoothstep(0.5, 0.36, length(gl_PointCoord - 0.5)) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColour, a);
}
`;

// Every line of the scene is in one geometry. aInfo.x says what a line is, aInfo.y which one:
//   0 a camera on the walk    1 a ray from that camera to a sparse point    2 the walk itself (y = how far along)
//   3 a view the phone never took    4 a ray from a labelling camera to a crack (y = its sector)
const LINE_VERTEX = /* glsl */ `
uniform float uCams;     // cameras shown, 0..CAMS
uniform float uCamAlpha;
uniform float uRay;      // 0..1: structure from motion is running
uniform float uTrail;
uniform float uWalk;     // 0..1: how much of the walk is drawn
uniform float uNovel;    // 0..3: unseen views shown
uniform float uNovelAlpha;
uniform float uLabel;    // as in the points
uniform float uLabelOn;
attribute vec3 aCentre;  // a camera grows from its own centre
attribute vec2 aInfo;
varying vec4 vColour;

float backOut(float x) {
  float y = x - 1.0;
  return 1.0 + 2.70158 * y * y * y + 1.70158 * y * y;
}

void main() {
  float kind = aInfo.x;
  float index = aInfo.y;
  float scale = 1.0;
  float alpha = 0.0;
  vec3 colour = vec3(1.0);

  if (kind < 0.5) {
    float x = uCams - index;
    float pop = clamp(x * 1.5, 0.0, 1.0);
    float fresh = uRay * step(0.0, x) * exp(-max(x, 0.0) * 0.8);
    float y = uLabel - index * 0.5;
    float project = uLabelOn * (1.0 - step(0.5, mod(index, 2.0))) * smoothstep(0.0, 0.15, y) * (1.0 - smoothstep(0.9, 1.5, y));
    scale = backOut(pop) * (1.0 + 0.35 * project);
    alpha = step(0.001, pop) * (uCamAlpha + fresh * 0.5 + project * 0.8);
    colour = mix(colour, ${RED}, project);
  } else if (kind < 1.5) {
    float x = uCams - index;
    alpha = uRay * step(0.0, x) * exp(-max(x, 0.0) * 1.1) * 0.5;
  } else if (kind < 2.5) {
    alpha = uTrail * (1.0 - smoothstep(uWalk - 0.004, uWalk, index));
  } else if (kind < 3.5) {
    float pop = clamp((uNovel - index) * 4.0, 0.0, 1.0);
    scale = backOut(pop);
    alpha = step(0.001, pop) * uNovelAlpha;
  } else {
    float y = uLabel - index;
    alpha = uLabelOn * smoothstep(0.0, 0.12, y) * (1.0 - smoothstep(0.7, 1.3, y)) * 0.55;
    colour = ${RED};
  }

  vColour = vec4(colour, min(alpha, 1.0));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(aCentre + (position - aCentre) * scale, 1.0);
}
`;

const LINE_FRAGMENT = /* glsl */ `
varying vec4 vColour;

void main() {
  if (vColour.a < 0.004) discard;
  gl_FragColor = vColour;
}
`;

/** A small repeatable random source, so the scene is the same on every visit. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Rig {
  points: THREE.BufferGeometry;
  lines: THREE.BufferGeometry;
  centre: THREE.Vector2;
  half: THREE.Vector2;
  path: THREE.Vector2;
  /** The phone's place `u` of the way round the walk (0..1), and the place on the road it points at. */
  walk: (u: number, position: THREE.Vector3, aim: THREE.Vector3) => void;
}

function build(road: RoadPoints): Rig {
  const next = random(20261201);
  const centre = new THREE.Vector2(road.min[0] + road.size[0] / 2, road.min[2] + road.size[2] / 2);
  const half = new THREE.Vector2(road.size[0] / 2, road.size[2] / 2);
  const path = new THREE.Vector2(half.x * 1.2, half.y * 1.16);

  const walk = (u: number, position: THREE.Vector3, aim: THREE.Vector3) => {
    const a = u * Math.PI * 2;
    position.set(centre.x + path.x * Math.sin(a), 0.95 + 0.07 * Math.sin(a * 3), centre.y + path.y * Math.cos(a));
    aim.set(centre.x + (position.x - centre.x) * 0.36, 0, centre.y + (position.z - centre.y) * 0.36);
  };

  // two random numbers per point; the first also picks the sparse points (about one in 25)
  const seeds = new Uint8Array(road.count * 2);
  const sparse: number[] = [];
  const cracks: number[][] = Array.from({ length: SECTORS }, () => []);
  for (let i = 0; i < road.count; i++) {
    seeds[i * 2] = Math.floor(next() * 256);
    seeds[i * 2 + 1] = Math.floor(next() * 256);
    if (seeds[i * 2] <= 10) sparse.push(i);
    if (road.colours[i * 4 + 3] > 150) {
      // the sector of the shader: which labelling camera this point is nearest to, by angle
      const turn = Math.atan2((road.positions[i * 3] - centre.x) / path.x, (road.positions[i * 3 + 2] - centre.y) / path.y) / (Math.PI * 2);
      cracks[Math.floor((turn - Math.floor(turn)) * SECTORS + 0.5) % SECTORS].push(i);
    }
  }
  const points = new THREE.BufferGeometry();
  points.setAttribute("position", new THREE.BufferAttribute(road.positions, 3));
  points.setAttribute("aColour", new THREE.BufferAttribute(road.colours, 4, true));
  points.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 2, true));

  const position: number[] = [];
  const centres: number[] = [];
  const info: number[] = [];
  const line = (kind: number, index: number, origin: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) => {
    position.push(a.x, a.y, a.z, b.x, b.y, b.z);
    centres.push(origin.x, origin.y, origin.z, origin.x, origin.y, origin.z);
    info.push(kind, index, kind, index);
  };
  const point = (i: number) => new THREE.Vector3(road.positions[i * 3], road.positions[i * 3 + 1], road.positions[i * 3 + 2]);
  const pick = <T,>(from: T[]) => from[Math.floor(next() * from.length)];

  // a camera: four edges from its centre to the corners of its image, and the image's outline
  const camera = (kind: number, index: number, eye: THREE.Vector3, target: THREE.Vector3, size: number) => {
    const forward = target.clone().sub(eye).normalize();
    const side = new THREE.Vector3().crossVectors(forward, Math.abs(forward.y) > 0.99 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(side, forward);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) =>
      eye.clone().addScaledVector(forward, size).addScaledVector(side, x * size * 0.62).addScaledVector(up, y * size * 0.35),
    );
    corners.forEach((corner, c) => {
      line(kind, index, eye, eye, corner);
      line(kind, index, eye, corner, corners[(c + 1) % 4]);
    });
  };

  const eye = new THREE.Vector3();
  const aim = new THREE.Vector3();
  for (let c = 0; c < CAMS; c++) {
    walk(c / CAMS, eye, aim);
    const at = eye.clone();
    camera(0, c, at, aim, 0.24);
    if (sparse.length) for (let n = 0; n < 3; n++) line(1, c, at, at, point(pick(sparse)));
    const sector = cracks[c / 2];
    if (c % 2 === 0 && sector?.length) for (let n = 0; n < 4; n++) line(4, c / 2, at, at, point(pick(sector)));
  }

  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  for (let n = 0; n < TRAIL; n++) {
    walk(n / TRAIL, from, aim);
    walk((n + 1) / TRAIL, to, aim);
    line(2, (n + 1) / TRAIL, from, from.clone(), to.clone());
  }

  // the views the phone never took: low from one side, low from one end, and straight down
  const middle = new THREE.Vector3(centre.x, 0, centre.y);
  camera(3, 0, new THREE.Vector3(centre.x + half.x * 1.75, 0.42, centre.y + 0.3), middle, 0.42);
  camera(3, 1, new THREE.Vector3(centre.x - 0.3, 0.42, centre.y - half.y * 1.6), middle, 0.42);
  camera(3, 2, new THREE.Vector3(centre.x, 2.1, centre.y), middle, 0.42);

  const lines = new THREE.BufferGeometry();
  lines.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  lines.setAttribute("aCentre", new THREE.Float32BufferAttribute(centres, 3));
  lines.setAttribute("aInfo", new THREE.Float32BufferAttribute(info, 2));
  return { points, lines, centre, half, path, walk };
}

/** The phone: a rounded outline with its lens, and the pyramid of what it sees (along +z, one unit deep). */
function phoneParts() {
  const w = 0.27;
  const h = 0.13;
  const r = 0.05;
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h);
  shape.absarc(w - r, -h + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(w, h - r);
  shape.absarc(w - r, h - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-w + r, h);
  shape.absarc(-w + r, h - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-w, -h + r);
  shape.absarc(-w + r, -h + r, r, Math.PI, Math.PI * 1.5, false);
  const body = new THREE.ShapeGeometry(shape, 6);
  const rim = shape.getPoints(6).map((p) => new THREE.Vector3(p.x, p.y, 0));
  const lens = new THREE.Path().absarc(-w + 0.08, h - 0.065, 0.034, 0, Math.PI * 2, false).getPoints(20).map((p) => new THREE.Vector3(p.x, p.y, 0));
  // two outlines a little apart, so the phone still reads as a slab when it is seen edge on; the lens faces the road
  const loop = (ring: THREE.Vector3[], z: number) =>
    ring.flatMap((p, i) => [p.clone().setZ(z), ring[(i + 1) % ring.length].clone().setZ(z)]);
  const outline = new THREE.BufferGeometry().setFromPoints([...loop(rim, -0.022), ...loop(rim, 0.022), ...loop(lens, 0.022)]);

  const apex = new THREE.Vector3();
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => new THREE.Vector3(x * 0.4, y * 0.225, 1));
  const view = new THREE.BufferGeometry().setFromPoints(corners.flatMap((corner, c) => [apex, corner, corner, corners[(c + 1) % 4]]));
  const beam = new THREE.BufferGeometry().setFromPoints(corners.flatMap((corner, c) => [apex, corner, corners[(c + 1) % 4]]));
  return { body, outline, view, beam };
}

// Where the stage is seen from at each step: the angle round the road, the angle from straight above, the distance
// that fits the scene's height, the distance that fits its width on a stage of aspect 1, and how far above the road
// the camera looks.
const VIEWS = [
  { theta: 0.55, phi: 0.96, tall: 6.0, wide: 7.0, lift: 0.2 },
  { theta: -0.4, phi: 0.8, tall: 6.0, wide: 7.0, lift: 0.1 },
  { theta: 0.2, phi: 0.62, tall: 5.2, wide: 5.8, lift: 0 },
  { theta: 0.95, phi: 1.08, tall: 5.6, wide: 7.2, lift: 0.25 },
  { theta: -0.55, phi: 0.84, tall: 6.0, wide: 7.0, lift: 0.1 },
  { theta: 0, phi: 0.9, tall: 5.4, wide: 6.0, lift: -0.1 },
];
const CAM_ALPHA = [0, 0.8, 0.3, 0.14, 0.42, 0];
const TRAIL_ALPHA = [0.6, 0.4, 0.14, 0.08, 0.14, 0];

interface SceneProps {
  road: RoadPoints;
  step: number;
  scrub: RefObject<number>;
  still: boolean;
  onHighlight: (on: boolean) => void; // the web step switches the highlight on and off
  warmed: boolean; // the scene's programs are compiled: a first frame can be drawn without waiting for them
  onWarm: () => void;
  onDrawn: () => void;
}

function Scene({ road, step, scrub, still, warmed, onHighlight, onWarm, onDrawn }: SceneProps) {
  const rig = useMemo(() => build(road), [road]);
  const parts = useMemo(() => phoneParts(), []);
  useEffect(
    () => () => {
      rig.points.dispose();
      rig.lines.dispose();
    },
    [rig],
  );
  useEffect(() => () => Object.values(parts).forEach((part) => part.dispose()), [parts]);

  const points = useRef<THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>>(null);
  const lines = useRef<THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>>(null);
  const phone = useRef<THREE.Group>(null);
  const view = useRef<THREE.Group>(null);

  const [pointShader] = useState(() => ({
    vertexShader: POINT_VERTEX,
    fragmentShader: POINT_FRAGMENT,
    transparent: true,
    // the road is one layer of points: drawn in file order, the crack points land on top
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSparse: { value: 0 },
      uDense: { value: 0 },
      uFix: { value: 0 },
      uLabel: { value: 0 },
      uCrack: { value: 0 },
      uDim: { value: 0 },
      uSpotOn: { value: 0 },
      uSpot: { value: new THREE.Vector3(0, 0, 1) },
      uSize: { value: 0.0125 },
      uScale: { value: 1 },
      uSectors: { value: SECTORS },
      uCentre: { value: rig.centre },
      uHalf: { value: rig.half },
      uPath: { value: rig.path },
    },
  }));
  const [lineShader] = useState(() => ({
    vertexShader: LINE_VERTEX,
    fragmentShader: LINE_FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uCams: { value: 0 },
      uCamAlpha: { value: 0 },
      uRay: { value: 0 },
      uTrail: { value: 0 },
      uWalk: { value: 0 },
      uNovel: { value: 0 },
      uNovelAlpha: { value: 0 },
      uLabel: { value: 0 },
      uLabelOn: { value: 0 },
    },
  }));

  const state = useRef({
    place: -1, // the scroll's place among the steps, eased; -1 until the first frame
    phone: 0,
    theta: VIEWS[step].theta,
    phi: VIEWS[step].phi,
    distance: 0,
    lift: VIEWS[step].lift,
    on: true,
    drawn: false,
    eye: new THREE.Vector3(),
    aim: new THREE.Vector3(),
  });

  // a still stage is drawn once for each step; and any stage once, off screen, when its programs are compiled
  const invalidate = useThree((three) => three.invalidate);
  useEffect(() => invalidate(), [step, still, warmed, invalidate]);

  // The stage's programs are compiled as soon as it exists, off the main thread where the browser can
  // (compileAsync), and MethodStage then draws one frame, which uploads the road's points: all before the stage
  // scrolls into view. Left to the first frame on screen, this work held the page for 50 to 130 ms as the method
  // came up under the wheel (a trace of Chrome scrolling the home page).
  const gl = useThree((three) => three.gl);
  const scene = useThree((three) => three.scene);
  const eye = useThree((three) => three.camera);
  const warm = useRef(onWarm);
  useEffect(() => {
    warm.current = onWarm;
  }, [onWarm]);
  useEffect(() => {
    let gone = false;
    gl.compileAsync(scene, eye)
      .catch(() => {})
      .then(() => {
        if (!gone) warm.current();
      });
    return () => {
      gone = true;
    };
  }, [gl, scene, eye]);

  useFrame(({ camera, size, viewport, clock }, delta) => {
    if (!points.current || !lines.current || !phone.current || !view.current) return;
    const s = state.current;
    const dt = still ? 1000 : Math.min(delta, 0.1); // a still stage arrives at once
    const time = still ? 0 : clock.elapsedTime;
    const damp = THREE.MathUtils.damp;

    // The scene follows the scroll closely, eased just enough that a mouse wheel's steps do not show. A still
    // stage is at the end of its step.
    const target = still ? step + 0.999 : Math.min(VIEWS.length - 0.001, Math.max(0, scrub.current));
    s.place = s.place < 0 ? target : damp(s.place, target, 9, dt);
    const at = Math.min(VIEWS.length - 1, Math.floor(s.place));
    const through = s.place - at;
    // a step's own animation takes the first nine tenths of its scroll, and is complete for every later step
    const part = (own: number) => (at > own ? 1 : at < own ? 0 : Math.min(1, through / 0.9));
    const walk = part(0);
    const cams = part(1);
    const dense = part(2);
    const fix = part(3);
    const label = part(4);
    const spin = at === 5 && !still ? through * 4 : 0; // on the web the model is turned round
    // and its highlight is switched off and on again, as the viewer's own switch does
    const on = at !== 5 || still || through < 0.3 || through > 0.65;
    if (on !== s.on) {
      s.on = on;
      onHighlight(on);
    }
    s.phone = damp(s.phone, at === 0 ? 1 : 0, 6, dt);

    const p = points.current.material.uniforms;
    p.uTime.value = time;
    p.uSparse.value = cams;
    p.uDense.value = dense;
    p.uFix.value = fix;
    p.uLabel.value = label * (SECTORS + 0.4);
    p.uCrack.value = damp(p.uCrack.value, at < 4 ? 0 : on ? 1 : 0, 6, dt);
    p.uDim.value = damp(p.uDim.value, at === 5 && on ? 1 : 0, 5, dt);
    p.uSpotOn.value = damp(p.uSpotOn.value, at === 0 ? 1 : 0, 5, dt);
    p.uScale.value = (size.height * viewport.dpr) / (2 * Math.tan((FOV * Math.PI) / 360));

    const l = lines.current.material.uniforms;
    l.uCams.value = cams * CAMS;
    l.uCamAlpha.value = damp(l.uCamAlpha.value, CAM_ALPHA[at], 4, dt);
    l.uRay.value = damp(l.uRay.value, at === 1 && !still ? 1 : 0, 6, dt);
    l.uTrail.value = damp(l.uTrail.value, TRAIL_ALPHA[at], 4, dt);
    l.uWalk.value = walk;
    l.uNovel.value = fix * 3;
    l.uNovelAlpha.value = damp(l.uNovelAlpha.value, at === 3 ? 0.95 : 0, 5, dt);
    l.uLabel.value = p.uLabel.value;
    l.uLabelOn.value = damp(l.uLabelOn.value, at === 4 && !still ? 1 : 0, 6, dt);

    // the phone on its walk, and the patch of road it is pointing at
    rig.walk(still ? 0.45 : walk, s.eye, s.aim);
    if (!still) s.eye.y += Math.sin(time * 7) * 0.012;
    phone.current.visible = s.phone > 0.01;
    phone.current.position.copy(s.eye);
    phone.current.lookAt(s.aim);
    phone.current.scale.setScalar(s.phone);
    const reach = s.eye.distanceTo(s.aim);
    view.current.scale.setScalar(reach);
    p.uSpot.value.set(s.aim.x, s.aim.z, reach * 0.36);

    // the camera glides to each step's view and drifts a little
    const to = VIEWS[at];
    s.theta = damp(s.theta, to.theta, 2.4, dt);
    s.phi = damp(s.phi, to.phi, 2.4, dt);
    s.lift = damp(s.lift, to.lift, 2.4, dt);
    const fit = Math.max(to.tall, to.wide / (size.width / size.height));
    s.distance = s.distance ? damp(s.distance, fit, 2.4, dt) : fit;
    const theta = s.theta + spin + (still ? 0 : Math.sin(time * 0.17) * 0.1);
    camera.position.set(
      rig.centre.x + s.distance * Math.sin(s.phi) * Math.sin(theta),
      s.lift + s.distance * Math.cos(s.phi),
      rig.centre.y + s.distance * Math.sin(s.phi) * Math.cos(theta),
    );
    camera.lookAt(rig.centre.x, s.lift, rig.centre.y);

    if (!s.drawn) {
      s.drawn = true;
      onDrawn();
    }
  });

  return (
    <>
      <points ref={points} geometry={rig.points} frustumCulled={false}>
        <shaderMaterial args={[pointShader]} />
      </points>
      <lineSegments ref={lines} geometry={rig.lines} frustumCulled={false} renderOrder={1}>
        <shaderMaterial args={[lineShader]} />
      </lineSegments>
      <group ref={phone} visible={false}>
        <group ref={view}>
          <mesh geometry={parts.beam} renderOrder={2}>
            <meshBasicMaterial color="#ffffff" transparent opacity={0.07} depthTest={false} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
          <lineSegments geometry={parts.view} renderOrder={3}>
            <lineBasicMaterial color="#ffffff" transparent opacity={0.55} depthTest={false} />
          </lineSegments>
        </group>
        <mesh geometry={parts.body} renderOrder={4}>
          <meshBasicMaterial color="#1c1c1e" depthTest={false} side={THREE.DoubleSide} />
        </mesh>
        <lineSegments geometry={parts.outline} renderOrder={5}>
          <lineBasicMaterial color="#ffffff" depthTest={false} />
        </lineSegments>
      </group>
    </>
  );
}

export default function MethodStage({
  step,
  scrub,
  still,
  code,
  highlightLabel,
  onError,
}: {
  step: number;
  scrub: RefObject<number>; // the step and how far through it the page has scrolled, e.g. 2.4
  still: boolean;
  code: string; // the step's short name, shown in a corner of the stage
  highlightLabel: string;
  onError: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);
  const [road, setRoad] = useState<RoadPoints | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [warm, setWarm] = useState(false);
  const [visible, setVisible] = useState(false);
  const [dpr, setDpr] = useState(() => Math.min(window.devicePixelRatio || 1, 1.75));
  // a new canvas, should the browser take the WebGL context back and keep it (KeepContext)
  const [generation, setGeneration] = useState(0);
  const remake = useCallback(() => setGeneration((g) => g + 1), []);

  // the latest onError is reached through a ref, so a new callback does not load the points again
  const fail = useRef(onError);
  useEffect(() => {
    fail.current = onError;
  }, [onError]);

  useEffect(() => {
    let gone = false;
    roadPoints()
      .then((points) => {
        if (!gone) setRoad(points);
      })
      .catch(() => {
        if (!gone) fail.current(); // without the points there is nothing to stage
      });
    return () => {
      gone = true;
    };
  }, []);

  // nothing is drawn while the stage is scrolled out of view
  useEffect(() => {
    if (!root.current) return;
    const seen = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    seen.observe(root.current);
    return () => seen.disconnect();
  }, []);

  return (
    <div ref={root} className={styles.stage} data-drawn={drawn}>
      {road && (
        <Canvas
          key={generation}
          dpr={dpr}
          // off screen nothing is drawn, but for one frame once the programs are compiled (Scene): the first
          // frame's work is then done before the stage is scrolled to
          frameloop={still ? "demand" : visible ? "always" : warm && !drawn ? "demand" : "never"}
          camera={{ fov: FOV, near: 0.1, far: 60, position: [0, 4, 5] }}
          gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
          style={{ pointerEvents: "none" }}
        >
          <KeepContext onLost={remake} />
          {!still && <PerformanceMonitor onDecline={() => setDpr(1)} />}
          <Scene
            road={road}
            step={step}
            scrub={scrub}
            still={still}
            onHighlight={(on) => {
              if (highlight.current) highlight.current.dataset.on = String(on);
            }}
            warmed={warm}
            onWarm={() => setWarm(true)}
            onDrawn={() => setDrawn(true)}
          />
        </Canvas>
      )}

      {/* the last step is shown as the viewer page: a browser bar, and the viewer's own highlight switch */}
      <div className={styles.browser} data-on={step === 5}>
        <div className={styles.browserBar}>
          <i />
          <i />
          <i />
        </div>
        <div className={`${styles.tool} lg-clear`}>
          {highlightLabel}
          <span ref={highlight} className={ui.switch} data-on="true" />
        </div>
      </div>

      <p className={`${styles.label} lg-clear mono`} data-on={step !== 5}>
        {String(step + 1).padStart(2, "0")} · {code}
      </p>
    </div>
  );
}
