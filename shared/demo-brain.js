/**
 * demo-brain.js — a deterministic, no-key "brain" for the agent runtime.
 *
 * When a visitor has not configured an LLM router (BYOK), the sites run in
 * demo mode: this planner routes each request to the same agents, site
 * actions and peer networks that an LLM would, using transparent rules, and
 * composes grounded answers from real tool results. It implements the same
 * brain interface as createLlmBrain, so every runtime guarantee (validation,
 * consent, confirmation, budgets, sly_data filtering) applies identically.
 *
 * It never invents facts: every factual sentence in its answers comes from a
 * tool result produced during the same run.
 */

"use strict";

const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "today", "tomorrow"];

function lastUserText(history) {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "user") return history[i].content || "";
  }
  return "";
}

function toolResults(history) {
  const out = [];
  for (const h of history) {
    if (h.role === "tool") {
      let parsed = null;
      try { parsed = JSON.parse(h.content); } catch { /* keep raw */ }
      out.push({ name: h.name, raw: h.content, parsed });
    }
  }
  return out;
}

function calledTools(history) {
  return history.filter((h) => h.role === "assistant" && h.toolCall).map((h) => h.toolCall.name);
}

function extractGuests(text) {
  const m = text.match(/for\s+(\d+|one|two|three|four|five|six|seven|eight)\b/i) ||
    text.match(/(\d+)\s*(guests?|people|persons?|adults?)/i);
  if (!m) return undefined;
  const v = m[1].toLowerCase();
  return NUMBER_WORDS[v] || parseInt(v, 10) || undefined;
}

function extractDay(text) {
  const lower = text.toLowerCase();
  return DAYS.find((d) => lower.includes(d));
}

function extractDates(text) {
  const m = text.match(/(\d{1,2})\s*(?:to|-|–|until)\s*(\d{1,2})\s*([A-Za-z]+)?/);
  if (m) return { check_in: m[1], check_out: m[2], month: m[3] || "" };
  return {};
}

/* ------------------------- final-answer composers ------------------------- */

function money(v) { return typeof v === "number" ? `$${v}` : v; }

function composeStays(result) {
  const stays = (result && result.stays) || [];
  if (!stays.length) return "No stays matched that search. Try fewer filters — for example, drop the area or the step-free requirement.";
  const lines = stays.map((s) =>
    `- **${s.name}** (${s.area}) — ${money(s.price_per_night)}/night, sleeps ${s.max_guests}, ` +
    `${s.step_free ? "step-free access" : "stairs to entrance"}, rated ${s.rating}/5.`
  );
  return `Here is what the site's own listings say:\n${lines.join("\n")}\nSay "hold the <name>" and the desk will ask you to confirm a no-obligation hold.`;
}

function composeMenu(result) {
  const items = (result && result.items) || [];
  if (!items.length) return "The kitchen has nothing matching that on today's menu.";
  const lines = items.map((i) => `- **${i.name}** — ${i.description} (${money(i.price)})${i.tags && i.tags.length ? ` [${i.tags.join(", ")}]` : ""}`);
  return `From today's menu at ${result.restaurant || "the restaurant"}:\n${lines.join("\n")}`;
}

function composeActivities(result) {
  const acts = (result && result.activities) || [];
  if (!acts.length) return "No activities matched. The desk can also list everything on offer.";
  const lines = acts.map((a) => `- **${a.name}** — ${a.description} (${a.duration}, ${money(a.price_per_person)} per person)`);
  return `Things to do, from the desk's own list:\n${lines.join("\n")}`;
}

function composeSailings(result) {
  const sailings = (result && result.sailings) || [];
  if (!sailings.length) return "No sailings matched that search.";
  const lines = sailings.map((s) => `- **${s.id}** ${s.route}: departs ${s.departure}, arrives ${s.arrival} — status: ${s.status}.`);
  return `Sailings from Harbor Ferry Co.'s published timetable:\n${lines.join("\n")}`;
}

function composeFares(result) {
  const fares = (result && result.fares) || [];
  const lines = fares.map((f) => `- ${f.category}: ${money(f.price)}${f.note ? ` (${f.note})` : ""}`);
  return `Fares published by Harbor Ferry Co.:\n${lines.join("\n")}`;
}

function composeHold(result) {
  if (!result || result.ok === false) return `The hold could not be placed: ${(result && result.reason) || "unknown reason"}.`;
  return `Done — a no-obligation hold is recorded with the site.\n- Stay: **${result.stay_name}**\n- Hold code: **${result.hold_code}**\n- ${result.note || "Show this code at the desk when you arrive. No payment was taken."}`;
}

function composeDeskInfo(result) {
  if (!result) return "This desk can help with stays, food, activities and ferries.";
  const parts = [`**${result.name}** — ${result.summary}`, "", "This desk can help with:"];
  for (const c of result.capabilities || []) parts.push(`- ${c}`);
  if (result.partners && result.partners.length) {
    parts.push("", "Partner agent sites it can ask (only with your agreement):");
    for (const p of result.partners) parts.push(`- ${p.name} — ${p.description}`);
  }
  return parts.join("\n");
}

function genericCompose(name, parsed) {
  if (!parsed) return "The tool ran but returned no readable result.";
  if (parsed.status === "cancelled") return parsed.reason || "That step was cancelled, so nothing happened.";
  if (parsed.status === "error") return `That step could not be completed: ${parsed.reason || "unknown error"}`;
  const r = parsed.result !== undefined ? parsed.result : parsed;
  if (r && typeof r === "object") {
    if (typeof r.answer === "string") return r.answer;
    return "Result:\n" + Object.entries(r).map(([k, v]) => `- ${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join("\n");
  }
  return String(r);
}

const COMPOSERS = {
  search_stays: composeStays,
  get_restaurant_menu: composeMenu,
  list_activities: composeActivities,
  get_sailings: composeSailings,
  get_fares: composeFares,
  request_room_hold: composeHold,
  get_desk_info: composeDeskInfo,
  check_sailing_status: (r) => r ? `Sailing **${r.id}** (${r.route}) is currently: **${r.status}**. ${r.note || ""}`.trim() : "No status available.",
};

function composeFromResult(name, parsed) {
  if (!parsed) return "The tool ran but returned no readable result.";
  if (parsed.status === "cancelled") return parsed.reason || "That step was cancelled, so nothing happened.";
  if (parsed.status === "error") return `That step could not be completed: ${parsed.reason || "unknown error"}`;
  const composer = COMPOSERS[name];
  const payload = parsed.result !== undefined ? parsed.result : parsed;
  if (composer) return composer(payload);
  return genericCompose(name, parsed);
}

/* ------------------------------ planners ------------------------------ */

function planTravelDesk({ history, tools }) {
  const text = lastUserText(history);
  const lower = text.toLowerCase();
  const done = new Set(calledTools(history));
  const results = toolResults(history);
  const want = [];
  if (/ferry|boat|sailing|island/.test(lower)) want.push("harbor_ferry");
  if (/stay|room|hotel|guesthouse|sleep|night|accommodation|hold|reserve|book/.test(lower)) want.push("lodging_specialist");
  if (/eat|food|menu|lunch|dinner|breakfast|restaurant|vegetarian|vegan|hungry/.test(lower)) want.push("food_specialist");
  if (/do|activit|tour|visit|see|snorkel|market|walk|water|fun/.test(lower) && !want.length) want.push("activities_specialist");
  if (/activit|tour|snorkel|water/.test(lower) && !want.includes("activities_specialist")) want.push("activities_specialist");

  const available = new Set(tools.map((t) => t.name));
  const pending = want.filter((w) => available.has(w) && !done.has(w));
  if (pending.length) {
    return { toolCalls: [{ name: pending[0], arguments: { request: text } }] };
  }
  if (results.length) {
    const sections = [];
    for (const r of results) {
      if (r.parsed && typeof r.parsed.answer === "string") sections.push(r.parsed.answer);
      else sections.push(composeFromResult(r.name, r.parsed));
    }
    return { final: sections.join("\n\n") };
  }
  if (available.has("get_desk_info")) return { toolCalls: [{ name: "get_desk_info", arguments: {} }] };
  return { final: "I can help with stays, food, activities and ferries — tell me what you need." };
}

function planLodging({ history }) {
  const text = lastUserText(history);
  const lower = text.toLowerCase();
  const results = toolResults(history);
  const holdResult = results.find((r) => r.name === "request_room_hold");
  if (holdResult) return { final: composeFromResult("request_room_hold", holdResult.parsed) };
  const searchResult = results.find((r) => r.name === "search_stays");
  if (/hold|reserve|book/.test(lower) && searchResult && searchResult.parsed && searchResult.parsed.result) {
    const stays = searchResult.parsed.result.stays || [];
    const named = stays.find((s) => lower.includes(s.name.toLowerCase().split(" ")[0]));
    const stay = named || stays[0];
    if (stay) {
      const dates = extractDates(text);
      return {
        toolCalls: [{
          name: "request_room_hold",
          arguments: {
            stay_id: stay.id,
            guests: extractGuests(text) || stay.max_guests,
            note: dates.check_in ? `Requested dates: ${dates.check_in} to ${dates.check_out} ${dates.month}`.trim() : "Dates to be confirmed at the desk.",
          },
        }],
      };
    }
  }
  if (!searchResult) {
    const args = {};
    const guests = extractGuests(text);
    if (guests) args.guests = guests;
    if (/step-free|step free|wheelchair|accessible|no stairs/.test(lower)) args.step_free = true;
    if (/harbour|harbor/.test(lower)) args.area = "Harbour";
    else if (/beach/.test(lower)) args.area = "Beach";
    else if (/old town/.test(lower)) args.area = "Old Town";
    return { toolCalls: [{ name: "search_stays", arguments: args }] };
  }
  const holdResult2 = results.find((r) => r.name === "request_room_hold");
  if (holdResult2) return { final: composeFromResult("request_room_hold", holdResult2.parsed) };
  return { final: composeFromResult("search_stays", searchResult.parsed) };
}

function planFood({ history }) {
  const text = lastUserText(history);
  const lower = text.toLowerCase();
  const results = toolResults(history);
  const menu = results.find((r) => r.name === "get_restaurant_menu");
  if (!menu) {
    const args = {};
    if (/vegetarian/.test(lower)) args.dietary = "vegetarian";
    else if (/vegan/.test(lower)) args.dietary = "vegan";
    else if (/gluten/.test(lower)) args.dietary = "gluten-free";
    else if (/seafood|fish/.test(lower)) args.dietary = "seafood";
    return { toolCalls: [{ name: "get_restaurant_menu", arguments: args }] };
  }
  return { final: composeFromResult("get_restaurant_menu", menu.parsed) };
}

function planActivities({ history }) {
  const text = lastUserText(history);
  const results = toolResults(history);
  const list = results.find((r) => r.name === "list_activities");
  if (!list) {
    const args = {};
    if (/water|snorkel|boat|sea/.test(text.toLowerCase())) args.interest = "water";
    else if (/walk|tour|history/.test(text.toLowerCase())) args.interest = "walking";
    else if (/family|kids|children/.test(text.toLowerCase())) args.interest = "family";
    return { toolCalls: [{ name: "list_activities", arguments: args }] };
  }
  return { final: composeFromResult("list_activities", list.parsed) };
}

function planFerryDesk({ history }) {
  const text = lastUserText(history);
  const lower = text.toLowerCase();
  const results = toolResults(history);
  const byName = (n) => results.find((r) => r.name === n);
  const idMatch = text.match(/\bF\d+\b/i);
  const wantFares = /fare|price|cost|ticket/.test(lower);
  const wantStatus = !!idMatch && /status|delay|running|on time|cancelled/.test(lower);

  if (wantFares && !byName("get_fares")) {
    return { toolCalls: [{ name: "get_fares", arguments: {} }] };
  }
  if (wantStatus && !byName("check_sailing_status")) {
    return { toolCalls: [{ name: "check_sailing_status", arguments: { sailing_id: idMatch[0].toUpperCase() } }] };
  }
  if (!wantFares && !wantStatus && !byName("get_sailings")) {
    const args = {};
    const day = extractDay(text);
    if (day) args.day = day;
    if (/island/.test(lower)) args.route = "Souk Port → Gull Island";
    else if (/mainland|return|back/.test(lower)) args.route = "Gull Island → Souk Port";
    return { toolCalls: [{ name: "get_sailings", arguments: args }] };
  }
  const pick = byName("check_sailing_status") || byName("get_fares") || byName("get_sailings") || results[results.length - 1];
  return { final: composeFromResult(pick.name, pick.parsed) };
}

function planGeneric({ history, tools }) {
  const results = toolResults(history);
  if (results.length) {
    const last = results[results.length - 1];
    return { final: composeFromResult(last.name, last.parsed) };
  }
  const action = tools.find((t) => t.kind === "action");
  if (action) return { toolCalls: [{ name: action.name, arguments: {} }] };
  const agent = tools.find((t) => t.kind === "agent");
  if (agent) return { toolCalls: [{ name: agent.name, arguments: { request: lastUserText(history) } }] };
  return { final: "I don't have a tool for that on this site." };
}

const PLANNERS = {
  travel_desk: planTravelDesk,
  lodging_specialist: planLodging,
  food_specialist: planFood,
  activities_specialist: planActivities,
  ferry_desk: planFerryDesk,
};

/** Create the deterministic demo brain. */
export function createDemoBrain() {
  return {
    label: "Demo mode (built-in planner — no model key configured)",
    async next(ctx) {
      const planner = PLANNERS[ctx.agent.name] || planGeneric;
      return planner(ctx);
    },
  };
}
