/** Normalized restaurant snapshot for anomaly comparison */
export interface VenueConfig {
  /** Set when known; use resolve flow if placeholder */
  id: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
  /** Passed to search_restaurants_dineout when resolving IDs */
  searchQuery?: string;
  entityType?: "locality" | "CUISINE" | "RESTAURANT_CATEGORY";
}

export interface DealSummary {
  title: string;
  isFree?: boolean;
  bookingPrice?: number;
  slotId?: string;
}

export interface SlotDaySummary {
  dateStr: string;
  slotCount: number;
  sampleDealTitles: string[];
  hasPaidTicketedExperience: boolean;
}

export interface RestaurantSnapshot {
  capturedAt: string;
  restaurantId: string;
  name?: string;
  costForTwo?: number;
  highlights: string[];
  /** Raw highlights joined for keyword scan */
  highlightsText: string;
  deals: DealSummary[];
  slotDays: SlotDaySummary[];
}

export interface WatchlistFile {
  venues: VenueConfig[];
}

export type SignalStrength = "none" | "weak" | "strong";

export interface VenueRuntimeState {
  restaurantId: string;
  /** ISO timestamp of last successful poll */
  lastPollAt?: string;
  signalStrength: SignalStrength;
  /** Rolling hint: last observed total slots across watched window */
  lastTotalSlotCount?: number;
}

export interface Anomaly {
  code: string;
  severity: "info" | "warn" | "critical";
  message: string;
  venueId: string;
  venueName?: string;
  details?: Record<string, unknown>;
}

export interface AttributionHint {
  query: string;
  source: string;
}
