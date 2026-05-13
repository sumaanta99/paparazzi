import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { VenueConfig, WatchlistFile } from "./types.js";

export function loadWatchlist(path = resolve(process.cwd(), "config/watchlist.json")): VenueConfig[] {
  const raw = readFileSync(path, "utf8");
  const stripped = raw.replace(/^\uFEFF/, "");
  const data = JSON.parse(stripped) as WatchlistFile;
  if (!data.venues?.length) {
    throw new Error(`No venues in ${path}; add curated restaurant IDs from Dineout search.`);
  }
  return data.venues.map((v) => ({
    id: v.id,
    name: v.name,
    city: v.city,
    latitude: v.latitude,
    longitude: v.longitude,
    searchQuery: v.searchQuery,
    entityType: v.entityType,
  }));
}
