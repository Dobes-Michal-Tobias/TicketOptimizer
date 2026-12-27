// Open /tests/ in a browser. Hops are written directly, so no timetable is needed.
import { trainKind } from "../js/coverage.js";
import { solve, solveItems } from "../js/optimizer.js";
import { ideas } from "../js/ideas.js";
import { fromLink, toLink } from "../js/link.js";
import { load, makeHops, price, unpriced, variants } from "../js/price.js";
import { ALONG, IN_KARTA, PEOPLE, dayOff, pay, tariffKm } from "../js/tariffs.js";
import { clean, prague } from "../js/timetable.js";

const ctx = await load();
const tests = [];
const test = (name, f) => tests.push([name, f]);
const same = (got, want, what = "") => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what} je ${JSON.stringify(got)}, má být ${JSON.stringify(want)}`);
};
const ok = (x, what = "podmínka") => { if (!x) throw new Error(`neplatí: ${what}`); };

const SAT = "2027-01-09", WED = "2027-01-13";
const hop = (day, hour, minutes, more) => {
  const start = Date.parse(`${day}T00:00:00+01:00`) + hour * 36e5;
  return { journey: 0, a: {}, b: {}, dep: prague(start), arr: prague(start + minutes * 6e4), start, end: start + minutes * 6e4, offset: 36e5,
    category: "R", km: 42, zones: [], regions: ["x", "y"], ends: ["Pardubický kraj", "Pardubický kraj"], check: {}, ...more, scopes: new Set(more.scopes) };
};
const ZONES = ["100", "215", "225", "235", "245", "255", "265", "275", "285", "295"];
const brno = { km: 57, zones: ZONES, scopes: ["jmk", "cd", "sjt"] };
const svitavy = { km: 17, scopes: ["iredo", "iredo-presah", "cd", "sjt", "cd-Pardubický kraj"] };
const there = (day) => [hop(day, 9, 50, brno), hop(day, 9 + 50 / 60, 12, svitavy)];
const return_ = (day) => [...there(day), hop(day, 16, 12, { ...svitavy, journey: 1 }), hop(day, 16.2, 50, { ...brno, journey: 1 })];
const jmkOnly = () => return_(SAT).filter((h) => h.scopes.has("jmk"));
const simple = (km, scopes, journeys = 1) => Array.from({ length: journeys }, (_, j) => hop(WED, 9 + 4 * j, 60, { km, scopes, journey: j }));
const total = (hops, party, how, only) => solve(ctx, hops, party, how, only).total;
const checkCovered = (plan, n, party) => {
  for (const p of plan.people) {
    same(new Set(p.offers.flatMap((o) => o.hops)).size, n, "pokryté úseky");
    ok(p.offers.every((o) => o.cat === p.category || o.who?.includes(p.category)), "jízdenka je pro tuto kategorii");
  }
  for (const [c, count] of Object.entries(party)) same(plan.people.filter((p) => p.category === c).reduce((s, p) => s + p.count, 0), count, c);
};

test("jeden dospělý, jedna cesta: 10 zón IDS JMK a 17 km IREDO", () => {
  same(total(there(WED), { dospely: 1 }), 89 + 40);
  same(total(there(WED), { dospely: 1 }, "paper"), 89 + 46);
  same(total(there(WED), { dospely: 1 }, "app", (t) => t === "cd"), 172);
});
test("rodina o víkendu", () => {
  const plan = solve(ctx, return_(SAT), { dospely: 2, dite: 3 });
  same(plan.total, 230 + 2 * (2 * 40 + 3 * 20));
  same(plan.unknown, []);
});
test("skupinová jednodenní neplatí v pracovní den", () => {
  const plan = solve(ctx, return_(WED), { dospely: 2, dite: 3 });
  ok(plan.bought.every((b) => !b.offer.name.includes("volný den")) && plan.total > 510);
});
test("kolo a pes se o víkendu vejdou na jednodenní", () => {
  same(total(jmkOnly(), { dospely: 2, kolo: 2 }), 230);
  same(total(jmkOnly(), { dospely: 2, pes: 1 }), 230);
});
test("na jednodenní jen dva starší 15 let", () => {
  const plan = solve(ctx, jmkOnly(), { mladez: 5 }, "app", (_, t) => t.id === "jmk-skupina");
  same(plan.bought.reduce((s, b) => s + b.count, 0), 3);
});
test("skupinová sleva ČD podle oficiálního příkladu (3 lidé, 42 km, 247 Kč)", () =>
  same(total(simple(42, ["cd"]), { dospely: 3 }, "app", (_, t) => t.id === "cd-skupina"), 247));
test("kilometrické jízdné ČD neplatí jen pro osobní vlaky v JMK", () => {
  const h = hop(WED, 9, 60, { category: "Os", regions: ["Jihomoravský kraj"], scopes: ["cd"] });
  same(total([h], { dospely: 1 }), 799);
  same(total([{ ...h, category: "R" }], { dospely: 1 }), 105);
});
test("neznámá cena se přizná", () => {
  const plan = solve(ctx, simple(42, []), { dospely: 2 });
  same([plan.unknown, plan.total], [[[0, "dospely"]], 0]);
});
test("oddíl se 30 lidmi", () => {
  const party = { dite: 22, mladez: 4, dospely: 4 }, plan = solve(ctx, return_(SAT), party);
  ok(plan.proven && !plan.unknown.length);
  checkCovered(plan, 4, party);
});
test("In Karta zlevňuje jen ČD", () => {
  for (const [cat, want] of [["dospely", 172], ["in25", 129], ["in50", 86], ["in100", 0]]) same(total(there(WED), { [cat]: 1 }, "app", (t) => t === "cd"), want, cat);
  const regional = (t) => t === "jmk" || t === "iredo";
  for (const how of ["app", "paper"]) same(total(return_(SAT), { in50: 2, dite: 3 }, how, regional), total(return_(SAT), { dospely: 2, dite: 3 }, how, regional));
});
test("ceny psa", () => {
  const dog = (hops) => total(hops, { dospely: 1, pes: 1 }) - total(hops, { dospely: 1 });
  same([dog(simple(42, ["cd", "sjt"])), dog(simple(200, ["cd", "sjt"]))], [30, 50]);
  const regional = (t) => t === "jmk" || t === "iredo";
  same(total(there(WED), { dospely: 1, pes: 1 }, "app", regional), 89 + 40 + 44 + 10);
  same(total(there(WED), { dospely: 1, pes: 1 }, "paper", regional), 89 + 46 + 44 + 11);
});
test("pes a kolo zdarma jen k síťové jízdence, po jednom na člověka", () => {
  const plan = solve(ctx, simple(30, ["idsok", "cd"], 3), { dospely: 1, pes: 2, kolo: 1 });
  same([plan.total, plan.unknown], [201 + 90, []]);
  same(total(simple(10, ["idsok", "cd"]), { dospely: 1, pes: 1 }), total(simple(10, ["cd"]), { dospely: 1 }) + 30);
});
test("pes OneTicket jen k jízdence OneTicket", () => {
  const party = { dospely: 1, pes: 1 }, hops = simple(42, ["cd", "sjt"]);
  same(solve(ctx, hops, party, "app", (_, t) => ["cd-km", "sjt-pes"].includes(t.id)).unknown, [[0, "pes"]]);
  same(solve(ctx, hops, party, "app", (t) => t === "sjt").unknown, []);
});
for (const scopes of ["jmk", "iredo iredo-presah", "vdv vdv-presah", "idsok", "pid pid-vnejsi", "cd", "sjt"]) test(`každá kategorie má cenu: ${scopes}`, () => {
  const kraj = scopes.includes("iredo") ? "Pardubický kraj" : "Kraj Vysočina";
  const h = hop(WED, 9, 60, { km: 20, zones: ["300", "310"], ends: [kraj, kraj], scopes: scopes.split(" ") });
  same(solve(ctx, [h], Object.fromEntries([...PEOPLE, ...Object.keys(IN_KARTA), ...ALONG].map((c) => [c, 1]))).unknown, []);
});

const item = (id, hops, price, more = { cat: "dospely" }) => ({ tariff: "x", id, name: id, price, hops, needs: [], extra: 0, extraMax: 0, maxOf: [], ...more });
test("jízdenky, které nejdou rozdělit mezi lidi", () => {
  // {0,1} {1,2} {0,2} cover three hops twice, yet two people cannot share them
  const plan = solveItems(ctx.highs, 3, [item("a", [0, 1], 10), item("b", [1, 2], 10), item("c", [0, 2], 10)], [["dospely", 2]]);
  same(plan.total, 40);
  checkCovered(plan, 3, { dospely: 2 });
});
test("proti hrubé síle: 40 náhodných zadání", () => {
  let seed = 1;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const subset = (n) => { const s = [0, 1, 2]; while (s.length > n) s.splice(random(s.length), 1); return s; };
  for (let round = 0; round < 40; round++) {
    const own = Array.from({ length: 5 }, (_, i) => item(`${i}`, subset(1 + random(3)), 5 + random(36)));
    own.push(...[0, 1, 2].map((h) => item(`s${h}`, [h], 45)));
    const g = item("g", subset(2), 20 + random(41), { who: ["dospely"], seats: 2 });
    const cheapest = (covered) => {
      let best = Infinity;
      for (let mask = 0; mask < 1 << own.length; mask++) {
        const chosen = own.filter((_, i) => mask & (1 << i));
        if (new Set([...covered, ...chosen.flatMap((o) => o.hops)]).size === 3) best = Math.min(best, chosen.reduce((s, o) => s + o.price, 0));
      }
      return best;
    };
    same(solveItems(ctx.highs, 3, [...own, g], [["dospely", 2]]).total, Math.min(2 * cheapest([]), g.price + 2 * cheapest(g.hops)), `zadání ${round}`);
  }
});
test("svátky", () => {
  same(["2027-03-26", "2027-03-29", "2027-07-05", "2027-01-09"].map(dayOff), [true, true, true, true]);
  same(["2027-03-25", "2027-01-13"].map(dayOff), [false, false]);
});
test("soubory s tarify", () => {
  for (const t of ctx.tariffs.values()) {
    ok(t.sources.length && t.checked && t.valid_from, t.id);
    ok(t.tickets.every((k) => ["pass", "group", "single", "progressive"].includes(k.kind)), t.id);
  }
  same([pay([250, 230], "app"), pay([250, 230], "paper"), pay([null, 5], "paper")], [230, 250, null]);
});
test("názvy vlaků", () => {
  same([["R12 (Sp 2417)", "R12"], ["R19 (R 870)", "R19"], ["Ex2 (EC 120)", "Ex2"], ["Os 3712", ""], ["S2", "S2"]].map((x) => trainKind(...x)),
    [["Sp", "R12"], ["R", "R19"], ["EC", "Ex2"], ["Os", ""], ["Os", "S2"]]);
});

// R19 with the real coordinates of its stops
const STOPS = [["Brno hl.n.", 49.19037, 16.61234, 0], ["Blansko", 49.35419, 16.6443, 20], ["Letovice", 49.5449, 16.5748, 38],
  ["Březová nad Svitavou", 49.6443, 16.518, 46], ["Svitavy", 49.76008, 16.47985, 60]];
const leg = (more = {}, stops = STOPS) => ({ mode: "REGIONAL_RAIL", agency: "České dráhy, a.s.", line: "R19", label: "R19 (R 870)",
  stops: stops.map(([name, lat, lon, m]) => { const t = prague(Date.parse(`${WED}T09:00:00+01:00`) + m * 6e4); return { name, lat, lon, arr: t, dep: t }; }), ...more });
const ask = (l) => price(ctx, makeHops(ctx, [[l]]), { dospely: 1 }, "app");
test("rychlík projede 10 zón, i když v nich nestaví", () => {
  const hops = makeHops(ctx, [[leg()]]);
  same([new Set(hops.flatMap((h) => h.zones)).size, tariffKm(hops)], [10, 74]);
});
test("Brno–Svitavy se láme v Březové", () => {
  const r = ask(leg());
  same(r.tickets.map((t) => [t.tariff, t.total, t.stretches[0].to]), [["IDS JMK", 89, "Březová nad Svitavou"], ["IREDO", 40, "Svitavy"]]);
  ok(r.total < r.compare[0].total);
});
test("v expresech krajské jízdenky neplatí, dálkový autobus nemá cenu", () => {
  same([...new Set(ask(leg({ label: "EC 279" })).tickets.map((t) => t.tariff))], ["České dráhy"]);
  const coach = leg({ mode: "COACH", agency: "Dálkový dopravce" });
  same([ask(coach).unknown[0].category, ask(coach).total, unpriced(ctx, [coach])], ["dospely", 0, ["Dálkový dopravce"]]);
});
test("VDV platí do Tišnova jen z Vysočiny", () => {
  const stops = [["Žďár nad Sázavou", 49.5539, 15.9388, 0], ["Křižanov", 49.3897, 16.1075, 20], ["Tišnov", 49.3478, 16.4215, 38], ["Brno hl.n.", 49.1904, 16.6123, 60]];
  const r9 = { agency: "RegioJet a.s.", line: "R9", label: "R9 (R 1447)" };
  same(ask(leg(r9, stops)).tickets.find((t) => t.tariff.startsWith("VDV")).stretches[0].from, "Žďár nad Sázavou");
  same([...new Set(ask(leg(r9, stops.slice(2))).tickets.map((t) => t.tariff))], ["IDS JMK"]);
});
test("spoje: bez chůze, bez dvojníků, v českém čase", () => {
  const stop = (name, time) => ({ name, lat: 49, lon: 16, departure: time, arrival: time });
  const walk = { mode: "WALK", from: stop("x", "2027-01-09T07:50:00Z"), to: stop("y", "2027-01-09T07:56:00Z") };
  const train = { mode: "REGIONAL_RAIL", agencyName: "ČD", routeShortName: "R19", from: stop("Brno", "2027-01-09T07:56:00Z"), to: stop("Svitavy", "2027-01-09T08:56:00Z") };
  const got = clean([{ legs: [walk, train] }, { legs: [train] }]);
  same([got.length, got[0].dep], [1, "2027-01-09T08:56:00+01:00"]);
  same(prague("2027-07-09T07:56:00Z"), "2027-07-09T09:56:00+02:00");
});

test("nové kraje: cena jedné cesty na 20 km", () => {
  const one = (t, party, how) => total([hop(WED, 9, 30, { km: 20, scopes: [t, `${t}-presah`], ends: [t === "idzk" ? "Zlínský kraj" : "x", "x"] })], party, how);
  same(["duk", "idol", "ideska", "idpk", "odis", "idzk"].map((t) => [one(t, { dospely: 1 }), one(t, { dite: 1 })]),
    [[44.1, 22], [40, 20], [43, 21], [92, 46], [46, 23], [46, 23]]);
  same([one("duk", { senior: 1 }, "paper"), one("idol", { student: 1 }, "paper")], [25, 25]);
});
test("nové kraje: skupiny na celý den", () => {
  const day = (t, party, only) => total(simple(70, [t], 3), party, "app", only);
  same([day("duk", { dospely: 1, dite: 2 }), day("duk", { dospely: 2, dite: 4 }), day("duk", { dospely: 5 })], [250, 340, 510]);
  same([day("idol", { dospely: 5 }), day("ideska", { dospely: 2, dite: 3 }), day("odis", { dospely: 5 }), day("idpk", { dospely: 2, dite: 3 })], [400, 345, 300, 280]);
  same(day("ideska", { dospely: 3 }, (_, t) => t.id === "ideska-24-skupina"), 690);
  same(day("odis", { dospely: 1, pes: 1 }), 200);
});
test("nové kraje: skutečné tratě", () => {
  const at = (names, more) => makeHops(ctx, [[leg(more, names.map(([n, lat, lon], i) => [n, lat, lon, i * 20]))]]).map((h) => [...h.scopes].filter((s) => !/^cd|^sjt|presah/.test(s)).join());
  const os = { label: "Os 1000", line: "" };
  same(at([["Ústí nad Labem hl.n.", 50.6595, 14.0445], ["Děčín hl.n.", 50.7733, 14.2025]], os), ["duk"]);
  same(at([["Liberec", 50.7617, 15.0466], ["Turnov", 50.5829, 15.1419]], os), ["idol"]);
  same(at([["Liberec", 50.7617, 15.0466], ["Turnov", 50.5829, 15.1419]], { label: "R14 (R 100)", line: "R14" }), [""]);
  same(at([["Plzeň hl.n.", 49.7434, 13.3885], ["Klatovy", 49.4007, 13.2919]], { label: "R16 (R 100)", line: "R16" }), ["idpk"]);
  same(at([["Opava východ", 49.9353, 17.9089], ["Ostrava-Svinov", 49.8213, 18.2085]], { label: "R27 (R 100)", line: "R27" }), ["odis"]);
  same(at([["České Budějovice", 48.9743, 14.4877], ["Tábor", 49.4118, 14.6773]], { label: "R17 (R 100)", line: "R17" }), ["ideska"]);
  same(at([["Vsetín", 49.3381, 17.9919], ["Valašské Meziříčí", 49.4745, 17.9643]], os), ["idzk"]);
});
test("varianty: žádná není levnější a víkendová má důvod", () => {
  const party = { dospely: 2, dite: 3 };
  for (const day of [SAT, WED]) {
    const hops = return_(day), best = total(hops, party), rows = variants(ctx, hops, party, "app");
    ok(rows.length > 3 && rows.every((r) => r.total == null ? r.reason : r.total >= best - 0.01 && Math.abs(r.total - r.more - best) < 0.01), day);
    if (day === SAT) ok(rows.some((r) => r.name === "24hodinová síťová 2+3 (až 5 osob)" && r.total === 230 + 490), "IREDO místo jednotlivých");
    same(rows.some((r) => r.reason.includes("víkendu")), day === WED);
  }
});
test("odkaz na výlet tam a zpátky", () => {
  const cats = [...PEOPLE, ...ALONG], a = { name: "Brno, hl.n.", lat: 49.19037, lon: 16.61234 }, b = { name: "Svitavy", lat: 49.76008, lon: 16.47985 };
  const trip = { start: a, goal: b, date: SAT, time: "08:00", trains: false, chosen: { dep: `${SAT}T08:02:00+01:00`, arr: `${SAT}T09:04:00+01:00` } };
  const got = fromLink(toLink({ party: { dospely: 2, dite: 3, pes: 0 }, pay: "paper", trips: [trip, { ...trip, chosen: null }] }), cats);
  same([got.party.dospely, got.party.dite, got.party.pes, got.pay, got.trips.length], [2, 3, 0, "paper", 2]);
  same(got.trips[0], { start: a, goal: b, date: SAT, time: "08:00", trains: false, wanted: `${SAT}T08:02/${SAT}T09:04` });
  same([fromLink("#x", cats), fromLink("#lide=dospely:2&cesta=nic", cats), fromLink("#lide=dospely:999&cesta=1,2,A|3,4,B|2027-01-09T08:00|vlaky|", cats).party.dospely], [null, null, 0]);
});
test("nevím, kam jet: z Brna", () => {
  const spot = (name, lat, lon, minutes) => ({ name, lat, lon, minutes });
  const arg = { start: spot("Brno hl.n.", 49.19037, 16.61234), via: null, date: SAT, party: { dospely: 2, dite: 3 }, pay: "app",
    reached: [spot("Blansko", 49.35419, 16.6443, 25), spot("Letovice", 49.55645, 16.57076, 45), spot("Svitavy", 49.76008, 16.47985, 65), spot("Wien", 48.185, 16.377, 90)] };
  const all = ideas(ctx, arg), jmk = all.find((x) => x.tariff === "IDS JMK");
  same([jmk.total, jmk.stations.map((s) => s.name)], [230, ["Letovice", "Blansko"]]);
  same(all.at(-1).stations.map((s) => s.name), ["Svitavy", "Letovice", "Blansko"]);
  same(ideas(ctx, { ...arg, via: arg.reached[1] }).flatMap((x) => x.stations.map((s) => s.name)).includes("Blansko"), false);
});

// 56 trips across the country, priced by the original Python version (December 2026).
// After a change of prices these totals change too: replace `expected` once checked.
const cases = await (await fetch("cases.json")).json();
cases.forEach((c, n) => test(`výlet ${n}: ${c.journeys[0][0].stops[0].name} – ${c.journeys[0][0].stops.at(-1).name}`, () => {
  const hops = makeHops(ctx, c.journeys), round = (x) => x && Math.round(x * 100) / 100, r = price(ctx, hops, c.party, c.pay);
  ok(hops.every((h, i) => Math.abs(h.km - c.expected.hops[i][0]) < 0.0101), "stejné kilometry");   // stored rounded to 0.01
  same(hops.map((h) => [[...h.scopes].sort(), [...h.zones].sort(), Object.keys(h.check).sort()]), c.expected.hops.map((h) => h.slice(1)), "úseky");
  same([round(r.total), r.compare.map((x) => round(x.total)), r.unknown.map((u) => u.category).sort()], [c.expected.total, c.expected.compare, c.expected.unknown], "cena");
}));

let failed = 0;
const began = performance.now();
for (const [name, f] of tests) {
  const li = document.createElement("li"), t0 = performance.now();
  try { f(); li.textContent = `${name} (${Math.round(performance.now() - t0)} ms)`; } catch (e) {
    failed++;
    li.innerHTML = "<strong></strong>";
    li.firstChild.textContent = `CHYBA ${name}: ${e.message}`;
  }
  document.getElementById("log").append(li);
  await new Promise((r) => setTimeout(r));
}
document.getElementById("summary").textContent = `${failed ? `Chyby: ${failed}` : "Vše v pořádku"} (${tests.length} testů, ${Math.round(performance.now() - began)} ms)`;
