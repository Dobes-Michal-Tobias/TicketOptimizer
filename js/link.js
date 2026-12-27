// The whole trip in the address after #. Browsers never send that part to a server.
const place = (p) => [p.lat.toFixed(5), p.lon.toFixed(5), p.name.replaceAll("|", "/")].join();

export function toLink({ party, pay, trips }) {
  const q = new URLSearchParams({ lide: Object.entries(party).filter(([, n]) => n).map(([c, n]) => `${c}:${n}`).join() });
  if (pay === "paper") q.set("papir", "1");
  for (const t of trips) q.append("cesta", [place(t.start), place(t.goal), `${t.date}T${t.time}`, t.trains ? "vlaky" : "vse",
    t.chosen ? `${t.chosen.dep.slice(0, 16)}/${t.chosen.arr.slice(0, 16)}` : ""].join("|"));
  return `#${q}`;
}

// { party, pay, trips: [{ start, goal, date, time, trains, wanted }] } or null when the link is damaged
export function fromLink(hash, categories) {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  if (!q.has("lide") || !q.has("cesta")) return null;
  const party = Object.fromEntries(categories.map((c) => [c, 0]));
  for (const part of q.get("lide").split(",")) {
    const [c, n] = part.split(":");
    if (Object.hasOwn(party, c) && /^\d{1,2}$/.test(n)) party[c] = Math.min(60, +n);
  }
  const point = (text) => {
    const [, lat, lon, name] = /^(-?[\d.]+),(-?[\d.]+),(.+)$/.exec(text ?? "") ?? [];
    return name && Number.isFinite(+lat) && Number.isFinite(+lon) ? { name, lat: +lat, lon: +lon } : null;
  };
  const trips = q.getAll("cesta").slice(0, 20).map((text) => {
    const [from, to, when, trains, wanted] = text.split("|"), start = point(from), goal = point(to);
    const [, date, time] = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)$/.exec(when ?? "") ?? [];
    return start && goal && date ? { start, goal, date, time, trains: trains !== "vse", wanted: wanted || null } : null;
  });
  return trips.includes(null) ? null : { party, pay: q.get("papir") === "1" ? "paper" : "app", trips };
}
