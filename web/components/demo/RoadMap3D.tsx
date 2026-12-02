"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import * as THREE from "three";
import { ROAD_BASE, packedPoints, type PackedPoints } from "@/lib/roadPoints";
import { getPlace, pad2, type Section } from "@/lib/sections";
import styles from "./RoadMap3D.module.css";

/**
 * A survey's map in 3D: the surveyed road's surface as a point cloud that can be turned, with each section's
 * number standing at its place and a ring on the road as large as the section.
 *   - The cloud and the places share one frame (lib/road-map.json: x east, y up, z south, metres): the road was
 *     reconstructed from the walk clips, and every section's clip was registered in it. The cloud is the road's
 *     surface only: what stood on or beside the road is not in it.
 *   - The 10 cm cloud (3.1 MB) is drawn first, and is enough for the opening view of the whole road. The fine
 *     cloud is fetched only when the visitor first turns or zooms the view, and replaces it when it has arrived:
 *     2 cm on a computer (6.5 million points, 65 MB), 3 cm on a touch screen (3.2 million, 32 MB). A chip tells
 *     how far that download is. The points go to the GPU as they are stored
 *     (16-bit fractions of the cloud's box), which halves their memory there.
 *   - A number is a button that chooses its section, as on the flat map (SectionMap) that this stands in for.
 *     The numbers are ordinary buttons laid over the canvas; every frame the scene tells where each one's place
 *     is on screen, and numbers that would overlap there are moved apart (APART pixels).
 *   - With a mouse, dragging turns the view and the wheel zooms only with Ctrl held, so that the page still
 *     scrolls over the map. On a touch screen the map takes gestures only after *explore* is pressed, for the
 *     same reason. The buttons zoom and bring the opening view back on both.
 * Loaded only in the browser. It stays invisible until its first points are in, and tells its parent then.
 */

const FIRST = { url: `${ROAD_BASE}/surface_10cm.bin`, cell: 0.1 };
const COMPUTER = { url: `${ROAD_BASE}/surface_2cm.bin`, cell: 0.02 };
const TOUCH = { url: `${ROAD_BASE}/surface_3cm.bin`, cell: 0.03 };
// The opening view looks at the middle of the sections from the south, 38 degrees off straight down, from as
// near as still holds every section in the frame with CLEAR pixels to spare (more at the bottom, for the buttons).
const TILT = (38 * Math.PI) / 180;
const CLEAR = { side: 34, top: 34, bottom: 78 };
const APART = 30; // pixels: numbers closer than this on screen are moved apart
const NEAR = 8; // metres: the closest and the farthest the camera goes from what it looks at
const FAR = 700;

const VERTEX = /* glsl */ `
uniform float uSize;  // a point's width on the road, in metres
uniform float uScale; // pixels per metre at a distance of one metre
uniform vec3 uMin;    // the cloud's box: position is a fraction of uBox from uMin
uniform vec3 uBox;
attribute vec4 aColour;
varying vec3 vColour;
void main() {
  vec4 seen = modelViewMatrix * vec4(uMin + position * uBox, 1.0);
  gl_Position = projectionMatrix * seen;
  // no smaller than a pixel and a half, or the road thins to dust from far off
  gl_PointSize = max(1.5, uSize * uScale / -seen.z);
  vColour = aColour.rgb;
}`;
const FRAGMENT = /* glsl */ `
varying vec3 vColour;
void main() {
  gl_FragColor = vec4(vColour, 1.0);
}`;

type Controls = ComponentRef<typeof OrbitControls>;
interface Api {
  zoom: (factor: number) => void;
  reset: () => void;
}

const watchPointer = (changed: () => void) => {
  const query = window.matchMedia("(pointer: coarse)");
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

/** The road's points. */
function Cloud({ points, cell }: { points: PackedPoints; cell: number }) {
  const cloud = useRef<THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>>(null);
  const geometry = useMemo(() => {
    const made = new THREE.BufferGeometry();
    made.setAttribute("position", new THREE.BufferAttribute(points.packed, 3, true)); // 0 to 1 in the shader
    made.setAttribute("aColour", new THREE.BufferAttribute(points.colours, 4, true));
    return made;
  }, [points]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const uniforms = useMemo(
    () => ({
      uSize: { value: cell * 1.5 },
      uScale: { value: 1 },
      uMin: { value: new THREE.Vector3(...points.min) },
      uBox: { value: new THREE.Vector3(...points.size) },
    }),
    [cell, points],
  );

  useFrame(({ gl, camera }) => {
    if (!cloud.current) return;
    const fov = (camera as THREE.PerspectiveCamera).fov;
    cloud.current.material.uniforms.uScale.value = gl.domElement.height / (2 * Math.tan((fov * Math.PI) / 360));
  });

  return (
    <points ref={cloud} geometry={geometry} frustumCulled={false}>
      <shaderMaterial args={[{ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT }]} />
    </points>
  );
}

interface RigProps {
  /** Where the numbers stand, in the map's frame. */
  places: readonly { x: number; y: number; z: number }[];
  onReady: (api: Api) => void;
  onTurn: (angle: number) => void;
  /** Called when the visitor first moves the view: turning, zooming, or a zoom button. */
  onMoved: () => void;
  /** Where place `index` is on the canvas, in CSS pixels from its top left; `shown` is false behind the camera. */
  onPlace: (index: number, x: number, y: number, shown: boolean) => void;
}

/** Hands the buttons outside the canvas their way to the camera, and tells every frame which way north is on
 *  screen and where each number's place is. */
function Rig({ places, onReady, onTurn, onMoved, onPlace }: RigProps) {
  const controls = useThree((state) => state.controls) as Controls | null;
  const invalidate = useThree((state) => state.invalidate);
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);
  const seen = useMemo(() => new THREE.Vector3(), []);
  const screen = useRef<{ x: number; y: number; shown: boolean }[]>([]); // where the numbers go this frame
  const moved = useRef(false); // the visitor has turned or zoomed the view since it was last fitted

  // Put the camera on the opening view for a frame of this size.
  const fit = useCallback(() => {
    if (!controls || !places.length || !width || !height) return;
    const camera = controls.object as THREE.PerspectiveCamera;
    const xs = places.map((p) => p.x), ys = places.map((p) => p.y), zs = places.map((p) => p.z);
    const middle = new THREE.Vector3(
      (Math.min(...xs) + Math.max(...xs)) / 2,
      (Math.min(...ys) + Math.max(...ys)) / 2,
      (Math.min(...zs) + Math.max(...zs)) / 2,
    );
    const from = new THREE.Vector3(0, Math.cos(TILT), Math.sin(TILT));
    const sideMost = 1 - (2 * CLEAR.side) / width, top = 1 - (2 * CLEAR.top) / height, bottom = (2 * CLEAR.bottom) / height - 1;
    // (the canvas keeps the camera's own shape in step with the frame's; width and height are read for the margins)
    const holds = (distance: number) => {
      camera.position.copy(middle).addScaledVector(from, distance);
      camera.lookAt(middle);
      camera.updateMatrixWorld();
      return places.every((p) => {
        const at = new THREE.Vector3(p.x, p.y, p.z).project(camera);
        return Math.abs(at.x) <= sideMost && at.y <= top && at.y >= bottom;
      });
    };
    let near = NEAR, far = FAR;
    for (let step = 0; step < 24; step++) {
      const half = (near + far) / 2;
      if (holds(half)) far = half;
      else near = half;
    }
    holds(far);
    controls.target.copy(middle);
    controls.update();
    moved.current = false;
    invalidate();
  }, [controls, places, width, height, invalidate]);

  // fitted when the map opens and when its frame changes shape, until the visitor moves the view themselves
  useEffect(() => {
    if (!moved.current) fit();
  }, [fit]);
  useEffect(() => {
    if (!controls) return;
    const touched = () => {
      moved.current = true;
      onMoved();
    };
    controls.addEventListener("start", touched);
    return () => controls.removeEventListener("start", touched);
  }, [controls, onMoved]);

  useEffect(() => {
    if (!controls) return;
    onReady({
      zoom(factor) {
        const camera = controls.object;
        const away = camera.position.clone().sub(controls.target);
        away.setLength(Math.min(FAR, Math.max(NEAR, away.length() * factor)));
        camera.position.copy(controls.target).add(away);
        controls.update();
        moved.current = true;
        onMoved();
        invalidate();
      },
      reset: fit,
    });
  }, [controls, invalidate, onReady, onMoved, fit]);

  useFrame(({ camera, size }) => {
    onTurn(controls ? controls.getAzimuthalAngle() : 0);
    if (screen.current.length !== places.length) screen.current = places.map(() => ({ x: 0, y: 0, shown: false }));
    const spots = screen.current;
    places.forEach((place, index) => {
      seen.set(place.x, place.y, place.z).project(camera);
      const spot = spots[index];
      spot.x = (seen.x * 0.5 + 0.5) * size.width;
      spot.y = (0.5 - seen.y * 0.5) * size.height;
      spot.shown = seen.z > -1 && seen.z < 1;
    });
    // numbers that would overlap are pushed apart, a little at a time, along the line between them; two on one
    // spot part sideways
    for (let round = 0; round < 12; round++) {
      for (let a = 0; a < spots.length; a++) {
        for (let b = a + 1; b < spots.length; b++) {
          let dx = spots[b].x - spots[a].x, dy = spots[b].y - spots[a].y;
          let gap = Math.hypot(dx, dy);
          if (gap >= APART) continue;
          if (gap < 0.5) {
            dx = 1;
            dy = 0;
            gap = 1;
          }
          const push = (APART - gap) / 2;
          spots[a].x -= (dx / gap) * push;
          spots[a].y -= (dy / gap) * push;
          spots[b].x += (dx / gap) * push;
          spots[b].y += (dy / gap) * push;
        }
      }
    }
    spots.forEach((spot, index) => onPlace(index, spot.x, spot.y, spot.shown));
  });
  return null;
}

interface Props {
  sections: readonly Section[];
  chosen: number;
  pointed: number | null;
  onChoose: (n: number) => void;
  onPoint: (n: number | null) => void;
  /** Called once the first points are drawn. */
  onReady: () => void;
  onError: () => void;
  label: string;
  nameOf: (n: number) => string;
  words: {
    hint: string;
    explore: string;
    done: string;
    zoomIn: string;
    zoomOut: string;
    reset: string;
    loading: (percent: number) => string;
  };
  className?: string;
}

export default function RoadMap3D({ sections, chosen, pointed, onChoose, onPoint, onReady, onError, label, nameOf, words, className }: Props) {
  const [cloud, setCloud] = useState<{ points: PackedPoints; cell: number } | null>(null);
  const [arriving, setArriving] = useState<number | null>(null); // how far the full cloud's download is, 0 to 100
  const [exploring, setExploring] = useState(false);
  const coarse = useSyncExternalStore(watchPointer, () => window.matchMedia("(pointer: coarse)").matches, () => false);
  const frame = useRef<HTMLDivElement>(null);
  const compass = useRef<HTMLSpanElement>(null);
  const numbers = useRef<(HTMLLIElement | null)[]>([]);
  const api = useRef<Api | null>(null);

  // the 10 cm cloud first, for the opening view of the whole road
  useEffect(() => {
    let live = true;
    packedPoints(FIRST.url).then(
      (points) => {
        if (!live) return;
        setCloud({ points, cell: FIRST.cell });
        onReady();
      },
      () => live && onError(),
    );
    return () => {
      live = false;
    };
  }, [onReady, onError]);

  // the fine cloud this device is meant to show, once the visitor moves the view to look closer
  const [wanted, setWanted] = useState(false);
  const onMoved = useCallback(() => setWanted(true), []);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const full = window.matchMedia("(pointer: coarse)").matches ? TOUCH : COMPUTER;
    let told = -1;
    packedPoints(full.url, (share) => {
      const percent = Math.floor(share * 100);
      if (live && percent !== told) setArriving((told = percent));
    }).then(
      (fine) => {
        if (!live) return;
        setCloud({ points: fine, cell: full.cell });
        setArriving(null);
      },
      () => live && setArriving(null), // the 10 cm cloud stays
    );
    return () => {
      live = false;
    };
  }, [wanted]);

  // Over the map the wheel scrolls the page; with Ctrl held it reaches the controls and zooms.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const gate = (e: WheelEvent) => {
      if (!e.ctrlKey) e.stopPropagation();
    };
    el.addEventListener("wheel", gate, { capture: true });
    return () => el.removeEventListener("wheel", gate, { capture: true });
  }, []);

  const ready = useCallback((made: Api) => {
    api.current = made;
  }, []);
  const turn = useCallback((angle: number) => {
    if (compass.current) compass.current.style.rotate = `${angle}rad`; // the arrow keeps pointing north
  }, []);
  const place = useCallback((index: number, x: number, y: number, shown: boolean) => {
    const el = numbers.current[index];
    if (!el) return;
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    el.style.visibility = shown ? "visible" : "hidden";
  }, []);

  const spots = sections.flatMap((s) => {
    const place = getPlace(s.n);
    return place ? [{ n: s.n, ...place }] : [];
  });
  const taking = !coarse || exploring; // whether the map takes drags and gestures

  return (
    <div
      ref={frame}
      className={`${styles.frame} ${className ?? ""}`}
      data-ready={!!cloud}
      data-taking={taking}
      aria-label={label}
      role="group"
    >
      <Canvas
        className={styles.canvas}
        frameloop="demand"
        dpr={[1, 2]}
        gl={{ antialias: false, powerPreference: "high-performance" }}
        camera={{ position: [0, 160, 125], fov: 32, near: 0.5, far: 2400 }}
      >
        {cloud && <Cloud points={cloud.points} cell={cloud.cell} />}

        {spots.map((s) => {
          const thick = Math.max(0.14, s.radius * 0.06);
          return (
            <group key={s.n} position={[s.x, s.y, s.z]}>
              {/* a ring on the road, as large as the section */}
              <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]} renderOrder={2}>
                <ringGeometry args={[Math.max(0.05, s.radius - thick), s.radius, 72]} />
                <meshBasicMaterial
                  color="#ffffff"
                  transparent
                  opacity={s.n === chosen ? 1 : s.n === pointed ? 0.8 : 0.5}
                  depthTest={false}
                  side={THREE.DoubleSide}
                />
              </mesh>
            </group>
          );
        })}

        <OrbitControls
          makeDefault
          enabled={taking}
          enableDamping={false}
          minDistance={NEAR}
          maxDistance={FAR}
          maxPolarAngle={Math.PI * 0.46}
        />
        <Rig places={spots} onReady={ready} onTurn={turn} onMoved={onMoved} onPlace={place} />
      </Canvas>

      {/* the numbers: each is moved to its section's place on screen every frame, and hidden until the first */}
      <ol className={styles.numbers}>
        {spots.map((s, index) => (
          <li
            key={s.n}
            ref={(el) => {
              numbers.current[index] = el;
            }}
            data-chosen={s.n === chosen}
            style={{ visibility: "hidden" }}
          >
            <button
              type="button"
              className={styles.pin}
              aria-label={nameOf(s.n)}
              aria-pressed={s.n === chosen}
              data-pointed={s.n === pointed}
              onClick={() => onChoose(s.n)}
              onPointerEnter={(e) => e.pointerType === "mouse" && onPoint(s.n)}
              onPointerLeave={() => onPoint(null)}
            >
              <span className={`${styles.dot} lg-clear mono`}>{pad2(s.n)}</span>
            </button>
          </li>
        ))}
      </ol>

      <span className={`${styles.north} mono`} aria-hidden>
        <span ref={compass} className={styles.needle} />N
      </span>

      {!coarse && <p className={`${styles.hint} lg-clear`}>{words.hint}</p>}
      {arriving !== null && (
        <p className={`${styles.arriving} lg-clear mono`} role="status">
          {words.loading(arriving)}
        </p>
      )}

      <div className={`${styles.tools} lg-clear`}>
        {coarse && (
          <button
            type="button"
            className={styles.explore}
            aria-pressed={exploring}
            onClick={() => {
              setExploring(!exploring);
              setWanted(true);
            }}
          >
            {exploring ? words.done : words.explore}
          </button>
        )}
        <button type="button" onClick={() => api.current?.zoom(0.7)} aria-label={words.zoomIn} title={words.zoomIn}>
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>
        <button type="button" onClick={() => api.current?.zoom(1 / 0.7)} aria-label={words.zoomOut} title={words.zoomOut}>
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M3 8h10" />
          </svg>
        </button>
        <button type="button" onClick={() => api.current?.reset()} aria-label={words.reset} title={words.reset}>
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M2.75 8a5.25 5.25 0 1 0 1.6-3.78" />
            <path d="M2.5 2.5v3.25h3.25" />
          </svg>
        </button>
      </div>
    </div>
  );
}
