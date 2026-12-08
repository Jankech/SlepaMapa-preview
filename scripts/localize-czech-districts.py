#!/usr/bin/env python3
"""Download and localize all 77 Czech district polygons."""
import json
from pathlib import Path

from geodata_common import atomic_write_json, norm, refresh_required, request_json

ROOT = Path(__file__).resolve().parents[1]
CONFIG_PATH = ROOT / "exercises" / "Cesko" / "okresy.json"
GEODATA = ROOT / "geodata"
PAGE_SIZE = 50
OUTPUT_FILE = "cesko-okresy-1.geojson"


def main():
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    source = config["dataSource"]
    target = GEODATA / OUTPUT_FILE
    if (not refresh_required([target]) and source.get("format") == "geojson"
            and str(source.get("url", "")).startswith("/geodata/")):
        print("Czech districts are already local; set FORCE_GEODATA_REFRESH=1 to download again.")
        return

    remote = source.get("sourceUrl") or source["url"]
    print(f"Downloading 77 Czech district polygons: {remote}", flush=True)
    features, offset = [], 0
    while True:
        params = dict(source.get("params") or {})
        params.update({"f": "geojson", "outSR": "4326", "returnGeometry": "true",
                       "resultRecordCount": PAGE_SIZE, "resultOffset": offset,
                       "orderByFields": source["idField"] + " ASC"})
        page = request_json(remote, params)
        batch = page.get("features") or []
        if not batch:
            break
        features.extend(feature for feature in batch if feature.get("geometry"))
        offset += len(batch)
        print(f"  Received {offset} records", flush=True)
        if len(batch) < PAGE_SIZE and not page.get("exceededTransferLimit"):
            break
    if not features:
        raise RuntimeError("District service returned no geometries.")

    by_name = {}
    for feature in features:
        props = feature.get("properties") or {}
        name = norm(props.get(source["nameField"]))
        if name:
            by_name.setdefault(name, []).append(feature)
    output, matched = [], set()
    for item in config["items"]:
        candidates = by_name.get(norm(item["name"]), [])
        if not candidates:
            continue
        for feature in candidates:
            props = feature.get("properties") or {}
            output.append({"type": "Feature", "properties": {
                "name": item["name"], "item_id": props.get(source["idField"]) or feature.get("id"),
                "item_type": "region",
            }, "geometry": feature["geometry"]})
        matched.add(item["name"])

    # The source exposes 76 LAU1 districts; Prague is represented by official region CZ010.
    if "Praha" not in matched:
        regions_path = GEODATA / "cesko-regions-1.geojson"
        if not regions_path.is_file():
            raise RuntimeError("Praha is absent from the district service and local region geometry is unavailable.")
        regions = json.loads(regions_path.read_text(encoding="utf-8"))
        prague = next((feature for feature in regions.get("features", [])
                       if (feature.get("properties") or {}).get("KOD_NUTS3") == "CZ010"
                       and feature.get("geometry")), None)
        if not prague:
            raise RuntimeError("Could not find CZ010 Prague geometry in local regions GeoJSON.")
        output.append({"type": "Feature", "properties": {
            "name": "Praha", "item_id": "CZ010", "item_type": "region",
        }, "geometry": prague["geometry"]})
        matched.add("Praha")
        print("  Added Praha from official CZ010 region geometry.", flush=True)

    missing = [item["name"] for item in config["items"] if item["name"] not in matched]
    if missing:
        raise RuntimeError("Missing district geometry for: " + ", ".join(missing))
    if len(matched) != 77:
        raise RuntimeError(f"Expected 77 distinct districts, matched {len(matched)}.")
    atomic_write_json(target, {"type": "FeatureCollection", "features": output})
    source["sourceUrl"] = remote
    source["url"] = "/geodata/" + OUTPUT_FILE
    source["format"] = "geojson"
    atomic_write_json(CONFIG_PATH, config, indent=2)
    print(f"SUCCESS: saved {len(output)} district polygons; all 77 districts matched.")


if __name__ == "__main__":
    main()
