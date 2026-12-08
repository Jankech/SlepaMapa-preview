#!/usr/bin/env python3
"""Download Czech rivers and water bodies and localize them as exercise features."""
import json
from pathlib import Path

from geodata_common import atomic_write_json, norm, refresh_required, request_json

ROOT = Path(__file__).resolve().parents[1]
CONFIG_PATH = ROOT / "exercises" / "Cesko" / "rivers.json"
GEODATA = ROOT / "geodata"
PAGE_SIZE = 100
OUTPUT_FILES = ("cesko-rivers-1.geojson", "cesko-rivers-2.geojson")


def geometry_points(geometry):
    points = []
    def walk(value):
        if isinstance(value, (list, tuple)):
            if len(value) >= 2 and all(isinstance(part, (int, float)) for part in value[:2]):
                points.append((float(value[0]), float(value[1])))
            else:
                for part in value:
                    walk(part)
    walk((geometry or {}).get("coordinates", []))
    return points


def matched_item(feature, source, items):
    props = feature.get("properties") or {}
    raw = props.get(source.get("nameField")) or props.get("name")
    candidate_name = norm(raw)
    candidates = []
    for item in items:
        aliases = [item["name"], *(item.get("aliases") or [])]
        if candidate_name in {norm(alias) for alias in aliases}:
            candidates.append(item)
    if len(candidates) <= 1:
        return candidates[0] if candidates else None
    points = geometry_points(feature.get("geometry"))
    ranked = []
    for item in candidates:
        bounds = item.get("matchBounds")
        if not bounds:
            continue
        hits = sum(bounds[0] <= x <= bounds[2] and bounds[1] <= y <= bounds[3] for x, y in points)
        if hits:
            ranked.append((hits, item))
    ranked.sort(key=lambda pair: pair[0], reverse=True)
    if ranked and (len(ranked) == 1 or ranked[0][0] > ranked[1][0]):
        return ranked[0][1]
    return None


def download(source, label):
    remote = source.get("sourceUrl") or source["url"]
    print(f"Downloading {label}: {remote}", flush=True)
    features, offset = [], 0
    while True:
        params = dict(source.get("params") or {})
        params.update({"f": "geojson", "outSR": "4326", "returnGeometry": "true",
                       "resultRecordCount": PAGE_SIZE, "resultOffset": offset})
        page = request_json(remote, params)
        batch = page.get("features") or []
        if not batch:
            break
        features.extend(feature for feature in batch if feature.get("geometry"))
        offset += len(batch)
        if len(batch) < PAGE_SIZE and not page.get("exceededTransferLimit"):
            break
    if not features:
        raise RuntimeError(f"No geometries returned for {label}.")
    return features


def main():
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    sources = config.get("dataSources") or []
    targets = [GEODATA / name for name in OUTPUT_FILES]
    if (not refresh_required(targets) and len(sources) == 2
            and all(str(source.get("url", "")).startswith("/geodata/") for source in sources)):
        print("Czech rivers and water bodies are already local; set FORCE_GEODATA_REFRESH=1 to refresh.")
        return
    if len(sources) != 2:
        raise RuntimeError(f"Expected two ordered sources, found {len(sources)}.")

    output, covered = [], set()
    for index, source in enumerate(sources):
        raw_features = download(source, "river lines" if index == 0 else "water bodies")
        converted = []
        for feature in raw_features:
            item = matched_item(feature, source, config["items"])
            if not item:
                continue
            props = feature.get("properties") or {}
            converted.append({
                "type": "Feature",
                "properties": {
                    "name": item["name"],
                    "item_id": props.get(source.get("idField")) or feature.get("id") or props.get("OBJECTID"),
                    "item_type": "river" if index == 0 else "waterbody",
                },
                "geometry": feature["geometry"],
            })
            covered.add(item["name"])
        if not converted:
            raise RuntimeError(f"No exercise items matched source {index + 1}.")
        output.append({"type": "FeatureCollection", "features": converted})
        print(f"  Matched {len({f['properties']['name'] for f in converted})} exercise names; {len(converted)} geometries retained.")

    missing = [item["name"] for item in config["items"] if item["name"] not in covered]
    if missing:
        raise RuntimeError("No matching geometry for: " + ", ".join(missing))
    for target, data in zip(targets, output):
        atomic_write_json(target, data)
    for source, filename in zip(sources, OUTPUT_FILES):
        remote = source.get("sourceUrl") or source["url"]
        source["sourceUrl"] = remote
        source["url"] = "/geodata/" + filename
        source["format"] = "geojson"
    config["dataSources"] = sources
    config.pop("dataSource", None)
    atomic_write_json(CONFIG_PATH, config, indent=2)
    print(f"SUCCESS: all {len(config['items'])} exercise items covered by {len(output)} local GeoJSON files.")


if __name__ == "__main__":
    main()
