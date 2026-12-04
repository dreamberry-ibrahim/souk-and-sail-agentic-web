/**
 * site-data.js — Souk & Sail Travel Desk: the site's own data.
 * Every factual answer the agents give is grounded in this file, exposed
 * only through the registered site actions in site-actions.js.
 */

export const SITE = {
  name: "Souk & Sail Travel Desk",
  town: "Souk Port",
  summary:
    "A visitor desk for the harbour town of Souk Port. It helps you find a place to stay, " +
    "see what is cooking, plan things to do, and — with your agreement — ask the separate " +
    "Harbor Ferry Co. agent site about sailings to Gull Island.",
};

export const STAYS = [
  { id: "stay-harbourlight", name: "Harbourlight Rooms", area: "Harbour", price_per_night: 85, max_guests: 4, step_free: true, rating: 4.8 },
  { id: "stay-tidewhistle", name: "Tidewhistle Guesthouse", area: "Harbour", price_per_night: 72, max_guests: 2, step_free: true, rating: 4.6 },
  { id: "stay-palmshade", name: "Palmshade Beach House", area: "Beach", price_per_night: 120, max_guests: 6, step_free: false, rating: 4.9 },
  { id: "stay-minaret", name: "Minaret View Inn", area: "Old Town", price_per_night: 54, max_guests: 3, step_free: false, rating: 4.4 },
  { id: "stay-captains", name: "Captain's Loft", area: "Harbour", price_per_night: 140, max_guests: 4, step_free: false, rating: 4.7 },
];

export const RESTAURANT = {
  name: "The Salty Fig",
  items: [
    { name: "Grilled harbour fish", description: "Catch of the day with lemon and herbs", price: 18, tags: ["seafood", "gluten-free"] },
    { name: "Sailor's seafood stew", description: "Tomato, fennel and mixed shellfish", price: 21, tags: ["seafood"] },
    { name: "Fig & walnut salad", description: "Fresh figs, walnuts, soft cheese, honey dressing", price: 11, tags: ["vegetarian", "gluten-free"] },
    { name: "Lentil soup of the day", description: "Red lentils, cumin, warm flatbread", price: 8, tags: ["vegan", "vegetarian"] },
    { name: "Stuffed vine leaves", description: "Rice, herbs and pine nuts, lemon oil", price: 10, tags: ["vegan", "vegetarian", "gluten-free"] },
    { name: "Harbour pasta", description: "Hand-cut pasta, garlic, chilli, prawns", price: 16, tags: ["seafood"] },
    { name: "Cardamom rice pudding", description: "Slow-cooked, with pistachio", price: 7, tags: ["vegetarian", "gluten-free"] },
  ],
};

export const ACTIVITIES = [
  { id: "act-boat", name: "Harbour boat tour", description: "One hour around the bay with the lighthouse keeper's stories", duration: "1 hour", price_per_person: 15, interests: ["water", "family"] },
  { id: "act-walk", name: "Old Town walking tour", description: "Guided walk through the souk, the caravanserai and the old customs house", duration: "2 hours", price_per_person: 12, interests: ["walking"] },
  { id: "act-snorkel", name: "Reef snorkel trip", description: "Boat to the reef with gear and a guide; strong swimmers", duration: "3 hours", price_per_person: 38, interests: ["water"] },
  { id: "act-market", name: "Spice market morning", description: "Meet the spice merchants, taste, and learn the trade routes", duration: "90 minutes", price_per_person: 9, interests: ["walking", "family"] },
  { id: "act-dhow", name: "Sunset dhow cruise", description: "Traditional dhow, tea and dates, harbour lights on the way back", duration: "2 hours", price_per_person: 25, interests: ["water", "family"] },
];
