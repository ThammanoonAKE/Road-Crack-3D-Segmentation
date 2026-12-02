/**
 * Points in the site's RCP1 layout, fetched once per file:
 *   - /media/hero_points.bin: section 2 as about 180 000 of the reconstruction's own Gaussians
 *     (tools/hero_points.mjs), which the hero and the method stage both draw;
 *   - the surface of the whole surveyed road, one point per square of 2, 3 or 10 cm on the ground, in the frame of
 *     lib/road-map.json, which the survey page's 3D map draws (ROAD_BASE/surface_<cell>cm.bin).
 *
 * RCP1, little-endian: "RCP1", uint32 count, float32 min[3], float32 size[3]; then uint16 x y z per point, as
 * fractions of size from min; then uint8 r g b a per point.
 */

/** A file's points as they are stored. The road's millions of points go to the GPU like this, with no copy. */
export interface PackedPoints {
  count: number;
  packed: Uint16Array; // xyz, each a fraction of `size` from `min` (0 to 65535)
  colours: Uint8Array; // rgb, and (in hero_points.bin) the crack share in alpha
  min: [number, number, number];
  size: [number, number, number];
}

/** A file's points unpacked to coordinates. */
export interface RoadPoints {
  count: number;
  positions: Float32Array; // xyz; the road lies in the xz plane
  colours: Uint8Array;
  reach: number; // distance from the origin to the farthest point, on the road plane
  min: [number, number, number];
  size: [number, number, number];
}

/** Where the road's point files are served from. Defaults to this app's /media/road; set NEXT_PUBLIC_ROAD_BASE_URL
 *  to serve them from object storage instead, as the reconstructions are (the 2 cm file is 65 MB). */
export const ROAD_BASE = (process.env.NEXT_PUBLIC_ROAD_BASE_URL || "/media/road").replace(/\/$/, "");

const HERO = "/media/hero_points.bin";

/** Fetch a file, telling how far the download is (0 to 1) where the server says how long it is. */
async function fetchAll(url: string, onProgress?: (share: number) => void): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  const length = Number(response.headers.get("content-length"));
  if (!onProgress || !response.body || !length) return response.arrayBuffer();
  const bytes = new Uint8Array(length);
  const reader = response.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > length) throw new Error(`${url}: longer than its content-length`);
    bytes.set(value, at);
    at += value.length;
    onProgress(at / length);
  }
  if (at !== length) throw new Error(`${url}: shorter than its content-length`);
  return bytes.buffer;
}

async function read(url: string, onProgress?: (share: number) => void): Promise<PackedPoints> {
  const data = await fetchAll(url, onProgress);
  const view = new DataView(data);
  if (data.byteLength < 32 || view.getUint32(0, true) !== 0x31504352) throw new Error(`${url}: not an RCP1 file`); // "RCP1"
  const count = view.getUint32(4, true);
  if (data.byteLength < 32 + count * 10) throw new Error(`${url}: cut short`);
  const min = [0, 1, 2].map((a) => view.getFloat32(8 + a * 4, true)) as [number, number, number];
  const size = [0, 1, 2].map((a) => view.getFloat32(20 + a * 4, true)) as [number, number, number];
  return { count, packed: new Uint16Array(data, 32, count * 3), colours: new Uint8Array(data, 32 + count * 6, count * 4), min, size };
}

const loading = new Map<string, Promise<PackedPoints>>();

/** One file's points as stored, fetched on the first call (whose `onProgress` is the one that hears of the
 *  download). A failed fetch is tried again on the next call. */
export function packedPoints(url: string, onProgress?: (share: number) => void): Promise<PackedPoints> {
  let found = loading.get(url);
  if (!found) {
    found = read(url, onProgress).catch((error) => {
      loading.delete(url);
      throw error;
    });
    loading.set(url, found);
  }
  return found;
}

let hero: Promise<RoadPoints> | null = null;

/** Section 2's points, unpacked, for the hero and the method stage. */
export function roadPoints(): Promise<RoadPoints> {
  hero ??= packedPoints(HERO)
    .then(({ count, packed, colours, min, size }) => {
      const positions = new Float32Array(count * 3);
      let reach = 0;
      for (let i = 0; i < count; i++) {
        for (let a = 0; a < 3; a++) positions[i * 3 + a] = min[a] + (packed[i * 3 + a] / 65535) * size[a];
        reach = Math.max(reach, Math.hypot(positions[i * 3], positions[i * 3 + 2]));
      }
      return { count, positions, colours, reach, min, size };
    })
    .catch((error) => {
      hero = null;
      throw error;
    });
  return hero;
}
