/**
 * runtime.test.mjs — end-to-end tests of the agent runtime using the real
 * published networks, the real site actions, and the deterministic demo
 * brain, plus targeted tests of consent, confirmation, peer policy,
 * sly_data filtering, validation, loop protection, and the LLM brain.
 *
 * Run: node --test tests/
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  AgentRuntime,
  createLlmBrain,
  validateNetwork,
  RuntimeError,
} from "../shared/runtime-core.js";
import { createDemoBrain } from "../shared/demo-brain.js";
import { createActions as createDeskActions } from "../souk-and-sail/site-actions.js";
import { createActions as createFerryActions } from "../harbor-ferry/site-actions.js";

const BASE = fileURLToPath(new URL("..", import.meta.url));
const deskNetwork = JSON.parse(await readFile(BASE + "souk-and-sail/souk_sail_travel_desk.network.json", "utf8"));
const ferryNetwork = JSON.parse(await readFile(BASE + "harbor-ferry/harbor_ferry.network.json", "utf8"));
const ferryEntry = { name: "harbor_ferry", front_man: "ferry_desk", hocon: "./harbor_ferry.network.json" };

function makeRuntime(overrides = {}) {
  const events = [];
  const state = { peerLoads: 0, slySeen: {} };
  const demoBrain = createDemoBrain();
  const recordingBrain = {
    label: "recording demo brain",
    async next(ctx) {
      state.slySeen[ctx.agent.name] = ctx.slyData;
      return demoBrain.next(ctx);
    },
  };
  const runtime = new AgentRuntime({
    brain: overrides.brain || recordingBrain,
    actions: { ...createDeskActions(), ...createFerryActions() },
    links: { harbor_ferry: "http://127.0.0.1:8090/harbor_ferry" },
    loadPeer: async () => {
      state.peerLoads++;
      return { network: ferryNetwork, manifestEntry: ferryEntry };
    },
    consent: overrides.consent || (async () => true),
    confirm: overrides.confirm || (async () => true),
    peerPolicyAllows: overrides.peerPolicyAllows || (() => true),
    onTrace: (e) => events.push(e),
    routerLabel: "test",
  });
  return { runtime, events, state };
}

test("lodging: step-free harbour search returns grounded stays", async () => {
  const { runtime } = makeRuntime();
  const { text } = await runtime.run(deskNetwork, "travel_desk",
    "Find me a step-free room near the harbour for two people");
  assert.match(text, /Harbourlight Rooms/);
  assert.match(text, /\$85\/night/);
  assert.match(text, /Tidewhistle Guesthouse/);
  assert.doesNotMatch(text, /Palmshade/); // not step-free, not harbour
});

test("food: vegetarian menu returns only vegetarian dishes", async () => {
  const { runtime } = makeRuntime();
  const { text } = await runtime.run(deskNetwork, "travel_desk", "What vegetarian dishes are on the menu?");
  assert.match(text, /Fig & walnut salad/);
  assert.match(text, /Lentil soup/);
  assert.doesNotMatch(text, /Grilled harbour fish/);
});

test("peer: with consent, the desk loads the ferry network and answers from its data", async () => {
  const { runtime, events, state } = makeRuntime();
  const { text } = await runtime.run(deskNetwork, "travel_desk",
    "Can you ask Harbor Ferry Co. when the first sailing to Gull Island is on Saturday?");
  assert.equal(state.peerLoads, 1);
  assert.match(text, /07:30/);
  assert.match(text, /F1/);
  assert.ok(events.some((e) => e.type === "consent"), "a consent event was traced");
  assert.ok(events.some((e) => e.type === "peer"), "a peer-load event was traced");
});

test("peer: consent denied means the peer is never contacted", async () => {
  const { runtime, state } = makeRuntime({ consent: async () => false });
  const { text } = await runtime.run(deskNetwork, "travel_desk",
    "Ask the ferry company about sailings to the island");
  assert.equal(state.peerLoads, 0);
  assert.match(text, /declined/i);
});

test("peer: an origin denied by policy is refused before consent", async () => {
  let consentAsked = false;
  const { runtime, state } = makeRuntime({
    peerPolicyAllows: () => false,
    consent: async () => { consentAsked = true; return true; },
  });
  const { text } = await runtime.run(deskNetwork, "travel_desk",
    "Ask the ferry company about sailings to the island");
  assert.equal(state.peerLoads, 0);
  assert.equal(consentAsked, false);
  assert.match(text, /denied by this site's peer policy/i);
});

test("combined request: ferry + water activity in one answer", async () => {
  const { runtime } = makeRuntime();
  const { text } = await runtime.run(deskNetwork, "travel_desk",
    "Plan my Saturday: first ferry to the island, then something fun on the water");
  assert.match(text, /07:30/);
  assert.match(text, /snorkel|boat tour|dhow/i);
});

test("write action: runs only after confirmation and returns a hold code", async () => {
  const { runtime } = makeRuntime({ confirm: async () => true });
  const { text } = await runtime.run(deskNetwork, "travel_desk",
    "Please hold the Harbourlight Rooms for two people");
  assert.match(text, /HOLD-\d+/);
  assert.match(text, /Harbourlight Rooms/);
});

test("write action: visitor declining means nothing is recorded", async () => {
  const { runtime, events } = makeRuntime({ confirm: async () => false });
  const { text } = await runtime.run(deskNetwork, "travel_desk",
    "Please hold the Harbourlight Rooms for two people");
  assert.doesNotMatch(text, /HOLD-\d+/);
  assert.match(text, /declined/i);
  assert.ok(events.some((e) => e.type === "confirm"));
});

test("sly_data: allowed fields reach internal agents; nothing reaches the peer", async () => {
  const { runtime, state } = makeRuntime();
  await runtime.run(deskNetwork, "travel_desk",
    "Ask the ferry company about sailings to the island, and find a room for two",
    { slyData: { party_size: 2, visitor_email: "visitor@example.com" } });
  // internal specialist received the allowed field but not the private one
  assert.equal(state.slySeen.lodging_specialist.party_size, 2);
  assert.equal(state.slySeen.lodging_specialist.visitor_email, undefined);
  // the peer's front agent received no private context at all
  assert.deepEqual(state.slySeen.ferry_desk, {});
});

test("validation: a network with a duplicate agent is rejected before any model call", async () => {
  const bad = JSON.parse(JSON.stringify(deskNetwork));
  bad.tools.push(bad.tools[0]);
  const { runtime } = makeRuntime();
  await assert.rejects(
    () => runtime.run(bad, "travel_desk", "hello"),
    (err) => err instanceof RuntimeError && err.code === "invalid-network"
  );
  const v = validateNetwork(bad, { frontMan: "travel_desk", actionNames: Object.keys(createDeskActions()) });
  assert.equal(v.ok, false);
});

test("validation: unknown tool references are caught", () => {
  const bad = JSON.parse(JSON.stringify(ferryNetwork));
  bad.tools[0].tools.push("nonexistent_tool");
  const v = validateNetwork(bad, { frontMan: "ferry_desk", actionNames: Object.keys(createFerryActions()) });
  assert.equal(v.ok, false);
  assert.match(v.errors.join(" "), /nonexistent_tool/);
});

test("loop protection: a brain that repeats the same call is stopped", async () => {
  const loopingBrain = {
    label: "looping",
    async next() {
      return { toolCalls: [{ name: "get_fares", arguments: {} }] };
    },
  };
  const { runtime } = makeRuntime({ brain: loopingBrain });
  await assert.rejects(
    () => runtime.run(ferryNetwork, "ferry_desk", "fares?"),
    (err) => err instanceof RuntimeError && (err.code === "cycle" || err.code === "budget")
  );
});

test("ferry desk alone: fares and sailing status are grounded", async () => {
  const { runtime } = makeRuntime();
  const fares = await runtime.run(ferryNetwork, "ferry_desk", "How much is a ticket for an adult and a bicycle?");
  assert.match(fares.text, /Adult: \$12/);
  const status = await runtime.run(ferryNetwork, "ferry_desk", "Is sailing F3 on time?");
  assert.match(status.text, /delayed 15 minutes/);
});

test("LLM brain: sends the key only to the router and dispatches tool calls", async () => {
  const seen = [];
  const fakeFetch = async (url, opts) => {
    seen.push({ url, auth: opts.headers.Authorization });
    const body = JSON.parse(opts.body);
    const hasToolResult = body.messages.some((m) => String(m.content).includes("Result from tool"));
    return {
      ok: true,
      json: async () => hasToolResult
        ? { choices: [{ message: { content: "Adult fare is $12." } }] }
        : { choices: [{ message: { tool_calls: [{ function: { name: "get_fares", arguments: "{}" } }] } }] },
    };
  };
  const brain = createLlmBrain({ fetchFn: fakeFetch, baseUrl: "https://router.example/v1", model: "m1", apiKey: "sk-test" });
  const { runtime } = makeRuntime({ brain });
  const { text } = await runtime.run(ferryNetwork, "ferry_desk", "What are the fares?");
  assert.equal(text, "Adult fare is $12.");
  assert.ok(seen.length >= 2);
  assert.ok(seen.every((s) => s.url === "https://router.example/v1/chat/completions"));
  assert.ok(seen.every((s) => s.auth === "Bearer sk-test"));
});
