"""Draw the road's point cloud seen from straight above, as the picture under the 2D map of the sections.

    python -I web/tools/road_top.py [--points web/public/media/road/surface_2cm.bin] [--pixels-per-metre 8]

The picture is in the map frame of lib/road-map.json (x east to the right, z south downwards, so north is up).
Each pixel shows the road where the walk saw it: of the points that fall in it, those within LOW metres of the
lowest are averaged, so a tree or a roof over the road does not hide it. Pixels with no point stay transparent.

Writes web/public/media/road/top.webp and web/lib/road-top.json (the ground the picture covers, in metres).
Needs numpy and Pillow.
"""
import argparse
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

WEB = Path(__file__).resolve().parents[1]
LOW = 0.4  # metres over the lowest point of a pixel that still count as the ground there

parser = argparse.ArgumentParser()
parser.add_argument("--points", type=Path, default=WEB / "public" / "media" / "road" / "surface_2cm.bin")
parser.add_argument("--pixels-per-metre", type=float, default=8.0)
args = parser.parse_args()

data = args.points.read_bytes()
if data[:4] != b"RCP1":
    raise SystemExit(f"{args.points.name}: not an RCP1 file")
count = struct.unpack_from("<I", data, 4)[0]
low = np.array(struct.unpack_from("<3f", data, 8))
size = np.array(struct.unpack_from("<3f", data, 20))
xyz = low + np.frombuffer(data, "<u2", count * 3, 32).reshape(count, 3) / 65535 * size
rgb = np.frombuffer(data, "u1", count * 4, 32 + count * 6).reshape(count, 4)[:, :3].astype(np.float64)

scale = args.pixels_per_metre
width, height = int(np.ceil(size[0] * scale)) + 1, int(np.ceil(size[2] * scale)) + 1
column = np.minimum(width - 1, ((xyz[:, 0] - low[0]) * scale).astype(int))
row = np.minimum(height - 1, ((xyz[:, 2] - low[2]) * scale).astype(int))
cell = row * width + column

lowest = np.full(width * height, np.inf)
np.minimum.at(lowest, cell, xyz[:, 1])
ground = xyz[:, 1] <= lowest[cell] + LOW
total = np.zeros((width * height, 3))
hits = np.zeros(width * height)
np.add.at(total, cell[ground], rgb[ground])
np.add.at(hits, cell[ground], 1)

picture = np.zeros((height, width, 4), np.uint8)
seen = hits > 0
flat = picture.reshape(-1, 4)
flat[seen, :3] = (total[seen] / hits[seen, None]).round()
flat[seen, 3] = 255
image = Image.fromarray(picture, "RGBA")
# a pixel between points takes its neighbours' colour, so the road reads as a surface and not as a screen of dots
spread = image.filter(ImageFilter.BoxBlur(1))
alpha = np.asarray(spread)[:, :, 3:4].astype(np.float64)
colour = np.asarray(spread)[:, :, :3].astype(np.float64) * 255 / np.maximum(alpha, 1)
filled = np.where(np.asarray(image)[:, :, 3:4] > 0, np.asarray(image)[:, :, :3], colour.clip(0, 255))
out = np.dstack([filled, np.where(alpha[:, :, 0] > 40, 255, 0)]).astype(np.uint8)

folder = WEB / "public" / "media" / "road"
folder.mkdir(parents=True, exist_ok=True)
Image.fromarray(out, "RGBA").save(folder / "top.webp", quality=82, method=6)
(WEB / "lib" / "road-top.json").write_text(json.dumps({
    "note": "Made by tools/road_top.py: the road's point cloud from straight above, in the frame of road-map.json.",
    "image": "/media/road/top.webp",
    "width": width,
    "height": height,
    "west": round(float(low[0]), 3),
    "north": round(float(low[2]), 3),
    "metres_per_pixel": round(1 / scale, 5),
}, indent=1) + "\n", encoding="utf-8")
print(f"{count} points -> {width} x {height} px, {(folder / 'top.webp').stat().st_size // 1024} kB")
