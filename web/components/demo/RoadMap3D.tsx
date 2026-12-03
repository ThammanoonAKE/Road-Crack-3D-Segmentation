"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
  type ReactNode,
} from "react";
import * as THREE from "three";
import { ROAD_BASE, packedPoints, type PackedPoints } from "@/lib/roadPoints";
import { getPlace, type Section } from "@/lib/sections";
import styles from "./RoadMap3D.module.css";
import { KeepContext } from "@/components/KeepContext";
import { SignButton } from "./Sign";
import signStyle from "./Sign.module.css";
import { GLASS_RAIL_RIGHT, useDock } from "@/components/threeui/useDock";
import "@/components/threeui/animated-top-dock.css";

/**
 * A survey's map in 3D: the surveyed road's surface as a point cloud that can be turned, with a sign standing at
 * each section's place (its number on a board, on a pole whose foot is the place).
 *   - The cloud and the places share one frame (lib/road-map.json: x east, y up, z south, metres): the road was
 *     reconstructed from the walk clips, and every section's clip was registered in it. The cloud is the road's
 *     surface only: what stood on or beside the road is not in it.
 *   - The 10 cm cloud (3.1 MB) is drawn first, and is enough for the opening view of the whole road. The fine
 *     cloud is fetched only when the visitor first turns or zooms the view, and replaces it when it has arrived:
 *     2 cm on a computer (6.5 million points, 65 MB), 3 cm on a touch screen (3.2 million, 32 MB). A chip tells
 *     how far that download is. The points go to the GPU as they are stored
 *     (16-bit fractions of the cloud's box), which halves their memory there.
 *   - A sign's board is a button that chooses its section, as on the flat map (SectionMap) that this stands in
 *     for. The boards are ordinary buttons laid over the canvas, and the poles an SVG over it; every frame the
 *     scene tells where each place is on screen. Boards that would overlap there are moved apart, side by side or
 *     one over the other; a pole then leans or grows, and its foot stays on the place.
 *   - With a mouse, dragging turns the view and the wheel zooms only with Ctrl held, so that the page still
 *     scrolls over the map. On a touch screen the map takes gestures only after *explore* is pressed, for the
 *     same reason. The buttons zoom and bring the opening view back on both.
 * Loaded only in the browser. It stays invisible until its first points are in, and tells its parent then.
 */

const FIRST = { url: `${ROAD_BASE}/surface_10cm.bin`, cell: 0.1 };
const COMPUTER = { url: `${ROAD_BASE}/surface_2cm.bin`, cell: 0.02 };
const TOUCH = { url: `${ROAD_BASE}/surface_3cm.bin`, cell: 0.03 };
// The opening view looks at the middle of the sections from the south, 38 degrees off straight down, from as
// near as still holds every section in the frame with CLEAR pixels to spare (more at the top, for the signs, and
// at the bottom, for the buttons).
const TILT = (38 * Math.PI) / 180;
const CLEAR = { side: 34, top: 80, bottom: 78 };
// a sign, in pixels: the pole's height, and the board's size (Sign.module.css) with a gap kept between boards
const RISE = 28;
const BOARD = { width: 32, height: 24, gap: 4 };
// a sign's brief (Sign.module.css): its width, about its height, and the room kept to the canvas's edge
const BRIEF = { width: 216, height: 126, margin: 8, gap: 10 };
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
  /** Where sign `index` stands on the canvas, in CSS pixels from its top left: its foot (the place) and the middle
   *  of its board's lower edge. `shown` is false when the place is behind the camera. `width` and `height` are the
   *  canvas's. */
  onPlace: (index: number, sign: Sign, width: number, height: number) => void;
}

interface Sign {
  footX: number;
  footY: number;
  boardX: number;
  boardY: number;
  shown: boolean;
}

/** Hands the buttons outside the canvas their way to the camera, and tells every frame which way north is on
 *  screen and where each sign stands. */
function Rig({ places, onReady, onTurn, onMoved, onPlace }: RigProps) {
  const controls = useThree((state) => state.controls) as Controls | null;
  const invalidate = useThree((state) => state.invalidate);
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);
  const seen = useMemo(() => new THREE.Vector3(), []);
  const screen = useRef<Sign[]>([]); // where the signs stand this frame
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
    if (screen.current.length !== places.length) {
      screen.current = places.map(() => ({ footX: 0, footY: 0, boardX: 0, boardY: 0, shown: false }));
    }
    const signs = screen.current;
    places.forEach((place, index) => {
      seen.set(place.x, place.y, place.z).project(camera);
      const sign = signs[index];
      sign.footX = sign.boardX = (seen.x * 0.5 + 0.5) * size.width;
      sign.footY = (0.5 - seen.y * 0.5) * size.height;
      sign.boardY = sign.footY - RISE;
      sign.shown = seen.z > -1 && seen.z < 1;
    });
    // Boards that would overlap are moved apart, a little at a time: side by side when they overlap less that way
    // (each moves half), else the upper one goes up. A board never goes below its own pole's height.
    const across = BOARD.width + BOARD.gap, up = BOARD.height + BOARD.gap;
    for (let round = 0; round < 16; round++) {
      for (let a = 0; a < signs.length; a++) {
        for (let b = a + 1; b < signs.length; b++) {
          const one = signs[a], other = signs[b];
          if (!one.shown || !other.shown) continue;
          const dx = other.boardX - one.boardX, dy = other.boardY - one.boardY;
          const sideways = across - Math.abs(dx), upwards = up - Math.abs(dy);
          if (sideways <= 0 || upwards <= 0) continue;
          if (sideways <= upwards) {
            const way = dx !== 0 ? Math.sign(dx) : other.footX >= one.footX ? 1 : -1;
            one.boardX -= (way * sideways) / 2;
            other.boardX += (way * sideways) / 2;
          } else if (dy <= 0) other.boardY -= upwards;
          else one.boardY -= upwards;
        }
      }
    }
    signs.forEach((sign, index) => onPlace(index, sign, size.width, size.height));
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
  /** A section's brief, opened on its sign while the mouse is on it. */
  brief?: (n: number) => ReactNode;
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

export default function RoadMap3D({
  sections,
  chosen,
  pointed,
  onChoose,
  onPoint,
  onReady,
  onError,
  label,
  nameOf,
  brief,
  words,
  className,
}: Props) {
  const [cloud, setCloud] = useState<{ points: PackedPoints; cell: number } | null>(null);
  const [arriving, setArriving] = useState<number | null>(null); // how far the full cloud's download is, 0 to 100
  const [exploring, setExploring] = useState(false);
  const coarse = useSyncExternalStore(watchPointer, () => window.matchMedia("(pointer: coarse)").matches, () => false);
  // the zoom tools' dock; made anew when the explore button comes or goes, as it is one of its items
  const toolDock = useRef<HTMLDivElement>(null);
  useDock(toolDock, GLASS_RAIL_RIGHT, coarse);
  const frame = useRef<HTMLDivElement>(null);
  const compass = useRef<HTMLSpanElement>(null);
  const boards = useRef<(HTMLLIElement | null)[]>([]);
  const poles = useRef<(SVGGElement | null)[]>([]);
  const api = useRef<Api | null>(null);
  // a new canvas, should the browser take the WebGL context back and keep it (KeepContext); the points are kept
  const [generation, setGeneration] = useState(0);
  const remake = useCallback(() => setGeneration((g) => g + 1), []);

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
  const place = useCallback((index: number, sign: Sign, width: number) => {
    const board = boards.current[index], pole = poles.current[index];
    const visibility = sign.shown ? "visible" : "hidden";
    if (board) {
      board.style.transform = `translate(${sign.boardX.toFixed(1)}px, ${sign.boardY.toFixed(1)}px)`;
      board.style.visibility = visibility;
      // the brief floats above the board (its height, a gap, the brief), or below it where there is no room above;
      // it moves in from the sides' edges
      const half = BRIEF.width / 2 + BRIEF.margin;
      const shift = Math.round(Math.min(Math.max(sign.boardX, half), Math.max(half, width - half)) - sign.boardX);
      const below = sign.boardY - BOARD.height - BRIEF.gap - BRIEF.height < BRIEF.margin ? "true" : "false";
      if (board.style.getPropertyValue("--shift") !== `${shift}px`) board.style.setProperty("--shift", `${shift}px`);
      if (board.dataset.below !== below) board.dataset.below = below;
    }
    if (pole) {
      const [line, foot] = pole.children;
      line.setAttribute("x1", sign.footX.toFixed(1));
      line.setAttribute("y1", sign.footY.toFixed(1));
      line.setAttribute("x2", sign.boardX.toFixed(1));
      line.setAttribute("y2", sign.boardY.toFixed(1));
      foot.setAttribute("cx", sign.footX.toFixed(1));
      foot.setAttribute("cy", sign.footY.toFixed(1));
      pole.style.visibility = visibility;
    }
  }, []);

  const spots = sections.flatMap((s) => {
    const place = getPlace(s.n);
    return place ? [{ n: s.n, ...place }] : [];
  });
  const taking = !coarse || exploring; // whether the map takes drags and gestures

  return (
    <div
      ref={frame}
      className={`${styles.frame} atd-scale ${className ?? ""}`}
      data-dock-frame
      data-ready={!!cloud}
      data-taking={taking}
      aria-label={label}
      role="group"
    >
      <Canvas
        key={generation}
        className={styles.canvas}
        frameloop="demand"
        dpr={[1, 2]}
        gl={{ antialias: false, powerPreference: "high-performance" }}
        camera={{ position: [0, 160, 125], fov: 32, near: 0.5, far: 2400 }}
      >
        <KeepContext onLost={remake} />
        {cloud && <Cloud points={cloud.points} cell={cloud.cell} />}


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

      {/* the signs: each is moved to its section's place on screen every frame, and hidden until the first; the
          chosen one's pole is drawn last, over the others */}
      <svg className={styles.poles} aria-hidden>
        {[...spots]
          .sort((a, b) => Number(a.n === chosen) - Number(b.n === chosen))
          .map((s) => (
            <g
              key={s.n}
              ref={(el) => {
                poles.current[spots.indexOf(s)] = el;
              }}
              data-chosen={s.n === chosen}
              data-pointed={s.n === pointed}
              style={{ visibility: "hidden" }}
            >
              <line className={signStyle.pole} />
              <circle className={signStyle.foot} r={s.n === chosen ? 4 : 3} />
            </g>
          ))}
      </svg>
      <ol className={styles.boards}>
        {spots.map((s, index) => (
          <li
            key={s.n}
            ref={(el) => {
              boards.current[index] = el;
            }}
            data-chosen={s.n === chosen}
            style={{ visibility: "hidden" }}
          >
            <SignButton
              className={styles.pin}
              n={s.n}
              name={nameOf(s.n)}
              chosen={s.n === chosen}
              pointed={s.n === pointed}
              brief={brief?.(s.n)}
              onChoose={() => onChoose(s.n)}
              onPoint={(on) => onPoint(on ? s.n : null)}
            />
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

      {/* zoom in, zoom out and the opening view, down a glass rail at the map's right edge (components/threeui) */}
      <div className={`${styles.tools} atd-glass__rail`}>
        <div ref={toolDock} className="atd-glass__dock" data-dock-state="idle" data-dock-max="0.00">
          {coarse && (
            <button
              type="button"
              className={`${styles.explore} atd-glass__item`}
              data-dock-item
              aria-pressed={exploring}
              onClick={() => {
                setExploring(!exploring);
                setWanted(true);
              }}
            >
              {exploring ? words.done : words.explore}
            </button>
          )}
          <button type="button" className="atd-glass__item" data-dock-item onClick={() => api.current?.zoom(0.7)} aria-label={words.zoomIn} title={words.zoomIn}>
            <span className="atd-glass__icon" aria-hidden>
              <svg viewBox="0 0 16 16">
                <path d="M8 3v10M3 8h10" />
              </svg>
            </span>
          </button>
          <button type="button" className="atd-glass__item" data-dock-item onClick={() => api.current?.zoom(1 / 0.7)} aria-label={words.zoomOut} title={words.zoomOut}>
            <span className="atd-glass__icon" aria-hidden>
              <svg viewBox="0 0 16 16">
                <path d="M3 8h10" />
              </svg>
            </span>
          </button>
          <button type="button" className="atd-glass__item" data-dock-item onClick={() => api.current?.reset()} aria-label={words.reset} title={words.reset}>
            <span className="atd-glass__icon" aria-hidden>
              <svg viewBox="0 0 16 16">
                <path d="M2.75 8a5.25 5.25 0 1 0 1.6-3.78" />
                <path d="M2.5 2.5v3.25h3.25" />
              </svg>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
