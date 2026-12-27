"""The cheapest set of tickets so that everybody is covered on every hop.

Integer programme solved with HiGHS (scipy). People of one category are first
counted together, which keeps 30 scouts as easy as one. The result is then split
among individuals; if it cannot be split, the programme is solved person by person."""

from collections import Counter
from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import coo_array

from .coverage import Hop
from .tariffs import ALONG, Offer, offers

UNKNOWN = 20_000   # penalty for a hop without any known ticket
TIE = 0.01         # with equal price prefer fewer tickets


@dataclass
class Plan:
    total: float
    bought: list            # (offer, tickets, people above the base of a group ticket)
    people: list            # (category, [offers], how many such people)
    unknown: set = field(default_factory=set)   # (hop, category) without a known price
    proven: bool = True


class Model:
    def __init__(self):
        self.cost, self.upper, self.rows, self.low = [], [], [], []

    def var(self, cost, upper):
        self.cost.append(cost)
        self.upper.append(upper)
        return len(self.cost) - 1

    def at_least(self, terms, value):
        self.rows.append(terms)
        self.low.append(value)

    def solve(self, seconds):
        data = [(v, r, c) for r, row in enumerate(self.rows) for c, v in row]
        v, r, c = zip(*data)
        a = coo_array((v, (r, c)), shape=(len(self.rows), len(self.cost))).tocsr()
        return milp(self.cost, integrality=np.ones(len(self.cost)), bounds=Bounds(0, self.upper),
                    constraints=LinearConstraint(a, self.low, np.inf), options={"time_limit": seconds, "mip_rel_gap": 0})


def _cover(n_hops: int, items: list[Offer], party: list[tuple[str, int]], seconds: float):
    """party = [(category, count)]; a category may repeat (person by person)."""
    m = Model()
    covering = [[[] for _ in range(n_hops)] for _ in party]
    uses = []      # per offer: (ticket var, extra var, {party index: seats var})
    for o in items:
        group = {k: m.var(0, n) for k, (c, n) in enumerate(party) if c in o.who} if not o.cat else {}
        if o.cat:
            # the same personal ticket for each party row of its category
            group = {k: m.var(o.price + TIE, n) for k, (c, n) in enumerate(party) if c == o.cat}
            uses.append((None, None, group))
        else:
            size = sum(party[k][1] for k in group)
            y = m.var(o.price + TIE, size)
            e = m.var(o.extra, size) if o.extra_max else None
            seats = [(y, o.seats)] + ([(e, 1)] if o.extra_max else [])
            m.at_least(seats + [(v, -1) for v in group.values()], 0)
            if o.extra_max:
                m.at_least([(y, o.extra_max), (e, -1)], 0)
            for places, cats in o.max_of:
                m.at_least([(y, places)] + [(v, -1) for k, v in group.items() if party[k][0] in cats], 0)
            uses.append((y, e, group))
        for k, v in group.items():
            for h in o.hops:
                covering[k][h].append((v, 1))
    # one dog or bike per person holding the ticket it belongs to
    for needs in {o.needs for o in items if o.needs}:
        for cat in {o.cat for o in items if o.needs == needs}:
            for h in range(n_hops):
                along = [(v, -1) for o, u in zip(items, uses) if o.needs == needs and o.cat == cat and h in o.hops for v in u[2].values()]
                holders = [(v, 1) for o, u in zip(items, uses) if h in o.hops and {o.tariff, o.id} & set(needs)
                           for k, v in u[2].items() if party[k][0] not in ALONG]
                if along:
                    m.at_least(holders + along, 0)
    unknown = {}
    for k, (_, n) in enumerate(party):
        for h in range(n_hops):
            unknown[k, h] = m.var(UNKNOWN, n)
            m.at_least(covering[k][h] + [(unknown[k, h], 1)], n)
    res = m.solve(seconds)
    if res.x is None:
        raise RuntimeError(f"Řešič nic nenašel: {res.message}")
    x = np.round(res.x).astype(int)
    return uses, x, unknown, res.status == 0


def _split(n_hops: int, count: int, stock: list[tuple[Offer, int]], gaps: set):
    """Hands the tickets of one category to people; None when it cannot be done."""
    m = Model()
    give = [[m.var(1, 1) for _ in stock] for _ in range(count)]
    for t, (_, n) in enumerate(stock):
        m.at_least([(give[p][t], -1) for p in range(count)], -n)
    for p in range(count):
        for h in range(n_hops):
            if h not in gaps:
                m.at_least([(give[p][t], 1) for t, (o, _) in enumerate(stock) if h in o.hops] or [(give[p][0], 0)], 1)
    res = m.solve(10)
    if res.x is None:
        return None
    x = np.round(res.x).astype(int)
    return [tuple(t for t in range(len(stock)) if x[give[p][t]]) for p in range(count)]


def solve(hops: list[Hop], party: dict[str, int], how: str = "app", only=None, seconds: float = 20) -> Plan:
    party = {c: n for c, n in party.items() if n > 0}
    if not hops or not party:
        return Plan(0, [], [])
    items = offers(hops, set(party), how, only)
    for rows in (list(party.items()), [(c, 1) for c, n in party.items() for _ in range(n)]):
        uses, x, unknown, proven = _cover(len(hops), items, rows, seconds)
        gaps = {(h, rows[k][0]) for (k, h), v in unknown.items() if x[v]}
        people = Counter()
        for k, (c, n) in enumerate(rows):
            stock = [(o, int(x[g[k]])) for o, (_, _, g) in zip(items, uses) if k in g and x[g[k]]]
            holes = {h for h, cat in gaps if cat == c}
            parts = _split(len(hops), n, stock, holes) if stock else [()] * n
            if parts is None:
                break
            for part in parts:
                people[c, tuple(stock[t][0] for t in part)] += 1
        else:
            break
    bought = []
    for o, (y, e, g) in zip(items, uses):
        n = int(x[y]) if y is not None else int(sum(x[v] for v in g.values()))
        if n:
            bought.append((o, n, int(x[e]) if e is not None else 0))
    total = sum(o.price * n + o.extra * e for o, n, e in bought)
    return Plan(total, bought, [(c, list(t), n) for (c, t), n in people.items()], gaps, proven)
