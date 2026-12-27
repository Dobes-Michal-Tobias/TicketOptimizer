// Connections from Transitous (https://transitous.org/api/), a service run by
// volunteers: ask rarely and never twice. It identifies the site by the Referer
// header, so the whole address is sent and the page has to show a contact.
const URL_ = "https://api.transitous.org/api";
const RAIL_MODES = "REGIONAL_RAIL,REGIONAL_FAST_RAIL,LONG_DISTANCE,NIGHT_RAIL,HIGHSPEED_RAIL,SUBURBAN";
const answers = new Map();

async function get(path, params) {
  const url = `${URL_}/${path}?${new URLSearchParams(params)}`;
  if (!answers.has(url)) {
    const r = await fetch(url, { referrerPolicy: "no-referrer-when-downgrade", signal: AbortSignal.timeout(25000) }).catch(() => {
      throw new Error("Jízdní řády (Transitous) teď neodpovídají, zkuste to za chvíli.");
    });
    if (!r.ok) throw new Error(r.status === 429 ? "Moc dotazů na jízdní řády najednou, počkejte minutu."
      : "Jízdní řády (Transitous) hlásí chybu, zkuste jiné zadání.");
    answers.set(url, await r.json());
  }
  return answers.get(url);
}

export async function places(query) {
  const out = new Map();
  for (const p of await get("v1/geocode", { text: query, language: "cs", type: "STOP" })) {
    if (p.country && p.country !== "CZ") continue;
    const area = (p.areas ?? []).filter((a) => a.adminLevel === 4 || a.adminLevel === 8).map((a) => a.name).reverse().join(", ");
    const key = [p.name, p.lat.toFixed(2), p.lon.toFixed(2)].join();
    if (!out.has(key)) out.set(key, { name: p.name, area, lat: p.lat, lon: p.lon });
  }
  return [...out.values()].slice(0, 8);
}

// Czech local time whatever the visitor's computer is set to.
const clock = new Intl.DateTimeFormat("sv", { timeZone: "Europe/Prague", dateStyle: "short", timeStyle: "medium" });
export function prague(time) {
  const ms = Math.floor(new Date(time).getTime() / 1000) * 1000, wall = clock.format(ms).replace(" ", "T");
  const hours = Math.round((Date.parse(`${wall}Z`) - ms) / 36e5);
  return `${wall}+0${hours}:00`;
}
// "2027-01-09T08:00" typed on the page -> the same Czech time with its offset
function fromPrague(wall) {
  const winter = Date.parse(`${wall}:00+01:00`), summer = Date.parse(`${wall}:00+02:00`);
  return prague(prague(summer).startsWith(wall) ? summer : winter);
}

export function clean(itineraries) {
  const best = new Map();
  for (const it of itineraries) {
    const legs = it.legs.filter((l) => l.mode !== "WALK").map((l) => ({
      mode: l.mode, agency: l.agencyName ?? "", line: l.routeShortName ?? "", label: l.displayName || l.routeShortName || "",
      stops: [l.from, ...(l.intermediateStops ?? []), l.to].map((s) => ({ name: s.name, lat: s.lat, lon: s.lon,
        arr: prague(s.scheduledArrival ?? s.arrival ?? l.startTime), dep: prague(s.scheduledDeparture ?? s.departure ?? l.endTime) })),
    }));
    if (!legs.length) continue;
    // one train comes from several feeds, sometimes cut in two; keep the simplest
    const dep = legs[0].stops[0].dep, arr = legs.at(-1).stops.at(-1).arr, key = `${dep} ${arr}`;
    if (!best.has(key) || legs.length < best.get(key).legs.length) best.set(key, { legs, dep, arr });
  }
  return [...best].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, c]) => c);
}

// Stations reachable by train within the given minutes, waiting for the first train included.
export async function reachable(start, when, minutes) {
  const { all = [] } = await get("v1/one-to-all", { one: `${start.lat},${start.lon}`, time: fromPrague(when), maxTravelTime: minutes, transitModes: RAIL_MODES });
  return all.map(({ place, duration }) => ({ name: place.name, lat: place.lat, lon: place.lon, minutes: duration }));
}

export async function connections(start, goal, when, trainsOnly) {
  const params = { fromPlace: `${start.lat},${start.lon}`, toPlace: `${goal.lat},${goal.lon}`, time: fromPrague(when),
    numItineraries: 5, maxPreTransitTime: 900, maxPostTransitTime: 900 };
  if (trainsOnly) params.transitModes = RAIL_MODES;
  return clean((await get("v5/plan", params)).itineraries ?? []);
}
