# SlepáMapa

Interaktivní webová aplikace pro procvičování zeměpisu na slepých mapách. Produkční web: [https://slepa-mapa.cz](https://slepa-mapa.cz).

## Aktuální stav

- Aplikace: **v2.1.2** (verze se zobrazuje v patičce aplikace).
- **19 cvičení** v kategoriích Česko, Slovensko, Evropa, Afrika, Asie, Amerika a Svět.
- Dva režimy: **Najdi položku na mapě** a **Klikni a pojmenuj**.
- Každé cvičení má vlastní JSON konfiguraci v `exercises/`.
- Geometrická data jsou ukládána lokálně v `geodata/`, aby běh cvičení nebyl závislý na dostupnosti externích geografických API.
- Veřejné stránky cvičení mají čisté URL, vlastní metadata, canonical adresu a jsou zahrnuté v sitemapě.

## Vývoj a vydávání

Veškerý běžný vývoj probíhá na větvi **`develop`**.

1. Změny kódu, konfigurací a dat připravujte na `develop`.
2. GitHub Actions podle změněných souborů spouští generování katalogu, stahování potřebných geografických dat nebo nasazení Workeru.
3. Ověřte změny na Preview.
4. Do `main` se změny dostávají pouze při výslovném rozhodnutí vydat novou produkční verzi.

`main` je stabilní produkční větev. Nepoužívejte ji pro běžné opravy ani vývoj.

## Struktura projektu

| Cesta | Účel |
|---|---|
| `index.html` | Vstupní stránka a veřejný katalog cvičení |
| `templates/index.html` | Čistá výchozí šablona; zdroj pro generování veřejných HTML stránek |
| `assets/app.js` | Hlavní aplikace: načítání cvičení, mapa, režimy, odpovědi a náhledy |
| `assets/styles.css` | Styly aplikace |
| `assets/logo.svg`, `favicon.svg` | Grafické prvky |
| `exercises/**/*.json` | Autoritativní konfigurace jednotlivých cvičení |
| `exercises/index.json` | Automaticky generovaný katalog cvičení |
| `geodata/*.geojson` | Lokální mapové geometrie |
| `scripts/build-exercise-catalog.py` | Generování katalogu, SEO stránek, sitemap, robots.txt a 404 |
| `scripts/download-*.py`, `scripts/localize-*.py` | Stažení a lokalizace geografických dat |
| `analytics.js`, `analytics-config.js` | Odesílání anonymizovaných údajů o průběhu cvičení a zpráv |
| `leaderboard.js` | Žebříček výsledků |
| `admin.html` | Administrace analytiky a správy uložených dat |
| `worker/src/index.js` | Cloudflare Worker: analytika, žebříček, zprávy a e-mailové notifikace |
| `worker/wrangler.toml` | Konfigurace Cloudflare Workeru a KV bindingu |

### Konfigurace cvičení

Každé cvičení je samostatný JSON soubor v příslušné podsložce `exercises/`, například:

- `exercises/Cesko/regions.json`
- `exercises/Slovensko/kraje.json`
- `exercises/Evropa/zeme.json`
- `exercises/Svet/continents.json`

Konfigurace určuje metadata, položky, mapové zobrazení a zdroje geometrií. Vycházejte z `exercises/TEMPLATE.json`. Podporované volby se mohou lišit podle typu geometrie a cvičení; při přidávání nových vlastností ověřte jejich zpracování v `assets/app.js`.

Geometrie může být načítána z lokálního souboru v `/geodata/` nebo z podporovaného vzdáleného zdroje. Pro stabilní provoz preferujte lokální GeoJSON. U každé položky ověřte, že existuje odpovídající geometrie a že názvy/aliasy odpovídají konfiguraci.

### Generování veřejných stránek

Spusťte z kořene repozitáře:

```bash
python scripts/build-exercise-catalog.py
```

Generátor:
- načte JSON konfigurace z `exercises/*/*.json`;
- vytvoří `exercises/index.json`;
- vytvoří katalog na úvodní stránce;
- vytvoří samostatné stránky cvičení s čistými cestami, SEO metadaty a canonical URL;
- odstraní zastaralé generované stránky v adresářových kořenech kategorií;
- aktualizuje `sitemap.xml`, `robots.txt` a `404.html`;
- ověří odkazy, canonical adresy a konzistenci výstupů.

**Důležité:** `templates/index.html` je zdrojová šablona. Neupravujte ručně generované HTML stránky cvičení ani generovaný katalog jako trvalý zdroj změn. Úpravy společného rozložení dělejte v šabloně a následně spusťte generátor.

### Geografická data

Lokální soubory GeoJSON jsou ve složce `geodata/`. Stahovací skripty jsou určeny pro konkrétní zdroje a cvičení; nejsou univerzálním downloaderem pro libovolnou novou konfiguraci. Již stažené soubory se znovu nestahují. Pro vynucené obnovení nastavte při lokálním spuštění `FORCE_GEODATA_REFRESH=1`.

- `geodata_common.py`: společný HTTP retry, normalizace názvů, kontrola lokálních souborů a atomický zápis GeoJSON/configurací
- `download-exercise-geodata.py`: české kraje
- `localize-czech-rivers.py`: české řeky a vodní plochy
- `localize-czech-districts.py`: české okresy
- `download-slovakia-rivers.mjs`: samostatný Node.js workflow pro slovenské řeky z OpenStreetMap / Overpass
- `validate_geodata.py`: strukturální kontrola všech souborů v `geodata/` a úplnost položek všech cvičení, která na ně odkazují
- `optimize_geojson.py`: reprodukovatelné Douglas-Peucker zjednodušení, redukce přesnosti, oprava validity kandidátu a omezení properties; nikdy nepřepisuje zdrojové soubory

Každý downloader zapisuje nejprve do dočasného souboru a teprve poté atomicky nahradí cíl. Po stažení spusťte `python scripts/validate_geodata.py`. Optimalizace se v PR vytváří do `geodata-preview/`; neplatné zdrojové geometrie se označí a ponechají beze změny v kandidátu; nevalidní výstup po zjednodušení nebo redukci přesnosti se opravuje pomocí Shapely `make_valid`. Před případným převzetím kandidátů je nutné zkontrolovat per-file report, vizuální porovnání `compare.html` a hit-test regresní kontroly. Geodata se neupravují ručně.

## Cloudflare Worker a e-mailové notifikace

Worker je v `worker/` a používá KV namespace `SESSIONS`. Hlavní implementace je `worker/src/index.js`.

Používané proměnné a secrets v Cloudflare Worker environment:

| Název | Typ | Účel |
|---|---|---|
| `ALLOWED_ORIGINS` | Variable | Povolené webové originy oddělené čárkou |
| `EMAIL_FROM` | Variable | Ověřená odesílací adresa pro Resend |
| `EMAIL_TO` | Variable | Cílová adresa pro notifikace |
| `RESEND_API_KEY` | Secret | API klíč služby Resend |
| `IP_HASH_SECRET` | Secret | Tajný klíč pro HMAC hash IP adres a rate-limit klíče; pro veřejné zápisy je nutný, pokud není nastaven `ADMIN_TOKEN` |
| `ADMIN_TOKEN` | Secret | Ověření administrátorského mazání a souhrnné analytiky (`/delete`, `/summary`) |
| `SESSIONS` | KV binding | Ukládání analytiky, žebříčku a zpráv |
| `WRITE_RATE_LIMITER` | Cloudflare Rate Limiting binding | 60 veřejných zápisů za minutu na IP a endpoint (přibližně, v rámci lokality Cloudflare) |

Názvy proměnných jsou citlivé na velikost písmen. V kódu používejte přesně `env.EMAIL_TO`, `env.EMAIL_FROM` a `env.RESEND_API_KEY`.

Worker obsluhuje ukládání zpětné vazby, hlášení chyb a návrhů, ukládání průběhu cvičení, žebříček, administrátorské mazání a souhrnnou analytiku. Veřejné zápisy `/feedback`, `/issue`, `/request`, `/session` a POST `/leaderboard` mají limit velikosti těla 64 KB a volitelný Cloudflare Rate Limiting binding (60 požadavků/minutu a IP+endpoint; přibližný limit v rámci edge lokality). Pokud je binding a HMAC secret dostupný, limit se vynucuje; při chybějící konfiguraci nebo výpadku limiteru se zápis povolí a do Worker logů se zapíše varování, aby nedostupnost limiteru neblokovala feedback ani analytiku. `/summary` i `/delete` vyžadují `ADMIN_TOKEN` a porovnávají jej konstantním časem. HMAC-SHA256 pro pseudonymizaci IP, cache klíč analytiky a rate-limit klíče používá společnou funkci. Souhrn analytiky se ukládá do interní Cache API na 30 sekund v rámci edge lokality; leaderboard GET na 10 sekund s invalidací po novém zápisu. Klientské odpovědi zůstávají `no-store` a soukromý cache klíč analytiky je HMAC-odvozený. Žebříček používá kompaktní TOP 10 index; historické klíče se načtou pouze při jednorázové migraci. Historické session/leaderboard záznamy se čtou po dávkách až 100 klíčů na KV multi-get. KV zůstává eventual-consistent: TOP 10 index je best-effort a při souběžných zápisech může krátce zaostávat; pro striktně atomické pořadí by byl potřeba Durable Object nebo D1. E-mailová notifikace je best-effort: chyba poskytovatele e-mailu nezruší již uloženou zprávu; detail chyby je zaznamenán v Cloudflare Worker logs.

Konfigurace nasazení je v `worker/wrangler.toml`. Tajné hodnoty nikdy neukládejte do repozitáře ani do klientského JavaScriptu.

**Bezpečnostní poznámka:** CORS a skrytá URL administrace nejsou autentizace. Cloudflare Rate Limiting je přibližný limit vyhodnocovaný po jednotlivých edge lokalitách, nikoliv striktní globální kvóta. Preview Worker musí používat vlastní KV namespace a samostatné secrets; produkční data se do Preview nekopírují.

## GitHub Actions

Workflow soubory jsou v `.github/workflows/`:

| Workflow | Účel |
|---|---|
| `build-exercise-catalog.yml` | Kontrola a generování katalogu a SEO stránek na `develop` |
| `download-exercise-geodata.yml` | Stažení/lokalizace českých geografických dat na `develop` |
| `download-slovakia-rivers.yml` | Stažení lokální geometrie slovenských řek na `develop` |
| `deploy-worker.yml` | Produkční nasazení Cloudflare Workeru pouze z `main` |
| `deploy-worker-preview.yml` | Ruční nasazení odděleného Preview Workeru po vytvoření vlastního KV namespace |
| `review-phase-3-4.yml` | Geodata validation/optimization preview a Worker security tests/config checks |

Webové změny se ověřují na Preview z `develop`. Samostatný Preview Worker je připraven jako Wrangler environment `preview`, ale jeho nasazení zůstává vypnuté do vytvoření vlastního KV namespace a nastavení Preview origin/secrets. Postup je v `worker/PREVIEW.md`. Produkční Worker se nasazuje pouze z `main`.

Worker deployment vyžaduje GitHub Actions secrets `CLOUDFLARE_API_TOKEN` a `CLOUDFLARE_ACCOUNT_ID`. E-mailové a KV proměnné se spravují v Cloudflare, nikoliv v GitHub Actions.

Workflow lze podle jejich konfigurace spustit také ručně přes `workflow_dispatch`.

## Kontrola před změnou

Před commitem doporučujeme:

```bash
node --check assets/app.js
node --check analytics.js
node --check leaderboard.js
node --check worker/src/index.js
(cd worker && npm test)
python -m py_compile scripts/*.py
python scripts/build-exercise-catalog.py
```

Po generování zkontrolujte změny v `index.html`, `exercises/index.json`, stránkách cvičení, `sitemap.xml`, `robots.txt` a `404.html`. Druhé spuštění generátoru by nemělo vytvořit další změny.

## Externí služby a zdroje

- **SmartMaps GL** – mapový podklad a vykreslování map.
- **Cloudflare Workers + KV** – API, analytika, žebříček a zprávy.
- **Resend** – e-mailové notifikace.
- **OpenStreetMap / Overpass** – zdroj geometrie slovenských řek.
- **ArcGIS / ISVS a další zdroje uvedené v JSON konfiguracích** – geografické podklady.

Při změně externí služby ověřte její dostupnost, limity, atribuci a licenční podmínky.
