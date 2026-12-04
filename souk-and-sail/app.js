import { mountAgentDesk } from "../shared/runtime-ui.js";
import { createActions } from "./site-actions.js";
import { SITE, STAYS, RESTAURANT, ACTIVITIES } from "./site-data.js";

function card(title, body, meta) {
  const div = document.createElement("article");
  div.className = "card";
  const h = document.createElement("h3");
  h.textContent = title;
  const p = document.createElement("p");
  p.textContent = body;
  div.append(h, p);
  if (meta) {
    const m = document.createElement("p");
    m.className = "card-meta";
    m.textContent = meta;
    div.appendChild(m);
  }
  return div;
}

const staysEl = document.getElementById("stays");
for (const s of STAYS) {
  staysEl.appendChild(card(
    s.name,
    `${s.area} · sleeps ${s.max_guests} · ${s.step_free ? "step-free access" : "stairs to entrance"} · rated ${s.rating}/5`,
    `$${s.price_per_night} per night`
  ));
}

const menuEl = document.getElementById("menu");
for (const item of RESTAURANT.items) {
  menuEl.appendChild(card(item.name, item.description, `$${item.price} · ${item.tags.join(", ")}`));
}

const actEl = document.getElementById("activities");
for (const a of ACTIVITIES) {
  actEl.appendChild(card(a.name, a.description, `${a.duration} · $${a.price_per_person} per person`));
}

mountAgentDesk({
  root: document.getElementById("desk-root"),
  siteBase: new URL("./", window.location.href).href,
  actions: createActions(),
  title: "Ask the travel desk",
  subtitle: SITE.summary,
});
