"""Make the street map that lies under the home page's plot of the eight sections.

It downloads the OpenStreetMap tiles round the middle of the sections' positions (lib/hole-gps.json), joins them,
crops the result to a square centred on that middle, redraws it as a dark map and writes

    public/media/sections/basemap.webp    the picture
    lib/basemap.json                      the ground it covers (WGS 84), the zoom and the credit to show with it

The picture is made once and served with the site, so a visitor's browser never asks a map service for anything.
Running this does ask one: it sends the tile numbers of the area, and nothing else, to tile.openstreetmap.org.
Tiles are kept in the system's temporary folder, so running it again (to try another --half) asks for no tile twice.
The map is (c) OpenStreetMap contributors (ODbL); the site shows that credit on the plot.

    python -I web/tools/section_basemap.py [--half 230] [--zoom 19]

Needs Pillow.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import tempfile
import time
import urllib.request
from pathlib import Path

from PIL import Image, ImageChops

WEB = Path(__file__).resolve().parents[1]
TILE = 256
TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
AGENT = "section-basemap/1.0 (one static map picture; a few dozen tiles, once)"
CREDIT = {"text": "© OpenStreetMap contributors", "href": "https://www.openstreetmap.org/copyright"}


def to_pixel(lat: float, lon: float, zoom: int) -> tuple[float, float]:
    """Web Mercator: the position's place in the world map of that zoom, in pixels."""
    size = TILE * 2**zoom
    x = (lon + 180) / 360 * size
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * size
    return x, y


def to_position(x: float, y: float, zoom: int) -> tuple[float, float]:
    size = TILE * 2**zoom
    lon = x / size * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / size))))
    return lat, lon


# The dark map is drawn from the light one's red channel, which tells its parts apart: lettering is dark, parks
# about 200, buildings 217, open ground 242, and every class of road 247 or more. Each pair is (red, grey to draw):
# ground darkest, buildings a little lighter, roads lighter still, lettering light.
SHADES = [(0, 178), (110, 160), (185, 60), (205, 40), (217, 35), (230, 27), (240, 21), (244, 21), (247, 46), (255, 54)]
WATER = 14  # canals and ponds: darker than the ground
GREEN = 29  # parks, scrub and trees, whose red is as low as lettering's: a little lighter than the ground


def shade(red: int) -> int:
    for (r0, g0), (r1, g1) in zip(SHADES, SHADES[1:]):
        if red <= r1:
            return round(g0 + (g1 - g0) * (red - r0) / (r1 - r0))
    return SHADES[-1][1]


def dark(picture: Image.Image) -> Image.Image:
    """The light street map as a dark, colourless one."""
    red, green, blue = picture.convert("RGB").split()
    grey = red.point([shade(value) for value in range(256)])
    grey.paste(GREEN, mask=ImageChops.subtract(green, red).point(lambda value: 255 if value > 22 else 0))
    water = ImageChops.subtract(blue, red).point(lambda value: 255 if value > 30 else 0)  # much bluer than red
    grey.paste(WATER, mask=water)
    # a touch of blue, as the site's own blacks have (#0b0b0d)
    return Image.merge("RGB", (grey, grey, grey.point(lambda value: min(255, value + 2))))


def tile(zoom: int, x: int, y: int) -> Image.Image:
    """One map tile, from the temporary folder if it was fetched before."""
    kept = Path(tempfile.gettempdir()) / "section-basemap" / str(zoom) / str(x) / f"{y}.png"
    if not kept.is_file():
        request = urllib.request.Request(TILES.format(z=zoom, x=x, y=y), headers={"User-Agent": AGENT})
        with urllib.request.urlopen(request, timeout=30) as response:
            data = response.read()
        kept.parent.mkdir(parents=True, exist_ok=True)
        kept.write_bytes(data)
        time.sleep(0.15)  # one at a time, unhurried
    return Image.open(io.BytesIO(kept.read_bytes())).convert("RGB")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--half", type=float, default=230, help="metres from the middle to each edge of the picture")
    parser.add_argument("--zoom", type=int, default=19)
    parser.add_argument("--quality", type=int, default=82)
    args = parser.parse_args()

    sections = json.loads((WEB / "lib" / "hole-gps.json").read_text(encoding="utf-8"))["sections"].values()
    lats = [s["lat"] for s in sections]
    lons = [s["lon"] for s in sections]
    lat0 = (min(lats) + max(lats)) / 2
    lon0 = (min(lons) + max(lons)) / 2

    # a pixel of the world map is this many metres on the ground, at this latitude
    metres = 2 * math.pi * 6_378_137 * math.cos(math.radians(lat0)) / (TILE * 2**args.zoom)
    cx, cy = to_pixel(lat0, lon0, args.zoom)
    half = round(args.half / metres)
    left, top = round(cx) - half, round(cy) - half
    right, bottom = left + 2 * half, top + 2 * half

    columns = range(left // TILE, (right - 1) // TILE + 1)
    rows = range(top // TILE, (bottom - 1) // TILE + 1)
    print(f"{len(columns) * len(rows)} tiles at zoom {args.zoom}, {metres:.3f} m per pixel")
    joined = Image.new("RGB", (len(columns) * TILE, len(rows) * TILE))
    for i, x in enumerate(columns):
        for j, y in enumerate(rows):
            joined.paste(tile(args.zoom, x, y), (i * TILE, j * TILE))

    picture = dark(joined.crop((left - columns[0] * TILE, top - rows[0] * TILE,
                                right - columns[0] * TILE, bottom - rows[0] * TILE)))
    out = WEB / "public" / "media" / "sections" / "basemap.webp"
    picture.save(out, "WEBP", quality=args.quality, method=6)

    north, west = to_position(left, top, args.zoom)
    south, east = to_position(right, bottom, args.zoom)
    document = {
        "note": "Made by tools/section_basemap.py: the ground that public/media/sections/basemap.webp covers.",
        "image": "/media/sections/basemap.webp",
        "pixels": picture.width,
        "zoom": args.zoom,
        "west": round(west, 7),
        "east": round(east, 7),
        "south": round(south, 7),
        "north": round(north, 7),
        "credit": CREDIT,
    }
    (WEB / "lib" / "basemap.json").write_text(json.dumps(document, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {out} ({picture.width} px, {out.stat().st_size / 1e3:.0f} kB) and lib/basemap.json")


if __name__ == "__main__":
    main()
