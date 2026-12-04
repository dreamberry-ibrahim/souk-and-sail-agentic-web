/**
 * site-data.js — Harbor Ferry Co.: the operator's own published data.
 * The ferry_desk agent answers only from this data, via site-actions.js.
 */

export const SITE = {
  name: "Harbor Ferry Co.",
  summary:
    "The ferry operator for Souk Port ⇄ Gull Island. This site publishes its timetable and " +
    "fares as an open agentic website, so travellers — and other agent sites, with the " +
    "visitor's agreement — can ask about sailings directly.",
};

export const ROUTES = ["Souk Port → Gull Island", "Gull Island → Souk Port"];

export const SAILINGS = [
  { id: "F1", route: "Souk Port → Gull Island", departure: "07:30", arrival: "08:15", status: "on time" },
  { id: "F2", route: "Gull Island → Souk Port", departure: "09:00", arrival: "09:45", status: "on time" },
  { id: "F3", route: "Souk Port → Gull Island", departure: "11:00", arrival: "11:45", status: "delayed 15 minutes (harbour traffic)" },
  { id: "F4", route: "Gull Island → Souk Port", departure: "13:30", arrival: "14:15", status: "on time" },
  { id: "F5", route: "Souk Port → Gull Island", departure: "16:00", arrival: "16:45", status: "boarding" },
  { id: "F6", route: "Gull Island → Souk Port", departure: "18:15", arrival: "19:00", status: "on time" },
];

export const FARES = [
  { category: "Adult", price: 12, note: "one way" },
  { category: "Child (5–12)", price: 6, note: "one way" },
  { category: "Child under 5", price: 0, note: "free with an adult" },
  { category: "Bicycle", price: 3, note: "per crossing" },
  { category: "Car", price: 40, note: "book the vehicle deck at the terminal" },
];
