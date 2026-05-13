import type { RestaurantSnapshot } from "./types.js";
import { calendarOffsetIso } from "./dates.js";

/** Synthetic before/after snapshots for offline anomaly regression */
export function fixturePrev(): RestaurantSnapshot {
  const tomorrow = calendarOffsetIso(1);
  return {
    capturedAt: new Date(Date.now() - 86400000).toISOString(),
    restaurantId: "demo_rest",
    name: "Demo Tables",
    costForTwo: 1200,
    highlights: ["Valet parking", "Live music"],
    highlightsText: "Valet parking \n Live music",
    deals: [{ title: "Weekend brunch", isFree: true, bookingPrice: 0 }],
    slotDays: [{ dateStr: tomorrow, slotCount: 1, sampleDealTitles: [], hasPaidTicketedExperience: false }],
  };
}

export function fixtureCur(): RestaurantSnapshot {
  const tomorrow = calendarOffsetIso(1);
  return {
    capturedAt: new Date().toISOString(),
    restaurantId: "demo_rest",
    name: "Demo Tables",
    costForTwo: 2800,
    highlights: ["Guest Chef Night", "Valet parking"],
    highlightsText: "Guest Chef Night \n Valet parking",
    deals: [
      { title: "Weekend brunch", isFree: true, bookingPrice: 0 },
      { title: "Chef tasting — ticketed", isFree: false, bookingPrice: 3500 },
    ],
    slotDays: [
      { dateStr: tomorrow, slotCount: 14, sampleDealTitles: ["Chef tasting"], hasPaidTicketedExperience: true },
    ],
  };
}
