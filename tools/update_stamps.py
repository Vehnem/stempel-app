#!/usr/bin/env python3
"""Refresh public/data/stamps.json from OpenStreetMap (ODbL).

    python3 tools/update_stamps.py                 # query Overpass
    python3 tools/update_stamps.py --input x.json  # use a saved Overpass response
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "public" / "data" / "stamps.json"
API = "https://overpass-api.de/api/interpreter"
# Bounding box around Thuringia: much cheaper for the server than an area lookup.
QUERY = """[out:json][timeout:60];
node["checkpoint:type"="stamp"]["operator"="Touringen"](50.1,9.8,51.8,12.8);
out;"""
GENERIC = {"Touringen Stempelstelle"}


def fetch():
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    wait = 10
    for attempt in range(4):
        try:
            req = urllib.request.Request(API, body, {"User-Agent": "stempel-app-updater/1"})
            with urllib.request.urlopen(req, timeout=70) as res:
                return json.load(res)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as err:
            if attempt == 3:
                sys.exit(f"Overpass is not answering: {err}. Try again later.")
            print(f"Overpass busy ({err}), retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
            wait *= 2


def convert(raw):
    if "remark" in raw:
        sys.exit(f"Overpass returned an incomplete result: {raw['remark']}")
    stamps = {}
    for node in raw["elements"]:
        tags = node.get("tags", {})
        if node["type"] != "node" or tags.get("checkpoint:type") != "stamp" or tags.get("operator") != "Touringen":
            continue
        name = " ".join(tags.get("name", "").split()).removeprefix("Stempelstelle ")
        description = tags.get("description", "")
        stamp = {"name": name, "lat": round(node["lat"], 6), "lon": round(node["lon"], 6)}
        if "Sonderstempelstelle" in description:
            # Their OSM numbers contain duplicates, so the node id is the key.
            key = f"n-{node['id']}"
            stamp["series"] = "naturschaetze"
        elif tags.get("ref", "").isdigit():
            number = int(tags["ref"])
            key = f"t-{number}"
            stamp |= {"series": "touringen", "number": number}
            if description and description not in GENERIC:
                stamp["note"] = description
        else:
            print(f"skipped node {node['id']}: no usable number ({name})", file=sys.stderr)
            continue
        if key in stamps:
            sys.exit(f"{key} exists twice: {stamps[key]['name']!r} and {name!r}. Fix the data first.")
        stamps[key] = {"id": key, **stamp}
    ordered = sorted(stamps.values(), key=lambda s: (s["series"] != "touringen", s.get("number", 0), s["name"]))
    return {
        "source": "OpenStreetMap contributors, ODbL 1.0",
        "updated": raw["osm3s"]["timestamp_osm_base"][:10],
        "stamps": ordered,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", type=Path)
    parser.add_argument("--allow-removals", action="store_true")
    args = parser.parse_args()
    data = convert(json.loads(args.input.read_text()) if args.input else fetch())

    if OUT.exists():
        old = {s["id"]: s["name"] for s in json.loads(OUT.read_text())["stamps"]}
        new = {s["id"] for s in data["stamps"]}
        gone = {k: v for k, v in old.items() if k not in new}
        # A vanished point would hide stamps people already collected.
        if gone and not args.allow_removals:
            sys.exit(f"Not written, these stamps would disappear: {gone}\nUse --allow-removals to accept that.")
        print(f"{len(new - old.keys())} new, {len(gone)} removed")
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(data['stamps'])} stamps written, OSM data from {data['updated']}")


if __name__ == "__main__":
    main()
