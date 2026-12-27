import { html, render, useState, useEffect, useRef } from "../vendor/preact-htm.js";
import { fromLink, toLink } from "./link.js";
import { connections, places as findPlaces, reachable } from "./timetable.js";

const CATEGORIES = [
  ["dospely", "Dospělí", "26–64", ["dospělý", "dospělí", "dospělých"]],
  ["student", "Studenti", "18–25", ["student", "studenti", "studentů"]],
  ["mladez", "Mládež", "15–17", ["mládež", "mládež", "mládež"]],
  ["dite", "Děti", "6–14", ["dítě", "děti", "dětí"]],
  ["senior", "Senioři", "65+", ["senior", "senioři", "seniorů"]],
  ["in25", "In Karta 25", "dospělý", ["dospělý s IN 25", "dospělí s IN 25", "dospělých s IN 25"]],
  ["in50", "In Karta 50", "dospělý", ["dospělý s IN 50", "dospělí s IN 50", "dospělých s IN 50"]],
  ["in100", "In Karta 100", "dospělý", ["dospělý s IN 100", "dospělí s IN 100", "dospělých s IN 100"]],
  ["kolo", "Kola", "", ["kolo", "kola", "kol"]],
  ["pes", "Psi", "bez přepravky", ["pes", "psi", "psů"]],
];
const forms = Object.fromEntries(CATEGORIES.map(([id, , , f]) => [id, f]));
const many = (n, f) => `${n} ${n === 1 ? f[0] : n < 5 ? f[1] : f[2]}`;
const who = (users) => Object.entries(users).map(([c, n]) => many(n, forms[c])).join(", ");
const czk = (x) => `${x.toLocaleString("cs", { maximumFractionDigits: 1 })} Kč`;
const clock = (t) => t.slice(11, 16);
const day = (t) => new Date(t.slice(0, 10) + "T12:00").toLocaleDateString("cs", { weekday: "short", day: "numeric", month: "numeric" });

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
const waiting = new Map();
let nextCall = 1;
worker.onmessage = ({ data }) => {
  const { resolve, reject } = waiting.get(data.id);
  waiting.delete(data.id);
  data.error ? reject(new Error(data.error)) : resolve(data.result);
};
worker.onerror = () => {
  for (const { reject } of waiting.values()) reject(new Error("Výpočet se v tomhle prohlížeči nespustil. Zkuste ho aktualizovat."));
  waiting.clear();
};
const calculate = (call, arg) => new Promise((resolve, reject) => {
  waiting.set(nextCall, { resolve, reject });
  worker.postMessage({ id: nextCall++, call, arg });
});

function Count({ label, hint, value, onChange }) {
  return html`<div class="count"><span>${label} <small>${hint}</small></span>
    <button aria-label=${`${label}: ubrat`} disabled=${!value} onClick=${() => onChange(value - 1)}>−</button>
    <output>${value}</output>
    <button aria-label=${`${label}: přidat`} disabled=${value >= 60} onClick=${() => onChange(value + 1)}>+</button></div>`;
}

function PlaceInput({ label, value, onPick }) {
  const [text, setText] = useState("");
  const [hits, setHits] = useState(null);
  const timer = useRef(), last = useRef("");
  useEffect(() => setText(value?.name ?? ""), [value]);
  const type = (e) => {
    const q = e.target.value;
    setText(q);
    last.current = q;
    clearTimeout(timer.current);
    if (q.trim().length < 3) return setHits(null);
    timer.current = setTimeout(async () => {
      const found = await findPlaces(q.trim()).catch(() => []);
      if (last.current === q) setHits(found);
    }, 400);
  };
  const pick = (p) => { last.current = ""; setHits(null); setText(p.name); onPick(p); };
  const leave = (e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setHits(null); setText(value?.name ?? ""); } };
  return html`<label onFocusOut=${leave}>${label}
    <input value=${text} onInput=${type} autocomplete="off" placeholder="stanice nebo zastávka"
      onKeyDown=${(e) => { if (e.key === "Enter" && hits?.length) pick(hits[0]); if (e.key === "Escape") setHits(null); }} />
    ${hits && html`<ul class="hits">${hits.length ? hits.map((p) => html`<li><button type="button" onClick=${() => pick(p)}>
      ${p.name} <span class="muted">${p.area}</span></button></li>`) : html`<li class="muted">Nic jsem nenašel.</li>`}</ul>`}
  </label>`;
}

// The trip with its connections; `wanted` is the one from a link, "dep/arr".
async function search(trip) {
  const found = await connections(trip.start, trip.goal, `${trip.date}T${trip.time}`, trip.trains);
  (await calculate("unpriced", found)).forEach((names, i) => { found[i].unpriced = names; });
  const same = trip.wanted && found.find((c) => `${c.dep.slice(0, 16)}/${c.arr.slice(0, 16)}` === trip.wanted);
  return { ...trip, found, wanted: null, moved: !!trip.wanted && !same, chosen: same || (found.find((c) => !c.unpriced.length) ?? found[0] ?? null) };
}

function Trip({ trip, index, onChange, onRemove, onReturn }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch) => onChange({ ...trip, found: null, chosen: null, moved: false, ...patch });
  const find = async () => {
    setBusy(true); setError("");
    try { onChange(await search(trip)); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  return html`<section class="trip" aria-label=${`Cesta ${index + 1}`}>
    <div class="fields">
      <${PlaceInput} label="Odkud" value=${trip.start} onPick=${(p) => set({ start: p })} />
      <${PlaceInput} label="Kam" value=${trip.goal} onPick=${(p) => set({ goal: p })} />
      <label>Den <input type="date" value=${trip.date} onInput=${(e) => set({ date: e.target.value })} /></label>
      <label>Odjezd po <input type="time" value=${trip.time} onInput=${(e) => set({ time: e.target.value })} /></label>
    </div>
    <div class="row">
      <button onClick=${find} disabled=${busy || !trip.start || !trip.goal || !trip.date || !trip.time}>${busy ? "Hledám…" : "Najít spoje"}</button>
      <label class="muted"><input type="checkbox" checked=${trip.trains} onChange=${(e) => set({ trains: e.target.checked })} /> jen vlaky</label>
      ${trip.start && trip.goal && html`<button class="link" onClick=${onReturn}>Přidat cestu zpět</button>`}
      ${onRemove && html`<button class="link" onClick=${onRemove}>Odebrat</button>`}
    </div>
    ${error && html`<p class="error" role="alert">${error}</p>`}
    ${trip.found && !trip.found.length && html`<p class="muted">V tu dobu nic nejede. Zkuste jiný čas nebo povolte autobusy.</p>`}
    ${trip.moved && trip.chosen && html`<p class="warn">Spoj z odkazu už v jízdním řádu není, vybral jsem jiný.</p>`}
    ${trip.found?.length > 0 && html`<div class="choices">${trip.found.map((c) => html`
      <button aria-pressed=${c === trip.chosen} onClick=${() => onChange({ ...trip, moved: false, chosen: c })}>
        <time>${clock(c.dep)} – ${clock(c.arr)}</time>
        <span>${c.legs.map((l) => l.label || l.line).join(" → ")}
          ${c.legs.length > 1 && html` <span class="muted">přes ${c.legs.slice(1).map((l) => l.stops[0].name).join(", ")}</span>`}
          ${c.unpriced.length > 0 && html`<br /><span class="warn">Cenu neznáme: ${c.unpriced.join(", ")}</span>`}</span>
      </button>`)}</div>`}
  </section>`;
}

// the same ticket for several categories becomes one item
function merge(tickets) {
  const out = new Map();
  for (const t of tickets) {
    const key = JSON.stringify([t.tariff, t.name, t.stretches]);
    if (!out.has(key)) out.set(key, { ...t, parts: [], total: 0 });
    const m = out.get(key);
    m.parts.push(t);
    m.total += t.total;
  }
  return [...out.values()].sort((a, b) => a.start.localeCompare(b.start));
}

const places = (stretches) => stretches.map((s) => `${s.from} – ${s.to}`).join(", ");

const names = (tickets) => {
  const n = new Map();
  for (const t of tickets) n.set(`${t.tariff}: ${t.name}`, (n.get(`${t.tariff}: ${t.name}`) ?? 0) + 1);
  return [...n].map(([name, k]) => (k > 1 ? `${k}× ${name}` : name)).join(" + ");
};

function Variants({ rows, total }) {
  const [all, setAll] = useState(false);
  if (!rows) return html`<p class="muted">Porovnávám další varianty…</p>`;
  if (!rows.length) return html`<p class="muted">Žádná jiná síťová ani skupinová jízdenka na téhle cestě neplatí.</p>`;
  const why = (r) => r.reason || [r.more > 0.05 ? `o ${czk(r.more)} dráž` : "stejně drahé", r.stretches.length && `platí jen ${places(r.stretches)}`].filter(Boolean).join(", ");
  return html`<p class="muted">Kolik by stál celý výlet, kdyby tahle jízdenka nahradila tu vybranou. Vybraný nákup stojí ${czk(total)}.</p>
    <table class="compare"><tbody>${(all ? rows : rows.slice(0, 6)).map((r) => html`<tr>
      <th scope="row">${r.tariff}: ${r.name}<div class="muted">${why(r)}</div></th><td>${r.total == null ? "nejde" : czk(r.total)}</td></tr>`)}</tbody></table>
    ${rows.length > 6 && !all && html`<button class="link" onClick=${() => setAll(true)}>Ukázat všech ${rows.length}</button>`}`;
}

function Share({ link }) {
  const [state, setState] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setState("Zkopírováno."); }
    catch { setState("Zkopírujte odkaz z adresního řádku."); }
  };
  return html`<div class="row"><button onClick=${copy}>Zkopírovat odkaz na výlet</button> <span class="muted" role="status">${state}</span></div>`;
}

function Result({ data, variants, link }) {
  const best = data.compare.map((c) => c.total).filter((x) => x != null);
  const saved = best.length ? Math.min(...best) - data.total : 0;
  const items = merge(data.tickets);
  const several = data.people.length > 1 || data.people.some((p) => p.tickets.length > 1);
  return html`<section aria-live="polite">
    <h2>Nejlevnější nákup</h2>
    <p class="sum">${czk(data.total)}</p>
    ${saved > 0 && !data.unknown.length && html`<p class="save">O ${czk(saved)} méně než nejlevněji jen s ČD a OneTicketem</p>`}
    <${Share} link=${link} />
    ${!data.proven && html`<p class="warn">Výpočet jsem utnul po časovém limitu, může existovat i levnější kombinace.</p>`}
    ${data.unknown.map((u) => html`<p class="error">Bez ceny, v součtu chybí (${forms[u.category][1]}): ${places(u.stretches)}</p>`)}
    <ol class="tickets">${items.map((t) => html`<li>
      <strong>${t.tariff}: ${t.name}</strong>
      <b class="price">${t.estimate ? "≈ " : ""}${czk(t.total)}</b>
      <div>${t.parts.map((p) => html`<p>${p.count}× ${czk(p.price)}${p.extra ? ` + ${p.extra}× ${czk(p.extraPrice)}` : ""} (${who(p.users)})</p>`)}</div>
      <div class="muted">${places(t.stretches)}. Platnost od ${day(t.start)} ${clock(t.start)}. Koupíte: ${t.buy}.</div>
      ${t.notes.map((n) => html`<div class="warn">Pozor: ${n}.</div>`)}
    </li>`)}</ol>
    ${several && html`<h2>Kdo pojede na co</h2>
    <table><tbody>${data.people.map((p) => html`<tr><th scope="row">${many(p.count, forms[p.category])}</th>
      <td style="text-align:left;white-space:normal">${names(p.tickets.map((i) => data.tickets[i]))}</td></tr>`)}</tbody></table>`}
    <h2>Pro srovnání</h2>
    <table class="compare"><tbody>${data.compare.map((c) => html`<tr><th scope="row">${c.name}</th><td>${c.total == null ? "nejde" : czk(c.total)}</td></tr>`)}</tbody></table>
    <h2>Proč ne jiná jízdenka</h2>
    <${Variants} rows=${variants} total=${data.total} />
    <p class="muted">Ceny s ≈ jsou odhad podle vzdálenosti. Akční a vázané jízdenky ČD nepočítáme, před nákupem je zkontrolujte v aplikaci Můj vlak.</p>
  </section>`;
}

const tomorrow = () => { const d = new Date(Date.now() + 864e5); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

const LIMITS = [[60, "1 hodina"], [90, "1,5 hodiny"], [120, "2 hodiny"], [180, "3 hodiny"], [240, "4 hodiny"]];

// "I do not know where to go": hidden for now, it does not work reliably
const SHOW_IDEAS = false;
function Ideas({ party, pay, people, onPick }) {
  const [q, setQ] = useState({ start: null, via: null, date: tomorrow(), time: "08:00", minutes: 120 });
  const [found, setFound] = useState(null);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch) => { setFound(null); setQ({ ...q, ...patch }); };
  useEffect(() => setFound(null), [party, pay]);
  const go = async () => {
    setBusy(true); setError(""); setOpen(null);
    try {
      const reached = await reachable(q.start, `${q.date}T${q.time}`, q.minutes);
      setFound(await calculate("ideas", { ...q, reached, party, pay }));
    } catch (e) { setError(e.message); }
    setBusy(false);
  };
  return html`<section class="trip" aria-label="Návrhy výletů">
    <div class="fields">
      <${PlaceInput} label="Odkud (stanice)" value=${q.start} onPick=${(p) => set({ start: p })} />
      <${PlaceInput} label="Přes (nepovinné)" value=${q.via} onPick=${(p) => set({ via: p })} />
      <label>Den <input type="date" value=${q.date} onInput=${(e) => set({ date: e.target.value })} /></label>
      <label>Odjezd po <input type="time" value=${q.time} onInput=${(e) => set({ time: e.target.value })} /></label>
      <label>Nejdál, jedním směrem <select value=${q.minutes} onChange=${(e) => set({ minutes: +e.target.value })}>
        ${LIMITS.map(([m, name]) => html`<option value=${m}>${name}</option>`)}</select></label>
    </div>
    <div class="row">
      <button class="primary" onClick=${go} disabled=${busy || !q.start || !q.date || !q.time || !people}>${busy ? "Hledám…" : "Navrhnout jízdenky"}</button>
      ${q.via && html`<button class="link" onClick=${() => set({ via: null })}>Zrušit místo přes</button>`}
    </div>
    ${error && html`<p class="error" role="alert">${error}</p>`}
    ${found && !found.length && html`<p class="muted">Nic jsem nenašel. Zkuste delší dobu, jiný čas nebo vynechte místo přes.</p>`}
    ${found?.length > 0 && html`<p class="muted">Celodenní jízdenky pro vás všechny. Počítám s osobními a spěšnými vlaky na nejrychlejší trati; po výběru cíle najdu spoje a cenu spočítám přesně.</p>
    <ol class="tickets">${found.map((x, i) => html`<li>
      <strong>${x.tariff}</strong><b class="price">${czk(x.total)}</b>
      <div>${x.tickets.map((t) => html`<p>${t.count}× ${t.name}</p>`)}
        ${x.missing.length > 0 && html`<p class="warn">Bez ceny: ${x.missing.map((c) => forms[c][1]).join(", ")}.</p>`}</div>
      <div class="muted">Dojedete do ${x.stations.length} ${x.stations.length === 1 ? "stanice" : "stanic"}. Vyberte cíl:</div>
      <div class="goals">${(open === i ? x.stations : x.stations.slice(0, 8)).map((s) => html`<button onClick=${() => onPick(q, s)}>${s.name} <span class="muted">${s.minutes} min</span></button>`)}
        ${x.stations.length > 8 && open !== i && html`<button class="link" onClick=${() => setOpen(i)}>všechny stanice</button>`}</div>
    </li>`)}</ol>`}
  </section>`;
}

let nextId = 1;
const newTrip = (t = {}) => ({ id: nextId++, start: null, goal: null, date: tomorrow(), time: "08:00", trains: true, found: null, chosen: null, wanted: null, moved: false, ...t });

// Inside the article on the personal website: tells the article how tall it is.
const embedded = window.parent !== window;
if (embedded) {
  document.documentElement.classList.add("embed");
  document.head.append(Object.assign(document.createElement("base"), { target: "_blank" }));   // links leave the frame
  const app = document.getElementById("app");
  new ResizeObserver(() => window.parent.postMessage({ jizdenky: Math.ceil(app.getBoundingClientRect().height) + 8 }, "*")).observe(app);
}

function App() {
  const [party, setParty] = useState({ ...Object.fromEntries(CATEGORIES.map(([id]) => [id, 0])), dospely: 2, dite: 3 });
  const [trips, setTrips] = useState([newTrip()]);
  const [pay, setPay] = useState("app");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tariffs, setTariffs] = useState([]);
  const [variants, setVariants] = useState(null);
  const [mode, setMode] = useState("trip");
  const run = useRef(0);
  useEffect(() => { calculate("tariffs").then(setTariffs).catch(() => {}); }, []);
  const changed = (f) => (x) => { setResult(null); f(x); };
  const setTrip = (id, t) => { setResult(null); setTrips((all) => all.map((x) => (x.id === id ? t : x))); };
  const people = CATEGORIES.some(([id]) => party[id] && id !== "kolo" && id !== "pes");
  const ready = trips.every((t) => t.chosen) && people;
  const count = async (plan = { party, pay, trips }) => {
    const mine = ++run.current, arg = { party: plan.party, pay: plan.pay, journeys: plan.trips.map((t) => t.chosen.legs) };
    setBusy(true); setError(""); setVariants(null);
    try {
      const link = toLink(plan);
      setResult({ data: await calculate("price", arg), link: location.href.split("#")[0] + link });
      history.replaceState(null, "", link);
      setBusy(false);
      const rows = await calculate("variants", arg);
      if (mine === run.current) setVariants(rows);
    } catch (e) { setError(e.message); }
    setBusy(false);
  };
  // fills in a whole trip, finds its connections one after another and prices it
  const open = async (plan) => {
    let all = plan.trips.map(newTrip);
    setMode("trip"); setParty(plan.party); setPay(plan.pay); setResult(null); setTrips(all); setBusy(true); setError("");
    try {
      for (const [i, t] of all.entries()) {
        all = all.with(i, await search(t));
        setTrips(all);
      }
      if (all.every((t) => t.chosen) && all.every((t) => !t.moved)) return await count({ ...plan, trips: all });
    } catch (e) { setError(e.message); }
    setBusy(false);
  };
  useEffect(() => {
    if (location.hash.length < 2) return;
    const plan = fromLink(location.hash, CATEGORIES.map(([id]) => id));
    plan ? open(plan) : setError("Odkaz na výlet je poškozený, zadejte cestu ručně.");
  }, []);
  const pick = (q, goal) => open({ party, pay, trips: [{ start: q.start, goal, date: q.date, time: q.time }, { start: goal, goal: q.start, date: q.date, time: "16:00" }] });
  // the full page continues where the embedded one is
  const full = location.href.split("#")[0] + (trips.every((t) => t.start && t.goal && t.date && t.time) ? toLink({ party, pay, trips }) : "");
  return html`<main>
    ${embedded ? html`<p class="full"><a target="_blank" rel="noopener" href=${full}>Otevřít přes celou stránku ↗</a></p>`
    : html`<h1>Jízdenky pro partu</h1>
    <p class="muted">Nejlevnější kombinace krajských, skupinových a celodenních jízdenek na celý výlet.</p>`}
    <p class="beta"><strong>Beta verze</strong> Nástroj se může splést. Cenu a platnost jízdenek si před nákupem ověřte u dopravce.</p>
    <h2>Kdo jede</h2>
    <div class="party">${CATEGORIES.map(([id, label, hint]) => html`<${Count} label=${label} hint=${hint} value=${party[id]}
      onChange=${changed((n) => setParty({ ...party, [id]: n }))} />`)}</div>
    <p class="muted">Děti do 6 let, vodicí a asistenční psi a psi v přepravce jezdí většinou zdarma, nezadávejte je. In Karta platí jen pro dospělé; děti, studenti a senioři mají vlastní slevu.</p>
    <h2>Kudy</h2>
    ${SHOW_IDEAS && html`<div class="modes"><button aria-pressed=${mode === "trip"} onClick=${() => setMode("trip")}>Vím, kam jedu</button>
      <button aria-pressed=${mode === "ideas"} onClick=${() => setMode("ideas")}>Nevím, kam jet</button></div>
    <div hidden=${mode !== "ideas"}><${Ideas} party=${party} pay=${pay} people=${people} onPick=${pick} /></div>`}
    <div hidden=${mode !== "trip"}>
    ${trips.map((t, i) => html`<${Trip} key=${t.id} trip=${t} index=${i} onChange=${(x) => setTrip(t.id, x)}
      onRemove=${trips.length > 1 && (() => { setResult(null); setTrips(trips.filter((x) => x !== t)); })}
      onReturn=${() => { setResult(null); setTrips([...trips, newTrip({ start: t.goal, goal: t.start, date: t.date, time: "16:00", trains: t.trains })]); }} />`)}
    <div class="row"><button onClick=${() => { setResult(null); setTrips([...trips, newTrip({ date: trips.at(-1).date })]); }}>Přidat další cestu</button></div>
    <div class="row">
      <button class="primary" disabled=${!ready || busy} onClick=${() => count()}>${busy ? "Počítám…" : "Spočítat nejlevnější jízdenky"}</button>
      <label class="muted"><input type="checkbox" checked=${pay === "paper"} onChange=${changed((e) => setPay(e.target.checked ? "paper" : "app"))} /> jen papírové jízdenky</label>
    </div>
    ${!ready && !busy && html`<p class="muted">${people ? "Nejdřív u každé cesty najděte a vyberte spoj." : "Přidejte aspoň jednoho člověka."}</p>`}
    ${error && html`<p class="error" role="alert">${error}</p>`}
    ${result && html`<${Result} key=${result.link} ...${result} variants=${variants} />`}
    </div>
    <footer class="muted">
      <p>Pokusný nástroj bez záruky. Neprodává jízdenky a nemá vazbu na dopravce. Cestující a výpočet zůstávají v prohlížeči, na jízdní řády se ptá služby Transitous.</p>
      <p>Autor a kontakt: <a href="https://dobes-michal-tobias.github.io/michal-tobias-dobes.cz/">Michal Tobiáš Dobeš</a>. Kód a hlášení chyb: <a href="https://github.com/Dobes-Michal-Tobias/TicketOptimizer">GitHub</a>.</p>
      <p>Tarify zkontrolované: ${tariffs.map((t, i) => html`${i ? ", " : ""}<a href=${t.sources[0]}>${t.name}</a> ${t.checked.split("-").reverse().map(Number).join(". ")}`)}.</p>
      <p>Jízdní řády: <a href="https://transitous.org/sources/">Transitous a jeho zdroje</a>. Tratě a hranice krajů: © <a href="https://www.openstreetmap.org/copyright">přispěvatelé OpenStreetMap</a>. Zóny: KORDIS JMK.</p>
    </footer>
  </main>`;
}

render(html`<${App} />`, document.getElementById("app"));
