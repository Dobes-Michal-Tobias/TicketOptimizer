"""Connections from Transitous (https://transitous.org/api/)."""

import json
import os
from datetime import datetime
from functools import lru_cache
from zoneinfo import ZoneInfo

import httpx

URL = "https://api.transitous.org/api"
PRAGUE = ZoneInfo("Europe/Prague")
RAIL_MODES = "REGIONAL_RAIL,REGIONAL_FAST_RAIL,LONG_DISTANCE,NIGHT_RAIL,HIGHSPEED_RAIL,SUBURBAN"


def _get(path: str, params: dict):
    return json.loads(_fetch(path, tuple(params.items())))


@lru_cache(maxsize=500)   # the service is run by volunteers, never ask twice
def _fetch(path: str, params: tuple) -> str:
    # Transitous asks for a contact; it is sent only when the user sets it.
    contact = os.environ.get("TRANSITOUS_CONTACT", "")
    agent = "open-source-fare-tool/0.1" + (f" ({contact})" if contact else " (prototype)")
    r = httpx.get(f"{URL}/{path}", params=dict(params), headers={"User-Agent": agent}, timeout=25)
    r.raise_for_status()
    return r.text


def places(query: str) -> list[dict]:
    out, seen = [], set()
    for p in _get("v1/geocode", {"text": query, "language": "cs", "type": "STOP"}):
        if p.get("country") not in ("CZ", None):
            continue
        areas = [a["name"] for a in p.get("areas", []) if a.get("adminLevel") in (4, 8)]
        key = (p["name"], round(p["lat"], 2), round(p["lon"], 2))
        if key not in seen:
            seen.add(key)
            out.append({"name": p["name"], "area": ", ".join(reversed(areas)), "lat": p["lat"], "lon": p["lon"]})
    return out[:8]


def local(text: str) -> str:
    return datetime.fromisoformat(text.replace("Z", "+00:00")).astimezone(PRAGUE).isoformat()


def connections(a: dict, b: dict, when: datetime, trains_only: bool) -> list[dict]:
    params = {"fromPlace": f"{a['lat']},{a['lon']}", "toPlace": f"{b['lat']},{b['lon']}",
              "time": when.replace(tzinfo=PRAGUE).isoformat(), "numItineraries": 5, "maxPreTransitTime": 900, "maxPostTransitTime": 900}
    if trains_only:
        params["transitModes"] = RAIL_MODES
    best = {}
    for it in _get("v5/plan", params).get("itineraries", []):
        legs = []
        for l in it["legs"]:
            if l["mode"] == "WALK":
                continue
            stops = [l["from"], *(l.get("intermediateStops") or []), l["to"]]
            legs.append({
                "mode": l["mode"], "agency": l.get("agencyName") or "", "line": l.get("routeShortName") or "",
                "label": l.get("displayName") or l.get("routeShortName") or "",
                "stops": [{"name": s["name"], "lat": s["lat"], "lon": s["lon"],
                           "arr": local(s.get("scheduledArrival") or s.get("arrival") or l["startTime"]),
                           "dep": local(s.get("scheduledDeparture") or s.get("departure") or l["endTime"])} for s in stops]})
        if not legs:
            continue
        # one train comes from several feeds, sometimes cut in two; keep the simplest
        key = legs[0]["stops"][0]["dep"], legs[-1]["stops"][-1]["arr"]
        if key not in best or len(legs) < len(best[key]):
            best[key] = legs
    return [{"legs": legs, "dep": dep, "arr": arr} for (dep, arr), legs in sorted(best.items())]
