# Jízdenky pro partu (TicketOptimizer)

Najde nejlevnější kombinaci krajských, skupinových, celodenních a jednotlivých jízdenek pro celou skupinu a celý výlet (cesta tam, zpět, víc dní). Počítá zvlášť děti, mládež, studenty, dospělé, dospělé s In Kartou 25, 50 a 100, seniory, kola a psy. Pro vedoucí v Junáku, rodiny a lidi, kteří tráví ve vlaku celý den. Pokusný nástroj bez záruky, jízdenky neprodává.

## Spuštění

```powershell
py -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python -m uvicorn app.main:create_app --factory --port 8137
```

Pak http://localhost:8137. Testy: `.venv\Scripts\python -m pytest`.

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

| Tarif | Časové a skupinové | Jednotlivé | Kolo | Pes |
|---|---|---|---|---|
| IDS JMK | ano | ano, podle zón | ano | ano |
| IREDO | ano | odhad podle km | jen 24hodinová | ano |
| VDV | ano | odhad podle km | jen 24hodinová | ano |
| PID | ano | **ne** | ve vlacích mimo Prahu | ano |
| IDSOK | ano | **ne** | zdarma k síťové | zdarma k síťové |
| České dráhy | ano, regiony přibližně podle krajů | ano, včetně In Karty a skupinové slevy | ano | jen jednotlivě |
| OneTicket | ano | ano, bez zpáteční a věrnostní slevy | ano | ano |

- In Karta zlevňuje jen Flexi jízdenku ČD, v ostatních tarifech platí její držitel jako dospělý. Pořizovací cenu karty nepočítáme.
- Kolo a pes, kteří smí jet jen k jízdence cestujícího (PID, IDSOK, VDV, OneTicket), se počítají nejvýš po jednom na člověka.
- Chybí slevy ZTP a ZTP/P, 1. třída a sleva pro lidi nad 70 let.
- Nezná akční a vázané jízdenky ČD, předplatné ani ceny RegioJetu a Leo Expressu.
- Autobusy mimo IDS JMK a PID: zařazení linky do systému jen odhaduje podle kraje.
- Kilometry jsou z délky kolejí, od tarifních se mohou lišit asi o 1 km.
- Ceny je nutné hlídat ručně: ČD, OneTicket a IREDO se mění v prosinci, ostatní i během roku.

## Aktualizace dat

`tools/build_data.py` (popis v hlavičce). Vstupy: `TrainLog/data/raw/regions.json` a `TrainLog/data/network/cz.json` (kopie je `data/network.json`), GTFS IDS JMK (`https://kordis-jmk.cz/gtfs/gtfs.zip`), tarif ČD a cenový věstník MF převedené přes `pdftotext -layout -enc UTF-8`.

## Kam to směřuje

Veřejná verze na osobním webu. GitHub Pages umí jen statické soubory, takže výpočet (`coverage`, `tariffs`, `optimizer`) se musí přepsat z Pythonu do JavaScriptu a běžet v prohlížeči; Transitous dotazy z cizích webů povoluje.

## Licence

Kód MIT. Data v `data/network.json` a `data/regions.json`: © přispěvatelé OpenStreetMap, ODbL 1.0.
