import { mountAgentDesk } from "../shared/runtime-ui.js";
import { createActions } from "./site-actions.js";
import { SITE, SAILINGS, FARES } from "./site-data.js";

const tbody = document.querySelector("#timetable tbody");
for (const s of SAILINGS) {
  const tr = document.createElement("tr");
  for (const v of [s.id, s.route, s.departure, s.arrival, s.status]) {
    const td = document.createElement("td");
    td.textContent = v;
    tr.appendChild(td);
  }
  tbody.appendChild(tr);
}

const faresEl = document.getElementById("fares");
for (const f of FARES) {
  const div = document.createElement("article");
  div.className = "card";
  const h = document.createElement("h3");
  h.textContent = f.category;
  const p = document.createElement("p");
  p.className = "card-meta";
  p.textContent = f.price === 0 ? `Free — ${f.note}` : `$${f.price} · ${f.note}`;
  div.append(h, p);
  faresEl.appendChild(div);
}

mountAgentDesk({
  root: document.getElementById("desk-root"),
  siteBase: new URL("./", window.location.href).href,
  actions: createActions(),
  title: "Ask Harbor Ferry Co.",
  subtitle: SITE.summary,
});
