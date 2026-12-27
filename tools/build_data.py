"""Builds data/ from downloaded sources (run rarely, the results are committed).

    py tools/build_data.py regions <TrainLog/data/raw/regions.json>
    py tools/build_data.py network <TrainLog/data/network/cz.json>
    py tools/build_data.py jmk <GTFS stops.txt of IDS JMK>
    py tools/build_data.py oneticket <pdftotext -layout of the price bulletin>
    py tools/build_data.py cd <pdftotext -layout of the CD tariff>
"""
import csv
import json
import math
import re
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"


def save(name, obj):
    (DATA / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def simplify(pts, tol):
    """Douglas-Peucker; the ends stay, so neighbouring ways still join."""
    keep, stack = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (x1, y1), (x2, y2) = pts[i], pts[j]
        dx, dy = x2 - x1, y2 - y1
        n, best, at = math.hypot(dx, dy), 0.0, None
        for k in range(i + 1, j):
            x, y = pts[k]
            d = abs(dy * (x - x1) - dx * (y - y1)) / n if n else math.hypot(x - x1, y - y1)
            if d > best:
                best, at = d, k
        if best > tol:
            keep.add(at)
            stack += [(i, at), (at, j)]
    return [pts[k] for k in sorted(keep)]


def regions(path):
    out = {}
    for rel in json.loads(Path(path).read_text(encoding="utf-8"))["elements"]:
        ways = []
        for m in rel["members"]:
            if m["type"] == "way" and m["role"] in ("outer", "inner", ""):
                pts = [(p["lon"], p["lat"]) for p in m["geometry"]]
                ways.append([[round(x, 5), round(y, 5)] for x, y in simplify(pts, 0.0003)])
        out[rel["tags"]["name"]] = ways
    save("regions.json", {"source": "© OpenStreetMap contributors, ODbL 1.0", "regions": out})


def network(path):
    """Only what the search for the fastest track needs: stations and links."""
    net = json.loads(Path(path).read_text(encoding="utf-8"))
    seg = {s["id"]: s for s in net["segments"]}
    at = {s["id"]: i for i, s in enumerate(net["stations"])}
    total = lambda l, key: sum(seg[s][key] for s in l["segments"])
    save("network.json", {"source": net["source"], "stations": [[s["name"], s["lat"], s["lon"]] for s in net["stations"]],
                          "links": [[at[l["a"]], at[l["b"]], round(total(l, "min") + 0.3, 3), round(total(l, "km"), 3)] for l in net["links"]]})


def jmk(path):
    rows = csv.DictReader(open(path, encoding="utf-8-sig"))
    stops = sorted({(r["stop_name"], round(float(r["stop_lat"]), 4), round(float(r["stop_lon"]), 4), r["zone_id"])
                    for r in rows if r["zone_id"]})
    save("jmk_zones.json", {"source": "KORDIS JMK, GTFS", "stops": stops})


def oneticket(path):
    price = {}
    for line in open(path, encoding="utf-8"):
        t = line.split()
        if len(t) == 24 and all(x.isdigit() for x in t):
            price |= {int(k): int(v) for k, v in zip(t[::2], t[1::2])}
    full = [price[k] for k in range(1, 601)]
    save("oneticket_km.json", {"zakladni": full, "zvyhodnene": [math.floor(p / 2 + 0.5) for p in full]})


def cd(path):
    """The text layer shifts columns; rows are matched by order and checked on the
    official example (3 people, 42 km, 247 Kc)."""
    lines = [l for l in open(path, encoding="utf-8").read().split("\n") if l.strip()]
    start = next(i for i, l in enumerate(lines) if l.strip() == "CENÍK KILOMETRICKÉHO JÍZDNÉHO")
    rows, group = [], []
    for l in lines[start:]:
        if "denní traťov" in l:
            break
        if "Kč" in l:
            group += [int(m.group()) for m in re.finditer(r"\d+", l) if m.start() >= 98]
            continue
        if re.search(r"99\.|pro 3|a\.s\.|IČO|T 221|jednací|nábřeží|KILOM|třída|třetím|Účinnost|cestuj", l):
            continue
        t = [(m.start(), int(m.group().replace(" ", ""))) for m in re.finditer(r"(?<!\d)\d(?: \d{3}(?!\d))|\d+", l)]
        body = [v for p, v in t if 8 <= p < 98]
        if len(body) >= 8:
            rows.append(body)
        group += [v for p, v in t if p >= 98]
    out = {"zakladni": [r[0] for r in rows], "zvyhodnene": [r[2] for r in rows], "in25": [r[4] for r in rows],
           "in50": [r[6] for r in rows], "skupina3": group}
    assert all(len(v) == 600 and v == sorted(v) for v in out.values())
    assert out["zakladni"][41] + out["in25"][41] + out["skupina3"][41] == 247
    save("cd_km.json", out)


if __name__ == "__main__":
    {"regions": regions, "network": network, "jmk": jmk, "oneticket": oneticket, "cd": cd}[sys.argv[1]](sys.argv[2])
