"""Builds the global rug trend report from the latest search file, notes and Benuta lists."""
import collections, html, json, math, pathlib, re, sys
from analys import DATA, FARGER, benuta, fargandel, filer, las, nya_sedan, sakra_farger

E = html.escape
MARKETS = {"US": "USA", "DE": "Germany", "SE": "Sweden"}
EN = dict(zip(FARGER, ["Cream and white", "Beige and taupe", "Grey", "Black", "Brown", "Terracotta", "Red", "Pink",
                       "Purple", "Yellow", "Green", "Blue", "Multicolour"]))
CLEAR = 35   # Semrush rounds volumes in steps of about 20 %, so one step is only a hint


def main():
    notes_file, search_file = filer("notes-*.json")[-1], filer("search-*.csv")[-1]
    day, month = notes_file.stem[-10:], search_file.stem[-7:]
    n = json.loads(notes_file.read_text("utf-8"))
    themes, group = collections.defaultdict(dict), {}
    for r in las(search_file):
        now, ago = int(r["now"]), int(r["year_ago"])
        themes[r["theme"]][r["market"]] = (100 * (now / ago - 1), now, r["keyword"])
        group[r["theme"]] = r["group"]
    mean = {t: sum(v[0] for v in m.values()) / len(m) for t, m in themes.items()}

    def cell(t, m):
        if m not in themes[t]:
            return '<td class="none">not measured</td>'
        p, vol, kw = themes[t][m]
        cls = "up2" if p >= CLEAR else "up1" if p > 5 else "dn2" if p <= -30 else "dn1" if p < -5 else "flat"
        txt = "steady" if abs(p) <= 5 else f"{'+' if p > 0 else '−'}{abs(p):.0f}%"
        return f'<td class="{cls}"><b>{txt}</b><small>{vol:,} a month</small></td>'

    blocks = ""
    for g in dict.fromkeys(group.values()):
        rows = "".join(f"<tr><th>{E(t)}</th>{''.join(cell(t, m) for m in MARKETS)}</tr>"
                       for t in sorted((t for t in themes if group[t] == g), key=lambda t: -mean[t]))
        blocks += f'<h3>{g}</h3><table class="heat"><thead><tr><th></th>{"".join(f"<th>{x}</th>" for x in MARKETS.values())}</tr></thead><tbody>{rows}</tbody></table>'

    top = sorted((t for t in themes if any(v[0] >= CLEAR for v in themes[t].values())), key=lambda t: -max(v[0] for v in themes[t].values()))[:3]
    hero = ""
    for t in top:
        m, (p, vol, kw) = max(themes[t].items(), key=lambda x: x[1][0])
        hero += f"<li><strong>+{p:.0f}%</strong><span>{E(t)}</span><small>{MARKETS[m]}, “{E(kw)}”</small></li>"

    rows = las(filer("benuta-2*.csv")[-1])
    new, old = (fargandel(x) for x in benuta(rows))
    sure = sakra_farger(rows)
    shift = sorted((f for f in FARGER if f in sure), key=lambda f: old[f] - new[f])
    big = max(abs(new[f] - old[f]) for f in shift)
    shop = "".join(f'<li><i style="background:{FARGER[f][0]}"></i><span>{EN[f]}</span><div><b style="width:{abs(new[f]-old[f])/big*100:.0f}%" class="{"p" if new[f] > old[f] else "m"}"></b></div>'
                   f'<em>{"+" if new[f] > old[f] else "−"}{abs(new[f]-old[f]):.1f}</em></li>' for f in shift)
    d = nya_sedan()
    since = f"Since {d[0]}, Benuta has added {len(d[1])} rugs and removed {len(d[2])}." if d else ""
    added = "".join(f'<li><a href="https://www.benuta.de/{E(r["slug"])}-{r["artikel"]}-{r["variant"]}.html">{E(r["slug"].replace("-", " ").capitalize())}</a></li>'
                    for r in (d[1] if d else [])[:12])
    li = lambda xs: "".join(f'<li><a href="{E(u)}">{E(a)}</a><small>{E(b)}</small></li>' for a, b, u in xs)
    page = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Global rug trends</title>
<meta name="claude:search" content="Global rug trend report. Compares searches for rug colours, styles and materials in the USA, Germany and Sweden with a year ago, and shows new shop ranges, competitor ads, press forecasts and suggested actions. Brown header with coloured comparison tables.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@400;500;700&display=swap">
<style>
:root{{color-scheme:light dark;--bg:light-dark(#fff,#17100c);--ink:light-dark(#2a1a12,#f5ebe4);--soft:light-dark(#6d594d,#c3afa2);--line:light-dark(#e6dcd5,#443229);--band:light-dark(#5a3520,#3a2114);--pale:light-dark(#f3ddcb,#2c1c13);--u2:light-dark(#9c4a1c,#c8662f);--u1:light-dark(#f6d9c4,#5a3520);--d1:light-dark(#dbe5ec,#27363f);--d2:light-dark(#3d6480,#5b8aa8)}}
:root[data-theme=light]{{color-scheme:light}}:root[data-theme=dark]{{color-scheme:dark}}
*{{box-sizing:border-box;min-width:0}}body{{margin:0;background:var(--bg);color:var(--ink);font:17px/1.5 "Familjen Grotesk",system-ui,sans-serif;overflow-x:clip}}
header,section{{padding:clamp(28px,4vw,56px) max(16px,calc((100vw - 1120px)/2))}}header{{background:var(--band);color:#fff}}
h1{{font-size:clamp(32px,5vw,52px);line-height:1.05;margin:0 0 14px;max-width:18ch;text-wrap:balance}}h2{{font-size:clamp(24px,3vw,32px);line-height:1.1;margin:0 0 10px}}h3{{font-size:19px;margin:22px 0 6px}}
p{{margin:0 0 14px;max-width:66ch}}ul,ol{{list-style:none;margin:0;padding:0}}small{{display:block;font-size:14px;color:var(--soft)}}
.hero{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:18px 40px;margin-top:28px}}.hero strong{{display:block;font-size:clamp(52px,8vw,88px);line-height:1}}.hero span{{font-size:22px;font-weight:500}}.hero small{{color:#ecd3c2}}
table{{border-collapse:separate;border-spacing:3px;width:100%;table-layout:fixed}}th{{text-align:left;font-weight:500;padding:6px 6px 6px 0}}thead th{{font-size:14px;color:var(--soft)}}td{{padding:8px 10px;border-radius:4px}}td b{{font-variant-numeric:tabular-nums}}
.up1{{background:var(--u1)}}.up2{{background:var(--u2);color:#fff}}.dn1{{background:var(--d1)}}.dn2{{background:var(--d2);color:#fff}}.up2 small,.dn2 small{{color:#fff}}.none{{color:var(--soft);font-size:14px}}.flat b{{font-weight:400}}
.act{{background:var(--pale)}}.act ol,.two{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:22px 36px}}.act h3{{margin:0 0 4px}}.two{{grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:36px 56px}}
.shop li{{display:grid;grid-template-columns:22px 130px 1fr 48px;gap:10px;align-items:center;padding:6px 0}}.shop i{{height:22px;border-radius:3px;border:1px solid var(--line)}}.shop b{{display:block;height:14px;border-radius:0 3px 3px 0}}.p{{background:var(--u2)}}.m{{background:var(--d2)}}em{{font-style:normal;font-weight:700;text-align:right}}
.links li{{padding:9px 0;border-top:1px solid var(--line)}}a{{color:inherit;text-underline-offset:3px}}a:focus-visible{{outline:2px solid var(--u2)}}
@media(max-width:560px){{td{{padding:7px 6px;font-size:15px}}td small{{font-size:13px}}th{{font-size:15px;overflow-wrap:anywhere}}}}
</style></head><body>
<header><h1>{E(n["headline"])}</h1><p>{E(n["intro"])}</p><ul class="hero">{hero}</ul></header>
<section class="act"><h2>What to do now</h2><ol>{"".join(f"<li><h3>{E(a)}</h3><p>{E(b)}</p></li>" for a, b in n["actions"])}</ol></section>
<section><h2>What shoppers search for</h2><p>Average monthly Google searches over the last 12 months, compared with the same measure a year earlier. Strong colours mark clear changes. Pale colours are one rounding step, so treat them as hints.</p>{blocks}</section>
<section><div class="two"><div><h2>What shops are adding</h2><p>Benuta’s newest models compared with its older ones, in percentage points. Only colours with a consistent direction are shown.</p><ul class="shop">{shop}</ul><p style="margin-top:14px">{since}</p><ul class="links">{added}</ul></div>
<div><h2>What competitors advertise</h2><p>Rugs shown in active ads found in Meta’s public Ad Library.</p><ul class="links">{li([(f"{a}: {b}", "Open the ad", u) for a, b, u in n["ads"]])}</ul>
<h2 style="margin-top:36px">What the press forecasts</h2><ul class="links">{li(n["press"])}</ul></div></div></section>
<section><h2>How to read this</h2><p>Updated {day}. Search figures are Semrush estimates from {month} and refresh monthly, so they stay the same between most reports. Shop lists, ads and press are checked more often.</p><p>Searches show interest, not sales. The report covers three markets, not the whole world. Press items come from search summaries and were not read in full.</p></section>
</body></html>"""
    out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else DATA.parent / "global-report.html"
    out.write_text(page, "utf-8")
    print(out)


if __name__ == "__main__":
    main()
