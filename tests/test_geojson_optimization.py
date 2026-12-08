import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "optimize_geojson.py"
SPEC = importlib.util.spec_from_file_location("optimize_geojson", SCRIPT)
OPT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(OPT)


class GeoJSONOptimizationTests(unittest.TestCase):
    def test_simplification_keeps_geometry_valid_and_matching_properties(self):
        feature = {
            "type": "Feature",
            "properties": {"name": "Test polygon", "item_id": 7, "unused_payload": "x" * 100},
            "geometry": {"type": "Polygon", "coordinates": [[[0.000001, 0.000001],
                [1.000001, 0.000001], [1.000001, 1.000001], [0.000001, 1.000001],
                [0.000001, 0.000001]]]}
        }
        result, original, comparison_source, candidate, repaired, precision_repaired = OPT.optimize_feature(feature, 0.0001, 5)
        self.assertTrue(candidate.is_valid)
        self.assertFalse(repaired)
        self.assertEqual(result["properties"]["name"], "Test polygon")
        self.assertEqual(result["properties"]["item_id"], 7)
        self.assertNotIn("unused_payload", result["properties"])
        self.assertLessEqual(original.hausdorff_distance(candidate), 0.0002)

    def test_config_required_properties_are_preserved(self):
        feature = {"type": "Feature", "properties": {"NAZEV_NUTS": "Kraj", "KOD_NUTS3": "CZ010", "unused": "drop"},
                   "geometry": {"type": "Point", "coordinates": [14.4, 50.1]}}
        result, _, _, _, _, _ = OPT.optimize_feature(feature, 0, 5, {"NAZEV_NUTS", "KOD_NUTS3"})
        self.assertEqual(result["properties"]["NAZEV_NUTS"], "Kraj")
        self.assertEqual(result["properties"]["KOD_NUTS3"], "CZ010")
        self.assertNotIn("unused", result["properties"])

    def test_invalid_source_polygon_is_reported_and_left_unchanged(self):
        feature = {"type": "Feature", "properties": {"name": "Bow tie"},
                   "geometry": {"type": "Polygon", "coordinates": [[[0,0],[1,1],[1,0],[0,1],[0,0]]]}}
        result, original, comparison_source, candidate, repaired, precision_repaired = OPT.optimize_feature(feature, 0, 5)
        self.assertFalse(original.is_valid)
        self.assertTrue(repaired)
        self.assertFalse(candidate.is_valid)
        self.assertEqual(result["geometry"], feature["geometry"])
        self.assertEqual(result["properties"]["name"], "Bow tie")

    def test_process_reports_size_and_hit_test_counts(self):
        import json
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "sample.geojson"
            source.write_text(json.dumps({"type": "FeatureCollection", "features": [{
                "type": "Feature", "properties": {"name": "P"},
                "geometry": {"type": "Polygon", "coordinates": [[[0,0],[1,0],[1,1],[0,1],[0,0]]]}
            }]}), encoding="utf-8")
            report = OPT.process(source, root / "optimized", root / "original", 0.0001, 5)
            self.assertEqual(report["features"], 1)
            self.assertEqual(report["hit_test_preserved_percent"], 100)
            self.assertTrue((root / "optimized" / "sample.geojson").is_file())


if __name__ == "__main__":
    unittest.main()
