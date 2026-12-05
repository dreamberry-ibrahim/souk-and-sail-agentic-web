/**
 * runtime-ui.js — browser glue for the agent runtime core.
 *
 * Loads a site's agent-manifest.json + links.json, fetches and validates the
 * published network definition, and mounts a chat desk with:
 *  - an observable execution trace (router, origins contacted, agent and
 *    action calls, consent decisions, errors — never secrets),
 *  - consent cards before any contact with a third-party origin,
 *  - confirmation cards before write actions (the runtime, not the model,
 *    owns confirmation),
 *  - an AI model settings panel (BYOK): router URL, model, key — stored only
 *    in this origin's localStorage, deletable, sent only to the chosen router.
 *
 * If no router is configured, the desk runs in demo mode with the built-in
 * deterministic planner, so the site works with zero setup.
 */

import {
  AgentRuntime,
  createLlmBrain,
  peerBaseFromUrl,
  peerNameFromUrl,
} from "./runtime-core.js";
import { createDemoBrain } from "./demo-brain.js";

const BYOK_KEY = "agenticweb.byok.v1";

const PROVIDER_PRESETS = [
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1-nano" },
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-nano" },
  { id: "ollama", label: "Ollama (local, no key)", baseUrl: "http://localhost:11434/v1", model: "llama3.1" },
  { id: "custom", label: "Custom OpenAI-compatible router (e.g. Otari, LiteLLM)", baseUrl: "", model: "" },
];

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Tiny safe Markdown subset: **bold**, line breaks, "- " lists. Escapes HTML. */
function renderMarkdown(container, text) {
  const lines = String(text).split("\n");
  let list = null;
  const flush = () => { list = null; };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.startsWith("- ")) {
      if (!list) { list = el("ul", "md-list"); container.appendChild(list); }
      const li = el("li");
      li.innerHTML = inline(line.slice(2));
      list.appendChild(li);
    } else if (line === "") {
      flush();
    } else {
      flush();
      const p = el("p");
      p.innerHTML = inline(line);
      container.appendChild(p);
    }
  }
  function inline(s) {
    const esc = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return esc.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  }
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.json();
}

/**
 * Load a peer network exactly as the spec requires: derive the site base
 * from the URL, fetch agent-manifest.json, select the entry whose name
 * matches EXACTLY, then fetch its network definition.
 *
 * Also loads the peer's OWN registered site actions, which its manifest
 * declares (actions.module + actions.agentTools): a peer's agents act
 * through their own site's actions, never through this site's. The module
 * is imported from the peer origin and the registry is restricted to the
 * declared tool names. NOTE: callPeer obtains the visitor's consent BEFORE
 * invoking this loader, so peer code is only ever imported after consent.
 */
export async function loadPeerNetwork(peerUrl) {
  const base = peerBaseFromUrl(peerUrl);
  const wanted = peerNameFromUrl(peerUrl);
  const manifest = await fetchJson(new URL("agent-manifest.json", base).href);
  const entry = (manifest.networks || []).find((n) => n.name === wanted);
  if (!entry) {
    throw new Error(`The site at ${base} does not publish a network named '${wanted}'. Refusing to substitute another.`);
  }
  const defUrl = new URL(entry.hocon, base).href;
  const network = await fetchJson(defUrl);
  let actions = {};
  const declared = manifest.actions;
  if (declared && declared.module) {
    const moduleUrl = new URL(declared.module, base).href;
    let mod;
    try {
      mod = await import(moduleUrl);
    } catch (err) {
      throw new Error(`Could not load the peer's actions module at ${moduleUrl}: ${err.message || err}`);
    }
    const factory = mod.createActions || (mod.default && mod.default.createActions);
    if (typeof factory !== "function") {
      throw new Error(`The peer's actions module at ${moduleUrl} does not export a createActions() factory.`);
    }
    const registry = factory() || {};
    const allowed = Array.isArray(declared.agentTools) ? declared.agentTools : Object.keys(registry);
    for (const name of allowed) {
      if (registry[name]) actions[name] = registry[name];
    }
  }
  return { network, manifestEntry: entry, manifest, actions };
}

function loadByok() {
  try {
    return JSON.parse(localStorage.getItem(BYOK_KEY) || "null");
  } catch {
    return null;
  }
}

export async function mountAgentDesk({ root, siteBase, actions, title, subtitle }) {
  root.innerHTML = "";
  const wrap = el("div", "desk");
  root.appendChild(wrap);

  const header = el("div", "desk-header");
  header.appendChild(el("h2", null, title));
  if (subtitle) header.appendChild(el("p", "desk-subtitle", subtitle));
  const modeBadge = el("span", "mode-badge", "…");
  header.appendChild(modeBadge);
  wrap.appendChild(header);

  const traceBox = el("details", "trace-box");
  const traceSummary = el("summary", null, "Execution trace (what the runtime did)");
  traceBox.appendChild(traceSummary);
  const traceList = el("ul", "trace-list");
  traceBox.appendChild(traceList);
  wrap.appendChild(traceBox);

  const log = el("div", "chat-log");
  wrap.appendChild(log);

  const chips = el("div", "chips");
  wrap.appendChild(chips);

  const form = el("form", "chat-form");
  const input = el("input", "chat-input");
  input.type = "text";
  input.placeholder = "Ask the desk…";
  input.autocomplete = "off";
  const send = el("button", "chat-send", "Send");
  send.type = "submit";
  form.appendChild(input);
  form.appendChild(send);
  wrap.appendChild(form);

  /* -------- settings (BYOK) -------- */
  const settings = el("details", "settings-box");
  settings.appendChild(el("summary", null, "⚙ AI model settings (bring your own key — optional)"));
  const sBody = el("div", "settings-body");
  settings.appendChild(sBody);
  const presetSel = el("select", "set-provider");
  for (const p of PROVIDER_PRESETS) {
    const opt = el("option", null, p.label);
    opt.value = p.id;
    presetSel.appendChild(opt);
  }
  const urlInput = el("input", "set-url");
  urlInput.placeholder = "Router base URL (OpenAI-compatible)";
  const modelInput = el("input", "set-model");
  modelInput.placeholder = "Model name";
  const keyInput = el("input", "set-key");
  keyInput.type = "password";
  keyInput.placeholder = "API key (stays in this browser, sent only to your router)";
  const saveBtn = el("button", "set-save", "Save and use my router");
  saveBtn.type = "button";
  const demoBtn = el("button", "set-demo", "Use demo mode (no key)");
  demoBtn.type = "button";
  const note = el("p", "settings-note",
    "With no key saved, the desk runs in demo mode: a built-in planner routes your request to the same agents and site tools, with every answer grounded in this site's own data. Your key is stored only in this browser (localStorage), is attached only to requests to your router, and is never sent to other agent sites.");
  sBody.append(presetSel, urlInput, modelInput, keyInput, saveBtn, demoBtn, note);
  wrap.appendChild(settings);

  presetSel.addEventListener("change", () => {
    const p = PROVIDER_PRESETS.find((x) => x.id === presetSel.value);
    if (p) { urlInput.value = p.baseUrl; modelInput.value = p.model; }
  });

  /* -------- modal (consent / confirm) -------- */
  const modal = el("div", "modal hidden");
  const card = el("div", "modal-card");
  modal.appendChild(card);
  wrap.appendChild(modal);
  function askCard({ heading, body, buttons }) {
    return new Promise((resolve) => {
      card.innerHTML = "";
      card.appendChild(el("h3", null, heading));
      const p = el("p", null, body);
      card.appendChild(p);
      const row = el("div", "modal-buttons");
      for (const b of buttons) {
        const btn = el("button", b.primary ? "btn-primary" : "btn", b.label);
        btn.type = "button";
        btn.addEventListener("click", () => { modal.classList.add("hidden"); resolve(b.value); });
        row.appendChild(btn);
      }
      card.appendChild(row);
      modal.classList.remove("hidden");
    });
  }

  /* -------- load the site -------- */
  let manifest, network, manifestEntry, links = {};
  try {
    manifest = await fetchJson(new URL("agent-manifest.json", siteBase).href);
    manifestEntry = (manifest.networks || [])[0];
    if (!manifestEntry) throw new Error("This site's manifest publishes no agent networks.");
    network = await fetchJson(new URL(manifestEntry.hocon, siteBase).href);
    try {
      const linksDoc = await fetchJson(new URL("links.json", siteBase).href);
      links = (linksDoc.networks || {})[manifestEntry.name] || {};
    } catch { links = {}; }
  } catch (err) {
    addMessage("error", `This desk could not load its agent network: ${err.message}`);
    return;
  }

  const sessionApprovals = new Set();
  const peerPolicy = manifest.peer_policy || { mode: "open" };
  const allowedPeers = manifest.allowed_peers || [];

  function peerPolicyAllows(origin) {
    if ((peerPolicy.deny_origins || []).includes(origin)) return false;
    if (peerPolicy.mode === "closed") return allowedPeers.includes(origin);
    return true;
  }

  function currentBrain() {
    const profile = loadByok();
    if (profile && profile.baseUrl) {
      modeBadge.textContent = `Your router: ${profile.model || "default"} @ ${profile.baseUrl}`;
      return createLlmBrain({
        fetchFn: (u, o) => fetch(u, o),
        baseUrl: profile.baseUrl,
        model: profile.model,
        apiKey: profile.apiKey,
      });
    }
    modeBadge.textContent = "Demo mode — no model key configured (open ⚙ settings to use your own router)";
    return createDemoBrain();
  }

  saveBtn.addEventListener("click", () => {
    const profile = { baseUrl: urlInput.value.trim(), model: modelInput.value.trim(), apiKey: keyInput.value.trim() };
    if (!profile.baseUrl) { addMessage("error", "Enter a router base URL first."); return; }
    localStorage.setItem(BYOK_KEY, JSON.stringify(profile));
    addMessage("system", `Saved. The desk will now use your router (${profile.baseUrl}). Your key stays in this browser and is sent only to that router.`);
    currentBrain();
  });
  demoBtn.addEventListener("click", () => {
    localStorage.removeItem(BYOK_KEY);
    urlInput.value = ""; modelInput.value = ""; keyInput.value = "";
    addMessage("system", "Setup deleted. The desk is back in demo mode.");
    currentBrain();
  });
  const existing = loadByok();
  if (existing) { urlInput.value = existing.baseUrl || ""; modelInput.value = existing.model || ""; keyInput.value = existing.apiKey || ""; }

  function addMessage(kind, text) {
    const div = el("div", `msg msg-${kind}`);
    if (kind === "agent") renderMarkdown(div, text);
    else div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  }

  function trace(event) {
    const li = el("li", `trace-${event.type}`);
    li.textContent = event.message || `${event.type}: ${event.action || event.agent || event.origin || ""}`;
    traceList.appendChild(li);
  }

  const runtime = new AgentRuntime({
    get brain() { return currentBrain(); },
    actions,
    links,
    loadPeer: loadPeerNetwork,
    peerPolicyAllows,
    onTrace: trace,
    routerLabel: "the visitor's configured router or demo planner",
    consent: async ({ origin, networkName, purpose }) => {
      if (sessionApprovals.has(origin)) return true;
      const choice = await askCard({
        heading: `Contact another agent site?`,
        body: `${purpose}\n\nDestination: ${origin} (network: ${networkName}). The other site's agents run here, in your browser, with your settings.`,
        buttons: [
          { label: "Allow once", value: "once", primary: true },
          { label: "Allow for this session", value: "session" },
          { label: "Deny", value: "deny" },
        ],
      });
      if (choice === "session") sessionApprovals.add(origin);
      return choice !== "deny";
    },
    confirm: async ({ action, description, args }) => {
      const choice = await askCard({
        heading: "Confirm this action",
        body: `The assistant wants to run '${action}' (${description}) with: ${JSON.stringify(args)}. This changes data on this site. Nothing happens unless you confirm.`,
        buttons: [
          { label: "Confirm", value: true, primary: true },
          { label: "Cancel", value: false },
        ],
      });
      return choice === true;
    },
  });
  // AgentRuntime reads adapters.brain once; wrap so brain choice stays live.
  const baseBrainDesc = Object.getOwnPropertyDescriptor(runtime, "brain");

  async function runTurn(text) {
    addMessage("user", text);
    input.value = "";
    send.disabled = true;
    const pending = addMessage("agent", "Working…");
    try {
      runtime.brain = currentBrain();
      const { text: answer } = await runtime.run(network, manifestEntry.front_man, text, {
        slyData: { party_size: undefined },
      });
      pending.innerHTML = "";
      renderMarkdown(pending, answer);
    } catch (err) {
      pending.textContent = `⚠ ${err.message}`;
      pending.classList.add("msg-error");
      trace({ type: "error", message: err.message });
    } finally {
      send.disabled = false;
      input.focus();
    }
  }

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (text) runTurn(text);
  });

  const samples = (network.metadata && network.metadata.sample_queries) || manifestEntry.sample_queries || [];
  for (const q of samples) {
    const chip = el("button", "chip", q);
    chip.type = "button";
    chip.addEventListener("click", () => runTurn(q));
    chips.appendChild(chip);
  }

  addMessage("system", `${manifest.brand || manifestEntry.name} — ${(network.metadata && network.metadata.description) || manifestEntry.description || ""} Try a sample question, or type your own.`);
  void baseBrainDesc;
}
