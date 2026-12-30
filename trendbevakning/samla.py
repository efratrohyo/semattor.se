"""Hämtar Benutas publika sajtkarta och de nyaste mattornas produktsidor.

Läser bara sidor som robots.txt tillåter, ett anrop i taget med paus, och
presenterar sig som ett program. Stannar om sajten säger nej.
"""
import csv, datetime, json, pathlib, re, sys, time, urllib.request, urllib.robotparser

from analys import dela

BAS = "https://www.benuta.de"
UA = "RugTrendReport/0.1"
PAUS = 1.0
PROV_PRIS = 10          # tygprover kostar 2-9,95 euro och är inte mattor
ANTAL_SIDOR = 24
DATA = pathlib.Path(__file__).parent / "data"
EJ_MATTA = re.compile(
    r"kissen|decke|badematte|weihnacht|pouf|wanddeko|korb|fussmatte|unterlage|reiniger|spielmatte|musterbox|^patch")


def hamta(url, robots=None):
    if robots and not robots.can_fetch(UA, url):
        raise SystemExit(f"robots.txt tillåter inte {url}")
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30) as r:
        return r.read().decode("utf-8")


def las_sajtkarta(xml):
    rader = []
    for slug, artikel, variant in re.findall(r"<loc>https://www\.benuta\.de/([^<]*?)-(\d{8})-(\d+)\.html</loc>", xml):
        if not EJ_MATTA.search(slug):
            rader.append({"artikel": artikel, "variant": variant, "slug": slug})
    return rader


def las_produkt(html):
    for block in re.findall(r"<script[^>]*ld\+json[^>]*>(.*?)</script>", html, re.S):
        data = json.loads(block)
        for d in data if isinstance(data, list) else [data]:
            if d.get("@type") == "ProductGroup":
                priser = [float(o["price"]) for v in d.get("hasVariant", []) for o in v.get("offers", [])
                          if float(o["price"]) >= PROV_PRIS]
                return {"namn": d["name"], "marke": d.get("brand", {}).get("name", ""),
                        "pris_min": min(priser, default=""), "pris_max": max(priser, default=""),
                        "betyg_antal": int(float(d.get("aggregateRating", {}).get("ratingCount", 0)))}


def spara(fil, rader):
    with open(fil, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, rader[0].keys())
        w.writeheader()
        w.writerows(rader)


def main():
    robots = urllib.robotparser.RobotFileParser()
    robots.parse([rad.strip() for rad in hamta(BAS + "/robots.txt").splitlines()])
    rader = las_sajtkarta(hamta(BAS + "/sitemap.xml", robots))
    if len(rader) < 1000:
        raise SystemExit(f"Bara {len(rader)} mattor hittades, sajtkartan kan ha ändrats. Inget sparat.")
    dag = datetime.date.today().isoformat()
    spara(DATA / f"benuta-{dag}.csv", rader)
    nyaste, sedda = [], set()
    for r in sorted(rader, key=lambda r: r["artikel"], reverse=True):
        namn = dela(r["slug"])[0]          # modellnamn, så att samma serie inte upprepas
        if namn not in sedda:
            sedda.add(namn)
            nyaste.append(r)
    if "--list-only" in sys.argv:
        print(f"{len(rader)} mattor i sajtkartan")
        return
    detaljer = []
    for r in nyaste[:ANTAL_SIDOR]:
        time.sleep(PAUS)
        url = f"{BAS}/{r['slug']}-{r['artikel']}-{r['variant']}.html"
        p = las_produkt(hamta(url, robots))
        if p:
            detaljer.append({**r, **p, "url": url})
        else:
            print("Ingen produktdata:", url, file=sys.stderr)
    spara(DATA / f"benuta-nyaste-{dag}.csv", detaljer)
    print(f"{len(rader)} mattor i sajtkartan, {len(detaljer)} produktsidor lästa")


if __name__ == "__main__":
    main()
