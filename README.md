# Jízdenky pro partu (TicketOptimizer)

Najde nejlevnější kombinaci krajských, skupinových, celodenních a jednotlivých jízdenek pro celou skupinu a celý výlet (cesta tam, zpět, víc dní). Počítá zvlášť děti, mládež, studenty, dospělé, dospělé s In Kartou 25, 50 a 100, seniory, kola a psy. Pro vedoucí v Junáku, rodiny a lidi, kteří tráví ve vlaku celý den. Pokusný nástroj bez záruky, jízdenky neprodává.

## Spuštění

Statický web, nic se neinstaluje ani nesestavuje. Potřebuje jen obyčejný webový server (otevřít `index.html` ze složky nejde):

```powershell
py -m http.server 8137
```

Pak http://localhost:8137, testy na http://localhost:8137/tests/.

Vložená v jiné stránce (iframe) aplikace skryje nadpis, ukáže odkaz na otevření přes celou stránku a posílá rodiči svou výšku zprávou `{ jizdenky: pixely }`. Tmavý nebo světlý režim přebírá od rodiče, samostatně otevřená se řídí systémem (`js/theme.js`).

## Jak to funguje

Všechno běží v prohlížeči návštěvníka.

| Kde | Co |
|---|---|
| `tariffs/*.yaml` | ceny a pravidla jízdenek, zdroj a datum kontroly; formát v `tariffs/README.md` |
| `js/timetable.js` | spoje z Transitous |
| `js/coverage.js` | rozdělí cestu na úseky mezi zastávkami a určí, které tarify na nich platí |
| `js/tariffs.js` | z tarifů vyrobí všechny jízdenky použitelné pro daný výlet |
| `js/optimizer.js` | vybere nejlevnější sadu, která každému pokryje každý úsek (celočíselné programování, HiGHS) |
| `js/ideas.js` | „Nevím, kam jet“: celodenní jízdenky kolem startu a stanice, kam se s nimi dá dojet; zatím skryté (`SHOW_IDEAS` v `js/app.js`) |
| `js/link.js` | odkaz na výlet (všechno je v adrese za `#`, na server se neposílá) |
| `js/price.js`, `js/worker.js` | načtení dat a sestavení výsledku, mimo hlavní vlákno stránky |
| `index.html`, `js/app.js`, `style.css` | web (Preact) |
| `data/` | síť tratí a hranice krajů (OpenStreetMap), zóny IDS JMK, kilometrické ceníky; vyrábí `tools/build_data.py` |
| `vendor/` | HiGHS 1.16.1, js-yaml 5.6.1 a Preact s htm, beze změn |

Jízdní řády dává [Transitous](https://transitous.org/api/), služba dobrovolníků. Podmínky: otevřený kód, nekomerční použití, rozumný počet dotazů, viditelný odkaz na zdroje a kontakt na stránce.

Zásada: radši levnější jízdenku nenabídnout než poradit neplatnou. Co je jen pravděpodobné, web označí.

## Co umí a co chybí

| Tarif | Časové a skupinové | Jednotlivé | Kolo | Pes |
|---|---|---|---|---|
| IDS JMK | ano | ano, podle zón | ano | ano |
| IREDO | ano | odhad podle km | jen 24hodinová | ano |
| VDV | ano | odhad podle km | jen 24hodinová | ano |
| PID | ano | **ne** | ve vlacích mimo Prahu | ano |
| IDSOK | ano | **ne** | zdarma k síťové | zdarma k síťové |
| DÚK (Ústecký) | ano | odhad podle km | ano | ano |
| IDOL (Liberecký) | ano | odhad podle km | **ne** | **ne** |
| IDESKA (Jihočeský) | ano | odhad podle km | ano | ano |
| IDPK (Plzeňský) | ano | jen síťová na 240 minut | ano | ano |
| ODIS (Moravskoslezský) | ano | odhad podle km, jen v aplikaci | ano | ano |
| IDZK (Zlínský) | jen pro jednoho | odhad podle km | ano | **ne** |
| IDOK (Karlovarský) | **ne**, jen jízdenky ČD | **ne** | – | – |
| České dráhy | ano, regiony přibližně podle krajů | ano, včetně In Karty a skupinové slevy | ano | jen jednotlivě |
| OneTicket | ano | ano, bez zpáteční a věrnostní slevy | ano | ano |

- In Karta zlevňuje jen Flexi jízdenku ČD, v ostatních tarifech platí její držitel jako dospělý. Pořizovací cenu karty nepočítáme.
- Kolo a pes, kteří smí jet jen k jízdence cestujícího (PID, IDSOK, VDV, OneTicket), se počítají nejvýš po jednom na člověka.
- IDOK: ve vlacích platí jen 7denní a 30denní jízdenky. Přeshraniční EgroNet chybí, cenu v korunách jsme nenašli.
- Chybí městské ceníky (Ostrava XXL, Plzeň, Zlín a další) a varianty regionálních jízdenek s Německem a Rakouskem.
- V nových krajích radši vynecháváme sporné rychlíky a expresy (třeba Ex1 v ODIS, Ex7 v IDESKA).
- Chybí slevy ZTP a ZTP/P, 1. třída a sleva pro lidi nad 70 let.
- Nezná akční a vázané jízdenky ČD, předplatné ani ceny RegioJetu a Leo Expressu.
- Autobusy mimo IDS JMK a PID: zařazení linky do systému jen odhaduje podle kraje.
- Kilometry jsou z délky kolejí, od tarifních se mohou lišit asi o 1 km.
- Ceny je nutné hlídat ručně: ČD, OneTicket a IREDO se mění v prosinci, ostatní i během roku.

## Aktualizace dat

`tools/build_data.py` (popis v hlavičce). Vstupy: `TrainLog/data/raw/regions.json` a `TrainLog/data/network/cz.json` (výtah je `data/network.json`), GTFS IDS JMK (`https://kordis-jmk.cz/gtfs/gtfs.zip`), tarif ČD a cenový věstník MF převedené přes `pdftotext -layout -enc UTF-8`.

Po změně cen se změní i očekávané výsledky v `tests/cases.json`. Původní verze v Pythonu, která je spočítala, je v historii gitu (commit `a2c4387`).

## Licence

Kód MIT. Knihovny ve `vendor/` MIT, Preact s htm MIT a Apache 2.0. Data v `data/network.json` a `data/regions.json`: © přispěvatelé OpenStreetMap, ODbL 1.0.
