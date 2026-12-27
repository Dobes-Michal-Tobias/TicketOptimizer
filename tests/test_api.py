"""The website's calls, with a stored connection instead of the internet."""

from fastapi.testclient import TestClient

from app import main, tariffs, timetable

client = TestClient(main.create_app())
# R19 with the real coordinates of its stops
STOPS = [("Brno hl.n.", 49.19037, 16.61234, 0), ("Blansko", 49.35419, 16.64430, 20), ("Letovice", 49.5449, 16.5748, 38),
         ("Březová nad Svitavou", 49.6443, 16.5180, 46), ("Svitavy", 49.76008, 16.47985, 60)]


def leg(day, agency="České dráhy, a.s.", mode="REGIONAL_RAIL", label="R19 (R 870)"):
    at = lambda m: f"2027-01-{day:02}T{9 + m // 60:02}:{m % 60:02}:00+01:00"
    return {"mode": mode, "agency": agency, "line": "R19", "label": label,
            "stops": [{"name": n, "lat": a, "lon": o, "arr": at(m), "dep": at(m)} for n, a, o, m in STOPS]}


def ask(party, day=9, **kw):
    r = client.post("/api/price", json={"party": party, "journeys": [[leg(day, **kw)]]})
    assert r.status_code == 200, r.text
    return r.json()


def test_zones_are_counted_even_without_stopping():
    hops = main.make_hops([[main.Leg(**leg(13))]])
    zones = frozenset().union(*(h.zones for h in hops))
    assert len(zones) == 10          # the fast train skips five of them
    assert tariffs.tariff_km(hops) == 74      # as in the timetable


def test_single_trip_splits_in_brezova():
    data = ask({"dospely": 1}, day=13)
    assert [t["tariff"] for t in data["tickets"]] == ["IDS JMK", "IREDO"]
    assert data["tickets"][0]["total"] == 89
    assert data["tickets"][0]["stretches"][0]["to"] == "Březová nad Svitavou"
    assert data["total"] < data["compare"][0]["total"]


def test_regional_tickets_not_valid_in_other_expresses():
    data = ask({"dospely": 1}, label="EC 279")
    assert {t["tariff"] for t in data["tickets"]} == {"České dráhy"}


def test_long_distance_bus_has_no_price():
    data = ask({"dospely": 1}, mode="COACH", agency="Dálkový dopravce")
    assert data["unknown"][0]["category"] == "dospely" and data["total"] == 0


def test_empty_party_is_refused():
    assert client.post("/api/price", json={"party": {}, "journeys": [[leg(9)]]}).status_code == 422


def test_connections_are_cleaned(monkeypatch):
    stop = lambda n, t: {"name": n, "lat": 49.0, "lon": 16.0, "departure": t, "arrival": t}
    walk = {"mode": "WALK", "from": stop("x", "2027-01-09T07:50:00Z"), "to": stop("y", "2027-01-09T07:56:00Z")}
    train = {"mode": "REGIONAL_RAIL", "agencyName": "ČD", "routeShortName": "R19", "displayName": "R19 (R 870)",
             "startTime": "2027-01-09T07:56:00Z", "endTime": "2027-01-09T08:56:00Z",
             "from": stop("Brno", "2027-01-09T07:56:00Z"), "to": stop("Svitavy", "2027-01-09T08:56:00Z")}
    monkeypatch.setattr(timetable, "_get", lambda *a: {"itineraries": [{"legs": [walk, train]}, {"legs": [train]}]})
    place = {"name": "a", "lat": 49, "lon": 16}
    got = client.post("/api/connections", json={"start": place, "goal": place, "when": "2027-01-09T08:00"}).json()
    assert len(got) == 1 and got[0]["dep"].startswith("2027-01-09T08:56")
    assert client.get("/").status_code == 200 and client.get("/api/tariffs").json()


def test_vdv_reaches_tisnov_only_from_vysocina():
    stops = [("Žďár nad Sázavou", 49.5539, 15.9388), ("Křižanov", 49.3897, 16.1075), ("Tišnov", 49.3478, 16.4215), ("Brno hl.n.", 49.1904, 16.6123)]
    row = leg(13, agency="RegioJet a.s.", label="R9 (R 1447)") | {"line": "R9"}
    row["stops"] = [s | {"name": n, "lat": a, "lon": o} for s, (n, a, o) in zip(row["stops"], stops)]
    r = client.post("/api/price", json={"party": {"dospely": 1}, "journeys": [[row]]}).json()
    vdv = next(t for t in r["tickets"] if t["tariff"].startswith("VDV"))
    assert vdv["stretches"][0]["from"] == "Žďár nad Sázavou"
    # a trip wholly outside the region cannot use it
    row["stops"] = row["stops"][2:]
    r = client.post("/api/price", json={"party": {"dospely": 1}, "journeys": [[row]]}).json()
    assert {t["tariff"] for t in r["tickets"]} == {"IDS JMK"}


def test_train_names():
    from app.coverage import train_kind
    assert train_kind("R12 (Sp 2417)", "R12") == ("Sp", "R12")
    assert train_kind("R19 (R 870)", "R19") == ("R", "R19")
    assert train_kind("Ex2 (EC 120)", "Ex2") == ("EC", "Ex2")
    assert train_kind("Os 3712", "") == ("Os", "") and train_kind("S2", "S2") == ("Os", "S2")
