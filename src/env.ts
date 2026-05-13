import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadDotEnv(path: string): void {
  try {
    const raw = readFileSync(path, "utf8");
    for (const line of raw.split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq === -1) continue;
      const key = t.slice(0, eq).trim();
      let val = t.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = val;
    }
  } catch {
    // optional file
  }
}

loadDotEnv(resolve(process.cwd(), ".env"));

export function getDataDir(): string {
  return process.env.PAPARAZZI_DATA_DIR ?? resolve(process.cwd(), "data");
}

export function getSwiggyToken(): string | undefined {
  return process.env.SWIGGY_TOKEN;
}

/** Swiggy Dineout MCP JSON-RPC base URL (production default). */
export function getSwiggyDineoutUrl(): string {
  return process.env.SWIGGY_DINEOUT_URL ?? "https://mcp.swiggy.com/dineout";
}

export function getNotifyWebhook(): string | undefined {
  return process.env.NOTIFY_WEBHOOK_URL;
}

export function getBraveSearchKey(): string | undefined {
  return process.env.BRAVE_SEARCH_API_KEY;
}
