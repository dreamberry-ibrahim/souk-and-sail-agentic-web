/**
 * runtime-core.js — a browser/Node agent-network runtime core implementing the
 * Open Agentic Web MVP Profile (0.3): portable Neuro SAN-style agent networks,
 * executed locally, with validation, bounded execution, consent-gated peer
 * loading, deny-by-default private context (sly_data), and pluggable inference
 * ("brains": an OpenAI-compatible LLM brain, or a deterministic demo brain).
 *
 * This file has no DOM dependencies so it can be unit-tested in Node.
 * The browser glue lives in runtime-ui.js.
 */

"use strict";

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export class RuntimeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "RuntimeError";
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Network validation (spec 3.1: parse and validate, fail closed)      */
/* ------------------------------------------------------------------ */

const URL_RE = /^https?:\/\//i;

export function isPeerRef(ref) {
  return typeof ref === "string" && URL_RE.test(ref);
}

/** Final path component of a peer URL is the network name (spec 3.2). */
export function peerNameFromUrl(url) {
  const clean = String(url).split(/[?#]/)[0].replace(/\/+$/, "");
  return clean.substring(clean.lastIndexOf("/") + 1);
}

/** Site base of a peer URL: everything before the final path component. */
export function peerBaseFromUrl(url) {
  const clean = String(url).split(/[?#]/)[0].replace(/\/+$/, "");
  return clean.substring(0, clean.lastIndexOf("/") + 1);
}

/**
 * Validate a resolved network definition against the data model.
 * @param {object} network  parsed network JSON
 * @param {object} [opts]   { frontMan, actionNames: string[], linkNames: string[] }
 * @returns {{ok: boolean, errors: string[]}}
 */
export function validateNetwork(network, opts = {}) {
  const errors = [];
  if (!network || typeof network !== "object" || Array.isArray(network)) {
    return { ok: false, errors: ["Network definition is not a JSON object."] };
  }
  if (!Array.isArray(network.tools) || network.tools.length === 0) {
    errors.push("Network has no 'tools' array (the agent list) or it is empty.");
    return { ok: false, errors };
  }
  const names = new Set();
  for (const entry of network.tools) {
    if (!entry || typeof entry !== "object" || typeof entry.name !== "string" || !entry.name) {
      errors.push("Every agent entry must be an object with a non-empty string 'name'.");
      continue;
    }
    if (names.has(entry.name)) {
      errors.push(`Duplicate agent name '${entry.name}'.`);
    }
    names.add(entry.name);
    if (!entry.function || typeof entry.function.description !== "string" || !entry.function.description) {
      errors.push(`Agent '${entry.name}' is missing function.description.`);
    }
    if (entry.function && entry.function.parameters !== undefined) {
      const p = entry.function.parameters;
      if (!p || typeof p !== "object" || p.type !== "object") {
        errors.push(`Agent '${entry.name}' function.parameters must be a JSON Schema object schema.`);
      }
    }
    if (entry.tools !== undefined && !Array.isArray(entry.tools)) {
      errors.push(`Agent '${entry.name}' has a non-array 'tools' field.`);
    }
  }
  const frontMan = opts.frontMan || network.front_man;
  if (frontMan && !names.has(frontMan)) {
    errors.push(`Front agent '${frontMan}' is not defined in the network.`);
  }
  const actionNames = new Set(opts.actionNames || []);
  const linkNames = new Set(opts.linkNames || []);
  for (const entry of network.tools) {
    for (const ref of entry.tools || []) {
      if (typeof ref === "string") {
        if (isPeerRef(ref)) continue; // external network URL
        if (names.has(ref)) continue; // internal agent
        if (actionNames.has(ref)) continue; // registered site action
        if (linkNames.has(ref)) continue; // symbolic peer link bound by links.json
        errors.push(
          `Agent '${entry.name}' references unknown tool '${ref}' ` +
            `(not an internal agent, a registered site action, a peer link, or a URL).`
        );
      } else if (ref && typeof ref === "object") {
        if (typeof ref.url !== "string" || !URL_RE.test(ref.url)) {
          errors.push(`Agent '${entry.name}' has an MCP tool entry without a valid 'url'.`);
        }
      } else {
        errors.push(`Agent '${entry.name}' has an invalid tool reference: ${JSON.stringify(ref)}`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function getAgent(network, name) {
  return (network.tools || []).find((t) => t.name === name) || null;
}

/** Expand {placeholder} strings from commondefs.replacement_strings. */
export function resolveText(text, network) {
  if (typeof text !== "string") return text;
  const reps =
    (network.commondefs && network.commondefs.replacement_strings) || {};
  return text.replace(/\{([a-zA-Z0-9_]+)\}/g, (m, key) =>
    Object.prototype.hasOwnProperty.call(reps, key) ? reps[key] : m
  );
}

/**
 * Classify the callable tools of an agent.
 * @returns {Array<{kind:'agent'|'action'|'peer'|'mcp', name:string, ref:*}>}
 */
export function callableTools(network, agent, ctx = {}) {
  const out = [];
  const actionNames = new Set(ctx.actionNames || []);
  const links = ctx.links || {}; // symbolic name -> peer URL
  for (const ref of agent.tools || []) {
    if (typeof ref === "string") {
      if (isPeerRef(ref)) {
        out.push({ kind: "peer", name: peerNameFromUrl(ref), ref });
      } else if (getAgent(network, ref)) {
        out.push({ kind: "agent", name: ref, ref });
      } else if (links[ref]) {
        out.push({ kind: "peer", name: ref, ref: links[ref] });
      } else if (actionNames.has(ref)) {
        out.push({ kind: "action", name: ref, ref });
      }
    } else if (ref && typeof ref === "object" && ref.url) {
      out.push({ kind: "mcp", name: ref.url, ref });
    }
  }
  return out;
}

const DEFAULT_REQUEST_SCHEMA = {
  type: "object",
  properties: {
    request: {
      type: "string",
      description: "The request to this agent, in plain language, self-contained.",
    },
  },
  required: ["request"],
};

/** Build an OpenAI-style function schema for one callable tool. */
export function functionSchemaFor(network, tool, ctx = {}) {
  if (tool.kind === "agent") {
    const target = getAgent(network, tool.name);
    return {
      name: tool.name,
      description: resolveText(target.function.description, network),
      parameters: target.function.parameters || DEFAULT_REQUEST_SCHEMA,
    };
  }
  if (tool.kind === "peer") {
    const label =
      (network.link_labels && network.link_labels[tool.ref]) || tool.name;
    return {
      name: tool.name,
      description:
        `Ask the '${label}' agent network (published by another site, ` +
        `loaded and run locally after the user agrees). ${label} cannot see this conversation; ` +
        `make the request self-contained and never include personal data.`,
      parameters: DEFAULT_REQUEST_SCHEMA,
    };
  }
  if (tool.kind === "action") {
    const action = (ctx.actions || {})[tool.name];
    return {
      name: tool.name,
      description: action ? action.description : tool.name,
      parameters: (action && action.parameters) || DEFAULT_REQUEST_SCHEMA,
    };
  }
  // MCP: expose each allowed tool of the server as <server>__<tool> is complex;
  // the MVP runtime exposes the server itself with a generic call schema.
  return {
    name: tool.name.replace(/[^a-zA-Z0-9_]/g, "_"),
    description: `Call a tool on the MCP server at ${tool.ref.url}.`,
    parameters: {
      type: "object",
      properties: {
        tool: { type: "string" },
        arguments: { type: "object" },
      },
      required: ["tool"],
    },
  };
}

/* ------------------------------------------------------------------ */
/* Minimal JSON-Schema argument validation (subset)                    */
/* ------------------------------------------------------------------ */

export function validateArgs(schema, args) {
  const errors = [];
  if (!schema || schema.type !== "object") return errors;
  const value = args && typeof args === "object" ? args : {};
  for (const req of schema.required || []) {
    if (value[req] === undefined || value[req] === null || value[req] === "") {
      errors.push(`Missing required argument '${req}'.`);
    }
  }
  for (const [key, spec] of Object.entries(schema.properties || {})) {
    const v = value[key];
    if (v === undefined) continue;
    if (spec.type === "string" && typeof v !== "string") errors.push(`Argument '${key}' must be a string.`);
    if (spec.type === "integer" && !(typeof v === "number" && Number.isInteger(v))) errors.push(`Argument '${key}' must be an integer.`);
    if (spec.type === "number" && typeof v !== "number") errors.push(`Argument '${key}' must be a number.`);
    if (spec.type === "boolean" && typeof v !== "boolean") errors.push(`Argument '${key}' must be a boolean.`);
    if (spec.type === "array" && !Array.isArray(v)) errors.push(`Argument '${key}' must be an array.`);
    if (spec.enum && !spec.enum.includes(v)) errors.push(`Argument '${key}' must be one of: ${spec.enum.join(", ")}.`);
    if (typeof v === "number" && spec.minimum !== undefined && v < spec.minimum) errors.push(`Argument '${key}' must be >= ${spec.minimum}.`);
    if (typeof v === "number" && spec.maximum !== undefined && v > spec.maximum) errors.push(`Argument '${key}' must be <= ${spec.maximum}.`);
  }
  return errors;
}

/* ------------------------------------------------------------------ */
/* Private context (sly_data): deny by default (spec 5)                */
/* ------------------------------------------------------------------ */

/** Return a new object containing only the allow-listed fields. */
export function filterSlyData(slyData, allowedFields) {
  const out = {};
  if (!slyData || typeof slyData !== "object") return out;
  for (const field of allowedFields || []) {
    if (Object.prototype.hasOwnProperty.call(slyData, field)) out[field] = slyData[field];
  }
  return out;
}

/**
 * Fields allowed to pass from a caller network to a destination.
 * Internal agents: network.sly_data_policy.downstream.
 * Peer networks: network.sly_data_policy.peers[networkName] (default: none).
 */
export function allowedSlyFields(network, destination) {
  const policy = network.sly_data_policy || {};
  if (destination.kind === "peer") {
    return (policy.peers && policy.peers[destination.name]) || [];
  }
  return policy.downstream || [];
}

/* ------------------------------------------------------------------ */
/* Execution budget (spec 3.1: bound execution, stop cycles)           */
/* ------------------------------------------------------------------ */

export class ExecutionBudget {
  constructor(network, overrides = {}) {
    this.maxSteps = overrides.maxSteps ?? network.max_steps ?? 12;
    this.maxDepth = overrides.maxDepth ?? 4;
    this.maxRemoteCalls = overrides.maxRemoteCalls ?? 4;
    this.maxRepeat = overrides.maxRepeat ?? 2;
    this.steps = 0;
    this.remoteCalls = 0;
    this.callCounts = new Map();
  }
  step() {
    this.steps += 1;
    if (this.steps > this.maxSteps) {
      throw new RuntimeError("budget", `Execution stopped: exceeded the step budget of ${this.maxSteps}.`);
    }
  }
  enterDepth(depth) {
    if (depth > this.maxDepth) {
      throw new RuntimeError("budget", `Execution stopped: exceeded the composition depth limit of ${this.maxDepth}.`);
    }
  }
  remote() {
    this.remoteCalls += 1;
    if (this.remoteCalls > this.maxRemoteCalls) {
      throw new RuntimeError("budget", `Execution stopped: exceeded the remote-call budget of ${this.maxRemoteCalls}.`);
    }
  }
  call(agentName, toolName, argsKey) {
    const key = `${agentName}->${toolName}:${argsKey}`;
    const n = (this.callCounts.get(key) || 0) + 1;
    this.callCounts.set(key, n);
    if (n > this.maxRepeat) {
      throw new RuntimeError(
        "cycle",
        `Execution stopped: '${agentName}' tried to call '${toolName}' with the same arguments ${n} times (possible loop).`
      );
    }
  }
}

/* ------------------------------------------------------------------ */
/* The runtime                                                         */
/* ------------------------------------------------------------------ */

/**
 * Adapters supplied by the host (browser glue or tests):
 * - brain:   { next({network, agent, history, schemas, slyData}) ->
 *              {toolCalls: [{name, arguments}]} | {final: string} }
 * - actions: { name: {description, parameters, effect: 'read'|'write',
 *                     handler(args) -> Promise<any>} }
 * - loadPeer(url) -> Promise<{network, manifestEntry, actions?}>  (fetch +
 *              exact-name match; `actions` is the PEER's own registered site
 *              action registry, loaded from the peer's manifest declaration —
 *              peer agents are validated and executed against their own
 *              site's actions, never the host's)
 * - consent({origin, purpose, networkName}) -> Promise<boolean>
 * - confirm({action, args}) -> Promise<boolean>   (for write actions)
 * - peerPolicyAllows(origin) -> boolean           (manifest peer_policy / allowed_peers)
 * - onTrace(event)                                 (observability, spec 5)
 */
export class AgentRuntime {
  constructor(adapters) {
    this.brain = adapters.brain;
    this.actions = adapters.actions || {};
    this.loadPeer = adapters.loadPeer;
    this.consent = adapters.consent || (async () => true);
    this.confirm = adapters.confirm || (async () => true);
    this.peerPolicyAllows = adapters.peerPolicyAllows || (() => true);
    this.onTrace = adapters.onTrace || (() => {});
    this.links = adapters.links || {}; // symbolic peer name -> URL for this site
    this.routerLabel = adapters.routerLabel || "unknown router";
  }

  trace(event) {
    try {
      this.onTrace(event);
    } catch {
      /* tracing must never break execution */
    }
  }

  /**
   * Run a network's front agent against a user request.
   * @returns {Promise<{text: string}>}
   */
  async run(network, frontMan, userText, opts = {}) {
    const budget = new ExecutionBudget(network, opts.budget);
    const check = validateNetwork(network, {
      frontMan,
      actionNames: Object.keys(this.actions),
      linkNames: Object.keys(this.links),
    });
    if (!check.ok) {
      for (const e of check.errors) this.trace({ type: "error", message: e });
      throw new RuntimeError("invalid-network", `This agent network failed validation: ${check.errors.join(" ")}`);
    }
    this.trace({ type: "router", message: `Inference: ${this.routerLabel}` });
    const history = [{ role: "user", content: userText }];
    const text = await this.invokeAgent(network, frontMan, history, {
      depth: 0,
      budget,
      slyData: opts.slyData || {},
      actions: this.actions, // the host network runs against the host registry
    });
    return { text };
  }

  async invokeAgent(network, agentName, history, ctx) {
    const agent = getAgent(network, agentName);
    if (!agent) throw new RuntimeError("unknown-agent", `Agent '${agentName}' is not in this network.`);
    ctx.budget.enterDepth(ctx.depth);
    this.trace({ type: "agent", agent: agentName, message: `Agent '${agentName}' is working…` });
    // The action registry is per-network: the host network uses the host's
    // actions; a loaded peer network uses the peer's OWN actions (set by
    // callPeer). Falling back to the host registry here is what broke
    // cross-site composition — a peer's tools are not the host's actions.
    const registry = ctx.actions || this.actions;
    const tools = callableTools(network, agent, {
      actionNames: Object.keys(registry),
      links: this.links,
    });
    const schemas = tools.map((t) => functionSchemaFor(network, t, { actions: registry }));
    const localHistory = [...history];
    for (;;) {
      ctx.budget.step();
      const decision = await this.brain.next({
        network,
        agent,
        history: localHistory,
        schemas,
        tools,
        slyData: ctx.slyData,
      });
      if (decision.final !== undefined && decision.final !== null) {
        return String(decision.final);
      }
      const calls = decision.toolCalls || [];
      if (calls.length === 0) {
        throw new RuntimeError("brain", `Agent '${agentName}' produced neither an answer nor a tool call.`);
      }
      for (const call of calls) {
        const result = await this.dispatch(network, agent, tools, call, ctx);
        localHistory.push({
          role: "assistant",
          content: null,
          toolCall: { name: call.name, arguments: call.arguments || {} },
        });
        localHistory.push({
          role: "tool",
          name: call.name,
          content: typeof result === "string" ? result : JSON.stringify(result),
        });
      }
    }
  }

  async dispatch(network, agent, tools, call, ctx) {
    const tool = tools.find((t) => t.name === call.name);
    if (!tool) {
      return { status: "error", reason: `Unknown tool '${call.name}'. Available: ${tools.map((t) => t.name).join(", ")}` };
    }
    const args = call.arguments || {};
    ctx.budget.call(agent.name, tool.name, JSON.stringify(args));

    if (tool.kind === "agent") {
      const request = typeof args.request === "string" ? args.request : JSON.stringify(args);
      const childSly = filterSlyData(ctx.slyData, allowedSlyFields(network, { kind: "agent" }));
      const answer = await this.invokeAgent(
        network,
        tool.name,
        [{ role: "user", content: request }],
        { ...ctx, depth: ctx.depth + 1, slyData: childSly }
      );
      return { status: "succeeded", answer };
    }

    if (tool.kind === "action") {
      return this.callAction(tool, args, ctx.actions);
    }

    if (tool.kind === "peer") {
      return this.callPeer(network, tool, args, ctx);
    }

    // MCP is not executed by this minimal runtime; fail closed and say so.
    return {
      status: "error",
      reason: `MCP server '${tool.ref.url}' is declared but this runtime build does not call third-party MCP services.`,
    };
  }

  async callAction(tool, args, registry) {
    const action = (registry || this.actions)[tool.name];
    if (!action) return { status: "error", reason: `Site action '${tool.name}' is not registered on this page.` };
    const problems = validateArgs(action.parameters, args);
    if (problems.length) {
      return { status: "error", reason: `Invalid arguments for '${tool.name}': ${problems.join(" ")}` };
    }
    if (action.effect === "write") {
      this.trace({ type: "confirm", action: tool.name, message: `Confirmation requested for write action '${tool.name}'.` });
      const ok = await this.confirm({ action: tool.name, description: action.description, args });
      if (!ok) {
        this.trace({ type: "action", action: tool.name, message: `Write action '${tool.name}' was declined by the user; nothing changed.` });
        return { status: "cancelled", reason: "The user declined this action. Nothing was changed." };
      }
    }
    this.trace({ type: "action", action: tool.name, message: `Calling site action '${tool.name}'…` });
    try {
      const result = await action.handler(args);
      return { status: "succeeded", result };
    } catch (err) {
      return { status: "error", reason: `Site action '${tool.name}' failed: ${err.message || err}` };
    }
  }

  async callPeer(network, tool, args, ctx) {
    const url = tool.ref;
    let origin;
    try {
      origin = new URL(url).origin;
    } catch {
      return { status: "error", reason: `Peer reference '${url}' is not a valid URL.` };
    }
    if (!this.peerPolicyAllows(origin)) {
      this.trace({ type: "error", message: `Peer origin ${origin} is denied by this site's peer policy.` });
      return { status: "error", reason: `Contact with ${origin} is denied by this site's peer policy. Nothing was sent.` };
    }
    this.trace({ type: "consent", origin, message: `Asking the user before contacting ${origin}…` });
    const approved = await this.consent({
      origin,
      networkName: tool.name,
      purpose: `Ask the '${tool.name}' agent network at ${origin} to help with this request. It runs locally in your browser; your model key is never sent to that site.`,
    });
    if (!approved) {
      this.trace({ type: "consent", origin, message: `User declined contact with ${origin}.` });
      return { status: "cancelled", reason: `The user declined to contact ${origin}. The peer was not contacted.` };
    }
    ctx.budget.remote();
    this.trace({ type: "peer", origin, message: `Loading peer network '${tool.name}' from ${origin}…` });
    let loaded;
    try {
      loaded = await this.loadPeer(url);
    } catch (err) {
      return { status: "error", reason: `Could not load the peer network at ${url}: ${err.message || err}` };
    }
    // A peer network's agents act through the PEER's own registered site
    // actions (published in its manifest and supplied by the loader as
    // loaded.actions) — never through this site's actions. Validate and run
    // the peer against that registry. The fallback to this.actions keeps
    // simple loaders (and older tests) that cannot supply a peer registry
    // working, at the cost of the old merged-registry behaviour.
    const peerActions = loaded.actions || this.actions;
    const peerCheck = validateNetwork(loaded.network, {
      frontMan: loaded.manifestEntry.front_man,
      actionNames: Object.keys(peerActions),
      linkNames: [],
    });
    if (!peerCheck.ok) {
      return { status: "error", reason: `The peer network at ${url} failed validation: ${peerCheck.errors.join(" ")}` };
    }
    const request = typeof args.request === "string" ? args.request : JSON.stringify(args);
    // Private context crosses only if this network explicitly allows fields
    // for this destination network; by default nothing passes (spec 5).
    const peerSly = filterSlyData(ctx.slyData, allowedSlyFields(network, { kind: "peer", name: tool.name }));
    const answer = await this.invokeAgent(
      loaded.network,
      loaded.manifestEntry.front_man,
      [{ role: "user", content: request }],
      { ...ctx, depth: ctx.depth + 1, slyData: peerSly, actions: peerActions }
    );
    return { status: "succeeded", source: url, answer };
  }
}

/* ------------------------------------------------------------------ */
/* OpenAI-compatible LLM brain                                         */
/* ------------------------------------------------------------------ */

/**
 * Create a brain backed by any OpenAI-compatible chat-completions endpoint
 * (Otari, OpenRouter, OpenAI, LiteLLM, local Ollama, ...).
 * fetchFn is injected for testability. The API key is attached ONLY to
 * requests to this endpoint (spec 4) and never appears in prompts or traces.
 */
export function createLlmBrain({ fetchFn, baseUrl, model, apiKey }) {
  if (!baseUrl) throw new RuntimeError("setup", "No LLM router is configured. Add your router and key in the AI model settings, or use demo mode.");
  const endpoint = baseUrl.replace(/\/+$/, "") + "/chat/completions";
  return {
    label: `${model || "default model"} via ${baseUrl}`,
    async next({ network, agent, history, schemas }) {
      const messages = [
        { role: "system", content: resolveText(agent.instructions || "", network) },
        ...history.map((h) => {
          if (h.role === "tool") return { role: "user", content: `Result from tool '${h.name}': ${h.content}` };
          if (h.role === "assistant" && h.toolCall) return { role: "assistant", content: `I called ${h.toolCall.name} with ${JSON.stringify(h.toolCall.arguments)}.` };
          return { role: h.role, content: h.content || "" };
        }),
      ];
      const body = { model: model || undefined, messages };
      if (schemas.length) {
        body.tools = schemas.map((s) => ({ type: "function", function: s }));
        body.tool_choice = "auto";
      }
      let res;
      try {
        res = await fetchFn(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify(body),
        });
      } catch (err) {
        throw new RuntimeError("router", `Could not reach the LLM router at ${baseUrl}: ${err.message || err}`);
      }
      if (!res.ok) {
        throw new RuntimeError("router", `The LLM router at ${baseUrl} answered HTTP ${res.status}. Check the router URL, model and key in the AI model settings.`);
      }
      const data = await res.json();
      const msg = data.choices && data.choices[0] && data.choices[0].message;
      if (!msg) throw new RuntimeError("router", "The LLM router returned an unexpected response.");
      const toolCalls = (msg.tool_calls || []).map((tc) => {
        let parsed = {};
        try {
          parsed = JSON.parse(tc.function.arguments || "{}");
        } catch {
          parsed = {};
        }
        return { name: tc.function.name, arguments: parsed };
      });
      if (toolCalls.length) return { toolCalls };
      return { final: msg.content || "" };
    },
  };
}
