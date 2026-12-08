import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from geodata_common import atomic_write_json, local_geodata_report, norm, refresh_required


class GeodataCommonTests(unittest.TestCase):
    def test_normalization_ignores_diacritics_and_punctuation(self):
        self.assertEqual(norm("České-Budějovice"), "ceske budejovice")

    def test_atomic_json_write_is_utf8_and_deterministic(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "nested" / "data.json"
            atomic_write_json(target, {"name": "Řeka", "values": [1, 2]})
            first = target.read_text(encoding="utf-8")
            atomic_write_json(target, {"name": "Řeka", "values": [1, 2]})
            self.assertEqual(first, target.read_text(encoding="utf-8"))
            self.assertFalse(list(target.parent.glob("*.tmp")))

    def test_refresh_checks_every_expected_file(self):
        with tempfile.TemporaryDirectory() as directory:
            first, second = Path(directory) / "a", Path(directory) / "b"
            first.write_text("ok")
            self.assertTrue(refresh_required([first, second]))
            second.write_text("ok")
            self.assertFalse(refresh_required([first, second]))

    def test_local_geodata_report_checks_canonical_names_aliases_and_codes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            exercise_dir, geo_dir = root / "exercises" / "Test", root / "geodata"
            exercise_dir.mkdir(parents=True)
            geo_dir.mkdir()
            config = {"id": "test", "items": [
                {"name": "Vltava"},
                {"name": "Alžírsko", "aliases": ["Algeria"]},
                {"name": "Kraj", "code": "CZ010"}
            ], "dataSource": {"url": "/geodata/test.geojson", "nameField": "name", "codeField": "iso3"}}
            (exercise_dir / "test.json").write_text(json.dumps(config), encoding="utf-8")
            collection = {"type": "FeatureCollection", "features": [
                {"type": "Feature", "properties": {"name": "Vltava"}, "geometry": {"type": "Point", "coordinates": [14, 50]}},
                {"type": "Feature", "properties": {"name": "Algeria"}, "geometry": {"type": "Point", "coordinates": [3, 28]}},
                {"type": "Feature", "properties": {"name": "Prague region", "iso3": "CZ010"}, "geometry": {"type": "Point", "coordinates": [14, 50]}}
            ]}
            (geo_dir / "test.geojson").write_text(json.dumps(collection), encoding="utf-8")
            report = local_geodata_report(root)
            self.assertEqual(len(report), 1)
            self.assertEqual(report[0]["items_covered"], 3)


if __name__ == "__main__":
    unittest.main()
