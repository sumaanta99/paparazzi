import { mkdirSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import type { RestaurantSnapshot, VenueRuntimeState } from "./types.js";
import { getDataDir } from "./env.js";

let dbInstance: Database.Database | null = null;

function dbPath(): string {
  return process.env.PAPARAZZI_DB_PATH ?? resolve(getDataDir(), "paparazzi.db");
}

function migrate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS snapshots (
      restaurant_id TEXT PRIMARY KEY NOT NULL,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS venue_runtime (
      restaurant_id TEXT PRIMARY KEY NOT NULL,
      signal_strength TEXT NOT NULL DEFAULT 'none',
      last_poll_at TEXT,
      last_total_slot_count INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_snapshots_updated ON snapshots(updated_at);
  `);
}

/** One-time import from pre-SQLite JSON layout (data/snapshots/*.json, runtime-state.json). */
function migrateLegacyJson(db: Database.Database): void {
  const dir = getDataDir();
  const snapDir = resolve(dir, "snapshots");

  const snapCount = db.prepare("SELECT COUNT(*) AS c FROM snapshots").get() as { c: number };
  if (snapCount.c === 0 && existsSync(snapDir)) {
    const insert = db.prepare(`
      INSERT OR REPLACE INTO snapshots (restaurant_id, payload, updated_at)
      VALUES (@restaurant_id, @payload, datetime('now'))
    `);
    for (const name of readdirSync(snapDir)) {
      if (!name.endsWith(".json")) continue;
      try {
        const raw = readFileSync(resolve(snapDir, name), "utf8");
        const snap = JSON.parse(raw) as RestaurantSnapshot;
        if (!snap?.restaurantId) continue;
        insert.run({
          restaurant_id: snap.restaurantId,
          payload: JSON.stringify(snap),
        });
      } catch {
        // skip corrupt file
      }
    }
  }

  const rtCount = db.prepare("SELECT COUNT(*) AS c FROM venue_runtime").get() as { c: number };
  if (rtCount.c === 0) {
    const legacy = resolve(dir, "runtime-state.json");
    if (existsSync(legacy)) {
      try {
        const raw = readFileSync(legacy, "utf8");
        const map = JSON.parse(raw) as Record<string, VenueRuntimeState>;
        const insert = db.prepare(`
          INSERT OR REPLACE INTO venue_runtime (restaurant_id, signal_strength, last_poll_at, last_total_slot_count)
          VALUES (@restaurant_id, @signal_strength, @last_poll_at, @last_total_slot_count)
        `);
        const tx = db.transaction((rows: Record<string, VenueRuntimeState>) => {
          for (const st of Object.values(rows)) {
            insert.run({
              restaurant_id: st.restaurantId,
              signal_strength: st.signalStrength,
              last_poll_at: st.lastPollAt ?? null,
              last_total_slot_count: st.lastTotalSlotCount ?? null,
            });
          }
        });
        tx(map);
      } catch {
        // ignore
      }
    }
  }
}

function getDb(): Database.Database {
  if (!dbInstance) {
    mkdirSync(getDataDir(), { recursive: true });
    const path = dbPath();
    dbInstance = new Database(path);
    dbInstance.pragma("journal_mode = WAL");
    dbInstance.pragma("foreign_keys = ON");
    migrate(dbInstance);
    migrateLegacyJson(dbInstance);
  }
  return dbInstance;
}

/** Ensures data directory exists and opens the DB (for startup logs / migrations). */
export function ensureDataDir(): string {
  const dir = getDataDir();
  mkdirSync(dir, { recursive: true });
  getDb();
  return dir;
}

export function loadSnapshot(restaurantId: string): RestaurantSnapshot | null {
  const db = getDb();
  const row = db
    .prepare("SELECT payload FROM snapshots WHERE restaurant_id = ?")
    .get(restaurantId) as { payload: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.payload) as RestaurantSnapshot;
  } catch {
    return null;
  }
}

export function saveSnapshot(s: RestaurantSnapshot): void {
  const db = getDb();
  db.prepare(
    `
    INSERT INTO snapshots (restaurant_id, payload, updated_at)
    VALUES (@restaurant_id, @payload, datetime('now'))
    ON CONFLICT(restaurant_id) DO UPDATE SET
      payload = excluded.payload,
      updated_at = excluded.updated_at
  `,
  ).run({
    restaurant_id: s.restaurantId,
    payload: JSON.stringify(s),
  });
}

export function loadRuntimeState(): Record<string, VenueRuntimeState> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT restaurant_id, signal_strength, last_poll_at, last_total_slot_count FROM venue_runtime`,
    )
    .all() as Array<{
      restaurant_id: string;
      signal_strength: string;
      last_poll_at: string | null;
      last_total_slot_count: number | null;
    }>;

  const map: Record<string, VenueRuntimeState> = {};
  for (const r of rows) {
    map[r.restaurant_id] = {
      restaurantId: r.restaurant_id,
      signalStrength: r.signal_strength as VenueRuntimeState["signalStrength"],
      lastPollAt: r.last_poll_at ?? undefined,
      lastTotalSlotCount: r.last_total_slot_count ?? undefined,
    };
  }
  return map;
}

export function saveRuntimeState(map: Record<string, VenueRuntimeState>): void {
  const db = getDb();
  const insert = db.prepare(`
    INSERT INTO venue_runtime (restaurant_id, signal_strength, last_poll_at, last_total_slot_count)
    VALUES (@restaurant_id, @signal_strength, @last_poll_at, @last_total_slot_count)
  `);
  const tx = db.transaction((m: Record<string, VenueRuntimeState>) => {
    db.prepare("DELETE FROM venue_runtime").run();
    for (const st of Object.values(m)) {
      insert.run({
        restaurant_id: st.restaurantId,
        signal_strength: st.signalStrength,
        last_poll_at: st.lastPollAt ?? null,
        last_total_slot_count: st.lastTotalSlotCount ?? null,
      });
    }
  });
  tx(map);
}
