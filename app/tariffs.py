"""Tariff files -> tickets that can be bought for a given list of hops."""

import json
import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from functools import cache
from pathlib import Path

import yaml

from .coverage import DATA, KRAJE, LOCAL, NO_CD_LOCAL, Hop

TARIFFS = Path(__file__).resolve().parent.parent / "tariffs"
PEOPLE = ["dite", "mladez", "student", "dospely", "senior"]
IN_KARTA = {"in25": "in25", "in50": "in50", "in100": "zakladni"}   # adults with a CD card -> their column in cd_km.json
ADULTS = ["dospely", *IN_KARTA]
ALONG = ["kolo", "pes"]      # what travels with somebody


@dataclass(frozen=True)
class Offer:
    """One ticket for one set of hops. `cat` for a personal one, `who` for a group."""
    tariff: str
    id: str
    name: str
    price: float
    hops: frozenset
    cat: str = ""
    who: tuple = ()
    seats: int = 0
    max_of: tuple = ()       # ((places, (categories...)), ...)
    extra: float = 0         # price of each person above `seats`
    extra_max: int = 0
    estimate: bool = False
    note: str = ""
    needs: tuple = ()        # valid only next to a person with a ticket of this tariff or id


def with_in_karta(t: dict) -> dict:
    """In Karta holders pay like any other adult unless the ticket says otherwise."""
    more = lambda cats: [*cats, *(c for c in IN_KARTA if c not in cats)] if "dospely" in cats else cats
    if "prices" in t and "dospely" in t["prices"]:
        t["prices"] = {c: t["prices"]["dospely"] for c in IN_KARTA} | t["prices"]
    if "who" in t:
        t["who"] = more(t["who"])
    if "max_of" in t:
        t["max_of"] = [[n, more(cats)] for n, cats in t["max_of"]]
    return t


@cache
def load() -> dict:
    out = {}
    for path in sorted(TARIFFS.glob("*.yaml")):
        t = yaml.safe_load(path.read_text(encoding="utf-8"))
        for region, (one, group) in (t.pop("regional", None) or {}).items():
            note = "platí na tratích podle mapy ČD, ověř hraniční úseky"
            scope, short = f"cd-{region}", region.replace("Kraj ", "").replace(" kraj", "")
            t["tickets"] += [
                {"id": f"cd-den-{short}", "name": f"Celodenní jízdenka, region {short}", "kind": "pass", "scope": scope,
                 "validity": {"days": 1}, "prices": {c: one for c in PEOPLE}, "note": note},
                {"id": f"cd-vikend-{short}", "name": f"Skupinová víkendová, region {short} (až 5 osob)", "kind": "group",
                 "scope": scope, "validity": {"days": 1}, "when": "volno", "price": group, "seats": 5,
                 "max_of": [[2, PEOPLE[1:]]], "who": PEOPLE, "note": note}]
        t["tickets"] = [with_in_karta(k) for k in t["tickets"]]
        out[t["id"]] = t
    return out


@cache
def km_table(name: str) -> dict:
    return json.loads((DATA / f"{name}.json").read_text(encoding="utf-8"))


def easter(year: int) -> date:
    a, b, c = year % 19, year // 100, year % 100
    h = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    k = (32 + 2 * (b % 4) + 2 * (c // 4) - h - c % 4) % 7
    m = (a + 11 * h + 22 * k) // 451
    month, day = divmod(h + k - 7 * m + 114, 31)
    return date(year, month, day + 1)


def day_off(d: date) -> bool:
    fixed = {(1, 1), (5, 1), (5, 8), (7, 5), (7, 6), (9, 28), (10, 28), (11, 17), (12, 24), (12, 25), (12, 26)}
    e = easter(d.year)
    return d.weekday() >= 5 or (d.month, d.day) in fixed or d in (e - timedelta(2), e + timedelta(1))


def pay(price, how: str):
    """Price for "app" (cheapest) or "paper"; None = not sold that way."""
    if not isinstance(price, list):
        return price
    paper, app = price
    return paper if how == "paper" else min(p for p in (paper, app) if p is not None)


def expiry(start: datetime, v: dict) -> datetime:
    if "hours" in v:
        return start + timedelta(hours=v["hours"])
    midnight = start.replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight + timedelta(days=v["days"], hours=v.get("until", 0))


def windows(hops: list[Hop], ticket: dict):
    """Sets of hops one time ticket can cover, for every sensible start."""
    usable = [i for i, h in enumerate(hops) if ticket["scope"] in h.scopes
              and (ticket.get("when") != "volno" or day_off(h.dep.date()))]
    seen = set()
    for i in usable:
        end = expiry(hops[i].dep, ticket["validity"])
        s = frozenset(j for j in usable if hops[j].dep >= hops[i].dep and hops[j].arr <= end)
        if s and s not in seen:
            seen.add(s)
            yield s


def runs(hops: list[Hop], scope: str):
    """Uninterrupted parts of one journey inside the scope."""
    for i in range(len(hops)):
        for j in range(i, len(hops)):
            if hops[j].journey != hops[i].journey or scope not in hops[j].scopes:
                break
            yield range(i, j + 1)


def tariff_km(part: list[Hop]) -> int:
    """Timetable kilometres are slightly above the track length, so round up."""
    return max(1, math.ceil(round(sum(h.km for h in part), 2)))


def single_prices(t: dict, part: list[Hop], how: str):
    """{category: price} of a one-way ticket, or None when it cannot be used."""
    km = tariff_km(part)
    if t.get("restricted") and all(h.category in LOCAL for h in part):
        inside = frozenset().union(*(h.regions for h in part))
        if len(inside) == 1 and inside <= NO_CD_LOCAL:
            return None
    if "data" in t:
        if km > 600:
            return None
        table = km_table(t["data"])
        prices = {c: table["zakladni" if c == "dospely" else "zvyhodnene"][km - 1] for c in PEOPLE}
        # OneTicket has no In Karta column, holders pay the full price there
        return prices | {c: table.get(column, table["zakladni"])[km - 1] for c, column in IN_KARTA.items()}
    size = km if t["by"] == "km" else max(2, len(frozenset().union(*(h.zones for h in part))))
    minutes = (part[-1].arr - part[0].dep).total_seconds() / 60
    # a longer trip than the ticket lasts: buy the first one that lasts long enough
    row = next((r for r in t["table"] if size <= r[0] and minutes <= r[1]), None)
    if row is None:
        return None
    if t.get("halves"):
        full = pay(row[2], how)
        prices = {c: full if c == "dospely" else full / 2 for c in t["columns"]}
        if t.get("quarter"):   # paper tickets are rounded down to whole crowns
            prices |= {c: full // 4 if how == "paper" else full / 4 for c in t["quarter"]}
    else:
        prices = {c: pay(p, how) for c, p in zip(t["columns"], row[2:])}
    return with_in_karta({"prices": prices})["prices"]


def offers(hops: list[Hop], cats: set[str], how: str = "app", only=None) -> list[Offer]:
    """Every offer worth considering. `only(tariff id, ticket)` can restrict them."""
    out = []
    for tariff in load().values():
        for t in tariff["tickets"]:
            if only and not only(tariff["id"], t):
                continue
            base = dict(tariff=tariff["id"], id=t["id"], name=t["name"], estimate=t.get("estimate", False), note=t.get("note", ""),
                        needs=tuple(t.get("needs", ())))
            group = dict(who=tuple(t.get("who", ())), max_of=tuple((n, tuple(c)) for n, c in t.get("max_of", ())))
            if t["kind"] == "pass":
                for s in windows(hops, t):
                    for c in cats & t["prices"].keys():
                        p = pay(t["prices"][c], how)
                        if p is not None:
                            est = base["estimate"] or (t.get("estimate_reduced", False) and c not in ADULTS)
                            out.append(Offer(**{**base, "estimate": est}, price=p, hops=s, cat=c))
            elif t["kind"] == "group":
                p = pay(t["price"], how)
                if p is not None:
                    out += [Offer(**base, **group, price=p, hops=s, seats=t["seats"]) for s in windows(hops, t)]
            else:
                for r in runs(hops, t["scope"]):
                    part = [hops[i] for i in r]
                    if t["scope"].endswith("-presah") and not {part[0].ends[0], part[-1].ends[1]} & KRAJE[tariff["id"]]:
                        continue   # beyond the border only from or to the home region
                    prices = single_prices(t, part, how)
                    if prices is None:
                        continue
                    if t["kind"] == "progressive":
                        km = tariff_km(part) - 1
                        table = km_table(t["data"])
                        out.append(Offer(**base, **group, price=table["zakladni"][km] + table["in25"][km], hops=frozenset(r),
                                         seats=2, extra=table["skupina3"][km], extra_max=t["max"] - 2))
                    else:
                        out += [Offer(**base, price=prices[c], hops=frozenset(r), cat=c) for c in cats & prices.keys()]
    return prune(out)


def prune(items: list[Offer]) -> list[Offer]:
    """Drops personal tickets beaten by another that covers at least as much."""
    personal, keep = {}, [o for o in items if not o.cat]
    for o in sorted((o for o in items if o.cat), key=lambda o: (o.price, -len(o.hops))):
        kept = personal.setdefault(o.cat, [])
        if not any(o.hops <= k.hops and k.needs in ((), o.needs) for k in kept):
            kept.append(o)
    return keep + [o for kept in personal.values() for o in kept]
