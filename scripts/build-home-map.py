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

def clip(ring, west, south, east, north):
    """Cut a ring to a longitude/latitude box (Sutherland-Hodgman)."""
    points = [p[:2] for p in ring]
    for axis, limit, keep_above in ((0, west, True), (0, east, False), (1, south, True), (1, north, False)):
        inside = lambda p: p[axis] >= limit if keep_above else p[axis] <= limit
        result = []
        for a, b in zip(points[-1:] + points[:-1], points):
            if inside(a) != inside(b):
                t = (limit - a[axis]) / (b[axis] - a[axis])
                result.append([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
            if inside(b):
                result.append(b)
        points = result
        if not points:
            return []
    return points + points[:1]

# Czech names; only these are asked, the rest of Europe is too small to tap on a phone.
EUROPE = {
    "Czechia": "Česko", "Slovakia": "Slovensko", "Poland": "Polsko", "Germany": "Německo", "Austria": "Rakousko",
    "Hungary": "Maďarsko", "France": "Francie", "Spain": "Španělsko", "Portugal": "Portugalsko", "Italy": "Itálie",
    "Switzerland": "Švýcarsko", "United Kingdom": "Spojené království", "Ireland": "Irsko", "Norway": "Norsko",
    "Sweden": "Švédsko", "Finland": "Finsko", "Iceland": "Island", "Denmark": "Dánsko", "Netherlands": "Nizozemsko",
    "Belgium": "Belgie", "Greece": "Řecko", "Romania": "Rumunsko", "Bulgaria": "Bulharsko", "Ukraine": "Ukrajina",
    "Belarus": "Bělorusko", "Lithuania": "Litva", "Latvia": "Lotyšsko", "Estonia": "Estonsko", "Croatia": "Chorvatsko",
    "Republic of Serbia": "Srbsko", "Russia": "Rusko",
}
EUROPE_BOX = (-25, 34, 45, 72)

def europe_quiz():
    features = []
    for feature in load("evropa-countries"):
        parts = [c for c in (clip(r, *EUROPE_BOX) for r in rings(feature["geometry"])) if c]
        if parts:
            features.append({"properties": feature["properties"], "geometry": {"type": "MultiPolygon", "coordinates": [[p] for p in parts]}})
    shapes, height = project(features, 1000, 1.8, 4)
    return {"height": height, "regions": [{"name": EUROPE.get(p["name"], ""), "d": d} for p, d in shapes if d]}

# Rough hand-drawn outlines: the site's data has no Australia, Oceania, Greenland or Antarctica.
def outline(text):
    ring = [[float(v) for v in point.split()] for point in text.split(",")]
    return ring + ring[:1]

AUSTRALIA = [outline(t) for t in (
    "114 -22,122 -18,126 -14,130 -15,132 -11,137 -12,136 -15,140 -18,142 -11,146 -19,153 -26,150 -37,145 -39,140 -38,135 -35,129 -32,123 -34,115 -35,113 -26",
    "145 -41,148 -41,147 -43,145 -43",
    "131 -1,138 -2,147 -6,151 -10,143 -9,138 -8,133 -4",
    "173 -35,178 -38,175 -41,173 -39",
    "173 -41,174 -42,171 -44,168 -46,167 -45,171 -42",
)]
GREENLAND = [outline("-73 78,-60 82,-32 84,-18 81,-20 70,-32 68,-42 61,-48 61,-54 67,-52 70,-58 76")]
ANTARCTICA = [outline("-180 -84,-150 -77,-100 -73,-75 -72,-62 -64,-57 -64,-61 -70,-40 -78,-10 -70,30 -69,60 -67,90 -66,120 -66,150 -69,170 -72,180 -78,180 -86,-180 -86")]
SOUTH_AMERICA = {"Argentina", "Bolivia", "Brazil", "Chile", "Colombia", "Ecuador", "Guyana", "Paraguay", "Peru", "Suriname", "Uruguay", "Venezuela"}
NOT_EUROPE = {"Turkey", "Kazakhstan", "Cyprus", "Armenia", "Azerbaijan", "Georgia", "Russia"}

def world_quiz():
    groups = {name: [] for name in ("Severní Amerika", "Jižní Amerika", "Evropa", "Afrika", "Asie", "Austrálie a Oceánie", "Antarktida")}
    for feature in load("evropa-countries"):
        name = feature["properties"]["name"]
        for ring in rings(feature["geometry"]):
            if name == "Russia":
                groups["Evropa"].append(clip(ring, -25, 34, 60, 85))
                groups["Asie"] += [clip(ring, 60, 34, 180, 85), clip(ring, -180, 34, -25, 85)]
            elif name not in NOT_EUROPE:
                cx, cy = sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
                if -25 <= cx <= 45 and 34 <= cy <= 82:
                    groups["Evropa"].append(ring)
                elif name == "France" and -60 < cx < -50:
                    groups["Jižní Amerika"].append(ring)
    for feature in load("asie-countries"):
        groups["Asie"] += rings(feature["geometry"])
    for feature in load("afrika-countries"):
        groups["Afrika"] += rings(feature["geometry"])
    for feature in load("amerika-countries"):
        key = "Jižní Amerika" if feature["properties"]["name"] in SOUTH_AMERICA else "Severní Amerika"
        groups[key] += rings(feature["geometry"])
    groups["Severní Amerika"] += GREENLAND
    groups["Austrálie a Oceánie"] += AUSTRALIA
    groups["Antarktida"] += ANTARCTICA
    features = [{"properties": {"name": n}, "geometry": {"type": "MultiPolygon", "coordinates": [[r] for r in group if r]}} for n, group in groups.items()]
    shapes, height = project(features, 1000, 1.2, 4)
    return {"height": height, "merged": True, "regions": [{"name": p["name"], "d": d} for p, d in shapes]}

data = {
    "quiz": {
        "eu": europe_quiz(),
        "world": world_quiz(),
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
