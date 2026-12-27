// Tariff files -> tickets that can be bought for a given list of hops.
import { KRAJE, LOCAL, NO_CD_LOCAL } from "./coverage.js";

export const PEOPLE = ["dite", "mladez", "student", "dospely", "senior"];
export const IN_KARTA = { in25: "in25", in50: "in50", in100: "zakladni" };   // adults with a CD card -> their column in cd_km.json
const ADULTS = ["dospely", ...Object.keys(IN_KARTA)];
export const ALONG = ["kolo", "pes"];   // what travels with somebody

// In Karta holders pay like any other adult unless the ticket says otherwise.
function withInKarta(t) {
  const more = (cats) => (cats.includes("dospely") ? [...new Set([...cats, ...ADULTS])] : cats);
  const out = { ...t };
  if (t.prices && "dospely" in t.prices) out.prices = { ...Object.fromEntries(ADULTS.map((c) => [c, t.prices.dospely])), ...t.prices };
  if (t.who) out.who = more(t.who);
  if (t.max_of) out.max_of = t.max_of.map(([n, cats]) => [n, more(cats)]);
  return out;
}

// files: parsed tariffs/*.yaml; returns Map id -> tariff
export function prepare(files) {
  const out = new Map();
  for (const { regional = {}, ...t } of files) {
    const tickets = [...t.tickets];
    for (const [region, [one, group]] of Object.entries(regional)) {
      const note = "platí na tratích podle mapy ČD, ověřte hraniční úseky";
      const scope = `cd-${region}`, short = region.replace("Kraj ", "").replace(" kraj", "");
      tickets.push(
        { id: `cd-den-${short}`, name: `Celodenní jízdenka, region ${short}`, kind: "pass", scope, validity: { days: 1 },
          prices: Object.fromEntries(PEOPLE.map((c) => [c, one])), note },
        { id: `cd-vikend-${short}`, name: `Skupinová víkendová, region ${short} (až 5 osob)`, kind: "group", scope, validity: { days: 1 },
          when: "volno", price: group, seats: 5, max_of: [[2, PEOPLE.slice(1)]], who: PEOPLE, note });
    }
    out.set(t.id, { ...t, tickets: tickets.map(withInKarta) });
  }
  return out;
}

const DAY = 864e5;

function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const k = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * k) / 451), n = h + k - 7 * m + 114;
  return Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

// Weekend or public holiday; date = "2027-01-09".
export function dayOff(date) {
  const t = Date.parse(date), e = easter(+date.slice(0, 4)), weekday = new Date(t).getUTCDay();
  return weekday === 0 || weekday === 6 || t === e - 2 * DAY || t === e + DAY
    || ["01-01", "05-01", "05-08", "07-05", "07-06", "09-28", "10-28", "11-17", "12-24", "12-25", "12-26"].includes(date.slice(5, 10));
}

// Price for "app" (cheapest) or "paper"; null = not sold that way.
export function pay(price, how) {
  if (!Array.isArray(price)) return price;
  return how === "paper" ? price[0] : Math.min(...price.filter((p) => p != null));
}

function expiry(hop, v) {
  if (v.hours) return hop.start + v.hours * 36e5;
  const midnight = Math.floor((hop.start + hop.offset) / DAY) * DAY - hop.offset;
  return midnight + v.days * DAY + (v.until ?? 0) * 36e5;
}

const maskOf = (hops) => hops.reduce((m, i) => m | (1n << BigInt(i)), 0n);

// Sets of hops one time ticket can cover, for every sensible start.
function windows(hops, ticket) {
  const usable = [...hops.keys()].filter((i) => hops[i].scopes.has(ticket.scope)
    && (ticket.when !== "volno" || dayOff(hops[i].dep.slice(0, 10))));
  const seen = new Map();
  for (const i of usable) {
    const end = expiry(hops[i], ticket.validity);
    const set = usable.filter((j) => hops[j].start >= hops[i].start && hops[j].end <= end);
    if (set.length) seen.set(set.join(), set);
  }
  return [...seen.values()];
}

// Uninterrupted parts of one journey inside the scope.
function* runs(hops, scope) {
  for (let i = 0; i < hops.length; i++) {
    const part = [];
    for (let j = i; j < hops.length && hops[j].journey === hops[i].journey && hops[j].scopes.has(scope); j++) {
      part.push(j);
      yield [...part];
    }
  }
}

// Timetable kilometres are slightly above the track length, so round up.
export const tariffKm = (part) => Math.max(1, Math.ceil(Math.round(part.reduce((s, h) => s + h.km, 0) * 100) / 100));

// Price given by a formula instead of a table, as a table row [.., .., full, reduced].
function rated({ base, km: perKm, round, max = Infinity }, km) {
  const whole = (x) => +(Math.round(+(x / round).toFixed(6)) * round).toFixed(2);
  const full = Math.min(max, whole(base + perKm * km));
  return [km, 0, full, whole(full / 2)];
}

// { category: price } of a one-way ticket, or null when it cannot be used.
function singlePrices(t, part, how, tables) {
  const km = tariffKm(part);
  if (t.restricted && part.every((h) => LOCAL.includes(h.category))) {
    const inside = new Set(part.flatMap((h) => h.regions));
    if (inside.size === 1 && NO_CD_LOCAL.includes([...inside][0])) return null;
  }
  if (t.data) {
    if (km > 600) return null;
    const table = tables[t.data], prices = {};
    for (const c of PEOPLE) prices[c] = table[c === "dospely" ? "zakladni" : "zvyhodnene"][km - 1];
    // OneTicket has no In Karta column, holders pay the full price there
    for (const [c, column] of Object.entries(IN_KARTA)) prices[c] = (table[column] ?? table.zakladni)[km - 1];
    return prices;
  }
  const size = t.by === "km" ? km : Math.max(2, new Set(part.flatMap((h) => h.zones)).size);
  const minutes = (part.at(-1).end - part[0].start) / 6e4;
  // a longer trip than the ticket lasts: buy the first one that lasts long enough
  const row = t.rate ? rated(t.rate, km) : t.table.find((r) => size <= r[0] && minutes <= r[1]);
  if (!row || (how === "paper" && t.paper === false)) return null;
  const prices = {};
  if (t.halves) {
    const full = pay(row[2], how);
    for (const c of t.columns) prices[c] = c === "dospely" ? full : full / 2;
    // paper tickets are rounded down to whole crowns
    for (const c of t.quarter ?? []) prices[c] = how === "paper" ? Math.floor(full / 4) : full / 4;
  } else t.columns.forEach((c, i) => { prices[c] = pay(row[2 + i], how); });
  if ("zlevnene" in prices) for (const c of PEOPLE) prices[c] ??= prices.zlevnene;
  return withInKarta({ prices }).prices;
}

// Every offer worth considering. An offer is one ticket for one set of hops:
// `cat` for a personal one, `who` and `seats` for a group; `extra` is the price of
// each person above `seats`; `needs`: only next to a person with that tariff or ticket.
export function offers({ tariffs, tables }, hops, cats, how = "app", only = null) {
  const out = [];
  for (const tariff of tariffs.values()) for (const t of tariff.tickets) {
    if (only && !only(tariff.id, t)) continue;
    const add = (set, more) => out.push({ tariff: tariff.id, id: t.id, name: t.name, estimate: !!t.estimate, note: t.note ?? "",
      needs: t.needs ?? [], extra: 0, extraMax: 0, hops: set, mask: maskOf(set), ...more });
    const group = { who: t.who ?? [], maxOf: t.max_of ?? [], seats: t.seats };
    if (t.kind === "pass") {
      const priced = cats.map((c) => [c, pay(t.prices[c], how)]).filter(([, p]) => p != null);
      if (priced.length) for (const set of windows(hops, t)) for (const [cat, price] of priced)
        add(set, { cat, price, estimate: !!t.estimate || (!!t.estimate_reduced && !ADULTS.includes(cat)) });
    } else if (t.kind === "group") {
      const price = pay(t.price, how);
      if (price != null) for (const set of windows(hops, t)) add(set, { ...group, price });
    } else for (const set of runs(hops, t.scope)) {
      const part = set.map((i) => hops[i]);
      // beyond the border only from or to the home region
      if (t.scope.endsWith("-presah") && ![part[0].ends[0], part.at(-1).ends[1]].some((r) => KRAJE[tariff.id].includes(r))) continue;
      const prices = singlePrices(t, part, how, tables);
      if (!prices) continue;
      if (t.kind === "progressive") {
        const km = tariffKm(part) - 1, table = tables[t.data];
        add(set, { ...group, price: table.zakladni[km] + table.in25[km], seats: 2, extra: table.skupina3[km], extraMax: t.max - 2 });
      } else for (const cat of cats) if (prices[cat] != null) add(set, { cat, price: prices[cat] });
    }
  }
  return prune(out);
}

// Drops personal tickets beaten by another that covers at least as much.
function prune(items) {
  const kept = new Map();
  for (const o of items.filter((o) => o.cat).sort((a, b) => a.price - b.price || b.hops.length - a.hops.length)) {
    if (!kept.has(o.cat)) kept.set(o.cat, []);
    const mine = kept.get(o.cat);
    if (!mine.some((k) => (o.mask & k.mask) === o.mask && (!k.needs.length || k.needs.join() === o.needs.join()))) mine.push(o);
  }
  return [...items.filter((o) => !o.cat), ...[...kept.values()].flat()];
}
