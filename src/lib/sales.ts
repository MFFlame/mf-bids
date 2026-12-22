import { gunzipSync, gzipSync } from "node:zlib";
import { getDb } from "@/db";

/** One auction as the feed lists it. left: 0 = under 30 minutes, 1 = up to 2 hours, 2 = up to 12 hours, 3 = longer. */
export type Lot = { id: number; itemId: number; unitPrice: number; quantity: number; left: number };

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** Scans further apart than this are not compared: too much could be posted and sold unseen. */
const MAX_GAP_HOURS = 3;
/** The least time an auction still had, in hours, per `left`. The first two could simply have run out, so they never count. */
const SAFE_HOURS = [0, 0.5, 2, 12];
export const SALES_DAYS = 7;

/**
 * Units sold between two scans of the same auction house. The game does not publish sales, so this reads them from what disappeared:
 * an auction that is gone (or got smaller) although it still had time left was bought or cancelled. When a cheaper one stayed
 * on sale the whole time nobody would have bought it, so that one was cancelled and is not counted.
 */
export function countSales(before: Lot[], now: Lot[], gapHours: number): Map<number, number> {
  const current = new Map(now.map((l) => [l.id, l]));
  const cheapestLeft = new Map<number, number>();
  for (const l of before) {
    if (current.has(l.id) && l.unitPrice < (cheapestLeft.get(l.itemId) ?? Infinity)) cheapestLeft.set(l.itemId, l.unitPrice);
  }
  const sold = new Map<number, number>();
  for (const l of before) {
    const still = current.get(l.id);
    const units = l.quantity - (still?.quantity ?? 0);
    if (units <= 0) continue;
    if (!still && (SAFE_HOURS[l.left] < Math.min(gapHours, 2) || l.unitPrice > (cheapestLeft.get(l.itemId) ?? Infinity))) continue;
    sold.set(l.itemId, (sold.get(l.itemId) ?? 0) + units);
  }
  return sold;
}

const FIELDS = ["id", "itemId", "unitPrice", "quantity", "left"] as const;
function pack(lots: Lot[]): Buffer {
  const a = new Float64Array(lots.length * FIELDS.length);
  FIELDS.forEach((f, n) => lots.forEach((l, i) => (a[n * lots.length + i] = l[f])));
  return gzipSync(Buffer.from(a.buffer), { level: 1 });
}
function unpack(data: Uint8Array): Lot[] {
  const raw = gunzipSync(data);
  const a = new Float64Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const n = a.length / FIELDS.length;
  return Array.from({ length: n }, (_, i) => ({ id: a[i], itemId: a[n + i], unitPrice: a[2 * n + i], quantity: a[3 * n + i], left: a[4 * n + i] }));
}

/** Compares a scan with the one before it, adds the sales to today's total and keeps the scan for next time. */
export function trackSales(house: string, lots: Lot[], at: number) {
  const db = getDb();
  const old = db.get<{ taken_at: number; lots: Uint8Array }>("SELECT taken_at, lots FROM last_lots WHERE house_id = ?", house);
  if (old && old.taken_at >= at) return; // the feed has nothing newer yet
  const gap = old ? (at - old.taken_at) / HOUR : Infinity;
  db.tx(() => {
    if (old && gap <= MAX_GAP_HOURS) {
      const day = new Date(at).toISOString().slice(0, 10);
      db.run("INSERT INTO sales_watched AS w (house_id, day, hours) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET hours = w.hours + excluded.hours", house, day, gap);
      for (const [item, units] of countSales(unpack(old.lots), lots, gap))
        db.run("INSERT INTO sales_daily AS s (house_id, day, item_id, sold) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET sold = s.sold + excluded.sold", house, day, item, units);
    }
    db.run("INSERT INTO last_lots (house_id, taken_at, lots) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET taken_at = excluded.taken_at, lots = excluded.lots", house, at, pack(lots));
  });
}

/** The first day that counts towards the current rate. */
export function salesSince(house: string): string {
  const last = getDb().get<{ d: string | null }>("SELECT max(day) AS d FROM sales_watched WHERE house_id = ?", house)?.d;
  return last ? new Date(Date.parse(last) - (SALES_DAYS - 1) * DAY).toISOString().slice(0, 10) : "";
}
/** Hours of auctions compared in the last 7 days; 0 = no sales known yet. */
export const hoursWatched = (house: string) => getDb().get<{ h: number | null }>("SELECT sum(hours) AS h FROM sales_watched WHERE house_id = ? AND day >= ?", house, salesSince(house))?.h ?? 0;

export function soldUnits(house: string): Map<number, number> {
  return new Map(
    getDb().all<{ item_id: number; n: number }>("SELECT item_id, sum(sold) AS n FROM sales_daily WHERE house_id = ? AND day >= ? GROUP BY item_id", house, salesSince(house)).map((r) => [r.item_id, r.n]),
  );
}
export const perDay = (sold: number | null | undefined, hours: number) => (hours > 0 ? ((sold ?? 0) / hours) * 24 : null);
