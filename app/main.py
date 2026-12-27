"""Web API and static files."""

from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import timetable
from .coverage import Hop, Stop, annotate
from .optimizer import solve
from .tariffs import ALONG, load

Category = Literal["dite", "mladez", "student", "dospely", "in25", "in50", "in100", "senior", "kolo", "pes"]


class Place(BaseModel):
    name: str
    lat: float
    lon: float


class Search(BaseModel):
    start: Place
    goal: Place
    when: datetime
    trains_only: bool = True


class LegStop(Place):
    arr: datetime
    dep: datetime


class Leg(BaseModel):
    mode: str
    agency: str
    line: str
    label: str
    stops: list[LegStop] = Field(min_length=2, max_length=120)


class Request(BaseModel):
    party: dict[Category, int]
    journeys: list[list[Leg]] = Field(min_length=1, max_length=12)
    pay: Literal["app", "paper"] = "app"


def make_hops(journeys: list[list[Leg]]) -> list[Hop]:
    hops = []
    for j, legs in enumerate(journeys):
        for leg in legs:
            for a, b in zip(leg.stops, leg.stops[1:]):
                hop = Hop(j, Stop(a.name, a.lat, a.lon), Stop(b.name, b.lat, b.lon), a.dep, b.arr, leg.label)
                hops.append(annotate(hop, leg.mode, leg.agency, leg.line))
    return sorted(hops, key=lambda h: h.dep)


def stretches(hops: list[Hop], covered: set) -> list[dict]:
    """Joins neighbouring hops: "Brno – Březová nad Svitavou"."""
    out = []
    for i in sorted(covered):
        h = hops[i]
        if out and out[-1]["last"] == i - 1 and hops[i - 1].journey == h.journey:
            out[-1] |= {"to": h.b.name, "last": i}
        else:
            out.append({"journey": h.journey, "from": h.a.name, "to": h.b.name, "dep": h.dep, "last": i})
    return [{k: v for k, v in s.items() if k != "last"} for s in out]


def price(hops: list[Hop], party: dict, pay: str) -> dict:
    plan = solve(hops, party, pay)
    tickets, by_offer = [], {}
    for o, n, extra in sorted(plan.bought, key=lambda b: (min(b[0].hops), b[0].tariff)):
        by_offer[o] = len(tickets)
        checks = {hops[i].check[o.tariff] for i in o.hops if o.tariff in hops[i].check}
        people_here = {i for p, _, _ in plan.bought if p.tariff == o.tariff and p.cat not in ALONG for i in p.hops}
        if o.cat in ALONG and not o.hops <= people_here:
            checks.add("lidé tu mají jízdenku jiného tarifu, ověř, že ji dopravce k ní uzná")
        users = Counter()
        for cat, held, count in plan.people:
            if o in held:
                users[cat] += count
        t = load()[o.tariff]
        tickets.append({
            "tariff": t["name"], "name": o.name, "count": n, "extra": extra, "total": o.price * n + o.extra * extra,
            "price": o.price, "buy": t["buy"], "users": users, "stretches": stretches(hops, o.hops),
            "start": min(hops[i].dep for i in o.hops), "estimate": o.estimate, "notes": sorted(checks | ({o.note} - {""}))})
    people = [{"category": c, "count": n, "tickets": sorted(by_offer[o] for o in held)} for c, held, n in plan.people]
    unknown = [{"category": c, "stretches": stretches(hops, {h for h, cat in plan.unknown if cat == c})}
               for c in sorted({c for _, c in plan.unknown})]

    def compare(name, only):
        p = solve(hops, party, pay, only)
        return {"name": name, "total": None if p.unknown else p.total}
    train = lambda t, k: t in ("cd", "sjt")
    others = [compare("Každý zvlášť, jednotlivé jízdenky ČD a OneTicket", lambda t, k: train(t, k) and k["kind"] == "single"),
              compare("Jen ČD a OneTicket včetně skupinových a celodenních", train)]
    return {"total": plan.total, "proven": plan.proven, "tickets": tickets, "people": people, "unknown": unknown, "compare": others}


def create_app() -> FastAPI:
    app = FastAPI(title="Jízdenky")

    def call(f, *args):
        try:
            return f(*args)
        except httpx.HTTPStatusError as e:
            busy = e.response.status_code == 429
            raise HTTPException(502, "Moc dotazů na jízdní řády najednou, počkej minutu." if busy else
                                "Jízdní řády (Transitous) hlásí chybu, zkus jiné zadání.") from e
        except httpx.HTTPError as e:
            raise HTTPException(502, "Jízdní řády (Transitous) teď neodpovídají, zkus to za chvíli.") from e

    @app.get("/api/places")
    def places(q: str):
        return call(timetable.places, q) if len(q.strip()) >= 2 else []

    @app.post("/api/connections")
    def connections(s: Search):
        found = call(timetable.connections, s.start.model_dump(), s.goal.model_dump(), s.when.replace(tzinfo=None), s.trains_only)
        for c in found:   # carriers whose prices we do not know (Leo Express, RegioJet...)
            legs = [Leg(**leg) for leg in c["legs"]]
            c["unpriced"] = sorted({leg.agency for leg in legs if not all(h.scopes for h in make_hops([[leg]]))})
        return found

    @app.post("/api/price")
    def get_price(r: Request):
        party = {c: n for c, n in r.party.items() if n > 0}
        if not party or any(n > 60 for n in party.values()):
            raise HTTPException(422, "Zadej 1 až 60 cestujících v každé kategorii.")
        if not party.keys() - set(ALONG):
            raise HTTPException(422, "Kolo ani pes sám nejede, přidej aspoň jednoho člověka.")
        return price(make_hops(r.journeys), party, r.pay)

    @app.get("/api/tariffs")
    def tariffs():
        return [{k: str(t[k]) if k in ("checked", "valid_from") else t[k] for k in ("name", "checked", "valid_from", "sources")} for t in load().values()]

    app.mount("/", StaticFiles(directory=Path(__file__).parent / "static", html=True))
    return app
