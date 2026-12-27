// Runs the calculation outside the page, so that it stays responsive.
import { ideas } from "./ideas.js";
import { load, makeHops, price, unpriced, variants } from "./price.js";

const ready = load();
const text = (x) => (x instanceof Date ? x.toISOString().slice(0, 10) : x);
const calls = {
  tariffs: (ctx) => [...ctx.tariffs.values()].map((t) => ({ name: t.name, checked: text(t.checked), sources: t.sources })),
  unpriced: (ctx, connections) => connections.map((c) => unpriced(ctx, c.legs)),
  price: (ctx, { journeys, party, pay }) => price(ctx, makeHops(ctx, journeys), party, pay),
  variants: (ctx, { journeys, party, pay }) => variants(ctx, makeHops(ctx, journeys), party, pay),
  ideas,
};

onmessage = async ({ data: { id, call, arg } }) => {
  try {
    postMessage({ id, result: calls[call](await ready, arg) });
  } catch (e) {
    postMessage({ id, error: e.message });
  }
};
