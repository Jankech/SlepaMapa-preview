#!/usr/bin/env python3
"""Build a deterministic crawlable catalog and one static page per exercise."""
import json
import re
import subprocess
import unicodedata
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXERCISES = ROOT / "exercises"
BASE = "https://slepa-mapa.cz"
START = "<!-- EXERCISE_CATALOG_START -->"
END = "<!-- EXERCISE_CATALOG_END -->"
ORDER = ["Cesko", "Slovensko", "Evropa", "Afrika", "Asie", "Amerika", "Svet"]
LABELS = {"Cesko":"Česko","Slovensko":"Slovensko","Evropa":"Evropa","Afrika":"Afrika","Asie":"Asie","Amerika":"Amerika","Svet":"Svět"}
GENITIVE = {"Česko":"Česka","Česká republika":"České republiky","Evropa":"Evropy","Afrika":"Afriky","Asie":"Asie","Amerika":"Ameriky","Slovensko":"Slovenska","Svět":"světa"}

def slugify(value):
    value = unicodedata.normalize("NFKD", str(value))
    value = "".join(c for c in value if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "-", value.lower().strip()).strip("-")

def text(value):
    return escape(str(value or ""), quote=True)

def created_at(path, config):
    """Use the original Git add timestamp, not later edits to an exercise."""
    try:
        result = subprocess.run(
            ["git", "log", "--follow", "--diff-filter=A", "--format=%aI", "--", path.relative_to(ROOT).as_posix()],
            cwd=ROOT, check=True, capture_output=True, text=True,
        )
        dates = [line.strip() for line in result.stdout.splitlines() if line.strip()]
        if dates:
            return dates[-1]
    except (OSError, subprocess.CalledProcessError):
        pass
    return config.get("createdAt") or None

def replace_div_contents(source, div_id, replacement):
    marker = re.search(r'<div\b[^>]*\bid=["\']' + re.escape(div_id) + r'["\'][^>]*>', source)
    if not marker:
        raise ValueError(f"Missing required DOM hook: {div_id}")
    token = re.compile(r'<div\b[^>]*>|</div\s*>', re.I)
    depth = 1
    for match in token.finditer(source, marker.end()):
        depth += 1 if match.group(0).lower().startswith("<div") else -1
        if depth == 0:
            return source[:marker.end()] + replacement + source[match.start():]
    raise ValueError(f"Unclosed div: {div_id}")

def set_meta(html, pattern, replacement):
    result, count = re.subn(pattern, replacement, html, count=1, flags=re.S)
    if count != 1:
        raise ValueError(f"Expected exactly one metadata match: {pattern}")
    return result

def replace_header(html, replacement):
    result, count = re.subn(r'<header\b[^>]*>.*?</header>', replacement, html, count=1, flags=re.S)
    if count != 1:
        raise ValueError("Expected exactly one header element")
    return result

def build():
    items = []
    for path in sorted(EXERCISES.glob("*/*.json")):
        if path.name.startswith("_") or path.name == "index.json":
            continue
        config = json.loads(path.read_text(encoding="utf-8"))
        if config.get("hidden"):
            continue
        category = path.parent.name
        rel = path.relative_to(EXERCISES).as_posix()
        region = config.get("region") or LABELS.get(category, category)
        region_genitive = GENITIVE.get(region, region)
        title = config.get("title") or config.get("appTitle") or path.stem.replace("-", " ").title()
        slug = slugify(config.get("slug") or path.stem)
        if not slug:
            raise ValueError(f"Invalid slug: {path}")
        category_slug = slugify(category)
        url_path = f"/{category_slug}/{slug}/"
        seo_title = config.get("seoTitle") or f"{title} {region_genitive} – slepá mapa online | Slepá mapa"
        seo_h1 = config.get("seoH1") or config.get("seoTitle") or f"{title} {region_genitive} – slepá mapa"
        # Always generate natural Czech for countries/capitals; legacy JSON
        # descriptions must not override the SEO wording.
        if title.casefold() == "státy":
            description = f"Procvičte si státy {region_genitive} na interaktivní slepé mapě. Zdarma a bez registrace."
        elif title.casefold() == "hlavní města":
            description = f"Procvičte si hlavní města {region_genitive} na interaktivní slepé mapě. Zdarma a bez registrace."
        else:
            description = config.get("seoDescription") or config.get("description") or f"Procvičte si {title.lower()} – {region_genitive} na interaktivní slepé mapě. Zdarma a bez registrace."
        if config.get("recommendedGrade"):
            description = description.rstrip(".") + f" Doporučeno: {config['recommendedGrade']}."
        items.append({
            "id": config.get("id") or rel.removesuffix(".json"), "title": title, "appTitle": config.get("appTitle") or title, "file": rel,
            "slug": slug, "category": category, "categorySlug": category_slug,
            "route": url_path, "url": url_path, "canonical": BASE + url_path,
            "description": description, "seoTitle": seo_title, "seoH1": seo_h1,
            "seoDescription": description, "recommendedGrade": config.get("recommendedGrade"),
            "region": region, "itemCount": len(config.get("items", [])),
            "easyCount": sum(1 for entry in config.get("items", []) if entry.get("difficulty") == "easy"),
            "hasDifficultyLevels": 0 < sum(1 for entry in config.get("items", []) if entry.get("difficulty") == "easy") < len(config.get("items", [])),
            "createdAt": created_at(path, config),
        })

    rank = {name:i for i,name in enumerate(ORDER)}
    items.sort(key=lambda x:(rank.get(x["category"],999),x["title"].casefold()))
    urls = [x["url"] for x in items]
    if len(set(urls)) != len(urls):
        raise ValueError("Duplicate exercise URL slug detected")
    category_ids = list(dict.fromkeys(x["category"] for x in items))
    catalog = {"version":2,"categories":[{"id":n,"title":LABELS.get(n,n)} for n in category_ids],"exercises":items}
    (EXERCISES/"index.json").write_text(json.dumps(catalog,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")

    homepage_path = ROOT/"index.html"
    template_path = ROOT/"templates"/"index.html"
    if not template_path.is_file():
        raise FileNotFoundError(f"Clean source template is missing: {template_path}")
    # Never use generated index.html as an input: every output starts from this
    # immutable, catalogue-free source template.
    template = template_path.read_text(encoding="utf-8")
    template = replace_div_contents(template, "exerciseCatalog", "")
    cards = []
    for category in catalog["categories"]:
        group = [x for x in items if x["category"] == category["id"]]
        if not group:
            continue
        group_cards = "".join(
            f'<article class="exercise-card">'
            f'<a class="exercise-card-primary" href="{text(x["url"])}?difficulty=hard" aria-label="Otevřít cvičení: {text(x["title"])}"></a>'
            f'<strong>{text(x["title"])}</strong>'
            f'<span>{text(x["description"])}</span><div class="exercise-card-actions">'
            + (
                f'<a class="exercise-card-button exercise-card-button--easy" href="{text(x["url"])}?difficulty=easy">Lehké <span>{x["easyCount"]}</span></a>'
                f'<a class="exercise-card-button exercise-card-button--hard" href="{text(x["url"])}?difficulty=hard">Vše <span>{x["itemCount"]}</span></a>'
                if x["hasDifficultyLevels"] else
                f'<a class="exercise-card-button exercise-card-button--single" href="{text(x["url"])}">Hrát</a>'
            )
            + '</div></article>'
            for x in group
        )
        cards.append(f'<section class="catalog-category"><h2 class="catalog-heading">{text(category["title"])} <small>{len(group)} cvičení</small></h2><div class="catalog-grid">{group_cards}</div></section>')
    catalog_html = START + "".join(cards) + END
    template = template.replace('<div id="exerciseCatalog" aria-live="polite"></div>', '<div id="exerciseCatalog" aria-live="polite">'+catalog_html+'</div>', 1)
    template = set_meta(template, r'<title>.*?</title>', '<title>Slepá mapa online – zeměpisná cvičení zdarma | Slepá mapa</title>')
    template = set_meta(template, r'<meta name="description"[^>]*>', '<meta name="description" content="Procvičujte zeměpis na interaktivních slepých mapách. Státy, hlavní města, kontinenty, řeky, pohoří a další. Zdarma a bez registrace.">')
    template = set_meta(template, r'<link rel="canonical"[^>]*>', '<link rel="canonical" href="https://slepa-mapa.cz/">')
    template = set_meta(template, r'<meta name="robots"[^>]*>', '<meta name="robots" content="index,follow">')
    homepage_path.write_text(template,encoding="utf-8")

    # Exercise pages use the same application shell but never carry the homepage catalog.
    exercise_template = replace_div_contents(template, "exerciseCatalog", "")
    exercise_template = re.sub(r"<!-- HOME_HIGHLIGHTS_START -->.*?<!-- HOME_HIGHLIGHTS_END -->\s*", "", exercise_template, count=1, flags=re.S)
    exercise_template = exercise_template.replace('<script src="/assets/home-highlights.js" defer></script>', "")
    exercise_template = re.sub(r'<details class="exercise-selector" id="exerciseSelector"[^>]*>.*?</details>', '<div id="exerciseCatalog" aria-live="polite"></div>', exercise_template, count=1, flags=re.S)
    exercise_template = re.sub(r'<section class="popular-exercises">.*?</section>', "", exercise_template, count=1, flags=re.S)
    # Exercise pages show the map, not the homepage slogan.
    exercise_template = set_meta(exercise_template, r'<!-- HOME_HERO_START -->.*?<!-- HOME_HERO_END -->\s*', "")
    exercise_template = exercise_template.replace('<body class="home">', '<body class="exercise">', 1)
    exercise_template = exercise_template.replace('/assets/home.css', '/assets/exercise.css', 1)
    for asset in ('<script src="/assets/home-map.js" defer></script>\n', '<script src="/assets/home.js" defer></script>\n'):
        exercise_template = exercise_template.replace(asset, "", 1)
    exercise_template = set_meta(exercise_template, r'(?<=id="setupStatus" role="status">)[^<]*', "Načítám mapu…")
    for item in items:
        page = exercise_template
        if item["category"] == "Slovensko":
            page = page.replace('<html lang="cs">', '<html lang="sk">', 1)
        page = set_meta(page, r'<title>.*?</title>', f'<title>{text(item["seoTitle"])}</title>')
        page = set_meta(page, r'<meta name="description"[^>]*>', f'<meta name="description" content="{text(item["seoDescription"])}">')
        page = set_meta(page, r'<link rel="canonical"[^>]*>', f'<link rel="canonical" href="{text(item["canonical"])}">')
        page = set_meta(page, r'<meta property="og:title"[^>]*>', f'<meta property="og:title" content="{text(item["seoTitle"])}">')
        page = set_meta(page, r'<meta property="og:description"[^>]*>', f'<meta property="og:description" content="{text(item["seoDescription"])}">')
        page = set_meta(page, r'<meta property="og:url"[^>]*>', f'<meta property="og:url" content="{text(item["canonical"])}">')
        page = replace_header(page, f'<header class="exercise-header"><a class="back-link" href="/">← Cvičení Slepá mapa</a><h1>{text(item["seoH1"])}</h1></header>')
        intro = f'<details class="seo-details"><summary>O tomto cvičení</summary><p>{text(item["seoDescription"])}</p>'
        if item.get("recommendedGrade"):
            intro += f'<p>Doporučeno: {text(item["recommendedGrade"])}</p>'
        related = [x for x in items if x["category"] == item["category"] and x["file"] != item["file"]][:4]
        if related:
            intro += '<nav aria-label="Další cvičení v této oblasti"><p>Další cvičení:</p><ul>'
            intro += "".join(f'<li><a href="{text(x["url"])}">{text(x["title"])}</a></li>' for x in related)
            intro += '</ul></nav>'
        intro += '<p><a href="/">← Všechna cvičení</a></p></details>'
        page = page.replace('</main>', '</main>\n'+intro,1)
        config = f'<script>window.SLEPAMAPA_EXERCISE_FILE={json.dumps(item["file"],ensure_ascii=False)};</script>\n'
        page = page.replace('<script src="/assets/app.js" defer></script>',config+'<script src="/assets/app.js" defer></script>',1)
        target = ROOT/item["url"].strip("/")/"index.html"
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_text(page,encoding="utf-8")

    # Remove stale generated exercise directories only in public region roots.
    # Never touch /exercises/, which contains the authoritative source JSON.
    generated = {x["url"]: ROOT/x["url"].strip("/")/"index.html" for x in items}
    region_roots = {ROOT/x["categorySlug"] for x in items}
    import shutil
    for region_root in region_roots:
        if region_root.is_dir():
            for candidate in region_root.iterdir():
                route = "/" + candidate.relative_to(ROOT).as_posix() + "/"
                if candidate.is_dir() and route not in generated and (candidate/"index.html").is_file():
                    shutil.rmtree(candidate)

    # Fail the build on stale links, missing pages or inconsistent canonical paths.
    stale_patterns = ("/regions/", "/natural-regions/", "/rivers/", "/continents/", "/oceans/", "/zeme/")
    for url, target in generated.items():
        if not target.is_file():
            raise ValueError(f"Missing generated exercise page: {url}")
    for source in [homepage_path] + [p for p in generated.values()]:
        html = source.read_text(encoding="utf-8")
        for href in re.findall(r'<a\b[^>]*href=["\']([^"\']+)', html):
            if any(stale in href for stale in stale_patterns):
                raise ValueError(f"Forbidden stale URL in generated navigation ({source}): {href}")
            route_href = href.split("?", 1)[0]
            if route_href.startswith(("/cesko/", "/evropa/", "/afrika/", "/asie/", "/amerika/", "/svet/")):
                if route_href not in urls:
                    raise ValueError(f"Exercise href is not present in exercises/index.json ({source}): {href}")
                target_for_href = generated.get(route_href)
                if target_for_href is None or not target_for_href.is_file():
                    raise ValueError(f"Exercise href has no physical generated index.html ({source}): {href}")
        if source != homepage_path and "catalog-category" in html:
            raise ValueError(f"Exercise page contains homepage catalog: {source}")
        if source != homepage_path:
            canonical = re.search(r'<link rel="canonical" href="([^"]+)"', html)
            if not canonical or canonical.group(1) != BASE + next(u for u,p in generated.items() if p == source):
                raise ValueError(f"Canonical mismatch in {source}")

    # Build the standalone, indexable free-map request page from its own template.
    request_template_path = ROOT/"templates"/"request-map.html"
    if not request_template_path.is_file():
        raise FileNotFoundError(f"Request page template is missing: {request_template_path}")
    request_page = request_template_path.read_text(encoding="utf-8")
    request_dir = ROOT/"pozadej-o-mapu"
    request_dir.mkdir(parents=True, exist_ok=True)
    (request_dir/"index.html").write_text(request_page, encoding="utf-8")

    # Retire the duplicate create-map landing page; requests and SEO copy live
    # on the established /pozadej-o-mapu/ URL.
    create_dir = ROOT/"vytvorit-slepou-mapu"
    if create_dir.exists():
        import shutil
        shutil.rmtree(create_dir)

    sitemap_urls = [BASE+"/", BASE+"/pozadej-o-mapu/"] + [x["canonical"] for x in items]
    sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    sitemap += "".join(f"  <url><loc>{text(url)}</loc></url>\n" for url in sitemap_urls) + "</urlset>\n"
    (ROOT/"sitemap.xml").write_text(sitemap,encoding="utf-8")

    # Final cross-artifact validation against the written catalogue.
    written = json.loads((EXERCISES/"index.json").read_text(encoding="utf-8"))["exercises"]
    sitemap_text = (ROOT/"sitemap.xml").read_text(encoding="utf-8")
    homepage_html = homepage_path.read_text(encoding="utf-8")
    request_html = (request_dir/"index.html").read_text(encoding="utf-8")
    if '<link rel="canonical" href="https://slepa-mapa.cz/pozadej-o-mapu/">' not in request_html:
        raise ValueError("Request page canonical URL is missing or incorrect")
    if '<meta name="robots" content="index,follow">' not in request_html:
        raise ValueError("Request page must be indexable")
    if sitemap_text.count("<loc>https://slepa-mapa.cz/pozadej-o-mapu/</loc>") != 1:
        raise ValueError("Request page must appear exactly once in sitemap")
    stale_routes = ("/regions/", "/natural-regions/", "/rivers/", "/continents/", "/oceans/", "/zeme/")
    for item in written:
        url, canonical = item["url"], item["canonical"]
        if canonical != BASE + url:
            raise ValueError(f"Catalogue URL/canonical mismatch: {url}")
        if f'href="{text(url)}"' not in homepage_html and f'href="{text(url)}?' not in homepage_html:
            raise ValueError(f"Homepage must contain a crawlable href for {url}")
        if sitemap_text.count(f"<loc>{text(canonical)}</loc>") != 1:
            raise ValueError(f"Sitemap must contain exactly one canonical for {url}")
        page_path = ROOT/url.strip("/")/"index.html"
        if not page_path.is_file():
            raise ValueError(f"Missing physical page for {url}")
        page = page_path.read_text(encoding="utf-8")
        canonical_match = re.search(r'<link rel="canonical" href="([^"]+)"', page)
        expected_config = "window.SLEPAMAPA_EXERCISE_FILE=" + json.dumps(item["file"], ensure_ascii=False)
        if not canonical_match or canonical_match.group(1) != canonical:
            raise ValueError(f"Generated page canonical mismatch: {url}")
        if expected_config not in page:
            raise ValueError(f"Generated page config mismatch: {url}")
        if 'class="seo-details"' not in page or 'class="seo-intro"' in page:
            raise ValueError(f"Exercise SEO details missing or incorrectly placed: {url}")
        if '<div id="exerciseCatalog" aria-live="polite"></div>' not in page or "catalog-category" in page:
            raise ValueError(f"Exercise page must have an empty catalogue hook: {url}")

    for output in [homepage_path] + list(generated.values()):
        html = output.read_text(encoding="utf-8")
        for stale in stale_routes:
            if stale in html:
                raise ValueError(f"Forbidden stale route {stale} in {output}")
    (ROOT/"robots.txt").write_text("User-agent: *\nAllow: /\n\nSitemap: https://slepa-mapa.cz/sitemap.xml\n",encoding="utf-8")
    (ROOT/"404.html").write_text('''<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stránka nenalezena | Slepá mapa</title><meta name="robots" content="noindex,follow"><link rel="stylesheet" href="/assets/styles.css"></head><body><header><h1>Slepá mapa</h1></header><main class="setup"><aside><section class="landing"><div class="hero-copy"><h2>Stránka nebyla nalezena</h2><p>Požadované cvičení nebo stránka neexistuje.</p><p><a href="/" style="color:white">← Zpět na všechna cvičení</a></p></div></section></aside></main></body></html>''',encoding="utf-8")
    print(f"Built {len(items)} exercise pages, sitemap ({len(sitemap_urls)} URLs), robots.txt and 404.html")

if __name__ == "__main__":
    build()
