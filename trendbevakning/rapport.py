"""Bygger rapporten som en fristående webbsida av de senast sparade listorna."""
import collections, html, pathlib, sys
from analys import (DATA, FARGER, TYPER_DE, TYPER_NL, benuta, fargandel, filer, las, nya_sedan, sakra_farger, typandel, volero)

E = html.escape
MIX = "linear-gradient(90deg,#a3242b 0 20%,#dcaa35 0 40%,#5f7d4e 0 60%,#3f6f9e 0 80%,#e39aa8 0)"


def tal(x, dec=0):
    return f"{x:.{dec}f}".replace(".", ",")


def bg(f):
    return FARGER[f][0] or MIX


def matta(namn, andel):
    ordning = sorted(andel, key=andel.get, reverse=True)
    s = sum(andel.values())
    rand = "".join(f'<i style="flex:{andel[f] / s:.4f};background:{bg(f)}" title="{f}: {tal(andel[f])} %"></i>' for f in ordning)
    return f'<figure><figcaption>{namn}</figcaption><div class="rug" role="img" aria-label="{namn}: ' + \
        ", ".join(f"{f} {tal(andel[f])} %" for f in ordning) + f'">{rand}</div></figure>'


def pris(r):
    a, b = r["pris_min"], r["pris_max"]
    if not a:
        return "–"
    a, b = float(a), float(b)
    return f"{a:.0f} €" if a == b else f"{a:.0f}–{b:.0f} €"


def staplar(par, bredast):
    return "".join(f'<li><span>{n}</span><b style="width:{100 * v / bredast:.1f}%"></b><em>{tal(v)} %</em></li>' for n, v in par)


def main():
    bfil, vfil = filer("benuta-2*.csv")[-1], filer("volero-*.csv")[-1]
    dag, vdag = bfil.stem[-10:], vfil.stem[-10:]
    ny, gammal = benuta(las(bfil))
    sakra = sakra_farger(las(bfil))
    a, b = fargandel(ny), fargandel(gammal)
    diff = {f: a[f] - b[f] for f in FARGER}
    ordn = sorted(FARGER, key=diff.get, reverse=True)
    stor = max(map(abs, diff.values()))
    rader = "".join(
        f'<li><i style="background:{bg(f)}"></i><span>{f}{"" if f in sakra else " <small>osäkert</small>"}</span><div class="{"upp" if diff[f] >= 0 else "ner"}">'
        f'<b style="width:{abs(diff[f]) / stor * 50:.1f}%"></b></div>'
        f'<em>{"+" if diff[f] >= 0 else "−"}{tal(abs(diff[f]), 1)}</em><small>{tal(b[f])} → {tal(a[f])} %</small></li>' for f in ordn)
    ta, tb = typandel(ny, TYPER_DE, "slug"), typandel(gammal, TYPER_DE, "slug")
    typer = "".join(f"<tr><th>{t}</th><td>{tal(tb[t])} %</td><td>{tal(ta[t])} %</td></tr>" for t in sorted(ta, key=lambda t: tb[t] - ta[t]))

    v = volero(las(vfil))
    va = fargandel(v)
    vt = typandel(v, TYPER_NL, "titel")
    top = lambda d, n: sorted(d.items(), key=lambda x: -x[1])[:n]
    serier = collections.defaultdict(list)
    for r in v:
        serier[r["serie"]].append(r)
    serierader = "".join(
        f'<tr><th><a href="{E(rs[0]["url"])}">{E(s)}</a></th><td>{len(rs)}</td><td>{rs[0]["plats"]}</td>'
        f'<td>{min(float(r["pris_min"]) for r in rs):.0f} €</td></tr>'
        for s, rs in sorted(serier.items(), key=lambda x: (-len(x[1]), int(x[1][0]["plats"])))[:8])
    nyaste = "".join(
        f'<tr><td><a href="{E(r["url"])}">{E(r["namn"])}</a></td><td>{E(r["marke"])}</td><td>{pris(r)}</td></tr>'
        for r in las(filer("benuta-nyaste-*.csv")[-1])[:12])
    rad = [x.split("|") for x in (DATA / f"slutsatser-{dag}.txt").read_text("utf-8").splitlines() if "|" in x] \
        if (DATA / f"slutsatser-{dag}.txt").exists() else []
    rad_html = "<section class='rad'><h2>Vad ni kan göra</h2><ol>" + "".join(
        f"<li><h3>{E(h)}</h3><p>{E(t)}</p></li>" for h, t in rad) + "</ol></section>" if rad else ""
    jmf = nya_sedan()
    sedan = (f"<p>Sedan {jmf[0]} har {len(jmf[1])} mattor tillkommit och {len(jmf[2])} försvunnit hos Benuta.</p>" if jmf else
             "<p>Det här är första mätningen. Nästa rapport visar också vilka mattor som har tillkommit och försvunnit sedan dess.</p>")
    upp = [f.lower() for f in ordn if f in sakra and diff[f] > 0][:3]
    fall = [f.lower() for f in reversed(ordn) if f in sakra and diff[f] < 0]
    if len(upp) == 3:
        rubrik = f"{upp[0].capitalize()} och {upp[1]} ökar mest bland nya mattor"
        ingress = f"Benutas nyaste modeller har mer {upp[0]}, {upp[1]} och {upp[2]} än de äldre."
    else:
        rubrik, ingress = "Inga tydliga färgtrender just nu", "Benutas nya och äldre modeller har ungefär samma färger."
    if fall:
        ingress += f" Den tydligaste minskningen är {fall[0]}."

    sida = f"""<!DOCTYPE html>
<html lang="sv"><head><meta charset="utf-8"><title>Mattrender {dag}</title>
<meta name="claude:search" content="Trendrapport om mattor i svensk text. Visar vilka färger och typer som ökar bland nya mattor hos Benuta och vilka serier som ligger i Voleros bästsäljarlista, med priser och länkar. Randiga mattor i de verkliga färgerna är diagrammet.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@400;500;700&display=swap">
<style>
:root{{color-scheme:light dark;--bg:light-dark(#ffffff,#1c1012);--ink:light-dark(#241315,#f6ebe8);--soft:light-dark(#6b5558,#c4aeb0);--line:light-dark(#e3d8d8,#46302f);--band:light-dark(#8c1d2c,#4a0f19);--mark:light-dark(#8c1d2c,#e8808c);--rosa:light-dark(#f6d5d8,#351a1f)}}
:root[data-theme=light]{{color-scheme:light}}:root[data-theme=dark]{{color-scheme:dark}}
*{{box-sizing:border-box;min-width:0}}
body{{margin:0;background:var(--bg);color:var(--ink);font:17px/1.5 "Familjen Grotesk",system-ui,sans-serif;overflow-x:clip}}
header,section{{padding:clamp(28px,4vw,56px) max(16px,calc((100vw - 1160px)/2))}}
header{{background:var(--band);color:#fff}}
h1{{font-size:clamp(32px,5vw,52px);line-height:1.05;margin:0 0 14px;max-width:20ch;text-wrap:balance}}
h2{{font-size:clamp(24px,3vw,32px);line-height:1.1;margin:0 0 10px}}h3{{font-size:19px;margin:0 0 4px}}
p{{margin:0 0 16px;max-width:66ch}}header p{{margin-bottom:26px}}
figure{{margin:0 0 20px}}figcaption{{margin-bottom:6px;font-weight:500}}
.rug{{display:flex;height:clamp(90px,13vw,150px);border-inline:12px solid;border-image:repeating-linear-gradient(#f3e6d3 0 3px,transparent 3px 7px) 12}}
figure+figure .rug{{height:clamp(56px,8vw,90px)}}
ul,ol{{list-style:none;margin:0;padding:0}}
.diff li{{display:grid;grid-template-columns:22px 190px 1fr 52px 100px;gap:12px;align-items:center;padding:7px 0;border-top:1px solid var(--line)}}
.diff i{{width:22px;height:22px;border-radius:3px;border:1px solid var(--line)}}
.diff div{{display:flex;height:14px;background:linear-gradient(var(--soft),var(--soft)) center/1px 100% no-repeat}}
.diff b{{background:var(--mark);border-radius:0 3px 3px 0}}.upp b{{margin-left:50%}}
.ner{{justify-content:flex-end}}.ner b{{margin-right:50%}}.diff .ner b{{background:var(--soft);border-radius:3px 0 0 3px}}
em{{font-style:normal;font-weight:700;font-variant-numeric:tabular-nums}}small{{font-size:14px;color:var(--soft);font-variant-numeric:tabular-nums}}
.par{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:36px 56px}}
table{{border-collapse:collapse;width:100%}}th,td{{text-align:right;padding:9px 8px;border-top:1px solid var(--line);font-weight:400;font-variant-numeric:tabular-nums}}
th:first-child,td:first-child{{text-align:left;padding-left:0}}thead th{{border:0;color:var(--soft);font-size:14px;vertical-align:bottom}}tbody th{{font-weight:500}}
.lista td:nth-child(2){{white-space:nowrap;text-align:left;color:var(--soft)}}.lista td:last-child{{white-space:nowrap}}
a{{color:inherit;text-decoration-color:var(--mark);text-underline-offset:3px}}a:focus-visible{{outline:2px solid var(--mark)}}
.stapel li{{display:grid;grid-template-columns:180px 1fr 48px;gap:10px;align-items:center;padding:6px 0}}
.stapel b{{height:14px;background:var(--mark);border-radius:0 3px 3px 0}}.stapel em{{text-align:right}}
.rad{{background:var(--rosa)}}.rad ol{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:24px 32px;margin-top:18px}}.rad p{{margin:0}}
@media(max-width:640px){{.diff li{{grid-template-columns:22px 1fr 52px;gap:6px 10px}}.diff div{{grid-column:1/-1;grid-row:2}}.diff small{{display:none}}.stapel li{{grid-template-columns:135px 1fr 46px}}th,td{{padding-inline:5px;font-size:15px}}}}
</style></head><body>
<header><h1>{rubrik}</h1>
<p>{ingress} Varje rand nedan är en färg, och bredden visar hur vanlig den är.</p>
{matta("Nya modeller hos Benuta", a)}{matta("Äldre modeller hos Benuta", b)}</header>
<section><h2>Så har färgerna ändrats</h2><p>Skillnad i procentenheter mellan nya och äldre modeller hos Benuta. En matta med två färger räknas i båda. ”Osäkert” betyder att ändringen är mycket liten eller byter riktning när gränsen för nya modeller flyttas.</p><ul class="diff">{rader}</ul></section>
{rad_html}
<section><h2>Det här ligger i Voleros bästsäljarlista</h2><p>{len(v)} mattor, hämtade {vdag}. Volero väljer själva listan och ordningen, och visar inga försäljningssiffror.</p>
<div class="par"><div><h3>Vanligaste färgerna</h3><ul class="stapel">{staplar(top(va, 6), max(va.values()))}</ul><br><h3>Vanligaste typerna</h3><ul class="stapel">{staplar(top(vt, 6), max(va.values()))}</ul></div>
<div><h3>Serier med flest mattor i listan</h3><table><thead><tr><th>Serie</th><th>Antal mattor</th><th>Bästa plats</th><th>Pris från</th></tr></thead><tbody>{serierader}</tbody></table></div></div></section>
<section><div class="par"><div><h2>Typer av mattor hos Benuta</h2><table><thead><tr><th>Ordet finns i produktnamnet</th><th>Äldre modeller</th><th>Nya modeller</th></tr></thead><tbody>{typer}</tbody></table></div>
<div><h2>Benutas nyaste modeller</h2><table class="lista"><thead><tr><th>Modell</th><th style="text-align:left">Märke</th><th>Pris</th></tr></thead><tbody>{nyaste}</tbody></table></div></div></section>
<section><h2>Så är det räknat</h2>{sedan}
<p>Benuta anger inte när en matta lanserades. Rapporten räknar de 20 % högsta artikelnumren som nya ({len(ny)} modell- och färgkombinationer mot {len(gammal)} äldre). Varje modell räknas en gång per färg, så att serier med många varianter inte väger för tungt.</p>
<p>Siffrorna visar vad butikerna satsar på, inte vad de säljer. Skillnaden i tvättbart kan delvis bero på att Benuta har börjat skriva ut ordet oftare i namnen. Benuta hämtades {dag}.</p></section>
</body></html>"""
    ut = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else DATA.parent / f"rapport-{dag}.html")
    ut.write_text(sida, "utf-8")
    print(ut)


if __name__ == "__main__":
    main()
