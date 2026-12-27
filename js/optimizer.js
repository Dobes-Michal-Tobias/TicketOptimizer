// The cheapest set of tickets so that everybody is covered on every hop.
//
// Integer programme solved with HiGHS (WebAssembly). People of one category are
// first counted together, which keeps 30 scouts as easy as one. The result is then
// split among individuals; if it cannot be split, it is solved person by person.
import { ALONG, offers } from "./tariffs.js";

const UNKNOWN = 20000;   // penalty for a hop without any known ticket
const TIE = 0.01;        // with equal price prefer fewer tickets

class Model {
  cost = []; upper = []; rows = []; low = [];
  variable(cost, upper) {
    this.cost.push(cost);
    return this.upper.push(upper) - 1;
  }
  atLeast(terms, value) {   // terms: [variable, coefficient]
    this.rows.push(terms);
    this.low.push(value);
  }
  // { x: whole numbers or null, proven }
  solve(highs, seconds) {
    const starts = [0], indices = [], values = [], numCols = this.cost.length, numRows = this.rows.length;
    for (const row of this.rows) {
      for (const [v, c] of row) { indices.push(v); values.push(c); }
      starts.push(indices.length);
    }
    const { variableType, modelStatus, matrixFormat } = highs.constants;
    return highs.withModel({
      numCols, numRows, colCost: this.cost, colLower: this.cost.map(() => 0), colUpper: this.upper,
      rowLower: this.low, rowUpper: this.low.map(() => highs.infinity),
      integrality: this.cost.map(() => variableType.integer),
      matrix: { format: "csr", numRows, numCols, starts, indices, values },
    }, (m) => {
      m.options.set({ output_flag: false, time_limit: seconds, mip_rel_gap: 0 });
      m.run();
      const status = m.getModelStatus();
      if (status === modelStatus.infeasible || m.info.get("primal_solution_status") !== highs.constants.solutionStatus.feasible)
        return { x: null, proven: false };
      return { x: Array.from(m.getSolution().colValue, Math.round), proven: status === modelStatus.optimal };
    });
  }
}

// party = [[category, count]]; a category may repeat (person by person)
function cover(highs, nHops, items, party, seconds, force) {
  const m = new Model();
  const covering = party.map(() => Array.from({ length: nHops }, () => []));
  const uses = items.map((o) => {   // { ticket, extra, seats: Map party index -> variable }
    const seats = new Map(), use = { ticket: null, extra: null, seats };
    party.forEach(([c, n], k) => {
      if (o.cat ? c === o.cat : o.who.includes(c)) seats.set(k, m.variable(o.cat ? o.price + TIE : 0, n));
    });
    if (!o.cat) {
      const size = [...seats.keys()].reduce((s, k) => s + party[k][1], 0);
      const y = (use.ticket = m.variable(o.price + TIE, size)), e = (use.extra = o.extraMax ? m.variable(o.extra, size) : null);
      m.atLeast([[y, o.seats], ...(e != null ? [[e, 1]] : []), ...[...seats.values()].map((v) => [v, -1])], 0);
      if (e != null) m.atLeast([[y, o.extraMax], [e, -1]], 0);
      for (const [places, cats] of o.maxOf)
        m.atLeast([[y, places], ...[...seats].filter(([k]) => cats.includes(party[k][0])).map(([, v]) => [v, -1])], 0);
    }
    for (const [k, v] of seats) for (const h of o.hops) covering[k][h].push([v, 1]);
    return use;
  });
  if (force) m.atLeast(uses.flatMap((u, i) => (items[i].id !== force ? [] : u.ticket == null ? [...u.seats.values()].map((v) => [v, 1]) : [[u.ticket, 1]])), 1);
  // one dog or bike per person holding the ticket it belongs to
  for (const key of new Set(items.filter((o) => o.needs.length).map((o) => `${o.cat}|${o.needs}`))) for (let h = 0; h < nHops; h++) {
    const along = [], holders = [], [cat, needs] = key.split("|");
    items.forEach((o, i) => {
      if (!o.hops.includes(h)) return;
      if (o.cat === cat && String(o.needs) === needs) for (const v of uses[i].seats.values()) along.push([v, -1]);
      else if (needs.split(",").some((x) => x === o.tariff || x === o.id))
        for (const [k, v] of uses[i].seats) if (!ALONG.includes(party[k][0])) holders.push([v, 1]);
    });
    if (along.length) m.atLeast([...holders, ...along], 0);
  }
  const unknown = party.map(([, n], k) => covering[k].map((terms) => {
    const v = m.variable(UNKNOWN, n);
    m.atLeast([...terms, [v, 1]], n);
    return v;
  }));
  const { x, proven } = m.solve(highs, seconds);
  if (!x) throw new Error("Výpočet nestihl najít žádné řešení, zkuste kratší výlet.");
  return { uses, x, unknown, proven };
}

// Hands the tickets of one category to people; null when it cannot be done.
function split(highs, nHops, count, stock, gaps) {   // stock: [offer, tickets]
  const m = new Model();
  const give = Array.from({ length: count }, () => stock.map(() => m.variable(1, 1)));
  stock.forEach(([, n], t) => m.atLeast(give.map((g) => [g[t], -1]), -n));
  for (const g of give) for (let h = 0; h < nHops; h++) if (!gaps.has(h)) {
    const terms = stock.flatMap(([o], t) => (o.hops.includes(h) ? [[g[t], 1]] : []));
    if (!terms.length) return null;
    m.atLeast(terms, 1);
  }
  const { x } = m.solve(highs, 10);
  return x && give.map((g) => stock.filter((_, t) => x[g[t]]).map(([o]) => o));
}

// party = { category: count }. Returns { total, bought: [{ offer, count, extra }],
// people: [{ category, offers, count }], unknown: [[hop, category]], proven }.
// force: id of a ticket that has to be bought at least once.
export function solve(ctx, hops, party, how = "app", only = null, seconds = 20, force = null) {
  const counts = Object.entries(party).filter(([, n]) => n > 0);
  if (!hops.length || !counts.length) return { total: 0, bought: [], people: [], unknown: [], proven: true };
  return solveItems(ctx.highs, hops.length, offers(ctx, hops, counts.map(([c]) => c), how, only), counts, seconds, force);
}

export function solveItems(highs, nHops, items, counts, seconds = 20, force = null) {
  const single = counts.flatMap(([c, n]) => Array.from({ length: n }, () => [c, 1]));
  for (const rows of [counts, single]) {
    const { uses, x, unknown, proven } = cover(highs, nHops, items, rows, seconds, force);
    const gaps = new Map();   // category -> hops without a known price
    unknown.forEach((vs, k) => vs.forEach((v, h) => {
      if (x[v]) gaps.set(rows[k][0], (gaps.get(rows[k][0]) ?? new Set()).add(h));
    }));
    const people = new Map();
    const ok = rows.every(([category, n], k) => {
      const stock = items.map((o, i) => [o, x[uses[i].seats.get(k)] || 0]).filter(([, c]) => c);
      const parts = stock.length ? split(highs, nHops, n, stock, gaps.get(category) ?? new Set()) : Array.from({ length: n }, () => []);
      for (const part of parts ?? []) {
        const key = `${category}|${part.map((o) => items.indexOf(o))}`;
        const row = people.get(key) ?? { category, offers: part, count: 0 };
        row.count++;
        people.set(key, row);
      }
      return parts;
    });
    if (!ok) continue;
    const bought = items.map((offer, i) => {
      const u = uses[i];
      return { offer, count: u.ticket == null ? [...u.seats.values()].reduce((s, v) => s + x[v], 0) : x[u.ticket], extra: u.extra == null ? 0 : x[u.extra] };
    }).filter((b) => b.count);
    return { total: bought.reduce((s, b) => s + b.offer.price * b.count + b.offer.extra * b.extra, 0), bought, people: [...people.values()],
      unknown: [...gaps].flatMap(([c, hs]) => [...hs].map((h) => [h, c])), proven };
  }
  throw new Error("Jízdenky se nepodařilo rozdělit mezi cestující.");
}
