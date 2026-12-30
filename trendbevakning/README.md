# Trendbevakning mattor

    python3 samla.py     # hämtar Benutas sajtkarta och 24 produktsidor, ca 35 sekunder
    python3 rapport.py   # bygger rapport-ÅÅÅÅ-MM-DD.html

Listorna sparas i `data/`. Från andra körningen visar rapporten vad som har tillkommit och försvunnit.
Slutsatser skrivs för hand i `data/slutsatser-ÅÅÅÅ-MM-DD.txt`, en per rad: `rubrik|text`.

- **Benuta**: robots.txt läses före varje körning och följs. `/api` används inte.
- **Volero**: hämtas inte automatiskt. Deras agents.md kräver att agenter signerar sina anrop
  (Web Bot Auth), vilket vi inte gör. Listan från 2026-12-25 är en engångshämtning.
- **Tapeso**: blockerar program (Cloudflare). Spärren ska inte kringgås.

## Global report

`python3 global_report.py` builds `global-report.html`. The daily routine is described in `AGENT.md`.
