/**
 * validate-networks.mjs — conformance checks for the published artifacts of
 * both sites: manifests, network definitions, links.json, peer bindings and
 * peer policy. Run: node tests/validate-networks.mjs
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { validateNetwork, peerNameFromUrl } from "../shared/runtime-core.js";
import { createActions as createDeskActions } from "../souk-and-sail/site-actions.js";
import { createActions as createFerryActions } from "../harbor-ferry/site-actions.js";

const BASE = fileURLToPath(new URL("..", import.meta.url));
let failures = 0;
function check(label, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
}

async function loadJson(path) {
  return JSON.parse(await readFile(BASE + path, "utf8"));
}

for (const site of [
  { dir: "souk-and-sail", actions: createDeskActions() },
  { dir: "harbor-ferry", actions: createFerryActions() },
]) {
  const manifest = await loadJson(`${site.dir}/agent-manifest.json`);
  check(`${site.dir}: manifest has brand`, typeof manifest.brand === "string" && manifest.brand.length > 0);
  check(`${site.dir}: manifest publishes >= 1 network`, Array.isArray(manifest.networks) && manifest.networks.length >= 1);
  check(`${site.dir}: manifest has llm_router metadata`, !!manifest.llm_router);
  check(`${site.dir}: manifest has peer_policy`, !!manifest.peer_policy);
  const entry = manifest.networks[0];
  check(`${site.dir}: network entry has name/front_man/hocon`, !!(entry.name && entry.front_man && entry.hocon));
  const network = await loadJson(`${site.dir}/${entry.hocon.replace("./", "")}`);
  const linksDoc = await loadJson(`${site.dir}/links.json`);
  const links = (linksDoc.networks || {})[entry.name] || {};
  check(`${site.dir}: links.json has version 1 shape`, linksDoc.version === 1 && typeof linksDoc.networks === "object");
  const result = validateNetwork(network, {
    frontMan: entry.front_man,
    actionNames: Object.keys(site.actions),
    linkNames: Object.keys(links),
  });
  check(`${site.dir}: network validates against the data model`, result.ok, result.errors.join(" "));
  check(`${site.dir}: front agent exists`, network.tools.some((t) => t.name === entry.front_man));
  check(`${site.dir}: network is data-only (no code fields)`,
    !JSON.stringify(network).includes("function(") && !("code" in network));
}

// Cross-site binding checks
const deskManifest = await loadJson("souk-and-sail/agent-manifest.json");
const deskNetwork = await loadJson("souk-and-sail/souk_sail_travel_desk.network.json");
const ferryManifest = await loadJson("harbor-ferry/agent-manifest.json");
const peerUrls = [];
for (const agent of deskNetwork.tools) {
  for (const ref of agent.tools || []) {
    if (typeof ref === "string" && /^https?:\/\//.test(ref)) peerUrls.push(ref);
  }
}
check("desk: references exactly one peer network URL", peerUrls.length === 1, peerUrls.join(","));
const peerUrl = peerUrls[0];
check("desk: peer URL's final component is the ferry network name",
  peerNameFromUrl(peerUrl) === ferryManifest.networks[0].name);
check("desk: allowed_peers covers the peer origin",
  (deskManifest.allowed_peers || []).includes(new URL(peerUrl).origin));
check("desk: peer policy is closed (allow-list only)", deskManifest.peer_policy.mode === "closed");
check("desk: sly_data policy allows nothing to peers by default",
  Object.keys(deskNetwork.sly_data_policy.peers || {}).length === 0);

console.log(failures === 0 ? "\nAll conformance checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
