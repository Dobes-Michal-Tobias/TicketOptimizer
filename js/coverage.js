// Where each stop-to-stop section (hop) lies and which tariffs are valid on it.
//
// The rule for doubtful cases: rather leave a tariff out than advise an invalid
// ticket. A tariff valid only probably (a bus line that may not be integrated)
// is allowed with a `check` note, which the website shows.

// Express lines where regional tickets are valid (sources in tariffs/*.yaml).
const R_LINES = {
  jmk: ["R8", "R9", "R11", "R12", "R13", "R19"],
  vdv: ["R9", "R11"],
  idsok: ["R12", "R13", "R18", "R27", "Ex2"],
  idzk: ["R13", "R18", "Ex2"],
  odis: ["R8", "R27", "R62"],
  ideska: ["R11", "R17"],
  idpk: ["R11", "R16", "R25", "Ex6"],
  idol: [],   // Os and Sp only
  pid: ["R9", "R10", "R16", "R17", "R18", "R19", "R20", "R21", "R22", "R23", "R24", "R26"],
};
export const KRAJE = {
  iredo: ["Královéhradecký kraj", "Pardubický kraj"],
  vdv: ["Kraj Vysočina"],
  idsok: ["Olomoucký kraj"],
  pid: ["Praha", "Středočeský kraj"],
  idzk: ["Zlínský kraj"],
  odis: ["Moravskoslezský kraj"],
  ideska: ["Jihočeský kraj"],
  idpk: ["Plzeňský kraj"],
  duk: ["Ústecký kraj"],
  idol: ["Liberecký kraj"],
};
// Tracks beyond the border where one-way tickets are valid, but only for trips from
// or to the home region (cd.cz pages of VDV, IREDO and IDZK). Day tickets stay at home.
const OVERLAP = {
  vdv: [["Vlkov-Osová", "Tišnov"], ["Golčův Jeníkov", "Čáslav"], ["Rapotice", "Zastávka u Brna"],
    ["Věžná", "Tišnov"], ["Moravské Budějovice", "Znojmo"]],
  iredo: [["Březová nad Svitavou", "Letovice"]],
  idzk: [["Staré Město u Uherského Hradiště", "Moravský Písek"], ["Uherský Ostroh", "Veselí nad Moravou"], ["Hulín", "Kojetín"]],
};
// Inside these regions CD distance fares are not sold for local trains only.
export const NO_CD_LOCAL = ["Jihočeský kraj", "Jihomoravský kraj", "Moravskoslezský kraj", "Plzeňský kraj", "Ústecký kraj", "Zlínský kraj"];
export const LOCAL = ["Os", "Sp"];
const RAIL = ["REGIONAL_RAIL", "REGIONAL_FAST_RAIL", "LONG_DISTANCE", "HIGHSPEED_RAIL", "NIGHT_RAIL", "RAIL", "SUBURBAN"];
const BRNO = ["100", "101"];

const metres = (lat1, lon1, lat2, lon2) =>
  Math.hypot((lat1 - lat2) * 111200, (lon1 - lon2) * 111200 * Math.cos((lat1 * Math.PI) / 180));

// Closest point on a grid of about 1 km cells.
function nearest(points) {   // [lat, lon, value]
  const grid = new Map(), cell = (lat, lon) => [Math.trunc(lat * 100), Math.trunc(lon * 70)];
  for (const p of points) {
    const key = cell(p[0], p[1]).join();
    grid.has(key) ? grid.get(key).push(p) : grid.set(key, [p]);
  }
  return (lat, lon, limit) => {
    const [y, x] = cell(lat, lon);
    let best = limit, value = null;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of grid.get(`${y + i},${x + j}`) ?? []) {
      const d = metres(lat, lon, p[0], p[1]);
      if (d <= best) [best, value] = [d, p[2]];
    }
    return value;
  };
}

function region(ways) {
  const rows = new Map();
  for (const way of ways) for (let n = 1; n < way.length; n++) {
    const a = way[n - 1], b = way[n], last = Math.trunc(Math.max(a[1], b[1]) * 100);
    for (let k = Math.trunc(Math.min(a[1], b[1]) * 100); k <= last; k++) rows.has(k) ? rows.get(k).push([a, b]) : rows.set(k, [[a, b]]);
  }
  return (lat, lon) => {
    let inside = false;
    for (const [[x1, y1], [x2, y2]] of rows.get(Math.trunc(lat * 100)) ?? [])
      if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
    return inside;
  };
}

const cached = (f) => {
  const memo = new Map();
  return (...args) => {
    const key = args.join();
    if (!memo.has(key)) memo.set(key, f(...args));
    return memo.get(key);
  };
};

// Binary heap of [cost, station].
function push(heap, item) {
  let i = heap.push(item) - 1;
  for (let up; i && heap[(up = (i - 1) >> 1)][0] > item[0]; i = up) heap[i] = heap[up];
  heap[i] = item;
}
function pop(heap) {
  const top = heap[0], item = heap.pop();
  if (!heap.length) return top;
  let i = 0;
  for (;;) {
    let kid = 2 * i + 1;
    if (kid + 1 < heap.length && heap[kid + 1][0] < heap[kid][0]) kid++;
    if (kid >= heap.length || heap[kid][0] >= item[0]) break;
    heap[i] = heap[kid];
    i = kid;
  }
  heap[i] = item;
  return top;
}

export function makeGeo({ regions, zones, network }) {
  const shapes = Object.entries(regions.regions).map(([name, ways]) => [name, region(ways)]);
  const stations = network.stations;   // [name, lat, lon]
  const links = stations.map(() => []);
  for (const [a, b, minutes, km] of network.links) {
    links[a].push([b, minutes, km]);
    links[b].push([a, minutes, km]);
  }
  // Fastest track between two stations: { km, way: stations passed } or null.
  const track = cached((a, b) => {
    const best = new Map([[a, 0]]), prev = new Map(), heap = [[0, a]];
    while (heap.length) {
      const [cost, at] = pop(heap);
      if (at === b) break;
      if (cost > best.get(at)) continue;
      for (const [other, minutes, km] of links[at]) if (cost + minutes < (best.get(other) ?? Infinity)) {
        best.set(other, cost + minutes);
        prev.set(other, [at, km]);
        push(heap, [cost + minutes, other]);
      }
    }
    if (!best.has(b)) return null;
    const way = [b];
    let total = 0;
    while (way.at(-1) !== a) {
      const [at, km] = prev.get(way.at(-1));
      way.push(at);
      total += km;
    }
    return { km: total, way: way.reverse() };
  });
  const zone = nearest(zones.stops.map(([, lat, lon, z]) => [lat, lon, z]));
  const ids = new Map(stations.map((s, i) => [s[0], i]));
  return {
    stations, track,
    near: nearest(stations.map((s, i) => [s[1], s[2], i])),
    region: cached((lat, lon) => shapes.find(([, inside]) => inside(lat, lon))?.[0] ?? null),
    zone: (lat, lon) => zone(lat, lon, 500),
    overlap: Object.fromEntries(Object.entries(OVERLAP).map(([t, parts]) =>
      [t, new Set(parts.flatMap(([a, b]) => track(ids.get(a), ids.get(b)).way))])),
  };
}

// ["R", "R19"] from labels such as "R19 (R 870)", "Os 3712", "S2".
export function trainKind(label, line) {
  const inner = /\((.*)\)/.exec(label ?? "")?.[1] ?? label ?? "";   // the train itself is in brackets
  const kind = /\b(Os|Sp|Rx|R|Ex|EC|EN|IC|SC|rj|RJ|NJ|LE)\s?\d{3,}/.exec(inner)?.[1];
  const ln = /\b(?:R|Ex|S)\d{1,2}\b/.exec(line || label || "")?.[0] ?? "";
  return [kind ?? { S: "Os", R: "R", E: "Ex" }[ln[0]] ?? "?", ln];
}

const milliseconds = (iso) => Date.parse(iso);
const offset = (iso) => Date.parse(iso.slice(0, 19) + "Z") - Date.parse(iso);   // of the local time

// a, b: { name, lat, lon }; dep, arr: local ISO times with an offset
export function makeHop(geo, { journey, a, b, dep, arr, label = "", mode, agency = "", line }) {
  const hop = { journey, a, b, dep, arr, start: milliseconds(dep), end: milliseconds(arr), offset: offset(dep),
    category: "", km: 0, zones: [], regions: [], ends: [], scopes: new Set(), check: {} };
  const ends = [[a.lat, a.lon], [b.lat, b.lon]], rail = RAIL.includes(mode);
  let points = ends, ids = [];
  if (rail) {
    ids = ends.map((p) => geo.near(...p, 1500));
    const track = ids.includes(null) ? null : geo.track(...ids);
    if (track) {
      hop.km = track.km;
      points = [ends[0], ...track.way.slice(1, -1).map((s) => geo.stations[s].slice(1)), ends[1]];
    }
  }
  if (!hop.km) hop.km = (metres(...ends[0], ...ends[1]) * 1.3) / 1000;
  hop.ends = ends.map((p) => geo.region(...p));
  hop.regions = [...new Set(points.map((p) => geo.region(...p)))];

  let valid = new Set();
  if (rail) {
    const [kind, ln] = trainKind(label, line);
    hop.category = kind;
    const local = LOCAL.includes(kind), r = kind === "R" || kind === "Rx";
    valid = new Set(Object.keys(R_LINES).filter((t) => local || (R_LINES[t].includes(ln) && (r || ln[0] === "E"))));
    if (local || r) {
      valid.add("iredo");
      hop.scopes.add("sjt");
    }
    if (local || kind === "R") valid.add("duk");
    if (agency.includes("České dráhy") || (agency.includes("IDS JMK") && ln !== "R8" && ln !== "R9")) hop.scopes.add("cd");
  } else if (!["COACH", "WALK", "AIRPLANE", "FERRY"].includes(mode)) {
    valid = new Set(["jmk", ...Object.keys(KRAJE)]);
    const home = Object.entries({ "IDS JMK": "jmk", PID: "pid", "Pražská integrovaná": "pid" }).find(([k]) => agency.includes(k))?.[1];
    for (const t of valid) if (t !== home) hop.check[t] = `ověřte, že linka ${line} jezdí v tomto systému`;
  }

  // IDS JMK by the zones of the stops, the others by regions
  if (valid.has("jmk") && ends.every((p) => geo.zone(...p))) {
    hop.zones = [...new Set(points.map((p) => geo.zone(...p)).filter(Boolean))];
    hop.scopes.add("jmk");
    if (!hop.zones.some((z) => BRNO.includes(z))) hop.scopes.add("jmk-mimo-brno");
    if (hop.zones.every((z) => BRNO.includes(z))) hop.scopes.add("jmk-brno");
  }
  for (const [t, regions] of Object.entries(KRAJE)) {
    if (!valid.has(t)) continue;
    if (hop.ends.every((e) => regions.includes(e))) hop.scopes.add(t).add(`${t}-presah`);
    else if (rail && hop.ends.every((e, i) => regions.includes(e) || geo.overlap[t]?.has(ids[i]))) hop.scopes.add(`${t}-presah`);
  }
  if (hop.scopes.has("pid")) {
    if (hop.ends.every((e) => e === "Praha")) hop.scopes.add("pid-praha");
    else if (!hop.regions.includes("Praha")) hop.scopes.add("pid-vnejsi");
  }
  if (hop.scopes.has("cd")) {
    const inside = new Set(hop.regions.map((r) => (r === "Praha" ? "Středočeský kraj" : r)));
    if (inside.size === 1) hop.scopes.add(`cd-${[...inside][0]}`);
  }
  return hop;
}
