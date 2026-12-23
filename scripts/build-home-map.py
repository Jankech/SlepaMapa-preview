#!/usr/bin/env python3
"""Turn the large GeoJSON files into small SVG paths for the homepage (assets/home-map.js)."""
import json, math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def simplify(points, tol):
    if len(points) < 3:
        return points
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        (x1, y1), (x2, y2) = points[a], points[b]
        dx, dy = x2 - x1, y2 - y1
        length = math.hypot(dx, dy)
        best, index = 0, None
        for i in range(a + 1, b):
            x, y = points[i]
            d = abs(dy * (x - x1) - dx * (y - y1)) / length if length else math.hypot(x - x1, y - y1)
            if d > best:
                best, index = d, i
        if index is not None and best > tol:
            keep.add(index)
            stack += [(a, index), (index, b)]
    return [points[i] for i in sorted(keep)]

def rings(geometry):
    polygons = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    return [ring for polygon in polygons for ring in polygon]

def load(name):
    return json.loads((ROOT / "geodata" / f"{name}.geojson").read_text(encoding="utf-8"))["features"]

def project(features, width, tol, min_size, box=None):
    """Equirectangular projection fitted to `width`; `box` crops to (west, south, east, north)."""
    all_rings = []
    for feature in features:
        kept = []
        for ring in rings(feature["geometry"]):
            if box:
                cx = sum(p[0] for p in ring) / len(ring)
                cy = sum(p[1] for p in ring) / len(ring)
                if not (box[0] <= cx <= box[2] and box[1] <= cy <= box[3]):
                    continue
            kept.append(ring)
        all_rings.append(kept)
    points = [p for group in all_rings for ring in group for p in ring]
    west, east = min(p[0] for p in points), max(p[0] for p in points)
    south, north = min(p[1] for p in points), max(p[1] for p in points)
    if box:
        west, south, east, north = max(west, box[0]), max(south, box[1]), min(east, box[2]), min(north, box[3])
    squeeze = math.cos(math.radians((south + north) / 2))
    scale = width / ((east - west) * squeeze)
    shapes = []
    for feature, group in zip(features, all_rings):
        path = ""
        for ring in group:
            pts = [((p[0] - west) * squeeze * scale, (north - p[1]) * scale) for p in ring]
            if max(p[0] for p in pts) - min(p[0] for p in pts) < min_size:
                continue
            middle = len(pts) // 2
            pts = simplify(pts[:middle + 1], tol)[:-1] + simplify(pts[middle:], tol)
            path += "M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in pts[:-1]) + "Z"
        shapes.append((feature["properties"], path))
    return shapes, round((north - south) * scale)

def quiz(name, key, tol):
    shapes, height = project(load(name), 1000, tol, 3)
    return {"height": height, "regions": [{"name": props[key].replace("Hlavní město ", ""), "d": d} for props, d in shapes]}

def silhouette(name, box=None):
    shapes, height = project(load(name), 100, .7, 2.5, box)
    return {"height": height, "d": "".join(d for _, d in shapes)}

data = {
    "quiz": {
        "cz": quiz("cesko-regions-1", "NAZEV_NUTS", 1.6),
        "sk": quiz("slovakia-regions", "name", 1.6),
    },
    "shapes": {
        "Česko": silhouette("cesko-regions-1"),
        "Slovensko": silhouette("slovakia-regions"),
        "Evropa": silhouette("evropa-countries", (-25, 34, 45, 72)),
        "Afrika": silhouette("afrika-countries"),
        "Asie": silhouette("asie-countries", (25, -12, 150, 60)),
        "Amerika": silhouette("amerika-countries", (-170, -57, -30, 75)),
    },
}
out = ROOT / "assets" / "home-map.js"
out.write_text("window.HOME_MAP=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
print(out.stat().st_size, "bytes")
