/**
 * site-actions.js — the capabilities this site registers with the browser
 * runtime. Each action declares a name, a purpose, a JSON-Schema input and
 * an effect classification. Reads run immediately; the one write action
 * (request_room_hold) is confirmed by the visitor in the runtime's own
 * confirmation card before it runs — the model cannot bypass that.
 */

import { SITE, STAYS, RESTAURANT, ACTIVITIES } from "./site-data.js";

export function createActions() {
  return {
    get_desk_info: {
      description: "Describe what this travel desk can help with and which partner agent sites it can ask.",
      effect: "read",
      parameters: { type: "object", properties: {} },
      handler: async () => ({
        name: SITE.name,
        summary: SITE.summary,
        capabilities: [
          "Search the desk's own stay listings (area, guests, step-free, price)",
          "Show today's menu at The Salty Fig, filtered by dietary needs",
          "List activities and tours the desk offers",
          "Place a no-obligation room hold (only after you confirm)",
          "Ask Harbor Ferry Co.'s agent site about sailings and fares (only with your agreement)",
        ],
        partners: [
          {
            name: "Harbor Ferry Co.",
            description: "A separate agentic website that publishes the ferry timetable and fares for Souk Port ⇄ Gull Island.",
          },
        ],
      }),
    },

    search_stays: {
      description: "Search this site's own stay listings. Facts come only from these listings.",
      effect: "read",
      parameters: {
        type: "object",
        properties: {
          guests: { type: "integer", minimum: 1, description: "Number of guests the stay must sleep." },
          step_free: { type: "boolean", description: "Only step-free stays." },
          area: { type: "string", enum: ["Harbour", "Beach", "Old Town"] },
          max_price: { type: "number", description: "Maximum price per night." },
        },
      },
      handler: async (args) => {
        const stays = STAYS.filter((s) =>
          (args.guests === undefined || s.max_guests >= args.guests) &&
          (args.step_free === undefined || !args.step_free || s.step_free) &&
          (args.area === undefined || s.area === args.area) &&
          (args.max_price === undefined || s.price_per_night <= args.max_price)
        );
        return { stays, count: stays.length };
      },
    },

    get_restaurant_menu: {
      description: "Show today's menu at The Salty Fig, optionally filtered by dietary need.",
      effect: "read",
      parameters: {
        type: "object",
        properties: {
          dietary: { type: "string", enum: ["vegetarian", "vegan", "gluten-free", "seafood"] },
        },
      },
      handler: async (args) => {
        const items = args.dietary
          ? RESTAURANT.items.filter((i) => i.tags.includes(args.dietary))
          : RESTAURANT.items;
        return { restaurant: RESTAURANT.name, items };
      },
    },

    list_activities: {
      description: "List activities and tours offered through this desk, optionally by interest.",
      effect: "read",
      parameters: {
        type: "object",
        properties: {
          interest: { type: "string", enum: ["water", "walking", "family"] },
        },
      },
      handler: async (args) => {
        const activities = args.interest
          ? ACTIVITIES.filter((a) => a.interests.includes(args.interest))
          : ACTIVITIES;
        return { activities };
      },
    },

    request_room_hold: {
      description:
        "Place a no-obligation hold on a stay from this site's listings. No payment is taken. " +
        "This is a WRITE: the runtime asks the visitor to confirm before it runs.",
      effect: "write",
      parameters: {
        type: "object",
        properties: {
          stay_id: { type: "string", description: "The id of a stay returned by search_stays." },
          guests: { type: "integer", minimum: 1 },
          note: { type: "string", description: "Dates or anything the desk should know." },
        },
        required: ["stay_id"],
      },
      handler: async (args) => {
        const stay = STAYS.find((s) => s.id === args.stay_id);
        if (!stay) return { ok: false, reason: `No stay with id '${args.stay_id}' exists in this site's listings.` };
        if (args.guests && args.guests > stay.max_guests) {
          return { ok: false, reason: `${stay.name} sleeps at most ${stay.max_guests} guests.` };
        }
        const code =
          "HOLD-" +
          Math.abs([...stay.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7) % 9000 + 1000);
        return {
          ok: true,
          hold_code: code,
          stay_name: stay.name,
          note: "No payment was taken. Show this code at the desk when you arrive; the hold lapses after 48 hours.",
        };
      },
    },
  };
}
