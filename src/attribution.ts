import { getBraveSearchKey } from "./env.js";
import type { AttributionHint } from "./types.js";

/** Build search queries for chef / pop-up attribution after a venue anomaly */
export function buildAttributionQueries(venueName: string, city: string): AttributionHint[] {
  const q = (s: string): AttributionHint => ({ query: s, source: "web" });
  return [
    q(`${venueName} ${city} guest chef Instagram`),
    q(`${venueName} ${city} pop up chef`),
    q(`"${venueName}" chef takeover ${city}`),
    q(`${venueName} restaurant announcement chef`),
  ];
}

export async function runBraveSearch(query: string): Promise<string | undefined> {
  const key = getBraveSearchKey();
  if (!key) return undefined;
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", "5");
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "X-Subscription-Token": key,
    },
  });
  if (!res.ok) return `Brave error ${res.status}`;
  const data = (await res.json()) as {
    web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
  };
  const lines =
    data.web?.results?.map((r) => `- ${r.title ?? ""} ${r.url ?? ""}\n  ${r.description ?? ""}`) ?? [];
  return lines.join("\n");
}

export async function enrichAttribution(venueName: string, city: string): Promise<string> {
  const hints = buildAttributionQueries(venueName, city);
  const blocks: string[] = [];
  for (const h of hints) {
    const text = await runBraveSearch(h.query);
    blocks.push(`### ${h.query}\n${text ?? "(Set BRAVE_SEARCH_API_KEY for live results)"}`);
  }
  return blocks.join("\n\n");
}
