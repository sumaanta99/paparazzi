/** Calendar date `offset` days from today in `tz` as YYYY-MM-DD */
export function calendarOffsetIso(offsetDays: number, tz = "Asia/Kolkata"): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const d = new Date(Date.now() + offsetDays * 86400000);
  const parts = formatter.formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  if (!y || !m || !day) throw new Error("date format");
  return `${y}-${m}-${day}`;
}

/** Next `days` calendar dates starting today in `tz` as YYYY-MM-DD */
export function upcomingDatesIso(days: number, tz = "Asia/Kolkata"): string[] {
  const out: string[] = [];
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const now = Date.now();
  for (let i = 0; i < days; i++) {
    const d = new Date(now + i * 86400000);
    const parts = formatter.formatToParts(d);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (y && m && day) out.push(`${y}-${m}-${day}`);
  }
  return out;
}
