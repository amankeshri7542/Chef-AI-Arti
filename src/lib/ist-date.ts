// Calendar-date helpers pinned to India Standard Time (Asia/Kolkata), so
// "today" / "this week" match what the user sees on her phone regardless of
// the server's (UTC) clock.

const IST_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** YYYY-MM-DD for the given instant, in Asia/Kolkata. */
export function istDateString(d: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD
  return IST_FORMAT.format(d);
}

/** Shift a YYYY-MM-DD calendar date by n days (pure date math, no TZ). */
export function addDays(ymd: string, n: number): string {
  const t = Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Monday (YYYY-MM-DD) of the Monday-start week containing ymd. */
export function mondayOf(ymd: string): string {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(ymd, -((dow + 6) % 7));
}
