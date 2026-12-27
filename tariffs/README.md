# Tarify

Jeden soubor = jeden tarif. Ceny se mění jen tady (a v `data/*_km.json`), nikdy v kódu.

- `checked`: kdy někdo cenu porovnal se zdrojem. `valid_from`: od kdy zdroj platí.
- `prices`: kategorie → cena. Číslo = stejná cena všude, `[papír, aplikace]` = dvě ceny, `null` = tak se neprodává.
- Kategorie: `dite` (6–14), `mladez` (15–17), `student` (18–25), `dospely`, `senior` (65+), `kolo`, `pes`. Dospělí s In Kartou (`in25`, `in50`, `in100`) platí všude jako `dospely`, jen Flexi jízdenka ČD má vlastní ceny. Děti do 6 let jezdí zdarma a nepočítají se.
- `scope`: kde jízdenka platí. Názvy oblastí počítá `js/coverage.js`.
- `kind`:
  - `pass`: časová jízdenka pro jednoho,
  - `group`: časová jízdenka pro víc lidí (`seats`, `max_of` = nejvýš tolik míst pro dané kategorie),
  - `single`: jedna cesta bez přerušení, cena podle `by` (`zones` nebo `km`) z tabulky `[do, minut, cena…]`.
- `zlevnene` ve sloupcích tabulky: cena pro všechny kategorie, které nemají vlastní sloupec (děti, mládež, studenti, senioři).
- `rate: {base, km, round, max}`: místo tabulky vzorec `base + km × kilometry`, zaokrouhlený na `round`; zlevněné platí polovinu. `paper: false` = cenu na papíře neznáme.
- `validity`: `{hours: 24}`, nebo `{days: 1}` (kalendářní dny), případně `until: 4` (do 4:00 dalšího dne).
- `when: volno`: platí jen v sobotu, neděli a ve svátek.
- `needs: [tarif nebo id jízdenky]`: jen k jízdence cestujícího, nejvýš jedno kolo a jeden pes na člověka.
- `quarter: [pes]`: spolu s `halves`, tyto kategorie platí čtvrtinu.
- `estimate: true`: cena je odhad, web ji označí.
