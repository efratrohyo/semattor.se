"""Räknar färger, typer och modeller i de sparade listorna."""
import collections, csv, pathlib, re

DATA = pathlib.Path(__file__).parent / "data"
NY_ANDEL = 0.20   # de 20 % högsta artikelnumren räknas som nya

# familj: (färgprov, tyska ord, nederländska ord)
FARGER = {
    "Creme och vitt": ("#efe6d2", "cream ivory weiss", "creme crème wit champagne"),
    "Beige och taupe": ("#c9b08c", "beige taupe natur khaki", "beige taupe naturel"),
    "Grått": ("#9a9a98", "grau hellgrau dunkelgrau anthrazit silber", "grijs zilver antraciet"),
    "Svart": ("#1d1d1d", "schwarz", "zwart"),
    "Brunt": ("#6f4a2f", "braun hellbraun dunkelbraun", "bruin donkerbruin"),
    "Terrakotta": ("#c8643a", "terracotta orange kupfer apricot", "terra terracotta oranje"),
    "Rött": ("#a3242b", "rot dunkelrot bordeaux", "rood bordeaux"),
    "Rosa": ("#e39aa8", "rosa pink", "roze donkerroze"),
    "Lila": ("#9277b5", "lila", "lila paars"),
    "Gult": ("#dcaa35", "gelb gold", "geel okergeel goud"),
    "Grönt": ("#5f7d4e", "grun gruen hellgrun hellgruen dunkelgrun dunkelgruen mint", "groen olijfgroen donkergroen"),
    "Blått": ("#3f6f9e", "blau hellblau dunkelblau turkis tuerkis petrol", "blauw lichtblauw donkerblauw"),
    "Flerfärgat": (None, "multicolor", "multicolor pastel"),
}
DE = {o: f for f, (_, de, _n) in FARGER.items() for o in de.split()}
NL = {o: f for f, (_, _d, nl) in FARGER.items() for o in nl.split()}

TYPER_DE = [("Tvättbar", "waschbar"), ("Barnmatta", "kinderteppich"), ("In- och utomhus", "outdoor"),
            ("Ull", "woll"), ("Högflor", "hochflor"), ("Fäll", "fell"), ("Viskos", "viskose"),
            ("Jute och sisal", "jute|sisal"), ("Bomull", "baumwoll"), ("Slätvävd", "flachgewebe")]
TYPER_NL = [("Tvättbar", "wasba"), ("Barnmatta", "kinder|speelmat|puzzelmat"), ("Ull", "wollen"),
            ("Högflor", "hoogpolig|shaggy|berber"), ("Lågflor, mjuk", "laagpolig"), ("Vintage och orientalisk", "vintage|oosters|patchwork"),
            ("Skandinavisk", "scandinavisch"), ("Rutig", "checkerboard"), ("Retro", "retro"), ("Jute", "jute"),
            ("Rund", r"\brond\b")]


def las(fil):
    with open(fil, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def dela(slug):
    """'teppich-casa-blau-grun' -> ('casa', {'Blått', 'Grönt'})"""
    ord_ = slug.split("-")
    farger = set()
    while len(ord_) > 1 and ord_[-1] in DE:
        farger.add(DE[ord_.pop()])
    return ord_[-1], farger


def filer(monster):
    return sorted(DATA.glob(monster))


def benuta(rader, ny_andel=NY_ANDEL):
    """En rad per artikel och färg, så att storlekar och former inte räknas flera gånger."""
    unika = {}
    for r in rader:
        modell, farger = dela(r["slug"])
        nyckel = (r["artikel"], frozenset(farger))
        unika.setdefault(nyckel, {"artikel": r["artikel"], "modell": modell, "farger": farger, "slug": r["slug"]})
    artiklar = sorted({r["artikel"] for r in rader}, reverse=True)
    grans = artiklar[int(len(artiklar) * ny_andel)]

    def en_per_modell(rs):   # annars väger en serie med 40 varianter tyngre än 40 modeller
        return list({(x["modell"], frozenset(x["farger"])): x for x in rs}.values())
    alla = list(unika.values())
    return (en_per_modell(x for x in alla if x["artikel"] > grans),
            en_per_modell(x for x in alla if x["artikel"] <= grans))


def fargandel(rader):
    med = [r for r in rader if r["farger"]]
    c = collections.Counter(f for r in med for f in r["farger"])
    return {f: 100 * c[f] / len(med) for f in FARGER}


def sakra_farger(rader):
    """Färger som ändras minst 0,5 enheter åt samma håll oavsett om 10, 20 eller 30 % räknas som nya."""
    prov = []
    for andel in (0.10, NY_ANDEL, 0.30):
        ny, gammal = (fargandel(x) for x in benuta(rader, andel))
        prov.append({f: ny[f] - gammal[f] for f in FARGER})
    return {f for f in FARGER if all(p[f] >= 0.5 for p in prov) or all(p[f] <= -0.5 for p in prov)}


def typandel(rader, typer, falt):
    return {n: 100 * sum(bool(re.search(m, r[falt].lower())) for r in rader) / len(rader) for n, m in typer}


def volero(rader):
    ut = []
    for r in rader:
        rest = r["titel"].split(" - ")[-1].strip()
        ord_ = re.split(r"[\s/]+", rest)
        farger = {NL[o.lower()] for o in ord_ if o.lower() in NL}
        serie = ord_[0]
        ut.append({**r, "farger": farger, "serie": serie})
    return ut


def nya_sedan(monster="benuta-2*.csv"):
    f = filer(monster)
    if len(f) < 2:
        return None
    fore, nu = las(f[-2]), las(f[-1])
    def nycklar(rs):
        return {(r["artikel"], r["variant"]): r for r in rs}
    a, b = nycklar(fore), nycklar(nu)
    return f[-2].stem[-10:], [b[k] for k in b.keys() - a.keys()], [a[k] for k in a.keys() - b.keys()]
