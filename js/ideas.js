// "I do not know where to go": day tickets valid around the start, what they cost
// the party and which stations can be reached with them.
//
// Only an outline: it expects local trains on the fastest track. The exact price is
// calculated once a real connection is chosen.
import { makeHop } from "./coverage.js";
import { solve } from "./optimizer.js";

const allDay = (t) => (t.kind === "pass" || t.kind === "group") && (t.validity.days === 1 || t.validity.hours === 24);
const both = (a, b) => new Set([...a].filter((x) => b.has(x)));

// reached: [{ name, lat, lon, minutes }], via: place the trip should pass or null
export function ideas(ctx, { start, via, reached, date, party, pay }) {
  const { geo } = ctx, from = geo.near(start.lat, start.lon, 1500), over = via && geo.near(via.lat, via.lon, 1500);
  if (from == null) throw new Error("Výlety umím navrhnout jen ze železniční stanice.");
  if (via && over == null) throw new Error("Místo, přes které chcete jet, musí být železniční stanice.");
  const at = (hour) => `${date}T${hour}:00:00+01:00`, name = (i) => geo.stations[i][0];
  // stops as the timetable places them; the zones are assigned by them
  const stops = new Map([[from, start]]);
  for (const r of reached) {
    const id = geo.near(r.lat, r.lon, 500);
    if (id != null && !stops.has(id)) stops.set(id, r);
  }
  const place = (i) => ({ name: name(i), lat: stops.get(i).lat, lon: stops.get(i).lon });
  const links = new Map();
  const scopes = (a, b) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (!links.has(key)) links.set(key, makeHop(geo, { journey: 0, a: place(a), b: place(b), dep: at("09"), arr: at("10"),
      label: "Os 1000", mode: "REGIONAL_RAIL", agency: "České dráhy" }).scopes);
    return links.get(key);
  };

  // station -> { minutes, scopes valid all the way there }
  const goals = new Map();
  for (const r of reached) {
    const id = geo.near(r.lat, r.lon, 500);
    if (id == null || id === from || !geo.region(r.lat, r.lon)) continue;
    if (goals.has(id)) { goals.get(id).minutes = Math.min(goals.get(id).minutes, r.minutes); continue; }
    const track = geo.track(from, id);
    if (!track || (via && !track.way.includes(over))) continue;
    // only real stops, a passed junction may have no zone
    const way = track.way.filter((s) => stops.has(s));
    let valid = scopes(way[0], way[1]);
    for (let i = 2; i < way.length && valid.size; i++) valid = both(valid, scopes(way[i - 1], way[i]));
    goals.set(id, { ...place(id), minutes: r.minutes, km: Math.round(track.km), valid });
  }

  const out = [];
  for (const scope of new Set([...ctx.tariffs.values()].flatMap((t) => t.tickets.filter(allDay).map((k) => k.scope)))) {
    const stations = [...goals.values()].filter((g) => g.valid.has(scope)).sort((a, b) => b.minutes - a.minutes);
    if (!stations.length) continue;
    const hops = ["09", "17"].map((hour, journey) => ({ journey, a: start, b: stations[0], dep: at(hour), arr: at(hour), start: Date.parse(at(hour)),
      end: Date.parse(at(hour)), offset: 36e5, category: "Os", km: 0, zones: [], regions: [], ends: [], scopes: new Set([scope]), check: {} }));
    const allowed = new Set([...ctx.tariffs.values()].flatMap((t) => t.tickets.filter((k) => allDay(k) || k.needs).map((k) => k.id)));
    const plan = solve(ctx, hops, party, pay, (_, t) => t.scope === scope && allowed.has(t.id), 5);
    const missing = [...new Set(plan.unknown.map(([, c]) => c))];
    if (missing.some((c) => c !== "kolo" && c !== "pes")) continue;
    const tariff = [...ctx.tariffs.values()].find((t) => t.tickets.some((k) => k.scope === scope));
    out.push({ tariff: tariff.name, total: plan.total, missing, tickets: plan.bought.map((b) => ({ name: b.offer.name, count: b.count })),
      stations: stations.map(({ valid, ...s }) => s) });
  }
  // nothing that costs the same or more and reaches no further
  const reach = out.map((x) => new Set(x.stations.map((s) => s.name)));
  return out.filter((x, i) => !out.some((y, j) => j !== i && !(y.missing.length > x.missing.length) && [...reach[i]].every((s) => reach[j].has(s))
    && (y.total < x.total || (y.total === x.total && (reach[j].size > reach[i].size || j < i))))).sort((a, b) => a.total - b.total);
}
