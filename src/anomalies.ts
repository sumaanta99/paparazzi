import type { Anomaly, RestaurantSnapshot } from "./types.js";
import { calendarOffsetIso } from "./dates.js";

const POPUP_HINT = /\b(guest\s*chef|chef'?s?\s*table|special\s*menu|pop[\s-]?up|takeover|collab(?:oration)?|one[\s-]?night|tasting\s*menu|exclusive\s*dinner)\b/i;

export function detectAnomalies(
  prev: RestaurantSnapshot | null,
  cur: RestaurantSnapshot,
  venueName?: string,
): Anomaly[] {
  const out: Anomaly[] = [];
  const vid = cur.restaurantId;

  if (!prev) {
    out.push({
      code: "BASELINE",
      severity: "info",
      message: `First snapshot stored for ${venueName ?? vid}; future polls will detect changes.`,
      venueId: vid,
      venueName,
    });
    return out;
  }

  const prevCost = prev.costForTwo;
  const curCost = cur.costForTwo;
  if (prevCost != null && curCost != null && prevCost > 0) {
    const ratio = curCost / prevCost;
    if (ratio >= 1.35 || curCost - prevCost >= 800) {
      out.push({
        code: "COST_SPIKE",
        severity: ratio >= 1.8 ? "critical" : "warn",
        message: `costForTwo jumped from ₹${prevCost} to ₹${curCost}`,
        venueId: vid,
        venueName,
        details: { prevCost, curCost, ratio },
      });
    }
  }

  const prevHl = prev.highlightsText.toLowerCase();
  const curHl = cur.highlightsText.toLowerCase();
  const prevHints = POPUP_HINT.test(prevHl);
  const curHints = POPUP_HINT.test(curHl);
  if (!prevHints && curHints) {
    const match = cur.highlights.find((h) => POPUP_HINT.test(h)) ?? cur.highlightsText.slice(0, 200);
    out.push({
      code: "HIGHLIGHT_SIGNAL",
      severity: "warn",
      message: `Highlights now match pop-up / guest-chef patterns: ${match}`,
      venueId: vid,
      venueName,
    });
  }

  const prevDealTitles = new Set(prev.deals.map((d) => d.title.toLowerCase()));
  const newTitles = cur.deals.filter((d) => !prevDealTitles.has(d.title.toLowerCase())).map((d) => d.title);
  if (newTitles.length) {
    const ticketish = newTitles.filter((t) => /\b(ticket|experience|chef|night|menu)\b/i.test(t));
    if (ticketish.length) {
      out.push({
        code: "NEW_DEAL_TITLES",
        severity: "warn",
        message: `New deal titles: ${ticketish.slice(0, 5).join("; ")}`,
        venueId: vid,
        venueName,
        details: { newTitles },
      });
    }
  }

  const prevHadPaid = prev.deals.some((d) => d.isFree === false && (d.bookingPrice ?? 0) > 0);
  const curHadPaid = cur.deals.some((d) => d.isFree === false && (d.bookingPrice ?? 0) > 0);
  const prevDaysPaid = prev.slotDays.some((d) => d.hasPaidTicketedExperience);
  const curDaysPaid = cur.slotDays.some((d) => d.hasPaidTicketedExperience);
  if ((!prevHadPaid && curHadPaid) || (!prevDaysPaid && curDaysPaid)) {
    out.push({
      code: "PAID_OR_TICKETED",
      severity: "critical",
      message: "Paid / ticketed booking path appeared where none was observed before.",
      venueId: vid,
      venueName,
    });
  }

  const t1 = calendarOffsetIso(1);
  const t2 = calendarOffsetIso(2);
  const prevTomorrow = prev.slotDays.find((d) => d.dateStr === t1);
  const curTomorrow = cur.slotDays.find((d) => d.dateStr === t1);
  const prevSlotsTomorrow = prevTomorrow?.slotCount ?? 0;
  const curSlotsTomorrow = curTomorrow?.slotCount ?? 0;

  if (prevSlotsTomorrow <= 2 && curSlotsTomorrow >= 6) {
    out.push({
      code: "NEAR_TERM_AVAILABILITY_BURST",
      severity: "warn",
      message: `Tomorrow (${t1}) slot availability jumped: ${prevSlotsTomorrow} → ${curSlotsTomorrow} (possible drop / release).`,
      venueId: vid,
      venueName,
      details: { prevSlotsTomorrow, curSlotsTomorrow },
    });
  }

  const prevTotal = prev.slotDays.reduce((s, d) => s + d.slotCount, 0);
  const curTotal = cur.slotDays.reduce((s, d) => s + d.slotCount, 0);
  if (prevTotal >= 20 && curTotal <= prevTotal * 0.35) {
    out.push({
      code: "SLOTS_SELLING_FAST",
      severity: "critical",
      message: `Total observable slots dropped sharply (${prevTotal} → ${curTotal}); inventory may be clearing.`,
      venueId: vid,
      venueName,
      details: { prevTotal, curTotal },
    });
  }

  const prevDay2 = prev.slotDays.find((d) => d.dateStr === t2)?.slotCount ?? 0;
  const curDay2 = cur.slotDays.find((d) => d.dateStr === t2)?.slotCount ?? 0;
  if (prevDay2 >= 8 && curDay2 <= 2 && curTotal < prevTotal * 0.6) {
    out.push({
      code: "ROLLOVER_TIGHTENING",
      severity: "info",
      message: `Availability pattern tightened for ${t2}: ${prevDay2} → ${curDay2} slots.`,
      venueId: vid,
      venueName,
    });
  }

  return out;
}

export function deriveSignalStrength(anomalies: Anomaly[]): "none" | "weak" | "strong" {
  const codes = new Set(anomalies.map((a) => a.code));
  if (codes.has("PAID_OR_TICKETED") || codes.has("SLOTS_SELLING_FAST") || anomalies.some((a) => a.severity === "critical")) {
    return "strong";
  }
  if (
    codes.has("NEAR_TERM_AVAILABILITY_BURST") ||
    codes.has("HIGHLIGHT_SIGNAL") ||
    codes.has("NEW_DEAL_TITLES") ||
    codes.has("COST_SPIKE")
  ) {
    return "weak";
  }
  return "none";
}
