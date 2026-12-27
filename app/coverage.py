"""Where each stop-to-stop section (hop) lies and which tariffs are valid on it.

The rule for doubtful cases: rather leave a tariff out than advise an invalid
ticket. A tariff valid only probably (a bus line that may not be integrated)
is allowed with a `check` note, which the website shows."""

import collections
import heapq
import json
import math
import re
from dataclasses import dataclass, field
from datetime import datetime
from functools import cache
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"

# Express lines where regional tickets are valid (sources in tariffs/*.yaml).
R_LINES = {
    "jmk": {"R8", "R9", "R11", "R12", "R13", "R19"},
    "vdv": {"R9", "R11"},
    "idsok": {"R12", "R13", "R18", "R27", "Ex2"},
    "pid": {"R9", "R10", "R16", "R17", "R18", "R19", "R20", "R21", "R22", "R23", "R24", "R26"},
}
KRAJE = {
    "iredo": {"Královéhradecký kraj", "Pardubický kraj"},
    "vdv": {"Kraj Vysočina"},
    "idsok": {"Olomoucký kraj"},
    "pid": {"Praha", "Středočeský kraj"},
}
# Tracks beyond the border where one-way tickets are valid, but only for trips from
# or to the home region (cd.cz pages of VDV and IREDO). Day tickets stay at home.
OVERLAP = {
    "vdv": [("Vlkov-Osová", "Tišnov"), ("Golčův Jeníkov", "Čáslav"), ("Rapotice", "Zastávka u Brna"),
            ("Věžná", "Tišnov"), ("Moravské Budějovice", "Znojmo")],
    "iredo": [("Březová nad Svitavou", "Letovice")],
}
# Inside these regions CD distance fares are not sold for local trains only.
NO_CD_LOCAL = {"Jihočeský kraj", "Jihomoravský kraj", "Moravskoslezský kraj", "Plzeňský kraj", "Ústecký kraj", "Zlínský kraj"}
LOCAL = {"Os", "Sp"}
RAIL = {"REGIONAL_RAIL", "REGIONAL_FAST_RAIL", "LONG_DISTANCE", "HIGHSPEED_RAIL", "NIGHT_RAIL", "RAIL", "SUBURBAN"}


@dataclass
class Stop:
    name: str
    lat: float
    lon: float


@dataclass
class Hop:
    journey: int
    a: Stop
    b: Stop
    dep: datetime
    arr: datetime
    label: str = ""
    category: str = ""            # Os, Sp, R, EC...; "" for buses
    km: float = 0.0
    zones: frozenset = frozenset()    # IDS JMK zones passed
    regions: frozenset = frozenset()
    ends: tuple = (None, None)        # regions of both stops
    scopes: set = field(default_factory=set)
    check: dict = field(default_factory=dict)   # tariff -> what to verify


def metres(lat1, lon1, lat2, lon2):
    return math.hypot((lat1 - lat2) * 111_200, (lon1 - lon2) * 111_200 * math.cos(math.radians(lat1)))


class Nearest:
    """Closest point on a grid of about 1 km cells."""

    def __init__(self, points):   # (lat, lon, value)
        self.grid = collections.defaultdict(list)
        for p in points:
            self.grid[self._cell(p[0], p[1])].append(p)

    @staticmethod
    def _cell(lat, lon):
        return int(lat * 100), int(lon * 70)

    def find(self, lat, lon, limit):
        y, x = self._cell(lat, lon)
        best, value = limit, None
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for p in self.grid.get((y + i, x + j), ()):
                    d = metres(lat, lon, p[0], p[1])
                    if d <= best:
                        best, value = d, p[2]
        return value


class Region:
    def __init__(self, name, ways):
        self.name, self.rows = name, collections.defaultdict(list)
        for way in ways:
            for a, b in zip(way, way[1:]):
                lo, hi = sorted((a[1], b[1]))
                for k in range(int(lo * 100), int(hi * 100) + 1):
                    self.rows[k].append((a, b))

    def contains(self, lat, lon):
        inside = False
        for (x1, y1), (x2, y2) in self.rows.get(int(lat * 100), ()):
            if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
                inside = not inside
        return inside


class Geo:
    def __init__(self):
        load = lambda name: json.loads((DATA / name).read_text(encoding="utf-8"))
        self.regions = [Region(n, w) for n, w in load("regions.json")["regions"].items()]
        self.zones = Nearest([(lat, lon, z) for _, lat, lon, z in load("jmk_zones.json")["stops"]])
        net = load("network.json")
        self.stations = {s["id"]: s for s in net["stations"]}
        self.near = Nearest([(s["lat"], s["lon"], s["id"]) for s in net["stations"]])
        km = {s["id"]: s["km"] for s in net["segments"]}
        minutes = {s["id"]: s["min"] for s in net["segments"]}
        self.links = collections.defaultdict(list)
        for l in net["links"]:
            row = (sum(minutes[s] for s in l["segments"]) + 0.3, sum(km[s] for s in l["segments"]))
            self.links[l["a"]].append((l["b"], *row))
            self.links[l["b"]].append((l["a"], *row))
        self.region = cache(self._region)
        self.track = cache(self._track)
        ids = {s["name"]: s["id"] for s in net["stations"]}
        self.overlap = {t: {s for a, b in parts for s in self.track(ids[a], ids[b])[1]} for t, parts in OVERLAP.items()}

    def _region(self, lat, lon):
        return next((r.name for r in self.regions if r.contains(lat, lon)), None)

    def zone(self, lat, lon):
        return self.zones.find(lat, lon, 500)

    def _track(self, a, b):
        """Fastest track between two stations: (km, stations passed) or None."""
        best, prev, heap = {a: 0.0}, {}, [(0.0, a)]
        while heap:
            cost, at = heapq.heappop(heap)
            if at == b:
                break
            if cost > best[at]:
                continue
            for other, minutes, km in self.links[at]:
                if cost + minutes < best.get(other, math.inf):
                    best[other] = cost + minutes
                    prev[other] = (at, km)
                    heapq.heappush(heap, (best[other], other))
        if b not in best:
            return None
        way, total = [b], 0.0
        while way[-1] != a:
            at, km = prev[way[-1]]
            way.append(at)
            total += km
        return total, way[::-1]


@cache
def geo():
    return Geo()


def train_kind(label: str, line: str):
    """("R", "R19") from labels such as "R19 (R 870)", "Os 3712", "S2"."""
    inner = re.search(r"\((.*)\)", label or "")   # the train itself is in brackets
    m = re.search(r"\b(Os|Sp|Rx|R|Ex|EC|EN|IC|SC|rj|RJ|NJ|LE)\s?\d{3,}", inner.group(1) if inner else label or "")
    ln = re.search(r"\b(?:R|Ex|S)\d{1,2}\b", line or label or "")
    ln = ln.group() if ln else ""
    if m:
        return m.group(1), ln
    if ln:
        return {"S": "Os", "R": "R", "E": "Ex"}[ln[0]], ln
    return "?", ln


def annotate(hop: Hop, mode: str, agency: str, line: str) -> Hop:
    g, agency = geo(), agency or ""
    ends = [(hop.a.lat, hop.a.lon), (hop.b.lat, hop.b.lon)]
    points, rail, ids = list(ends), mode in RAIL, []
    if rail:
        ids = [g.near.find(lat, lon, 1500) for lat, lon in ends]
        track = g.track(*ids) if all(ids) else None
        if track:
            hop.km = track[0]
            inner = [(g.stations[s]["lat"], g.stations[s]["lon"]) for s in track[1][1:-1]]
            points = [ends[0], *inner, ends[1]]
    if not hop.km:
        hop.km = metres(*ends[0], *ends[1]) * 1.3 / 1000
    hop.ends = tuple(g.region(*p) for p in ends)
    end_regions = set(hop.ends)
    hop.regions = frozenset(g.region(*p) for p in points)

    if rail:
        hop.category, line = train_kind(hop.label, line)
        local, r = hop.category in LOCAL, hop.category in ("R", "Rx")
        valid = {t for t, lines in R_LINES.items() if local or (line in lines and (r or line[0] == "E"))}
        if local or r:
            valid.add("iredo")
            hop.scopes.add("sjt")
        if "České dráhy" in agency or ("IDS JMK" in agency and line not in ("R8", "R9")):
            hop.scopes.add("cd")
    elif mode in ("COACH", "WALK", "AIRPLANE", "FERRY"):
        valid = set()
    else:
        valid = {"jmk", "iredo", "vdv", "idsok", "pid"}
        home = {"IDS JMK": "jmk", "PID": "pid", "Pražská integrovaná": "pid"}
        known = next((t for k, t in home.items() if k in agency), None)
        for t in valid - {known}:
            hop.check[t] = f"ověř, že linka {line} jezdí v tomto systému"

    # IDS JMK by the zones of the stops, the others by regions
    if "jmk" in valid:
        end_zones = [g.zone(*p) for p in ends]
        if all(end_zones):
            hop.zones = frozenset(z for z in (g.zone(*p) for p in points) if z)
            brno = {"100", "101"}
            hop.scopes.add("jmk")
            if not hop.zones & brno:
                hop.scopes.add("jmk-mimo-brno")
            if hop.zones <= brno:
                hop.scopes.add("jmk-brno")
    for t, regions in KRAJE.items():
        if t not in valid:
            continue
        if end_regions <= regions:
            hop.scopes |= {t, f"{t}-presah"}
        elif rail and all(e in regions or i in g.overlap.get(t, ()) for e, i in zip(hop.ends, ids)):
            hop.scopes.add(f"{t}-presah")
    if "pid" in hop.scopes:
        if end_regions == {"Praha"}:
            hop.scopes.add("pid-praha")
        elif "Praha" not in hop.regions:
            hop.scopes.add("pid-vnejsi")
    if "cd" in hop.scopes:
        inside = {("Středočeský kraj" if r == "Praha" else r) for r in hop.regions}
        if len(inside) == 1:
            hop.scopes.add(f"cd-{inside.pop()}")
    return hop
