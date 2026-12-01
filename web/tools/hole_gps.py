"""Read where each road section's clip was filmed and write web/lib/hole-gps.json.

An Android phone stores one position per clip: the MP4 "©xyz" box in moov/udta holds an ISO 6709 string such as
+13.7593+100.5686/ (latitude, longitude, WGS 84). It is the fix at the moment recording started, not a track, and
this phone keeps four decimals, about 11 m. ffprobe does not list the box as a tag, so it is read from the bytes.

Sections are numbered in the clips' order by name, as in lib/sections.ts.

A fix can be wrong by more than its last decimal. A section listed in lib/hole-gps-corrections.json gets the
position given there instead; the clip's own is kept beside it as "phone", and the section is marked "corrected".

    python -I web/tools/hole_gps.py --clips <data>/road_crack/raw
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

ISO6709 = re.compile(rb"\xa9xyz.{4}([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)", re.S)
NAME = re.compile(r"VID_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})")


def clip_position(clip: Path) -> tuple[str, str] | None:
    """The clip's stored latitude and longitude, as written (the digits carry the precision)."""
    size = clip.stat().st_size
    with clip.open("rb") as stream:
        # moov sits at the start of a phone's file or at its end, depending on the recorder.
        for offset in (0, max(0, size - (16 << 20))):
            stream.seek(offset)
            found = ISO6709.search(stream.read(16 << 20))
            if found:
                return found.group(1).decode(), found.group(2).decode()
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--clips", type=Path, required=True, help="folder holding the sections' VID_*.mp4")
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[1] / "lib" / "hole-gps.json")
    parser.add_argument("--utc-offset", default="+07:00", help="the phone's time zone, for recorded_at")
    parser.add_argument("--corrections", type=Path, default=Path(__file__).resolve().parents[1] / "lib" / "hole-gps-corrections.json")
    args = parser.parse_args()
    corrections = json.loads(args.corrections.read_text(encoding="utf-8"))["sections"] if args.corrections.is_file() else {}

    sections = {}
    for n, clip in enumerate(sorted(args.clips.glob("VID_*.mp4")), start=1):
        position = clip_position(clip)
        if position is None:
            raise SystemExit(f"{clip.name} holds no position")
        lat, lon = position
        y, mo, d, h, mi, s = NAME.match(clip.stem).groups()
        sections[str(n)] = {
            "clip": clip.stem,
            "lat": float(lat),
            "lon": float(lon),
            "recorded_at": f"{y}-{mo}-{d}T{h}:{mi}:{s}{args.utc_offset}",
        }
        print(f"section {n}  {clip.stem}  {lat}, {lon}")
        if str(n) in corrections:
            sections[str(n)] |= {**corrections[str(n)], "corrected": True, "phone": {"lat": float(lat), "lon": float(lon)}}
            print(f"           corrected to {corrections[str(n)]['lat']}, {corrections[str(n)]['lon']}")

    decimals = min(len(v.split(".")[1]) if "." in v else 0 for c in sorted(args.clips.glob("VID_*.mp4")) for v in clip_position(c))
    document = {
        "note": "Made by tools/hole_gps.py from each clip's MP4 location box: the phone's fix when recording "
        "started, one per clip. Not surveyed. decimals and precision_m describe those fixes; a section marked "
        "corrected has the position from hole-gps-corrections.json instead.",
        "datum": "WGS84",
        "decimals": decimals,
        "precision_m": round(111_320 * 10**-decimals, 1),
        "sections": sections,
    }
    args.out.write_text(json.dumps(document, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
