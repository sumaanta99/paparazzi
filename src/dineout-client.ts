/**
 * Thin HTTP client for Swiggy Dineout MCP (JSON-RPC tools/call).
 * Docs: https://mcp.swiggy.com/builders/docs/reference/dineout/index.md
 */

import type { DealSummary, RestaurantSnapshot, SlotDaySummary } from "./types.js";
import { getSwiggyDineoutUrl } from "./env.js";

export interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number;
  result?: unknown;
  error?: { code?: number; message?: string };
}

function unwrapToolPayload(raw: unknown): unknown {
  if (raw === null || raw === undefined) return raw;
  if (typeof raw === "object" && "content" in (raw as object)) {
    const content = (raw as { content?: Array<{ type?: string; text?: string }> }).content;
    if (Array.isArray(content) && content[0]?.text) {
      try {
        return JSON.parse(content[0].text as string);
      } catch {
        return raw;
      }
    }
  }
  return raw;
}

function parseSwiggyEnvelope(parsed: unknown): { ok: boolean; data?: unknown; err?: string } {
  if (!parsed || typeof parsed !== "object") return { ok: false, err: "empty response" };
  const o = parsed as Record<string, unknown>;
  if (o.success === true && "data" in o) return { ok: true, data: o.data };
  if (o.success === false && o.error && typeof o.error === "object") {
    const msg = (o.error as { message?: string }).message ?? JSON.stringify(o.error);
    return { ok: false, err: msg };
  }
  return { ok: true, data: parsed };
}

export class DineoutClient {
  private id = 1;

  constructor(private readonly token: string) {}

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const body = {
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name, arguments: args },
      id: this.id++,
    };
    const res = await fetch(getSwiggyDineoutUrl(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`Dineout HTTP ${res.status}: ${t.slice(0, 500)}`);
    }
    const jr = (await res.json()) as JsonRpcResponse;
    if (jr.error?.message) throw new Error(jr.error.message);
    const inner = unwrapToolPayload(jr.result);
    const env = parseSwiggyEnvelope(inner);
    if (!env.ok) throw new Error(env.err ?? "unknown tool error");
    return env.data;
  }

  async searchRestaurants(args: {
    query: string;
    latitude: number;
    longitude: number;
    entityType?: string;
  }): Promise<unknown> {
    return this.callTool("search_restaurants_dineout", args as Record<string, unknown>);
  }

  async getRestaurantDetails(args: {
    restaurantId: string;
    latitude: number;
    longitude: number;
  }): Promise<unknown> {
    return this.callTool("get_restaurant_details", args as Record<string, unknown>);
  }

  async getAvailableSlots(args: {
    restaurantId: string;
    date: string;
    latitude: number;
    longitude: number;
  }): Promise<unknown> {
    return this.callTool("get_available_slots", args as Record<string, unknown>);
  }
}

function asNum(v: unknown): number | undefined {
  if (typeof v === "number" && !Number.isNaN(v)) return v;
  if (typeof v === "string") {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  return undefined;
}

function collectStrings(x: unknown, out: string[], depth = 0): void {
  if (depth > 8) return;
  if (typeof x === "string") {
    out.push(x);
    return;
  }
  if (Array.isArray(x)) {
    for (const i of x) collectStrings(i, out, depth + 1);
    return;
  }
  if (x && typeof x === "object") {
    for (const v of Object.values(x)) collectStrings(v, out, depth + 1);
  }
}

/** Heuristic parse — API shapes may evolve; we key off common field names */
export function normalizeRestaurantDetails(
  data: unknown,
  restaurantId: string,
  slotDays: SlotDaySummary[],
): RestaurantSnapshot {
  const root = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const name = typeof root.name === "string" ? root.name : typeof root.restaurantName === "string" ? root.restaurantName : undefined;

  let costForTwo = asNum(root.costForTwo ?? root.cost_for_two ?? root.avgCost);
  const highlights: string[] = [];
  const hl = root.highlights ?? root.tags ?? root.attributes;
  if (Array.isArray(hl)) {
    for (const item of hl) {
      if (typeof item === "string") highlights.push(item);
      else if (item && typeof item === "object" && "text" in item && typeof (item as { text: string }).text === "string") {
        highlights.push((item as { text: string }).text);
      } else if (item && typeof item === "object" && "name" in item && typeof (item as { name: string }).name === "string") {
        highlights.push((item as { name: string }).name);
      }
    }
  }

  const deals: DealSummary[] = [];
  const dealSources = [root.deals, root.offers, root.bookingDeals, root.activeDeals];
  for (const src of dealSources) {
    if (!Array.isArray(src)) continue;
    for (const d of src) {
      if (!d || typeof d !== "object") continue;
      const o = d as Record<string, unknown>;
      const title = typeof o.title === "string" ? o.title : typeof o.dealTitle === "string" ? o.dealTitle : "";
      if (!title) continue;
      deals.push({
        title,
        isFree: typeof o.isFree === "boolean" ? o.isFree : undefined,
        bookingPrice: asNum(o.bookingPrice ?? o.price),
        slotId: typeof o.slotId === "string" ? o.slotId : undefined,
      });
    }
  }

  const highlightsText = highlights.join(" \n ");
  const altTextBlob: string[] = [];
  collectStrings(root, altTextBlob);
  const mergedHighlights = highlights.length ? highlightsText : altTextBlob.slice(0, 40).join(" \n ");

  return {
    capturedAt: new Date().toISOString(),
    restaurantId,
    name,
    costForTwo,
    highlights,
    highlightsText: mergedHighlights,
    deals,
    slotDays,
  };
}

/** Summarize slot payload from get_available_slots */
export function summarizeSlotsPayload(data: unknown): SlotDaySummary[] {
  const days: SlotDaySummary[] = [];
  const root = data as Record<string, unknown>;
  const slotsRoot = root.slots ?? root.data ?? root;

  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) walk(n);
      return;
    }
    const o = node as Record<string, unknown>;
    const dateStr = typeof o.dateStr === "string" ? o.dateStr : undefined;
    const deals = Array.isArray(o.deals) ? o.deals : [];
    if (dateStr) {
      const sampleDealTitles: string[] = [];
      let hasPaid = false;
      for (const d of deals) {
        if (!d || typeof d !== "object") continue;
        const dd = d as Record<string, unknown>;
        const title = typeof dd.title === "string" ? dd.title : "";
        if (title) sampleDealTitles.push(title);
        const isFree = dd.isFree === true;
        const price = asNum(dd.bookingPrice);
        if (!isFree && (price ?? 0) > 0) hasPaid = true;
      }
      days.push({
        dateStr,
        slotCount: typeof o.slotCount === "number" ? o.slotCount : deals.length || 1,
        sampleDealTitles: sampleDealTitles.slice(0, 12),
        hasPaidTicketedExperience: hasPaid,
      });
      return;
    }
    for (const v of Object.values(o)) walk(v);
  };

  walk(slotsRoot);

  const byDate = new Map<string, SlotDaySummary>();
  for (const d of days) {
    const prev = byDate.get(d.dateStr);
    if (!prev) byDate.set(d.dateStr, { ...d });
    else {
      byDate.set(d.dateStr, {
        dateStr: d.dateStr,
        slotCount: prev.slotCount + d.slotCount,
        sampleDealTitles: [...new Set([...prev.sampleDealTitles, ...d.sampleDealTitles])].slice(0, 12),
        hasPaidTicketedExperience: prev.hasPaidTicketedExperience || d.hasPaidTicketedExperience,
      });
    }
  }
  return [...byDate.values()].sort((a, b) => a.dateStr.localeCompare(b.dateStr));
}
