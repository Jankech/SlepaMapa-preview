# Analytika a žebříček SlepéMapy

Analytika nezaznamenává jména, e-maily, surové IP adresy ani jednotlivé odpovědi. Vedle relací cvičení zaznamenává také zobrazení stránek, otevření cvičení, vyhledávání v katalogu, výběr regionu/obtížnosti a chyby načítání mapy. Každý záznam události obsahuje náhodné ID aktuální karty, cestu stránky a omezená metadata. Worker může vytvořit měsíčně rotovaný HMAC otisk IP pro souhrnný počet unikátních návštěvníků; surovou IP neukládá. Hledaný text ani celá URL odkazující stránky se neukládají. Přezdívka se posílá pouze při dobrovolném uložení výsledku do TOP 10 a ukládá se odděleně od analytických relací.

## Nasazení
1. V Cloudflare vytvoř Worker a KV namespace.
2. V worker/wrangler.toml nastav skutečné KV namespace ID a přesnou URL veřejného webu v ALLOWED_ORIGINS (povolené domény oddělené čárkou).
3. Nastav tajný klíč příkazem: npx wrangler secret put IP_HASH_SECRET. Použij dlouhý náhodný klíč, neukládej ho do repozitáře.
4. Z adresáře worker nasaď: npx wrangler deploy.
5. Do analytics-config.js vlož URL Workeru do SLEPAMAPA_ANALYTICS_URL.
6. Worker se nasazuje workflowem z větve `main`; změny na `develop` je nutné nejprve ověřit na preview a poté nasadit samostatně.

## Zpětná vazba a hlášení problémů
- Tlačítko Zpětná vazba v patičce ukládá zprávu do Cloudflare KV pod klíčem `feedback:`.
- Tlačítko Nahlásit problém na mapě ukládá zprávu, cvičení a souřadnice/stupeň přiblížení mapy pod klíčem `issue:`.
- Hlášení se uchovávají 180 dní; nevyžadují jméno ani e-mail. IP se neukládá surově, pouze měsíčně rotovaný HMAC otisk.

## Žebříček TOP 10
- Po dokončení cvičení se načte TOP 10 pro konkrétní cvičení a režim (Najdi položku / Klikni a pojmenuj).
- Pokud výsledek splňuje hranici TOP 10, aplikace požádá o přezdívku (max. 16 znaků).
- Pořadí: nejméně chyb, při shodě nejkratší čas. Čas se zastaví v okamžiku dokončení, nezapočítává zadávání přezdívky.
- Jméno se ukládá pouze u leaderboard záznamu; není propojeno s analytickou relací ani IP otiskem.
- Leaderboard záznamy jsou uloženy odděleně v KV bez nastavené expirace.

## Soukromí a uchování
- KV uchovává relace 180 dní.
- Surová IP se do KV neukládá; Worker ji použije pouze v paměti k výpočtu HMAC.
- Otisk se mění každý měsíc; unikátní návštěvnost lze počítat jen v rámci měsíce.
- Analytické relace neobsahují jména, e-maily ani jednotlivé odpovědi. Přezdívky jsou uloženy jen v samostatných záznamech TOP 10.
- HMAC otisk IP je pseudonymní údaj, ne automaticky anonymní údaj. Před veřejným nasazením doplň na web informaci o analytice, účelu a době uchování.
- Endpoint `/summary` vyžaduje `X-Admin-Token`; bez platného `ADMIN_TOKEN` vrací 401. Admin dashboard vyžaduje zadání stejného tokenu. Detailní analytika se neukládá do sdílené edge cache.

## Omezení
Počítadla se posílají pouze v závěrečném souhrnu. Nedokončené relace se při opuštění označí jako abandoned. Dokončení se automaticky rozpozná u režimu Najdi položku na mapě. Dokončení se rozpoznává v obou režimech. U režimu Klikni a pojmenuj se dokončení spustí po správném pojmenování všech položek.


## E-mailová upozornění
- Příjemce upozornění se nastavuje pouze v Cloudflare Worker jako proměnná prostředí s přesným názvem `email_to`.
- V Cloudflare Dashboard otevři Workers & Pages → `slepamapa-analytics` → Settings → Variables and Secrets a přidej `email_to` jako textovou proměnnou s cílovou e-mailovou adresou.
- `RESEND_API_KEY` nastav jako Secret a `EMAIL_FROM` jako proměnnou nebo Secret podle konfigurace odesílací domény.
- Adresa příjemce není součástí HTML, JavaScriptu webu ani zdrojového kódu Workeru. Pokud `email_to` není nastaveno, zprávy se dál uloží do KV, ale e-mailové upozornění se přeskočí.
- Wrangler konfigurace používá `keep_vars = true`, aby nasazení zachovalo proměnné nastavené přímo v Cloudflare Dashboardu.
