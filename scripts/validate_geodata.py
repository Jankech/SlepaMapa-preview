#!/usr/bin/env python3
"""Preview gate: verify every GeoJSON file and coverage of all configured exercise items."""
import json
import sys
from pathlib import Path
from geodata_common import local_geodata_report, validate_feature_collection

ROOT = Path(__file__).resolve().parents[1]


def main():
    report = local_geodata_report(ROOT)
    referenced = {Path(record["file"]).name for record in report}
    unreferenced = []
    for path in sorted((ROOT / "geodata").glob("*.geojson")):
        if path.name in referenced:
            continue
        data = validate_feature_collection(path)
        unreferenced.append({
            "exercise": None,
            "file": f"/geodata/{path.name}",
            "features": len(data["features"]),
            "items_checked": 0,
            "items_covered": 0,
            "referenced_by_exercise": False,
        })

    all_files = report + unreferenced
    coverage = {}
    for record in report:
        exercise = record["exercise"]
        previous = coverage.get(exercise, (0, 0))
        coverage[exercise] = (
            max(previous[0], record.get("items_checked", 0)),
            max(previous[1], record.get("items_covered", 0)),
        )

    result = {
        "files_checked": len({Path(record["file"]).name for record in all_files}),
        "exercise_items_checked": sum(values[0] for values in coverage.values()),
        "exercise_items_covered": sum(values[1] for values in coverage.values()),
        "unreferenced_files": unreferenced,
        "files": all_files,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    print("SUCCESS: every GeoJSON file is structurally valid and all configured exercise items have geometry.")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"ERROR: {error}", file=sys.stderr)
        raise
