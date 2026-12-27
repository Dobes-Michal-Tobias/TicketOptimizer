"""Hand-checked cases. Hops are written directly, so no internet is needed."""

import itertools
import random
from datetime import date, datetime, timedelta

import pytest

from app import tariffs
from app.coverage import Hop, Stop
from app.optimizer import solve
from app.tariffs import Offer, day_off, pay

SAT, WED = datetime(2027, 1, 9, 9), datetime(2027, 1, 13, 9)
ZONES = ["100", "215", "225", "235", "245", "255", "265", "275", "285", "295"]


def brno_svitavy(start, journey=0, back=False):
    p, q, r = Stop("Brno hl.n.", 0, 0), Stop("Březová nad Svitavou", 0, 0), Stop("Svitavy", 0, 0)
    way = [(p, q, 57, 50, set(ZONES), {"jmk", "cd", "sjt"}), (q, r, 17, 12, set(), {"iredo", "iredo-presah", "cd", "sjt", "cd-Pardubický kraj"})]
    hops, t = [], start
    for a, b, km, minutes, zones, scopes in (reversed(way) if back else way):
        hops.append(Hop(journey, b if back else a, a if back else b, t, t + timedelta(minutes=minutes), "R19", "R", km,
                        frozenset(zones), frozenset({"x", "y"}), ("Pardubický kraj",) * 2, scopes))
        t += timedelta(minutes=minutes)
    return hops


def there_and_back(day):
    return brno_svitavy(day) + brno_svitavy(day + timedelta(hours=7), 1, True)


def test_one_adult_one_way():
    # 10 zones IDS JMK 89 + IREDO 17 km in the app 40, against 172 with CD or OneTicket
    plan = solve(brno_svitavy(WED), {"dospely": 1})
    assert plan.total == 89 + 40
    assert solve(brno_svitavy(WED), {"dospely": 1}, how="paper").total == 89 + 46
    assert solve(brno_svitavy(WED), {"dospely": 1}, only=lambda t, k: t == "cd").total == 172


def test_family_on_weekend():
    # one IDS JMK day ticket for all five (230) + IREDO 2x (2x40 + 3x20)
    plan = solve(there_and_back(SAT), {"dospely": 2, "dite": 3})
    assert plan.total == 230 + 2 * (2 * 40 + 3 * 20)
    assert not plan.unknown


def test_group_day_ticket_not_on_workday():
    plan = solve(there_and_back(WED), {"dospely": 2, "dite": 3})
    assert all("volný den" not in o.name for o, _, _ in plan.bought)
    assert plan.total > 510


def test_bike_takes_a_seat_on_weekend():
    # 2 adults + 2 bikes fit on one weekend day ticket, the bikes cost nothing extra
    hops = [h for h in there_and_back(SAT) if "jmk" in h.scopes]
    assert solve(hops, {"dospely": 2, "kolo": 2}).total == 230
    assert solve(hops, {"dospely": 2}).total == 230


def test_only_two_over_fifteen():
    hops = [h for h in there_and_back(SAT) if "jmk" in h.scopes]
    plan = solve(hops, {"mladez": 5}, only=lambda t, k: k["id"] == "jmk-skupina")
    assert sum(n for _, n, _ in plan.bought) == 3


def test_cd_group_matches_official_example():
    # CD: 3 people, 42 km, 247 Kc
    hop = Hop(0, Stop("a", 0, 0), Stop("b", 0, 0), WED, WED + timedelta(hours=1), "R", "R", 42, scopes={"cd"})
    assert solve([hop], {"dospely": 3}, only=lambda t, k: k["id"] == "cd-skupina").total == 247


def test_cd_distance_fare_not_on_local_trains_in_jmk():
    hop = Hop(0, Stop("a", 0, 0), Stop("b", 0, 0), WED, WED + timedelta(hours=1), "Os", "Os", 42,
              regions=frozenset({"Jihomoravský kraj"}), scopes={"cd"})
    plan = solve([hop], {"dospely": 1})
    assert plan.total == 799
    hop.category = "R"
    assert solve([hop], {"dospely": 1}).total == 105


def test_unknown_price_is_reported():
    hop = Hop(0, Stop("a", 0, 0), Stop("b", 0, 0), WED, WED + timedelta(hours=1), "bus")
    plan = solve([hop], {"dospely": 2})
    assert plan.unknown == {(0, "dospely")} and plan.total == 0


def test_large_scout_group():
    party = {"dite": 22, "mladez": 4, "dospely": 4}
    plan = solve(there_and_back(SAT), party)
    assert plan.proven and not plan.unknown
    assert sum(n for _, _, n in plan.people) == 30
    check_covered(plan, 4, party)


def test_tickets_that_cannot_be_split(monkeypatch):
    # {0,1} {1,2} {0,2} cover three hops twice, yet two people cannot share them
    mk = lambda i, s, p: Offer("x", i, i, p, frozenset(s), cat="dospely")
    items = [mk("a", {0, 1}, 10), mk("b", {1, 2}, 10), mk("c", {0, 2}, 10)]
    monkeypatch.setattr("app.optimizer.offers", lambda *a: items)
    plan = solve([None] * 3, {"dospely": 2})
    assert plan.total == 40
    check_covered(plan, 3, {"dospely": 2})


def check_covered(plan, n_hops, party):
    for cat, held, _ in plan.people:
        assert set().union(*(o.hops for o in held)) == set(range(n_hops))
        assert all(o.cat == cat or cat in o.who for o in held)
    assert {c: sum(n for k, _, n in plan.people if k == c) for c in party} == party


@pytest.mark.parametrize("seed", range(12))
def test_against_brute_force(monkeypatch, seed):
    """Two people, three hops, random tickets: compare with trying everything."""
    rnd = random.Random(seed)
    items = [Offer("x", str(i), str(i), rnd.randint(5, 40), frozenset(rnd.sample(range(3), rnd.randint(1, 3))),
                   cat="dospely") for i in range(5)]
    items.append(Offer("x", "g", "g", rnd.randint(20, 60), frozenset(rnd.sample(range(3), 2)), who=("dospely",), seats=2))
    items += [Offer("x", f"s{h}", "s", 45, frozenset({h}), cat="dospely") for h in range(3)]
    monkeypatch.setattr("app.optimizer.offers", lambda *a: items)
    personal = [o for o in items if o.cat]
    def cheapest(covered):
        return min(sum(o.price for o in c) for r in range(4) for c in itertools.combinations(personal, r)
                   if covered.union(*(o.hops for o in c)) == {0, 1, 2})
    g = next(o for o in items if o.seats)
    best = min(2 * cheapest(set()), g.price + 2 * cheapest(set(g.hops)))
    assert solve([None] * 3, {"dospely": 2}).total == best


def test_holidays():
    assert day_off(date(2027, 3, 26)) and day_off(date(2027, 3, 29)) and day_off(date(2027, 7, 5))
    assert not day_off(date(2027, 3, 25)) and not day_off(date(2027, 1, 13))


def test_tariff_files():
    for t in tariffs.load().values():
        assert t["sources"] and t["checked"] and t["valid_from"]
        for k in t["tickets"]:
            assert k["kind"] in ("pass", "group", "single", "progressive")
    assert pay([250, 230], "app") == 230 and pay([250, 230], "paper") == 250 and pay([None, 5], "paper") is None


def simple(km=42, scopes=("cd", "sjt"), journeys=1):
    return [Hop(j, Stop("a", 0, 0), Stop("b", 0, 0), WED + timedelta(hours=4 * j), WED + timedelta(hours=4 * j + 1), "R", "R", km, scopes=set(scopes))
            for j in range(journeys)]


def test_in_karta():
    # 74 km: Flexi 172, with IN 25 129, with IN 50 86, IN 100 free
    for cat, total in (("dospely", 172), ("in25", 129), ("in50", 86), ("in100", 0)):
        assert solve(brno_svitavy(WED), {cat: 1}, only=lambda t, k: t == "cd").total == total
    # elsewhere an adult like any other, also in a group ticket
    regional = lambda t, k: t in ("jmk", "iredo")
    for how in ("app", "paper"):
        assert solve(there_and_back(SAT), {"in50": 2, "dite": 3}, how, regional).total == solve(there_and_back(SAT), {"dospely": 2, "dite": 3}, how, regional).total


def test_dog_prices():
    dog = lambda hops, how="app": solve(hops, {"dospely": 1, "pes": 1}, how).total - solve(hops, {"dospely": 1}, how).total
    assert dog(simple(42)) == 30 and dog(simple(200)) == 50
    # IDS JMK 10 zones 44, IREDO 17 km a quarter of 40 / 46 rounded down
    assert solve(brno_svitavy(WED), {"dospely": 1, "pes": 1}, only=lambda t, k: t in ("jmk", "iredo")).total == 89 + 40 + 44 + 10
    assert solve(brno_svitavy(WED), {"dospely": 1, "pes": 1}, "paper", lambda t, k: t in ("jmk", "iredo")).total == 89 + 46 + 44 + 11


def test_dog_takes_a_seat_on_weekend():
    hops = [h for h in there_and_back(SAT) if "jmk" in h.scopes]
    assert solve(hops, {"dospely": 2, "pes": 1}).total == 230


def test_free_dog_only_with_network_ticket():
    hops = simple(30, ("idsok", "cd"), journeys=3)
    plan = solve(hops, {"dospely": 1, "pes": 2, "kolo": 1})
    # 201 for the person; one dog and one bike free, the second dog pays CD 3x 30
    assert plan.total == 201 + 90 and not plan.unknown
    # nobody has the network ticket, so the dog cannot go free
    plan = solve(simple(10, ("idsok", "cd")), {"dospely": 1, "pes": 1})
    assert plan.total == solve(simple(10, ("cd",)), {"dospely": 1}).total + 30


def test_oneticket_dog_needs_oneticket():
    sjt_dog = lambda t, k: k["id"] in ("cd-km", "sjt-pes")
    assert solve(simple(), {"dospely": 1, "pes": 1}, only=sjt_dog).unknown == {(0, "pes")}
    assert not solve(simple(), {"dospely": 1, "pes": 1}, only=lambda t, k: t == "sjt").unknown


@pytest.mark.parametrize("scopes", ["jmk", "iredo iredo-presah", "vdv vdv-presah", "idsok", "pid pid-vnejsi", "cd", "sjt"])
def test_every_category_has_a_price(scopes):
    hop = simple(20, scopes.split())[0]
    hop.zones, hop.ends = frozenset({"300", "310"}), ("Pardubický kraj" if "iredo" in scopes else "Kraj Vysočina",) * 2
    plan = solve([hop], dict.fromkeys([*tariffs.PEOPLE, *tariffs.IN_KARTA, *tariffs.ALONG], 1))
    assert not plan.unknown
