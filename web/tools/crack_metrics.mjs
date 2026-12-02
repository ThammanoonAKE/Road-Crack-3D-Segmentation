// Measure each road section's cracks on the road plane: surveyed area, crack area, crack length, mean width.
//
//   node --max-old-space-size=8000 tools/crack_metrics.mjs [--cell 0.002] [--maps DIR] [--lines] [--no-write] [SECTION ...]
//
// Run it from web/. It reads public/splats/hole_<n>.ksplat and hole_<n>.cracks.bin (every section by default) and
// writes lib/crack-metrics.json, which the site shows. With --lines it also writes each section's crack lines
// in public/cracks/, for the viewer's per-line colours (switched off in the viewer for now: see step 8). With all eight sections it replaces the file; with fewer it
// updates those entries. --maps writes a picture of each section seen from straight above, with the cracks and
// their centre lines drawn in; --no-write leaves the JSON alone (for trying another --cell).
//
// The web frame (gaussian_splatting/export_web_splat.py) has the road as the plane y = 0, so the splat is
// measured looking straight down, on a grid of --cell metres:
//   1. Every Gaussian adds opacity x its footprint (its covariance projected onto the road plane, out to 3 sigma)
//      to the cells it covers. A cell is road surface where that sum reaches COVERED, and crack where the
//      Gaussians labelled as crack hold more than half of it.
//   2. Crack regions smaller than MIN_REGION are dropped as speckle, and holes that small are filled. What is
//      left is the crack area: the area of the labelled band, which is wider than the crack's opening.
//   3. For the centre lines, gaps up to CLOSE wide and unlabelled islands under ISLAND are closed, the band is
//      thinned to one-cell lines (Zhang-Suen), and branches shorter than SPUR that end freely are pruned.
//   4. Length: each branch is stepped along in strides of STEP and the strides' straight lengths are summed, so
//      the result is the length at that scale, whatever the grid's cell.
//   5. Mean width = crack area / crack length.
//      The site does not show that length (every branch of a network of cracks added up, which reads as far
//      more than the section is long). It shows the cracks' span: the straight distance between the two points
//      of the labelled cracks that are farthest apart (span_m), with their extent across that line (across_m).
//   6. Opening width. The labelled band is wider than the crack's opening, which shows as a dark core along it.
//      The road's brightness is drawn again on a grid FINE times finer. Every STEP along a centre line, a
//      profile PROFILE long each way is taken across it. The uncracked road beside the band gives the profile's
//      background level, the darkest point inside the band its floor, and the opening is the width of the dip
//      at half its depth, less the blur the grid itself adds, and no wider than the band is there. The road
//      the core is compared with is the road within FLANK of the band, since a crack often runs in a strip of
//      darker, stained concrete. Where the floor is less than MIN_CONTRAST darker
//      than the background there is no core to measure: the crack is finer than the reconstruction shows, and
//      counts as 0. Where the band is wider than SPALL_MM it is a patch broken up, not one crack with a core:
//      the width is the band's, and such a patch is of the high level, as the Department's manual has spalling
//      over 50 mm wide.
//      opening_mm is the median over all profiles, and `levels` the share of them (so, of the
//      crack length) in each of the Department of Highways' levels for cracks in concrete pavement: up to 3 mm
//      low, 3 to 6 mm medium, over 6 mm high (lib/severity.ts). --maps also writes hole_<n>_opening.png: the
//      fine grid in grey, with each measured opening drawn across its crack in that level's colour.
//   7. Depth. The same profile is read on the road's height (the Gaussians' heights over the road plane, each
//      weighing as it does in the picture): the depth is how far the lowest point inside the opening lies under
//      the road beside the crack. It is the depth the reconstruction shows, which is what the phone could see
//      down the crack: a floor of dirt, or the dark where its view ended, not the crack's full depth.
//   8. Lines. A centre-line branch (from one meeting of cracks to the next) is one line. Each line gets the
//      median opening and depth of its own profiles, its length and its level. A line with fewer than
//      OWN_PROFILES of them is too short to be judged alone (one profile would decide it), and so is one whose
//      profiles found no core: it is judged with the lines it joins whose band is about as wide as its own, as
//      far as it takes to gather enough. Then and every crack Gaussian is given to the line nearest to it along the
//      labelled band. public/cracks/hole_<n>.json lists the lines, with their path on the road plane, and
//      hole_<n>.bin holds, for each index in hole_<n>.cracks.bin, the line it belongs to (uint16; 65535 for
//      none). The viewer can colour the cracks by level from these, and tell a line's figures when it is
//      chosen. That is switched off (lib/splat-controller.ts): one line's opening is not resolved surely enough
//      at 3 and 6 mm, so the files are written only with --lines.
//
// Units: export_web_splat.py scales each section so that the phone was 1.5 units above the road, so a unit is a
// metre only as far as the phone was really held 1.5 m high. Lengths and widths scale with that height, areas with
// its square; the crack share of the surface does not depend on it. METRES_PER_UNIT corrects a section whose true
// scale is known from a measurement on site.
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import * as THREE from 'three';
import * as GaussianSplats3D from '@mkkellogg/gaussian-splats-3d';

const METRES_PER_UNIT = {}; // e.g. { 3: 1.08 } when a known length in section 3 measures 8% short in the splat
const COVERED = 0.5; // summed opacity at which a cell counts as drawn road surface
const MIN_REGION = 1e-4; // m2: crack regions (and holes in them) below 1 cm2 are speckle
const CLOSE = 0.003; // m: gaps this wide in a crack band are bridged before thinning
const ISLAND = 1e-3; // m2: unlabelled islands below 10 cm2 inside a crack do not split its centre line
const SPUR = 0.025; // m: free-ended centre-line branches shorter than this are thinning artefacts
const STEP = 0.01; // m: the stride the centre lines are measured with
const MAX_REACH = 0.25; // m: a Gaussian's footprint is cut off this far from its centre
const FINE = 2; // the opening is measured on a grid this many times finer than --cell
const PROFILE = 0.04; // m: how far each way a profile across a crack reaches
const TANGENT = 0.008; // m: a crack's direction at a point is taken over this far each way along its centre line
const MIN_CONTRAST = 0.15; // a core less than this much darker than the road beside it is not measured
const LEVEL_MM = [3, 6]; // Department of Highways: up to 3 mm is low, up to 6 mm medium, over that high
// A line with fewer profiles than this (a stretch under about 12 cm) is judged together with the lines it joins:
// the Department's levels are for a crack, not for a few centimetres of one, and profiles taken where cracks
// meet are the least sure. It is judged only with lines whose labelled band is about as wide as its own (within
// a factor of two).
const OWN_PROFILES = 10;
const FLANK = 0.01; // m: the road a crack's core is compared with is the road this near to its labelled band
const SPALL_MM = 50; // Department of Highways: spalling wider than this along a crack makes it high

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args.splice(i, 2)[1];
};
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args.splice(i, 1).length > 0;
};
const cellM = Number(option('--cell', '0.002'));
const mapsDir = option('--maps', '');
const noWrite = flag('--no-write');
const writeLines = flag('--lines');
const sections = args.length ? args.map(Number) : [1, 2, 3, 4, 5, 6, 7, 8];
const out = path.join('lib', 'crack-metrics.json');

function measure(n) {
  const metres = METRES_PER_UNIT[n] || 1;
  const cell = cellM / metres; // the grid step in web units
  const file = fs.readFileSync(path.join('public', 'splats', `hole_${n}.ksplat`));
  const buffer = new GaussianSplats3D.SplatBuffer(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
  const count = buffer.getSplatCount();
  const bin = fs.readFileSync(path.join('public', 'splats', `hole_${n}.cracks.bin`));
  const indices = new Uint32Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
  if (!indices.length || indices[indices.length - 1] >= count) throw new Error(`hole_${n}.cracks.bin does not fit hole_${n}.ksplat`);
  const isCrack = new Uint8Array(count);
  for (const i of indices) isCrack[i] = 1;

  // Pass 1: centres, footprints (inverse 2x2 covariance on the road plane) and the grid's extent.
  const cx = new Float32Array(count), cz = new Float32Array(count), alpha = new Float32Array(count);
  const ia = new Float32Array(count), ib = new Float32Array(count), ic = new Float32Array(count);
  const rx = new Float32Array(count), rz = new Float32Array(count); // 3-sigma reach along x and z
  const sxx = new Float32Array(count), szz = new Float32Array(count), sxz = new Float32Array(count); // before the blur
  const grey = new Float32Array(count); // brightness, 0 to 255
  const cy = new Float32Array(count); // height over the road plane
  const rgb = mapsDir ? new Uint8Array(count * 3) : null;
  const centre = new THREE.Vector3(), scale = new THREE.Vector3(), quat = new THREE.Quaternion();
  const colour = new THREE.Vector4(), m = new THREE.Matrix4();
  const blur = (0.5 * cell) ** 2; // a Gaussian smaller than a cell still covers about one
  const reach = MAX_REACH / metres;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < count; i++) {
    buffer.getSplatCenter(i, centre);
    buffer.getSplatScaleAndRotation(i, scale, quat);
    buffer.getSplatColor(i, colour);
    m.makeRotationFromQuaternion(quat.normalize());
    const e = m.elements; // column-major: e[0], e[1], e[2] is the first axis
    const s0 = scale.x * scale.x, s1 = scale.y * scale.y, s2 = scale.z * scale.z;
    const xx = e[0] * e[0] * s0 + e[4] * e[4] * s1 + e[8] * e[8] * s2 + blur;
    const zz = e[2] * e[2] * s0 + e[6] * e[6] * s1 + e[10] * e[10] * s2 + blur;
    const xz = e[0] * e[2] * s0 + e[4] * e[6] * s1 + e[8] * e[10] * s2;
    const det = xx * zz - xz * xz;
    cx[i] = centre.x; cz[i] = centre.z; alpha[i] = colour.w / 255;
    sxx[i] = xx - blur; szz[i] = zz - blur; sxz[i] = xz;
    grey[i] = 0.299 * colour.x + 0.587 * colour.y + 0.114 * colour.z;
    cy[i] = centre.y;
    ia[i] = zz / det; ib[i] = -xz / det; ic[i] = xx / det;
    rx[i] = Math.min(3 * Math.sqrt(xx), reach); rz[i] = Math.min(3 * Math.sqrt(zz), reach);
    if (rgb) rgb.set([colour.x, colour.y, colour.z], i * 3);
    x0 = Math.min(x0, centre.x - rx[i]); x1 = Math.max(x1, centre.x + rx[i]);
    z0 = Math.min(z0, centre.z - rz[i]); z1 = Math.max(z1, centre.z + rz[i]);
  }
  const BORDER = 4; // empty cells round the grid, so neighbourhoods never leave it
  x0 -= BORDER * cell; z0 -= BORDER * cell;
  const W = Math.ceil((x1 - x0) / cell) + BORDER, H = Math.ceil((z1 - z0) / cell) + BORDER, N = W * H;

  // Pass 2: sum the footprints.
  const total = new Float32Array(N), crackSum = new Float32Array(N);
  const colourSum = rgb ? [new Float32Array(N), new Float32Array(N), new Float32Array(N)] : null;
  for (let i = 0; i < count; i++) {
    const u = (cx[i] - x0) / cell, v = (cz[i] - z0) / cell; // cell (j, k) has its middle at (j + 0.5, k + 0.5)
    const j0 = Math.floor(u - rx[i] / cell), j1 = Math.floor(u + rx[i] / cell);
    const k0 = Math.floor(v - rz[i] / cell), k1 = Math.floor(v + rz[i] / cell);
    const a = ia[i] * cell * cell, b = ib[i] * cell * cell, c = ic[i] * cell * cell, crack = isCrack[i];
    for (let k = k0; k <= k1; k++) {
      const dz = k + 0.5 - v;
      for (let j = j0; j <= j1; j++) {
        const dx = j + 0.5 - u;
        const q = a * dx * dx + 2 * b * dx * dz + c * dz * dz;
        if (q > 9) continue;
        const w = alpha[i] * Math.exp(-0.5 * q), at = k * W + j;
        total[at] += w;
        if (crack) crackSum[at] += w;
        if (colourSum) for (let ch = 0; ch < 3; ch++) colourSum[ch][at] += w * rgb[i * 3 + ch];
      }
    }
  }
  let surface = 0;
  const mask = new Uint8Array(N);
  for (let k = BORDER; k < H - BORDER; k++) for (let j = BORDER; j < W - BORDER; j++) {
    const at = k * W + j;
    if (total[at] < COVERED) continue;
    surface++;
    if (crackSum[at] > 0.5 * total[at]) mask[at] = 1;
  }

  // Flip every connected region of `value` cells smaller than `area` m2 (crack regions join across corners,
  // the gaps between them do not).
  const stack = new Int32Array(N);
  const flipSmall = (grid, value, area) => {
    const minCells = area / (cellM * cellM), seen = new Uint8Array(N);
    for (let start = 0; start < N; start++) {
      if (grid[start] !== value || seen[start]) continue;
      let top = 0, size = 0;
      stack[top++] = start; seen[start] = 1;
      while (top > size) {
        const at = stack[size++], j = at % W, k = (at - j) / W;
        for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) {
          const jj = j + dj, kk = k + dk;
          if (jj < 0 || kk < 0 || jj >= W || kk >= H || (!value && dj && dk)) continue;
          const next = kk * W + jj;
          if (grid[next] === value && !seen[next]) { seen[next] = 1; stack[top++] = next; }
        }
      }
      if (size < minCells) for (let s = 0; s < size; s++) grid[stack[s]] = 1 - value;
    }
  };
  flipSmall(mask, 1, MIN_REGION); // crack speckle
  flipSmall(mask, 0, MIN_REGION); // pinholes inside a crack
  let crackCells = 0;
  for (let at = 0; at < N; at++) crackCells += mask[at];

  // The cracks' span: the two crack cells farthest apart. Only the first and last crack cell of each row can be
  // on the outline, and only those on the convex hull of these can be the farthest pair.
  const ends = [];
  for (let k = 0; k < H; k++) {
    let first = -1, last = -1;
    for (let j = 0; j < W; j++) if (mask[k * W + j]) { if (first < 0) first = j; last = j; }
    if (first >= 0) { ends.push([first, k]); if (last !== first) ends.push([last, k]); }
  }
  ends.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chainOf = (points) => {
    const chain = [];
    for (const p of points) {
      while (chain.length >= 2 && turn(chain[chain.length - 2], chain[chain.length - 1], p) <= 0) chain.pop();
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  const hull = ends.length > 2 ? [...chainOf(ends), ...chainOf(ends.slice().reverse())] : ends;
  let span = 0, alongX = 1, alongY = 0;
  for (let a = 0; a < hull.length; a++) for (let b = a + 1; b < hull.length; b++) {
    const far = Math.hypot(hull[b][0] - hull[a][0], hull[b][1] - hull[a][1]);
    if (far > span) { span = far; alongX = (hull[b][0] - hull[a][0]) / far; alongY = (hull[b][1] - hull[a][1]) / far; }
  }
  let low = Infinity, high = -Infinity; // the cracks' extent across the line of their span
  for (const [j, k] of hull) {
    const off = k * alongX - j * alongY;
    low = Math.min(low, off); high = Math.max(high, off);
  }
  const spanM = span * cellM, acrossM = hull.length ? (high - low) * cellM : 0;

  // Centre lines. Close gaps (grow, then shrink, by a square of CLOSE), close small islands, thin.
  const grow = (grid, r, value) => { // every cell within r (along x, then z) of a `value` cell becomes `value`
    for (const [stride, limit, lines] of [[1, W, H], [W, H, W]]) {
      const src = grid.slice();
      for (let l = 0; l < lines; l++) for (let p = r; p < limit - r; p++) {
        const at = stride === 1 ? l * W + p : p * W + l;
        if (src[at] === value) continue;
        for (let d = 1; d <= r; d++) if (src[at - d * stride] === value || src[at + d * stride] === value) { grid[at] = value; break; }
      }
    }
  };
  const line = mask.slice();
  const closeCells = Math.min(BORDER - 1, Math.max(1, Math.round(CLOSE / cellM)));
  grow(line, closeCells, 1);
  grow(line, closeCells, 0);
  flipSmall(line, 0, ISLAND);
  const offsets = [-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1]; // clockwise from north
  let active = [];
  for (let at = 0; at < N; at++) if (line[at]) active.push(at);
  const p = new Uint8Array(8);
  for (let changed = true; changed;) {
    changed = false;
    for (const pass of [0, 1]) {
      const gone = [];
      for (const at of active) {
        let sum = 0, turns = 0;
        for (let t = 0; t < 8; t++) sum += p[t] = line[at + offsets[t]];
        if (sum < 2 || sum > 6) continue;
        for (let t = 0; t < 8; t++) if (!p[t] && p[(t + 1) % 8]) turns++;
        if (turns !== 1) continue;
        if (pass === 0 ? (p[0] * p[2] * p[4] || p[2] * p[4] * p[6]) : (p[0] * p[2] * p[6] || p[0] * p[4] * p[6])) continue;
        gone.push(at);
      }
      for (const at of gone) line[at] = 0;
      if (gone.length) changed = true;
      active = active.filter((at) => line[at]);
    }
  }

  // The lines as a graph. Two line cells are linked when they share a side, or a corner that no line cell
  // fills in; a cell with other than two links is a node, and a branch runs from node to node.
  const links = (at) => {
    const found = [];
    for (let t = 0; t < 8; t++) {
      const next = at + offsets[t];
      if (!line[next]) continue;
      if (t % 2 && (line[at + offsets[t - 1]] || line[at + offsets[(t + 1) % 8]])) continue;
      found.push(next);
    }
    return found;
  };
  const degree = new Uint8Array(N);
  for (const at of active) degree[at] = links(at).length;
  const walked = new Set(); // node * 8 + direction, for branch ends already walked
  const direction = (from, to) => offsets.indexOf(to - from);
  const branches = [];
  const walk = (from, first) => {
    const cells = [from, first];
    let previous = from, at = first;
    while (degree[at] === 2 && at !== from) {
      const next = links(at).find((q) => q !== previous);
      previous = at; at = next;
      cells.push(at);
    }
    return cells;
  };
  for (const node of active) {
    if (degree[node] === 2) continue;
    for (const first of links(node)) {
      if (walked.has(node * 8 + direction(node, first))) continue;
      const cells = walk(node, first), end = cells[cells.length - 1];
      walked.add(node * 8 + direction(node, first));
      walked.add(end * 8 + direction(end, cells[cells.length - 2]));
      branches.push(cells);
    }
  }
  const onBranch = new Uint8Array(N);
  for (const cells of branches) for (const at of cells) onBranch[at] = 1;
  for (const at of active) { // rings with no node
    if (degree[at] !== 2 || onBranch[at]) continue;
    const cells = walk(at, links(at)[0]);
    for (const q of cells) onBranch[q] = 1;
    branches.push(cells);
  }
  const stride = Math.max(1, Math.round(STEP / cellM));
  let length = 0, kept = 0, pruned = 0;
  const longOf = new Map(); // a kept branch's length, in metres
  for (const cells of branches) {
    let metresLong = 0;
    for (let s = 0; s < cells.length - 1; s += stride) {
      const a = cells[s], b = cells[Math.min(s + stride, cells.length - 1)];
      metresLong += Math.hypot((a % W) - (b % W), Math.floor(a / W) - Math.floor(b / W)) * cellM;
    }
    const first = cells[0], last = cells[cells.length - 1];
    const spur = metresLong < SPUR && first !== last &&
      ((degree[first] === 1 && degree[last] > 2) || (degree[last] === 1 && degree[first] > 2));
    if (spur) {
      pruned++;
      for (const at of cells) if (degree[at] <= 2) line[at] = 0;
    } else {
      kept++;
      length += metresLong;
      longOf.set(cells, metresLong);
    }
  }

  // Opening width. The road's brightness on the fine grid: fine cell (j, k) has its middle at (j + 0.5, k + 0.5).
  const fine = cell / FINE, fineM = cellM / FINE, WF = W * FINE, HF = H * FINE;
  const totalF = new Float32Array(WF * HF), greyF = new Float32Array(WF * HF), highF = new Float32Array(WF * HF);
  const blurF = (0.5 * fine) ** 2;
  for (let i = 0; i < count; i++) {
    const xx = sxx[i] + blurF, zz = szz[i] + blurF, xz = sxz[i], det = xx * zz - xz * xz;
    const a = zz / det * fine * fine, b = -xz / det * fine * fine, c = xx / det * fine * fine;
    const reachX = Math.min(3 * Math.sqrt(xx), reach) / fine, reachZ = Math.min(3 * Math.sqrt(zz), reach) / fine;
    const u = (cx[i] - x0) / fine, v = (cz[i] - z0) / fine;
    const j0 = Math.max(0, Math.floor(u - reachX)), j1 = Math.min(WF - 1, Math.floor(u + reachX));
    const k0 = Math.max(0, Math.floor(v - reachZ)), k1 = Math.min(HF - 1, Math.floor(v + reachZ));
    for (let k = k0; k <= k1; k++) {
      const dz = k + 0.5 - v;
      for (let j = j0; j <= j1; j++) {
        const dx = j + 0.5 - u;
        const q = a * dx * dx + 2 * b * dx * dz + c * dz * dz;
        if (q > 9) continue;
        const w = alpha[i] * Math.exp(-0.5 * q), at = k * WF + j;
        totalF[at] += w;
        greyF[at] += w * grey[i];
        highF[at] += w * cy[i];
      }
    }
  }
  // a grid's value at a point of the fine grid, between the four cells round it; NaN where the road is not drawn
  const reader = (sums) => (x, y) => {
    const j = Math.floor(x - 0.5), k = Math.floor(y - 0.5), fx = x - 0.5 - j, fy = y - 0.5 - k;
    if (j < 0 || k < 0 || j + 1 >= WF || k + 1 >= HF) return NaN;
    let sum = 0;
    for (const [dj, dk, weight] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
      const at = (k + dk) * WF + j + dj;
      if (totalF[at] < COVERED) return NaN;
      sum += weight * sums[at] / totalF[at];
    }
    return sum;
  };
  const brightness = reader(greyF), height = reader(highF);
  const half = Math.round(PROFILE / fineM) * 2; // a profile's samples each way, half a fine cell apart
  const along = Math.max(2, Math.round(TANGENT / cellM));
  const ownBlur = 2.355 * 0.5 * fineM * 1000; // mm: the width the fine grid's blur gives a line of no width
  const profile = new Float32Array(2 * half + 1), heights = new Float32Array(2 * half + 1), band = new Uint8Array(2 * half + 1);
  // One profile across a branch at its cell `s`, the crack's direction taken `far` cells each way. Returns the
  // opening and the depth in millimetres (and the opening's ends, for the picture). Where there is no uncracked
  // road beside the crack to compare with, the band is a wide patch: its width stands for the opening, and no
  // depth can be read (NaN).
  const across = (cells, s, far) => {
    const before = cells[s - far], here = cells[s], after = cells[s + far];
    let tx = (after % W) - (before % W), ty = Math.floor(after / W) - Math.floor(before / W);
    const long = Math.hypot(tx, ty);
    if (!long) return undefined;
    tx /= long; ty /= long;
    const px = ((here % W) + 0.5) * FINE, py = (Math.floor(here / W) + 0.5) * FINE; // the point, in fine cells
    const side = [], sideHeights = [];
    for (let t = -half; t <= half; t++) {
      const x = px - ty * t * 0.5, y = py + tx * t * 0.5;
      profile[t + half] = brightness(x, y);
      heights[t + half] = height(x, y);
      const j = Math.floor(x / FINE), k = Math.floor(y / FINE);
      band[t + half] = j >= 0 && k >= 0 && j < W && k < H ? mask[k * W + j] : 0;
      if (!band[t + half] && !Number.isNaN(profile[t + half])) { side.push(profile[t + half]); sideHeights.push(heights[t + half]); }
    }
    // the band's stretch round the centre line
    let first = half, last = half;
    while (first > 0 && band[first - 1]) first--;
    while (last < 2 * half && band[last + 1]) last++;
    const bandMm = (last - first) * 0.5 * fineM * 1000; // how wide the labelled band is here
    // A band broken up over more than SPALL_MM is a patch, not one crack: its width stands for the opening.
    if (bandMm > SPALL_MM) return { mm: bandMm, band: bandMm, depth: NaN, patch: true };
    // The road to compare the core with is the road right beside the band (FLANK each side): a crack often runs
    // in a darker strip of stained concrete, and against road farther off the whole strip would read as its core.
    const flank = Math.round(FLANK / fineM) * 2, near = [], nearHeights = [];
    for (let t = first - flank; t <= last + flank; t++) {
      if (t >= first && t <= last) { t = last; continue; }
      if (t < 0 || t > 2 * half || band[t] || Number.isNaN(profile[t])) continue;
      near.push(profile[t]); nearHeights.push(heights[t]);
    }
    const beside = near.length >= 6 ? near : side, besideHeights = near.length >= 6 ? nearHeights : sideHeights;
    if (beside.length < 6) return undefined; // other cracks' bands on both sides, and no road to compare with
    beside.sort((p, q) => p - q);
    besideHeights.sort((p, q) => p - q);
    const background = beside[beside.length >> 1], road = besideHeights[besideHeights.length >> 1];
    // the darkest point in that stretch
    let floor = Infinity, at = -1;
    for (let t = first; t <= last; t++) if (profile[t] < floor) { floor = profile[t]; at = t; }
    if (at < 0) return undefined;
    // the lowest point from `from` to `to`, as millimetres under the road beside the crack
    const under = (from, to) => {
      let lowest = Infinity;
      for (let t = Math.max(0, from); t <= Math.min(2 * half, to); t++) if (heights[t] < lowest) lowest = heights[t];
      return Number.isFinite(lowest) ? Math.max(0, (road - lowest) * metres * 1000) : 0;
    };
    if (background - floor < MIN_CONTRAST * background) return { mm: 0, band: bandMm, depth: under(at - 1, at + 1) };
    const level = (background + floor) / 2;
    const edge = (step) => { // where the profile climbs back through the half level, in samples from `at`
      let t = at;
      while (t + step >= 0 && t + step <= 2 * half && profile[t + step] < level) t += step; // stops where the road is not drawn
      const next = profile[t + step];
      return Math.abs(t - at) + (next >= level ? (level - profile[t]) / (next - profile[t]) : 0);
    };
    const left = edge(-1), right = edge(1);
    const raw = (left + right) * 0.5 * fineM * 1000;
    // the opening lies inside its labelled band, so it cannot be wider than the band is here
    const mm = Math.min(bandMm, Math.sqrt(Math.max(0, raw * raw - ownBlur * ownBlur)));
    return { mm, band: bandMm, depth: under(at - Math.ceil(left), at + Math.ceil(right)),
             span: [px - ty * (at - half - left) * 0.5, py + tx * (at - half - left) * 0.5,
                    px - ty * (at - half + right) * 0.5, py + tx * (at - half + right) * 0.5, mm] };
  };
  const middle = (list) => { const sorted = list.slice().sort((p, q) => p - q); return sorted[sorted.length >> 1]; };
  const openings = []; // mm, one for each profile measured
  const depths = []; // mm, for the profiles whose depth could be read
  const spans = []; // for the picture: [x0, y0, x1, y1, mm] in fine cells
  const measured = []; // every kept branch, with its own profiles' openings and depths
  let patches = 0;
  for (const cells of branches) {
    if (line[cells[Math.floor(cells.length / 2)]] === 0) continue; // a pruned spur
    const own = [], deep = [], bands = [];
    const take = (found, counted) => {
      if (!found) return;
      own.push(found.mm);
      bands.push(found.band);
      if (!Number.isNaN(found.depth)) deep.push(found.depth);
      if (!counted) return; // the profile of a line too short for the usual one is not in the section's figures
      openings.push(found.mm);
      if (!Number.isNaN(found.depth)) depths.push(found.depth);
      if (found.patch) patches++;
      if (found.span) spans.push(found.span);
    };
    for (let s = along; s < cells.length - along; s += stride) take(across(cells, s, along), true);
    if (!own.length) { // too short for the usual profile: one across its middle, its direction taken end to end
      const far = Math.floor((cells.length - 1) / 2);
      if (far >= 2) take(across(cells, far, far), false);
    }
    measured.push({ cells, own, deep, bands, metres: longOf.get(cells) ?? 0 });
  }
  // A line with few profiles of its own is judged with the lines it joins: those that share an end with it, then
  // those that share an end with them, until there are OWN_PROFILES to go by (three steps at most).
  const meeting = new Map(); // an end cell -> the branches that end there
  measured.forEach((entry, id) => {
    for (const end of new Set([entry.cells[0], entry.cells[entry.cells.length - 1]])) {
      if (!meeting.has(end)) meeting.set(end, []);
      meeting.get(end).push(id);
    }
  });
  const lines = []; // the lines that have figures
  measured.forEach((entry, id) => {
    const wide = entry.own.slice(), deep = entry.deep.slice();
    const seen = new Set([id]);
    const mine = entry.bands.length ? middle(entry.bands) : NaN; // how wide its own labelled band is
    let rim = [id];
    // a line whose own profiles found no core is as doubtful as one with few: among cracks with cores it is far
    // more likely a core that was missed than a hairline, so it too is judged with the lines it joins
    const alone = () => wide.length >= OWN_PROFILES && middle(entry.own) > 0;
    for (let step = 0; step < 3 && !alone() && wide.length < 2 * OWN_PROFILES && rim.length; step++) {
      const next = [];
      for (const from of rim) {
        const ends = [measured[from].cells[0], measured[from].cells[measured[from].cells.length - 1]];
        for (const end of ends) for (const other of meeting.get(end) ?? []) {
          if (seen.has(other)) continue;
          seen.add(other);
          // only lines of its own kind: a thin crack that branches off a wide one is not judged by the wide one
          const theirs = measured[other].bands.length ? middle(measured[other].bands) : NaN;
          if (!Number.isNaN(mine) && !Number.isNaN(theirs) && (theirs > 2 * mine || mine > 2 * theirs)) continue;
          next.push(other);
          wide.push(...measured[other].own);
          deep.push(...measured[other].deep);
        }
      }
      rim = next;
    }
    if (wide.length) lines.push({ cells: entry.cells, mm: middle(wide), depth: deep.length ? middle(deep) : 0, metres: entry.metres });
  });

  // Every cell of the labelled band belongs to the line nearest to it along the band, and so does every crack
  // Gaussian whose centre is in the cell.
  const owner = new Int32Array(N).fill(-1), queue = new Int32Array(N);
  let head = 0, tail = 0;
  lines.forEach((entry, id) => { for (const at of entry.cells) if (owner[at] < 0) { owner[at] = id; queue[tail++] = at; } });
  while (head < tail) {
    const at = queue[head++];
    for (const offset of offsets) {
      const next = at + offset;
      if (next < 0 || next >= N || owner[next] >= 0 || !mask[next]) continue;
      owner[next] = owner[at];
      queue[tail++] = next;
    }
  }
  const lineOf = new Uint16Array(indices.length).fill(65535);
  let placed = 0;
  for (let k = 0; k < indices.length; k++) {
    const i = indices[k], j = Math.floor((cx[i] - x0) / cell), row = Math.floor((cz[i] - z0) / cell);
    let found = -1;
    for (let ring = 0; ring <= 2 && found < 0; ring++) { // its own cell, then the cells round it
      for (let dk = -ring; dk <= ring && found < 0; dk++) for (let dj = -ring; dj <= ring && found < 0; dj++) {
        const jj = j + dj, kk = row + dk;
        if (jj >= 0 && kk >= 0 && jj < W && kk < H && owner[kk * W + jj] >= 0) found = owner[kk * W + jj];
      }
    }
    if (found >= 0) { lineOf[k] = found; placed++; }
  }
  const levelName = (mm) => (mm <= LEVEL_MM[0] ? 'low' : mm <= LEVEL_MM[1] ? 'medium' : 'high');
  if (writeLines && !noWrite) {
    if (lines.length >= 65535) throw new Error(`section ${n} has ${lines.length} lines, too many for a uint16`);
    const every = Math.max(1, Math.round(STEP / cellM)); // a line's path keeps a point every STEP, and its last
    fs.mkdirSync(path.join('public', 'cracks'), { recursive: true });
    fs.writeFileSync(path.join('public', 'cracks', `hole_${n}.json`), JSON.stringify({
      note: 'Made by tools/crack_metrics.mjs: the crack lines of this section. points are x, z pairs on the road plane, ' +
            'in the units of the .ksplat; hole_' + n + '.bin gives the line of each index in hole_' + n + '.cracks.bin.',
      lines: lines.map((entry) => {
        const points = [];
        for (let s = 0; s < entry.cells.length; s += every) points.push(entry.cells[s]);
        if ((entry.cells.length - 1) % every) points.push(entry.cells[entry.cells.length - 1]);
        return {
          level: levelName(entry.mm),
          opening_mm: +entry.mm.toFixed(1),
          depth_mm: +entry.depth.toFixed(1),
          length_m: +entry.metres.toFixed(3),
          points: points.flatMap((at) => [+(x0 + ((at % W) + 0.5) * cell).toFixed(4), +(z0 + (Math.floor(at / W) + 0.5) * cell).toFixed(4)]),
        };
      }),
    }) + '\n');
    fs.writeFileSync(path.join('public', 'cracks', `hole_${n}.bin`), Buffer.from(lineOf.buffer));
  }
  const sortedDepths = depths.slice().sort((p, q) => p - q);
  const depthAt = (q) => sortedDepths.length ? sortedDepths[Math.min(sortedDepths.length - 1, Math.floor(q * sortedDepths.length))] : 0;

  const sortedOpenings = openings.slice().sort((p, q) => p - q);
  const quantile = (q) => sortedOpenings.length ? sortedOpenings[Math.min(sortedOpenings.length - 1, Math.floor(q * sortedOpenings.length))] : 0;
  const share = (from, to) => openings.length ? openings.filter((mm) => mm > from && mm <= to).length / openings.length : 0;

  const area = cellM * cellM;
  const result = {
    surface_m2: +(surface * area).toFixed(2),
    crack_m2: +(crackCells * area).toFixed(3),
    crack_share: +(crackCells / surface).toFixed(4),
    length_m: +length.toFixed(1),
    span_m: +spanM.toFixed(2),
    across_m: +acrossM.toFixed(2),
    width_mm: Math.round((crackCells * area) / length * 1000),
    opening_mm: +quantile(0.5).toFixed(1),
    depth_mm: +depthAt(0.5).toFixed(1),
    levels: {
      low: +share(-1, LEVEL_MM[0]).toFixed(3),
      medium: +share(LEVEL_MM[0], LEVEL_MM[1]).toFixed(3),
      high: +share(LEVEL_MM[1], Infinity).toFixed(3),
    },
  };
  if (METRES_PER_UNIT[n]) result.metres_per_unit = metres;

  if (mapsDir) { // a look straight down: the road's colours, cracks in red, centre lines in black
    const png = Buffer.alloc(H * (1 + W * 3));
    for (let k = 0; k < H; k++) {
      const row = k * (1 + W * 3) + 1;
      for (let j = 0; j < W; j++) {
        const at = k * W + j, o = row + j * 3;
        if (total[at] < COVERED) { png[o] = png[o + 1] = png[o + 2] = 24; continue; }
        for (let ch = 0; ch < 3; ch++) png[o + ch] = colourSum[ch][at] / total[at];
        if (mask[at]) { png[o] = png[o] * 0.35 + 255 * 0.65; png[o + 1] *= 0.35; png[o + 2] *= 0.35; }
        if (line[at]) png[o] = png[o + 1] = png[o + 2] = 0;
      }
    }
    const bar = Math.round(0.5 / cellM); // a 0.5 m scale bar
    for (let k = H - 20; k < H - 14; k++) png.fill(255, k * (1 + W * 3) + 1 + 16 * 3, k * (1 + W * 3) + 1 + (16 + bar) * 3);
    const chunk = (type, data) => {
      const body = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
      head.writeUInt32BE(data.length); tail.writeUInt32BE(zlib.crc32(body));
      return Buffer.concat([head, body, tail]);
    };
    const write = (name, width, height, pixels) => {
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr.set([8, 2, 0, 0, 0], 8);
      fs.mkdirSync(mapsDir, { recursive: true });
      fs.writeFileSync(path.join(mapsDir, name), Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]));
    };
    write(`hole_${n}_map.png`, W, H, png);

    // the fine grid in grey, each measured opening drawn across its crack: low green, medium orange, high red
    const fineRow = 1 + WF * 3, picture = Buffer.alloc(HF * fineRow);
    for (let k = 0; k < HF; k++) for (let j = 0; j < WF; j++) {
      const at = k * WF + j, o = k * fineRow + 1 + j * 3;
      picture[o] = picture[o + 1] = picture[o + 2] = totalF[at] < COVERED ? 24 : greyF[at] / totalF[at];
    }
    for (const [ax, ay, bx, by, mm] of spans) {
      const tone = mm <= LEVEL_MM[0] ? [60, 220, 90] : mm <= LEVEL_MM[1] ? [255, 170, 0] : [255, 50, 40];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
      for (let t = 0; t <= steps; t++) {
        const j = Math.floor(ax + (bx - ax) * t / steps), k = Math.floor(ay + (by - ay) * t / steps);
        if (j >= 0 && k >= 0 && j < WF && k < HF) picture.set(tone, k * fineRow + 1 + j * 3);
      }
    }
    write(`hole_${n}_opening.png`, WF, HF, picture);
  }
  console.log(`section ${n}: ${count.toLocaleString('en-US')} Gaussians on ${W} x ${H} cells; surface ${result.surface_m2} m2, ` +
              `crack ${result.crack_m2} m2 (${(100 * result.crack_share).toFixed(1)}%), length ${result.length_m} m ` +
              `(${kept} branches, ${pruned} spurs pruned), mean width ${result.width_mm} mm; ` +
              `span ${result.span_m} m by ${result.across_m} m across`);
  console.log(`           opening: ${openings.length} profiles (${patches} across a patch too wide for one), ` +
              `${openings.filter((mm) => mm === 0).length} with no core; ` +
              `quartiles ${quantile(0.25).toFixed(1)} / ${quantile(0.5).toFixed(1)} / ${quantile(0.75).toFixed(1)} mm, ` +
              `90% under ${quantile(0.9).toFixed(1)} mm; low ${(100 * result.levels.low).toFixed(0)}%, ` +
              `medium ${(100 * result.levels.medium).toFixed(0)}%, high ${(100 * result.levels.high).toFixed(0)}%`);
  console.log(`           depth: quartiles ${depthAt(0.25).toFixed(1)} / ${depthAt(0.5).toFixed(1)} / ${depthAt(0.75).toFixed(1)} mm, ` +
              `90% under ${depthAt(0.9).toFixed(1)} mm; ${lines.length} lines ` +
              `(${['low', 'medium', 'high'].map((name) => `${name} ${lines.filter((entry) => levelName(entry.mm) === name).length}`).join(', ')}), ` +
              `${placed} of ${indices.length} crack Gaussians on a line`);
  return result;
}

const previous = sections.length < 8 && fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')).sections : {};
const measured = { ...previous };
for (const n of sections) measured[n] = measure(n);
if (!noWrite) {
  fs.writeFileSync(out, JSON.stringify({
    note: 'Made by tools/crack_metrics.mjs. Metres assume the phone was held 1.5 m above the road.',
    cell_m: cellM,
    sections: measured,
  }, null, 1) + '\n');
  console.log(`-> ${out}`);
}
