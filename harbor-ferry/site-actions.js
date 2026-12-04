/**
 * site-actions.js — Harbor Ferry Co.'s registered site actions.
 * All reads: this operator site takes no bookings through its agents;
 * tickets are sold at the terminal, and the agents say so.
 */

import { SITE, SAILINGS, FARES } from "./site-data.js";

export function createActions() {
  return {
    get_sailings: {
      description: "List published sailings, optionally filtered by route or day. All sailings run daily.",
      effect: "read",
      parameters: {
        type: "object",
        properties: {
          route: { type: "string", enum: ["Souk Port → Gull Island", "Gull Island → Souk Port"] },
          day: { type: "string", description: "Day name, e.g. Saturday. All sailings run daily." },
        },
      },
      handler: async (args) => {
        const sailings = args.route ? SAILINGS.filter((s) => s.route === args.route) : SAILINGS;
        return { operator: SITE.name, day: args.day || "daily", sailings };
      },
    },

    get_fares: {
      description: "List the published fares for the ferry crossing.",
      effect: "read",
      parameters: { type: "object", properties: {} },
      handler: async () => ({ operator: SITE.name, fares: FARES }),
    },

    check_sailing_status: {
      description: "Check the live status of one sailing by its id (e.g. F3).",
      effect: "read",
      parameters: {
        type: "object",
        properties: {
          sailing_id: { type: "string", description: "Sailing id such as F1…F6." },
        },
        required: ["sailing_id"],
      },
      handler: async (args) => {
        const s = SAILINGS.find((x) => x.id === String(args.sailing_id).toUpperCase());
        if (!s) return { ok: false, reason: `No sailing with id '${args.sailing_id}'. Published ids are F1 to F6.` };
        return { ok: true, id: s.id, route: s.route, departure: s.departure, arrival: s.arrival, status: s.status, note: "Tickets are sold at the terminal; this site takes no bookings." };
      },
    },
  };
}
