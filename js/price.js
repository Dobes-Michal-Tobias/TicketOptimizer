// Loads the data and turns chosen connections into the result shown on the page.
import loadHighs from "../vendor/highs.js";
import { load as yaml } from "../vendor/js-yaml.js";
import { makeGeo, makeHop } from "./coverage.js";
import { solve } from "./optimizer.js";
import { ALONG, dayOff, offers, prepare } from "./tariffs.js";

const TARIFFS = ["cd", "duk", "ideska", "idol", "idpk", "idsok", "idzk", "iredo", "jmk", "odis", "oneticket", "pid", "vdv"];

async function get(path, tries = 3) {
  const r = await fetch(new URL(`../${path}`, import.meta.url)).catch(() => ({ ok: false, lost: true }));
  if (r.lost && tries > 1) {   // weak signal or a busy server
    await new Promise((done) => setTimeout(done, 400));
    return get(path, tries - 1);
  }
  if (!r.ok) throw new Error(`Nepodařilo se načíst ${path}.`);
  return path.endsWith(".json") ? r.json() : r.text();
}

export async function load() {
  const [highs, regions, zones, network, cd, sjt, ...files] = await Promise.all([
    loadHighs({ locateFile: (file) => new URL(`../vendor/${file}`, import.meta.url).href }),
    ...["regions", "jmk_zones", "network", "cd_km", "oneticket_km"].map((name) => get(`data/${name}.json`)),
    ...TARIFFS.map((name) => get(`tariffs/${name}.yaml`)),
  ]);
  return { highs, geo: makeGeo({ regions, zones, network }), tables: { cd_km: cd, oneticket_km: sjt }, tariffs: prepare(files.map((f) => yaml(f))) };
}

// journeys: [[leg]], leg: { mode, agency, line, label, stops: [{ name, lat, lon, arr, dep }] }
export function makeHops(ctx, journeys) {
  return journeys.flatMap((legs, journey) => legs.flatMap((leg) => leg.stops.slice(1).map((b, i) => {
    const a = leg.stops[i];
    return makeHop(ctx.geo, { ...leg, journey, a, b, dep: a.dep, arr: b.arr });
  }))).sort((a, b) => a.start - b.start);
}

// Joins neighbouring hops: "Brno – Březová nad Svitavou".
function stretches(hops, covered) {
  const out = [];
  for (const i of [...covered].sort((a, b) => a - b)) {
    const h = hops[i], last = out.at(-1);
    if (last?.last === i - 1 && hops[i - 1].journey === h.journey) Object.assign(last, { to: h.b.name, last: i });
    else out.push({ from: h.a.name, to: h.b.name, last: i });
  }
  return out.map(({ from, to }) => ({ from, to }));
}

export function price(ctx, hops, party, how) {
  const plan = solve(ctx, hops, party, how);
  const bought = plan.bought.sort((a, b) => a.offer.hops[0] - b.offer.hops[0] || a.offer.tariff.localeCompare(b.offer.tariff));
  const tickets = bought.map(({ offer: o, count, extra }) => {
    const notes = new Set(o.hops.map((i) => hops[i].check[o.tariff]).filter(Boolean));
    if (o.note) notes.add(o.note);
    const from = new Date(ctx.tariffs.get(o.tariff).valid_from).toISOString().slice(0, 10);
    if (hops[o.hops[0]].dep.slice(0, 10) < from) notes.add(`počítáme s ceníkem platným až od ${from.split("-").reverse().map(Number).join(". ")}`);
    const people = new Set(bought.filter((b) => b.offer.tariff === o.tariff && !ALONG.includes(b.offer.cat)).flatMap((b) => b.offer.hops));
    if (ALONG.includes(o.cat) && !o.hops.every((i) => people.has(i))) notes.add("lidé tu mají jízdenku jiného tarifu, ověřte, že ji dopravce k ní uzná");
    const users = {}, t = ctx.tariffs.get(o.tariff);
    for (const p of plan.people) if (p.offers.includes(o)) users[p.category] = (users[p.category] ?? 0) + p.count;
    return { tariff: t.name, name: o.name, count, extra, price: o.price, extraPrice: o.extra, total: o.price * count + o.extra * extra,
      buy: t.buy, users, stretches: stretches(hops, o.hops), start: hops[o.hops[0]].dep, estimate: o.estimate, notes: [...notes].sort() };
  });
  const people = plan.people.map((p) => ({ category: p.category, count: p.count,
    tickets: p.offers.map((o) => bought.findIndex((b) => b.offer === o)).sort((a, b) => a - b) }));
  const unknown = Object.keys(party).map((category) => ({ category, stretches: stretches(hops, plan.unknown.filter(([, c]) => c === category).map(([h]) => h)) }))
    .filter((u) => u.stretches.length);
  const compare = (name, only) => {
    const p = solve(ctx, hops, party, how, only);
    return { name, total: p.unknown.length ? null : p.total };
  };
  const train = (tariff) => tariff === "cd" || tariff === "sjt";
  return { total: plan.total, proven: plan.proven, tickets, people, unknown, compare: [
    compare("Každý zvlášť, jednotlivé jízdenky ČD a OneTicket", (tariff, t) => train(tariff) && t.kind === "single"),
    compare("Jen ČD a OneTicket včetně skupinových a celodenních", train)] };
}

// Network and group tickets that did not win: the cheapest purchase with each
// of them in place of the winning tickets for the same part of the trip. Sorted from the cheapest.
export function variants(ctx, hops, party, how) {
  const cats = Object.keys(party).filter((c) => party[c] > 0), people = cats.filter((c) => !ALONG.includes(c));
  const best = solve(ctx, hops, party, how), bought = new Set(best.bought.map((b) => b.offer.id)), out = [];
  const usable = new Map();   // ticket id -> hops covered by any of its offers
  for (const o of offers(ctx, hops, cats, how)) if (o.cat ? people.includes(o.cat) : o.who.some((c) => people.includes(c)))
    usable.set(o.id, new Set([...(usable.get(o.id) ?? []), ...o.hops]));
  const alone = people.reduce((n, c) => n + party[c], 0) === 1;
  for (const tariff of ctx.tariffs.values()) for (const t of tariff.tickets) {
    if (alone && t.kind === "group") continue;
    if (bought.has(t.id) || (t.kind !== "pass" && t.kind !== "group")) continue;
    const row = { tariff: tariff.name, name: t.name, total: null, more: null, stretches: [], reason: "" };
    if (usable.has(t.id)) {
      const covered = usable.get(t.id);
      const replaced = new Set(best.bought.filter((b) => !ALONG.includes(b.offer.cat) && b.offer.hops.some((i) => covered.has(i))).map((b) => b.offer.id));
      const plan = solve(ctx, hops, party, how, (_, k) => !replaced.has(k.id), 3, t.id);
      if (!plan.proven || plan.unknown.length > best.unknown.length) continue;
      Object.assign(row, { total: plan.total, more: plan.total - best.total, stretches: covered.size < hops.length ? stretches(hops, covered) : [] });
    } else if (t.when === "volno" && t.kind === "group") {
      const covered = [...hops.keys()].filter((i) => hops[i].scopes.has(t.scope));
      if (!covered.length || covered.some((i) => dayOff(hops[i].dep.slice(0, 10)))) continue;
      row.reason = "platí jen o víkendu a ve svátek";
    } else continue;
    out.push(row);
  }
  return out.sort((a, b) => (a.total ?? Infinity) - (b.total ?? Infinity));
}

// Carriers whose prices we do not know (Leo Express, RegioJet...).
export const unpriced = (ctx, legs) =>
  [...new Set(legs.filter((leg) => !makeHops(ctx, [[leg]]).every((h) => h.scopes.size)).map((leg) => leg.agency))].sort();
