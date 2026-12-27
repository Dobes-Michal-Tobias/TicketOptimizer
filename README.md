# Jízdenky pro partu (TicketOptimizer)

Najde nejlevnější kombinaci krajských, skupinových, celodenních a jednotlivých jízdenek pro celou skupinu a celý výlet (cesta tam, zpět, víc dní, kola). Pro vedoucí v Junáku, rodiny a lidi, kteří tráví ve vlaku celý den. Pokusný nástroj bez záruky, jízdenky neprodává.

## Spuštění

```powershell
py -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python -m uvicorn app.main:create_app --factory --port 8080
```

Pak http://localhost:8080. Testy: `.venv\Scripts\python -m pytest`.

Jízdní řády bere z [Transitous](https://transitous.org/api/), službu dobrovolníků. Chce v dotazech kontakt: nastav `TRANSITOUS_CONTACT` (e-mail nebo web), než nástroj začneš používat pravidelně. Podmínky: otevřený kód, nekomerční použití, zhruba do 720 dotazů denně.

## Jak to funguje

| Kde | Co |
|---|---|
| `tariffs/*.yaml` | ceny a pravidla jízdenek, zdroj a datum kontroly; formát v `tariffs/README.md` |
| `app/timetable.py` | spoje z Transitous |
| `app/coverage.py` | rozdělí cestu na úseky mezi zastávkami a určí, které tarify na nich platí |
| `app/tariffs.py` | z tarifů vyrobí všechny jízdenky použitelné pro daný výlet |
| `app/optimizer.py` | vybere nejlevnější sadu, která každému pokryje každý úsek (celočíselné programování, HiGHS) |
| `app/main.py`, `app/static/` | API a web (Preact bez sestavování) |
| `data/` | síť tratí a hranice krajů (OpenStreetMap), zóny IDS JMK, kilometrické ceníky; vyrábí `tools/build_data.py` |

Zásada: radši levnější jízdenku nenabídnout než poradit neplatnou. Co je jen pravděpodobné, web označí.

## Co umí a co chybí

| Tarif | Časové a skupinové | Jednotlivé | Kolo |
|---|---|---|---|
| IDS JMK | ano | ano, podle zón | ano |
| IREDO | ano | odhad podle km | ano |
| VDV | ano | odhad podle km | ano |
| PID | ano | **ne** | **ne** |
| IDSOK | ano | **ne** | – |
| České dráhy | ano, regiony přibližně podle krajů | ano, včetně skupinové slevy | ano |
| OneTicket | ano | ano, bez zpáteční | **ne** |

- Nezná akční a vázané jízdenky ČD, In Kartu, předplatné ani ceny RegioJetu a Leo Expressu.
- Autobusy mimo IDS JMK a PID: zařazení linky do systému jen odhaduje podle kraje.
- Kilometry jsou z délky kolejí, od tarifních se mohou lišit asi o 1 km.
- Ceny je nutné hlídat ručně: ČD, OneTicket a IREDO se mění v prosinci, ostatní i během roku.

## Aktualizace dat

`tools/build_data.py` (popis v hlavičce). Vstupy: `TrainLog/data/raw/regions.json` a `TrainLog/data/network/cz.json` (kopie je `data/network.json`), GTFS IDS JMK (`https://kordis-jmk.cz/gtfs/gtfs.zip`), tarif ČD a cenový věstník MF převedené přes `pdftotext -layout -enc UTF-8`.

## Vztah ke Spojence

[Spojenka](https://www.spojenka.cz/) (MFF UK, MPL 2.0) má vyhledávač spojení a výpočet jízdného 11 krajských systémů, ale vždy pro jednoho cestujícího na jedné cestě. Tady je naopak vrstva nad tím: skupiny, celé výlety a časové jízdenky. Kód ze Spojenky tu není. Možné spojení: její jádro by dodávalo přesné ceny jednotlivých jízdenek (hlavně PID a IDSOK) místo tabulek v `tariffs/`.

## Licence

Kód MIT. Data v `data/network.json` a `data/regions.json`: © přispěvatelé OpenStreetMap, ODbL 1.0.
