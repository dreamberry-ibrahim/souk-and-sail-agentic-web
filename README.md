# Souk & Sail × Harbor Ferry Co. — two linked open agentic websites

Two independent small businesses, each publishing its own **open agentic website**,
that cooperate in the visitor's browser — with the visitor's permission, and with
nobody's credentials crossing between them.

- **Souk & Sail Travel Desk** (`souk-and-sail/`) — a visitor desk for the harbour
  town of Souk Port. Its agent network finds stays, shows the restaurant menu,
  lists activities, and places room holds (only after the visitor confirms).
  For ferry questions it asks the *other* site.
- **Harbor Ferry Co.** (`harbor-ferry/`) — the ferry operator for
  Souk Port ⇄ Gull Island. It publishes its timetable, fares and sailing status
  as a loadable agent network, built to be asked by travellers and by other
  agent sites alike.

Both sites conform to the **Minimum Viable Specification for a Worldwide Agentic
Web (MVP Profile 0.3)**: a public `agent-manifest.json`, a resolved Neuro SAN-style
network definition published as JSON, a `links.json` peer map, a browser runtime,
and pluggable inference.

## Why this exists

The agentic web only works if a business can publish agents the way it publishes
pages — and if a visitor's assistant can walk across sites the way a browser walks
across links, without a central registry and without handing credentials to every
site it visits. This project is a complete, working miniature of that: a travel
desk that does a real job (plan a day trip: ferry out, lunch, something on the
water, a room for the night) by composing its own specialists with a *separate
company's* agents, under the visitor's control at every step.

## Run it locally (two origins, as deployed)

```sh
node server.mjs
# Travel desk:  http://127.0.0.1:8080/
# Ferry:        http://127.0.0.1:8090/
```

No build step, no dependencies, no keys needed: both desks open in **demo mode**,
where a built-in deterministic planner routes each request to the same agents,
site actions and peer network an LLM would — every factual answer grounded in the
site's own published data. To use a real model instead, open **⚙ AI model
settings** on either desk and bring your own router (any OpenAI-compatible
endpoint: Otari, OpenRouter, OpenAI, LiteLLM, local Ollama…). Your key is stored
only in your browser's localStorage, is attached only to requests to *your*
router, and is never sent to the other site. Delete it any time from the same panel.

Try:

- “Find me a step-free room near the harbour for two people” → then “Hold the Harbourlight Rooms”
- “What vegetarian dishes are on the menu?”
- “Can you ask Harbor Ferry Co. when the first sailing to Gull Island is on Saturday?” ← watch the consent card
- “Plan my Saturday: first ferry to the island, then something fun on the water”

Open the **Execution trace** on the desk to see the router in use, every origin
contacted, every agent and action call, and every consent decision.

## How it maps to the specification

| Spec requirement | Where it lives |
|---|---|
| `agent-manifest.json` (networks, `front_man`, `hocon`, router metadata, peer policy) | `souk-and-sail/agent-manifest.json`, `harbor-ferry/agent-manifest.json` |
| Resolved, data-only network definition (Neuro SAN data model, JSON serialization) | `*.network.json` in each site |
| `links.json` peer-link map | `souk-and-sail/links.json` |
| Browser runtime: parse + validate, fail closed | `shared/runtime-core.js` (`validateNetwork`) |
| Agent loop with delegation, tool calls, bounded history | `shared/runtime-core.js` (`AgentRuntime`) |
| Grounded capabilities = registered site actions (name, purpose, JSON Schema, effect) | `*/site-actions.js`, registered in each manifest's `actions` block |
| Confirmation for writes, owned by the runtime — not the model | `request_room_hold` + confirmation card in `shared/runtime-ui.js` |
| Peer loading: manifest fetch, **exact-name match**, local instantiation, caller's router | `loadPeerNetwork` in `shared/runtime-ui.js` |
| Consent before third-party contact; per-origin session memory is opt-in | consent card in `shared/runtime-ui.js` |
| Peer policy: closed allow-list, deny list checked before consent | each manifest's `peer_policy` / `allowed_peers` |
| Private context (`sly_data`) deny-by-default; per-destination allow rules | `sly_data_policy` in the desk network; `filterSlyData` in the runtime |
| Pluggable inference: publisher demo mode or BYOK; key never leaves the caller's browser except to the chosen router | `shared/runtime-ui.js` settings panel; `createLlmBrain` |
| Execution bounds: step/depth/remote-call budgets, repeated-call loop protection | `ExecutionBudget` in `shared/runtime-core.js` |
| Observable execution without secrets | trace panel in `shared/runtime-ui.js` |
| CORS on public artifacts; HTTPS in production | `server.mjs` locally; any static host with CORS in production |

The spec's interoperability checks (§6) are all exercised: multi-agent network +
manifest on ordinary hosting; run with default (demo) inference and with a
user-selected router; internal-agent calls plus grounded site actions; a named
network loaded from a **second origin** after approval; the peer never receives
the user's key and cannot change the caller's router; private context absent at
the peer; invalid networks, loops, over-budget runs and denied origins stopped
with visible errors.

## Tests

```sh
node tests/validate-networks.mjs   # 23 conformance checks on the published artifacts
node --test tests/runtime.test.mjs # 14 end-to-end runtime tests
```

The runtime tests drive the real published networks and site actions through the
demo planner and a fake LLM router: grounded lodging/menu answers, the full
consent → peer-load → answer flow, consent-denied and policy-denied paths, the
confirm/cancel behaviour of the write action, `sly_data` filtering, validation
failures, loop protection, and a check that the LLM brain sends the API key only
to the configured router endpoint.

## Deploy

Each site folder is a self-contained static bundle (plus the shared runtime —
keep the `shared/` folder next to the site folders, as in this repo). Deploy the
two sites to **two different origins** (e.g. two Netlify or Cloudflare Pages
projects) so the cross-origin composition is real, then update the three
deployment values in the desk site:

1. `souk-and-sail/souk_sail_travel_desk.network.json` — the peer URL
   `http://127.0.0.1:8090/harbor_ferry` → `https://<ferry-host>/harbor_ferry`,
   including its key in `link_labels`.
2. `souk-and-sail/agent-manifest.json` — `allowed_peers` and `linking.imports`
   to the ferry origin/URL.
3. `souk-and-sail/links.json` — the `harbor_ferry` binding to the same URL.

No server code is required; the host only needs to serve the JSON artifacts with
`Access-Control-Allow-Origin: *` (GitHub Pages, Netlify and Cloudflare Pages all
do this for static files by default or via a one-line headers rule).

## Layout

```
index.html                  Landing page explaining the federation
server.mjs                  Local two-origin dev server (CORS enabled)
shared/
  runtime-core.js           Validation, agent loop, budgets, sly_data, LLM brain
  demo-brain.js             Deterministic no-key planner (same brain interface)
  runtime-ui.js             Chat desk UI, trace, consent/confirm cards, BYOK panel
souk-and-sail/              Travel desk site (manifest, network, links, actions, data)
harbor-ferry/               Ferry operator site (manifest, network, links, actions, data)
tests/                      Conformance checks + runtime tests
```

## License

MIT — see `LICENSE`. Built for the Open Agentic Web Challenge (Cognizant × MIT
NANDA × Mozilla × AWS) on Devpost.
