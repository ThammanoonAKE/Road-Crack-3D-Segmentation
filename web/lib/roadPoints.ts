/**
 * Section 2 as points: about 180 000 of the reconstruction's own Gaussians, written by tools/hero_points.mjs.
 * The hero and the method stage both draw them, so the file is fetched and unpacked once.
 */
export interface RoadPoints {
  count: number;
  positions: Float32Array; // xyz; the road lies in the xz plane
  colours: Uint8Array; // rgb, and the crack share in alpha
  reach: number; // distance from the origin to the farthest point, on the road plane
  min: [number, number, number];
  size: [number, number, number];
}

let loading: Promise<RoadPoints> | null = null;

async function load(): Promise<RoadPoints> {
  const response = await fetch("/media/hero_points.bin");
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  const data = await response.arrayBuffer();
  const view = new DataView(data);
  if (view.getUint32(0, true) !== 0x31504352) throw new Error("hero_points.bin: not an RCP1 file"); // "RCP1"
  const count = view.getUint32(4, true);
  const min = [0, 1, 2].map((a) => view.getFloat32(8 + a * 4, true)) as [number, number, number];
  const size = [0, 1, 2].map((a) => view.getFloat32(20 + a * 4, true)) as [number, number, number];
  const packed = new Uint16Array(data, 32, count * 3);
  const positions = new Float32Array(count * 3);
  let reach = 0;
  for (let i = 0; i < count; i++) {
    for (let a = 0; a < 3; a++) positions[i * 3 + a] = min[a] + (packed[i * 3 + a] / 65535) * size[a];
    reach = Math.max(reach, Math.hypot(positions[i * 3], positions[i * 3 + 2]));
  }
  return { count, positions, colours: new Uint8Array(data, 32 + count * 6, count * 4), reach, min, size };
}

/** The points, fetched on the first call. A failed fetch is tried again on the next call. */
export function roadPoints(): Promise<RoadPoints> {
  loading ??= load().catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}
