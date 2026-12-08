#!/usr/bin/env python3
"""Build deterministic GeoJSON optimization candidates without touching source data.

Requires Shapely 2.2.0. Candidates and a per-file comparison report are written to
geodata-preview/ by default; production geodata is never overwritten.
"""
import argparse
import json
import re
import shutil
from pathlib import Path

import shapely
from shapely import make_valid
from shapely.geometry import mapping, shape
from shapely.validation import explain_validity

KEEP_PROPERTY = re.compile(
    r"^(name.*|.*name.*|id|.*id|code|.*code|type|category|item_.*|source|abbr|number|iso.*|adm.*)$",
    re.IGNORECASE,
)


def round_nested(value, precision):
    if isinstance(value, dict):
        return {key: round_nested(item, precision) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [round_nested(item, precision) for item in value]
    if isinstance(value, float):
        return round(value, precision)
    return value


def optimize_feature(feature, tolerance, precision, required_properties=None):
    original = shape(feature["geometry"])
    if original.is_empty:
        raise ValueError("empty source geometry")
    source_invalid = not original.is_valid
    comparison_source = original
    precision_repaired = False

    # Invalid source geometries are flagged and kept unchanged in the candidate.
    # Valid geometries use fast deterministic Douglas-Peucker simplification.
    if source_invalid:
        simplified = original
        geometry_json = feature["geometry"]
        candidate = original
    else:
        simplified = original.simplify(tolerance, preserve_topology=False) if tolerance > 0 else original
        if simplified.is_empty:
            simplified = original
        if not simplified.is_valid:
            simplified = make_valid(simplified)
        if simplified.is_empty or not simplified.is_valid:
            raise ValueError("simplified geometry could not be repaired: " + explain_validity(simplified))

        geometry_json = round_nested(mapping(simplified), precision)
        candidate = shape(geometry_json)
        if candidate.is_empty:
            candidate = simplified
            geometry_json = mapping(candidate)
            precision_repaired = True
        elif not candidate.is_valid:
            candidate = make_valid(candidate)
            if candidate.is_empty or not candidate.is_valid:
                raise ValueError("precision-reduced geometry could not be repaired: " + explain_validity(candidate))
            geometry_json = mapping(candidate)
            precision_repaired = True

    properties = feature.get("properties") or {}
    required = {str(key).lower() for key in (required_properties or set())}
    kept = {
        key: value for key, value in properties.items()
        if (KEEP_PROPERTY.match(str(key)) or str(key).lower() in required) and value is not None
    }
    if "name" in properties:
        kept["name"] = properties["name"]
    result = {
        "type": "Feature",
        **({"id": feature["id"]} if feature.get("id") is not None else {}),
        "properties": kept,
        "geometry": geometry_json,
    }
    return result, original, comparison_source, candidate, source_invalid, precision_repaired


def process(path, output_dir, original_dir, tolerance, precision, required_properties=None):
    source = json.loads(path.read_text(encoding="utf-8"))
    if source.get("type") != "FeatureCollection" or not isinstance(source.get("features"), list):
        raise ValueError(f"{path}: not a FeatureCollection")

    print(f"Processing {path.name}: {len(source['features'])} features", flush=True)
    optimized, distances, hit_tests = [], [], []
    invalid_sources, precision_repairs, type_changes = 0, 0, 0
    for feature in source["features"]:
        result, original, comparison_source, candidate, source_invalid, precision_repaired = optimize_feature(
            feature, tolerance, precision, required_properties
        )
        optimized.append(result)
        invalid_sources += int(source_invalid)
        precision_repairs += int(precision_repaired)
        type_changes += int(original.geom_type != candidate.geom_type)
        if source_invalid:
            distances.append(0)
            continue
        distances.append(comparison_source.hausdorff_distance(candidate))
        probe = comparison_source.representative_point()
        if comparison_source.geom_type in ("Polygon", "MultiPolygon"):
            hit_tests.append(candidate.covers(probe))
        else:
            hit_tests.append(candidate.distance(probe) <= max(tolerance * 2, 10 ** (-precision) * 2))

    output = dict(source)
    output["features"] = optimized
    output_dir.mkdir(parents=True, exist_ok=True)
    original_dir.mkdir(parents=True, exist_ok=True)
    target = output_dir / path.name
    target.write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    original_target = original_dir / path.name
    if not original_target.exists():
        shutil.copyfile(path, original_target)

    original_size, optimized_size = path.stat().st_size, target.stat().st_size
    result = {
        "file": path.name,
        "features": len(optimized),
        "original_bytes": original_size,
        "optimized_bytes": optimized_size,
        "saved_bytes": original_size - optimized_size,
        "reduction_percent": round((1 - optimized_size / original_size) * 100, 2) if original_size else 0,
        "max_hausdorff_degrees": max(distances, default=0),
        "source_invalid_features": invalid_sources,
        "hit_test_skipped_invalid_features": invalid_sources,
        "precision_repaired_features": precision_repairs,
        "geometry_type_changes": type_changes,
        "hit_test_probes": len(hit_tests),
        "hit_test_preserved": sum(hit_tests),
        "hit_test_preserved_percent": round(sum(hit_tests) / len(hit_tests) * 100, 2) if hit_tests else 100,
    }
    print(f"Finished {path.name}: {result['reduction_percent']}% smaller; "
          f"{result['hit_test_preserved_percent']}% hit-test probes preserved", flush=True)
    return result


def configured_properties(root):
    """Preserve every source property explicitly referenced by an exercise config."""
    required = {}
    exercise_root = root / "exercises"
    for config_path in sorted(exercise_root.glob("*/*.json")):
        if config_path.name.startswith("_") or config_path.name == "index.json":
            continue
        config = json.loads(config_path.read_text(encoding="utf-8"))
        sources = config.get("dataSources") or ([config["dataSource"]] if config.get("dataSource") else [])
        for source in sources:
            url = str(source.get("url", ""))
            if not url.startswith("/geodata/"):
                continue
            keys = {source.get(field) for field in (
                "nameField", "idField", "codeField", "itemIdField", "itemTypeField",
                "categoryField", "styleField", "labelField", "matchField"
            )}
            required.setdefault(Path(url).name, set()).update(key for key in keys if key)
    return required


def write_viewer(path, file_names):
    options = "".join(f'<option value="{name}">{name}</option>' for name in file_names)
    html = """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GeoJSON optimization preview</title><link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>body{font:14px system-ui;margin:16px}#map{height:78vh;border:1px solid #ccd}label{margin-right:12px}</style>
<h1>GeoJSON optimization preview</h1><p>Toggle source and optimized geometry. Serve this folder over HTTP (for example: python -m http.server).</p>
<label>File <select id="file">""" + options + """</select></label>
<label><input id="source" type="checkbox" checked> Source</label><label><input id="candidate" type="checkbox" checked> Optimized</label><div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script>
const map=L.map('map');L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap'}).addTo(map);
let a,b;async function load(){if(a)map.removeLayer(a);if(b)map.removeLayer(b);const name=document.querySelector('#file').value;
const [src,opt]=await Promise.all([fetch('original/'+name).then(r=>r.json()),fetch('optimized/'+name).then(r=>r.json())]);
a=L.geoJSON(src,{style:{color:'#d33',weight:2,fillOpacity:.08}});b=L.geoJSON(opt,{style:{color:'#1675c5',weight:2,fillOpacity:.08}});
if(document.querySelector('#source').checked)a.addTo(map);if(document.querySelector('#candidate').checked)b.addTo(map);
const bounds=L.featureGroup([a,b]).getBounds();if(bounds.isValid())map.fitBounds(bounds.pad(.05));}
document.querySelector('#file').addEventListener('change',load);document.querySelector('#source').addEventListener('change',load);document.querySelector('#candidate').addEventListener('change',load);load();
</script></html>"""
    path.write_text(html, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path("."))
    parser.add_argument("--input-dir", type=Path, default=Path("geodata"))
    parser.add_argument("--output-dir", type=Path, default=Path("geodata-preview/optimized"))
    parser.add_argument("--original-dir", type=Path, default=Path("geodata-preview/original"))
    parser.add_argument("--report", type=Path, default=Path("geodata-preview/report.json"))
    parser.add_argument("--tolerance", type=float, default=0.00005)
    parser.add_argument("--precision", type=int, default=5)
    args = parser.parse_args()
    if args.tolerance < 0 or not 0 <= args.precision <= 8:
        parser.error("tolerance must be non-negative and precision must be 0..8")

    files = sorted(args.input_dir.glob("*.geojson"))
    if not files:
        raise SystemExit(f"No GeoJSON files found in {args.input_dir}")
    required_by_file = configured_properties(args.root)
    report = [
        process(path, args.output_dir, args.original_dir, args.tolerance, args.precision,
                required_by_file.get(path.name, set()))
        for path in files
    ]
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps({
        "tolerance": args.tolerance,
        "precision": args.precision,
        "simplification": "Douglas-Peucker + candidate make_valid; invalid source geometry is unchanged",
        "shapely_version": shapely.__version__,
        "geos_version": shapely.geos_version_string,
        "files": report,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_viewer(args.report.parent / "compare.html", [path.name for path in files])
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if any(item["hit_test_preserved_percent"] < 100 for item in report):
        raise SystemExit("Hit-test probe regression: inspect the report and compare.html before adopting candidates.")


if __name__ == "__main__":
    main()
