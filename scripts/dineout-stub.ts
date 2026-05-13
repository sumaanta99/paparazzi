/**
 * Local JSON-RPC stub for Swiggy Dineout MCP shape (tools/call only).
 * Run: npm run stub:dineout
 * Point paparazzi: SWIGGY_DINEOUT_URL=http://127.0.0.1:3041/dineout SWIGGY_TOKEN=stub npm run once
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { upcomingDatesIso } from "../src/dates.js";

const PORT = Number(process.env.PAPARAZZI_DINEOUT_STUB_PORT ?? 3041);
const HOST = process.env.PAPARAZZI_DINEOUT_STUB_HOST ?? "127.0.0.1";

const STUB_BLR = { id: "stub-blr-demo", name: "Example — replace IDs after search_restaurants_dineout" };
const STUB_MUM = { id: "stub-mum-demo", name: "Example Mumbai" };

/** Completed polls per restaurant (incremented after last slot date of each poll). */
const completedPolls = new Map<string, number>();

function jsonRpcResult(id: unknown, result: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", id, result: { success: true, data: result } });
}

function jsonRpcError(id: unknown, message: string): string {
  return JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } });
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function searchPayload(args: Record<string, unknown>): unknown {
  const q = String(args.query ?? "").toLowerCase();
  const lat = Number(args.latitude);
  if (q.includes("bandra") || lat < 15) {
    return { results: [{ id: STUB_MUM.id, name: STUB_MUM.name, restaurantId: STUB_MUM.id }] };
  }
  return { results: [{ id: STUB_BLR.id, name: STUB_BLR.name, restaurantId: STUB_BLR.id }] };
}

function restaurantNameForId(rid: string): string {
  if (rid === STUB_MUM.id) return STUB_MUM.name;
  return STUB_BLR.name;
}

function detailsPayload(rid: string, poll: number): unknown {
  const name = restaurantNameForId(rid);
  if (poll <= 0) {
    return {
      name,
      restaurantName: name,
      costForTwo: 1200,
      highlights: ["Valet parking", "Live music"],
      deals: [{ title: "Weekend brunch", isFree: true, bookingPrice: 0 }],
    };
  }
  return {
    name,
    restaurantName: name,
    costForTwo: 2800,
    highlights: ["Guest chef pop-up night", "Valet parking"],
    deals: [
      { title: "Weekend brunch", isFree: true, bookingPrice: 0 },
      { title: "Chef tasting — ticketed", isFree: false, bookingPrice: 3500 },
    ],
  };
}

function slotsPayload(rid: string, date: string, poll: number, isLastDateOfPoll: boolean): unknown {
  const tomorrow = upcomingDatesIso(4)[1];
  const low = poll <= 0;
  const slotCount = low ? 1 : date === tomorrow ? 14 : 3;
  const deals = low
    ? [{ title: "Walk-in", isFree: true, bookingPrice: 0 }]
    : [{ title: "Chef tasting — ticketed", isFree: false, bookingPrice: 3500 }];

  const body = {
    slots: [
      {
        dateStr: date,
        slotCount,
        deals,
        hasPaidTicketedExperience: !low,
      },
    ],
  };

  if (isLastDateOfPoll) {
    completedPolls.set(rid, (completedPolls.get(rid) ?? 0) + 1);
  }

  return body;
}

async function handleRpc(body: string): Promise<string> {
  let req: { jsonrpc?: string; method?: string; params?: { name?: string; arguments?: Record<string, unknown> }; id?: unknown };
  try {
    req = JSON.parse(body) as typeof req;
  } catch {
    return jsonRpcError(null, "Invalid JSON");
  }

  const id = req.id ?? null;
  if (req.method !== "tools/call") {
    return jsonRpcError(id, `Unsupported method: ${String(req.method)}`);
  }

  const name = req.params?.name;
  const args = req.params?.arguments ?? {};

  if (name === "search_restaurants_dineout") {
    return jsonRpcResult(id, searchPayload(args));
  }

  if (name === "get_restaurant_details") {
    const rid = String(args.restaurantId ?? "");
    const poll = completedPolls.get(rid) ?? 0;
    return jsonRpcResult(id, detailsPayload(rid, poll));
  }

  if (name === "get_available_slots") {
    const rid = String(args.restaurantId ?? "");
    const date = String(args.date ?? "");
    const poll = completedPolls.get(rid) ?? 0;
    const dates = upcomingDatesIso(4);
    const isLast = dates.length > 0 && date === dates[dates.length - 1];
    return jsonRpcResult(id, slotsPayload(rid, date, poll, isLast));
  }

  return jsonRpcError(id, `Unknown tool: ${String(name)}`);
}

const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok");
    return;
  }

  if (req.url !== "/dineout" || req.method !== "POST") {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
    return;
  }

  const raw = await readBody(req);
  const out = await handleRpc(raw);
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(out);
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `[dineout-stub] port ${PORT} is already in use (another stub or app).\n` +
        `  Fix: kill the old process, e.g. \`lsof -nP -iTCP:${PORT} -sTCP:LISTEN\` then \`kill <PID>\`\n` +
        `  Or use a different port: PAPARAZZI_DINEOUT_STUB_PORT=3042 npm run stub:dineout`,
    );
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  console.log(
    `[dineout-stub] listening on http://${HOST}:${PORT}/dineout (health: /health)\n` +
      `  Paparazzi (run twice for anomaly diff; use short baseline so the 2nd run polls):\n` +
      `    SWIGGY_DINEOUT_URL=http://${HOST}:${PORT}/dineout SWIGGY_TOKEN=stub PAPARAZZI_BASELINE_MS=0 npm run once`,
  );
});
