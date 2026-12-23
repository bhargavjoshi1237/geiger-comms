// Team presence for the Messenger, pure and client-safe: the server sends { teamOnline, backAt } and the iframe words it in the visitor's clock.

const DAY_MS = 86_400_000;

// teamOnline null means unknown (no Business Hours set), and then no presence shows anywhere.
export function normalizePresence(raw) {
  const teamOnline = typeof raw?.teamOnline === "boolean" ? raw.teamOnline : null;
  const at = teamOnline === false ? Date.parse(raw?.backAt ?? "") : NaN;
  return { teamOnline, backAt: Number.isNaN(at) ? null : new Date(at).toISOString() };
}

// Days since the epoch of a date's calendar day in the given zone.
function dayNumber(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(date)
    .reduce((out, p) => ({ ...out, [p.type]: Number(p.value) }), {});
  return Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS;
}

// Completes "Back …": "at 9:00 AM", "tomorrow at …", "Monday at …", "28 December at …"; "" when unknown or already past.
export function formatBackAt(iso, { now = new Date(), locale, timeZone } = {}) {
  const at = new Date(iso ?? NaN);
  if (Number.isNaN(at.getTime()) || at <= now) return "";
  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit" }).format(at);
  const days = dayNumber(at, timeZone) - dayNumber(now, timeZone);
  if (days === 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  const day = new Intl.DateTimeFormat("en-GB", days < 7 ? { timeZone, weekday: "long" } : { timeZone, day: "numeric", month: "long" });
  return `${day.format(at)} at ${time}`;
}
