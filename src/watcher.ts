import type { RestaurantSnapshot, VenueConfig, VenueRuntimeState } from "./types.js";
import { DineoutClient, normalizeRestaurantDetails, summarizeSlotsPayload } from "./dineout-client.js";
import { detectAnomalies, deriveSignalStrength } from "./anomalies.js";
import {
  loadSnapshot,
  loadRuntimeState,
  saveRuntimeState,
  saveSnapshot,
} from "./snapshot-store.js";
import { enrichAttribution } from "./attribution.js";
import { notifyAnomalies } from "./notify.js";
import { upcomingDatesIso } from "./dates.js";

const BASELINE_MS = Number(process.env.PAPARAZZI_BASELINE_MS ?? 24 * 60 * 60 * 1000);
const HOT_MS = Number(process.env.PAPARAZZI_HOT_MS ?? 60 * 60 * 1000);
const STRONG_MS = Number(process.env.PAPARAZZI_STRONG_MS ?? 15 * 60 * 1000);

function parseSearchResults(data: unknown): Array<{ id?: string; restaurantId?: string; name?: string }> {
  const out: Array<{ id?: string; restaurantId?: string; name?: string }> = [];
  const walk = (node: unknown, depth = 0): void => {
    if (depth > 12 || node === null || node === undefined) return;
    if (Array.isArray(node)) {
      for (const n of node) walk(n, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id : typeof o.restaurantId === "string" ? o.restaurantId : undefined;
    const name = typeof o.name === "string" ? o.name : undefined;
    if (id && name) out.push({ id, restaurantId: id, name });
    for (const v of Object.values(o)) walk(v, depth + 1);
  };
  walk(data);
  return out;
}

export async function resolveRestaurantId(client: DineoutClient, v: VenueConfig): Promise<string | null> {
  if (v.id && !v.id.startsWith("REPLACE")) return v.id;
  if (!v.searchQuery) return null;
  const args: Record<string, unknown> = {
    query: v.searchQuery,
    latitude: v.latitude,
    longitude: v.longitude,
  };
  if (v.entityType) args.entityType = v.entityType;
  const raw = await client.searchRestaurants(args as { query: string; latitude: number; longitude: number; entityType?: string });
  const rows = parseSearchResults(raw);
  const match =
    rows.find((r) => r.name?.toLowerCase() === v.name.toLowerCase()) ??
    rows.find((r) => v.name.length > 3 && r.name?.toLowerCase().includes(v.name.toLowerCase().slice(0, 4))) ??
    rows[0];
  return match?.id ?? match?.restaurantId ?? null;
}

async function fetchSnapshotForVenue(
  client: DineoutClient,
  restaurantId: string,
  v: VenueConfig,
): Promise<RestaurantSnapshot> {
  const detailsRaw = await client.getRestaurantDetails({
    restaurantId,
    latitude: v.latitude,
    longitude: v.longitude,
  });

  const dates = upcomingDatesIso(4);
  const slotDayMap = new Map<string, import("./types.js").SlotDaySummary>();

  for (const date of dates) {
    try {
      const slotsRaw = await client.getAvailableSlots({
        restaurantId,
        date,
        latitude: v.latitude,
        longitude: v.longitude,
      });
      const summarized = summarizeSlotsPayload(slotsRaw);
      for (const sd of summarized) {
        const prev = slotDayMap.get(sd.dateStr);
        if (!prev) slotDayMap.set(sd.dateStr, { ...sd });
        else {
          slotDayMap.set(sd.dateStr, {
            dateStr: sd.dateStr,
            slotCount: prev.slotCount + sd.slotCount,
            sampleDealTitles: [...new Set([...prev.sampleDealTitles, ...sd.sampleDealTitles])].slice(0, 15),
            hasPaidTicketedExperience: prev.hasPaidTicketedExperience || sd.hasPaidTicketedExperience,
          });
        }
      }
    } catch {
      // slot fetch may fail for a date; continue
    }
  }

  const slotDays = [...slotDayMap.values()].sort((a, b) => a.dateStr.localeCompare(b.dateStr));
  return normalizeRestaurantDetails(detailsRaw, restaurantId, slotDays);
}

export function shouldPollVenue(state: VenueRuntimeState | undefined, now: number): boolean {
  const strength = state?.signalStrength ?? "none";
  const last = state?.lastPollAt;
  const interval =
    strength === "none" ? BASELINE_MS : strength === "strong" ? STRONG_MS : HOT_MS;
  if (!last) return true;
  return now - new Date(last).getTime() >= interval;
}

export async function pollVenue(
  client: DineoutClient,
  v: VenueConfig,
  runtime: Record<string, VenueRuntimeState>,
  resolvedId: string,
  options: { attribution?: boolean } = {},
): Promise<void> {
  const prev = loadSnapshot(resolvedId);
  const cur = await fetchSnapshotForVenue(client, resolvedId, v);
  if (cur.name === undefined && v.name) cur.name = v.name;

  const anomalies = detectAnomalies(prev, cur, v.name);
  const signal = deriveSignalStrength(anomalies);

  const st: VenueRuntimeState = runtime[resolvedId] ?? { restaurantId: resolvedId, signalStrength: "none" };
  st.signalStrength = signal;
  st.lastPollAt = new Date().toISOString();
  st.lastTotalSlotCount = cur.slotDays.reduce((s, d) => s + d.slotCount, 0);
  runtime[resolvedId] = st;

  const interesting = anomalies.filter((a) => a.code !== "BASELINE");
  if (interesting.length) {
    let attr: string | undefined;
    if (options.attribution !== false && interesting.some((a) => a.severity !== "info")) {
      try {
        attr = await enrichAttribution(v.name, v.city);
      } catch (e) {
        attr = `Attribution failed: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    await notifyAnomalies(v.name, interesting, attr);
  }

  saveSnapshot(cur);
  saveRuntimeState(runtime);
}

export async function runWatchCycle(
  client: DineoutClient,
  venues: VenueConfig[],
  options?: { attribution?: boolean },
): Promise<void> {
  const runtime = loadRuntimeState();
  const now = Date.now();
  for (const v of venues) {
    const rid = await resolveRestaurantId(client, v);
    if (!rid) {
      console.warn(`[paparazzi] Could not resolve restaurant id for ${v.name}; set a real id or searchQuery in config/watchlist.json`);
      continue;
    }
    const st = runtime[rid];
    if (!shouldPollVenue(st, now)) continue;
    await pollVenue(client, v, runtime, rid, options);
  }
}
