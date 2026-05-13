import { getNotifyWebhook } from "./env.js";
import type { Anomaly } from "./types.js";
import { notifyWhatsApp } from "./whatsapp.js";

export async function notifyConsole(title: string, body: string): Promise<void> {
  console.log(`\n${"=".repeat(60)}\n${title}\n${"-".repeat(60)}\n${body}\n${"=".repeat(60)}\n`);
}

export async function notifyWebhook(payload: Record<string, unknown>): Promise<void> {
  const url = getNotifyWebhook();
  if (!url) return;
  await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function notifyAnomalies(
  venueName: string,
  anomalies: Anomaly[],
  attribution?: string,
): Promise<void> {
  const lines = anomalies.map((a) => `[${a.severity}] ${a.code}: ${a.message}`);
  const text = lines.join("\n") + (attribution ? `\n\n--- Attribution hints ---\n${attribution}` : "");
  await notifyConsole(`Paparazzi · ${venueName}`, text);
  await notifyWebhook({
    source: "paparazzi",
    venue: venueName,
    anomalies,
    attribution,
    at: new Date().toISOString(),
  });
  await notifyWhatsApp(venueName, anomalies, attribution);
}
