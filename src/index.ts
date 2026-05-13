#!/usr/bin/env node
import { loadWatchlist } from "./load-config.js";
import { getSwiggyToken } from "./env.js";
import { DineoutClient } from "./dineout-client.js";
import { runWatchCycle } from "./watcher.js";
import { detectAnomalies } from "./anomalies.js";
import { fixtureCur, fixturePrev } from "./demo-fixtures.js";
import { ensureDataDir } from "./snapshot-store.js";
import { sendTwilioWhatsApp } from "./whatsapp.js";

const args = process.argv.slice(2);
const once = args.includes("--once");
const demo = args.includes("--demo");
const noAttr = args.includes("--no-attribution");
const waDemoIdx = args.indexOf("--whatsapp-demo");

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function main(): Promise<void> {
  if (waDemoIdx !== -1) {
    const next = args[waDemoIdx + 1];
    const to =
      next && /^\+?[0-9]+$/.test(next.replace(/\s/g, "")) ? next.replace(/\s/g, "") : process.env.WHATSAPP_TO;
    if (!to) {
      console.error(
        "Usage: npm run dev -- --whatsapp-demo +919550614763\nOr set WHATSAPP_TO in .env and run --whatsapp-demo",
      );
      process.exitCode = 1;
      return;
    }
    try {
      await sendTwilioWhatsApp(
        to,
        "Paparazzi · Twilio WhatsApp demo — if you see this, delivery works.\n\n(Sandbox: join Twilio’s WhatsApp sandbox first if you haven’t.)",
      );
      console.log("WhatsApp demo sent successfully.");
    } catch (e) {
      console.error(e instanceof Error ? e.message : e);
      process.exitCode = 1;
    }
    return;
  }

  if (demo) {
    const prev = fixturePrev();
    const cur = fixtureCur();
    const anomalies = detectAnomalies(prev, cur, "Demo Tables");
    console.log(JSON.stringify({ anomalies }, null, 2));
    return;
  }

  const token = getSwiggyToken();
  if (!token) {
    console.error(
      "Missing SWIGGY_TOKEN. Copy .env.example to .env and add your OAuth token.\nSee https://mcp.swiggy.com/builders/docs/start/authenticate.md\n\nRun with --demo to see offline anomaly output.",
    );
    process.exitCode = 1;
    return;
  }

  ensureDataDir();
  const venues = loadWatchlist();
  const client = new DineoutClient(token);

  const opts = { attribution: !noAttr };

  if (once) {
    await runWatchCycle(client, venues, opts);
    return;
  }

  console.log(
    `[paparazzi] Watching ${venues.length} venue(s). Baseline ${Number(process.env.PAPARAZZI_BASELINE_MS ?? 86400000) / 3600000}h · hot ${Number(process.env.PAPARAZZI_HOT_MS ?? 3600000) / 60000}m · strong ${Number(process.env.PAPARAZZI_STRONG_MS ?? 900000) / 60000}m`,
  );

  for (;;) {
    try {
      await runWatchCycle(client, venues, opts);
    } catch (e) {
      console.error("[paparazzi] cycle error:", e);
    }
    await sleep(60_000);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
