/** Offer against demand, in words. Used by the page only, on numbers the server worked out. */
/** Under a full day of watching, one sale more or less changes everything, so the page says what was really seen. */
export const ROUGH_HOURS = 24;
/** From here on crafts are ranked by what sells, and not only by profit. */
export const ENOUGH_HOURS = 3;
export type Verdict = { label: string; tone: "good" | "ok" | "bad"; tip: string };

export function verdict(forSale: number, soldPerDay: number, watched: number): Verdict {
  if (soldPerDay === 0)
    return watched < ROUGH_HOURS ? { label: "None seen yet", tone: "ok", tip: `No sale in the ${Math.round(watched)} h watched so far` } : { label: "No sales seen", tone: "bad", tip: `No sale in the ${Math.round(watched)} h watched over the last 7 days` };
  const days = forSale / soldPerDay;
  const lasts = `What is for sale now lasts about ${lastsText(days)}`;
  if (days <= 1) return { label: "Sells fast", tone: "good", tip: lasts };
  if (days <= 3) return { label: "Sells well", tone: "good", tip: lasts };
  if (days <= 10) return { label: "Slow", tone: "ok", tip: lasts };
  return { label: "Too many for sale", tone: "bad", tip: lasts };
}

export const lastsText = (days: number) => (days < 1 / 24 ? "under an hour" : days < 2 ? `${Math.max(1, Math.round(days * 24))} h` : days > 99 ? "99+ days" : `${Math.round(days)} days`);

export const perDayText = (n: number) => (n >= 10 ? Math.round(n).toLocaleString("en-US") : n.toFixed(1).replace(/\.0$/, ""));
/** "12 an hour", or "1 every 5 h" for things that sell less often. */
export function perHourText(soldPerDay: number): string {
  if (soldPerDay <= 0) return "none";
  const hour = soldPerDay / 24;
  if (hour >= 1) return `${perDayText(hour)} an hour`;
  const every = 24 / soldPerDay;
  return every < 48 ? `1 every ${every < 1.5 ? "hour" : `${Math.round(every)} h`}` : `1 every ${Math.round(every / 24)} days`;
}
