import { getDb, json } from "@/db";
import { feeds } from "./adapters/feeds";
import type { AuctionData, FeedConfig } from "./adapters/types";
import { craftAt } from "./craft-data";
import { enrich } from "./enrich";
import { flags, summarize, type PriceSummary } from "./metrics";
import { trackSales } from "./sales";
import { feesFor } from "./settings";

/** Every scan is kept this long, then one per 6 hours, and after KEEP_POINTS_DAYS only the daily averages. */
export const KEEP_ALL_DAYS = 8;
export const KEEP_POINTS_DAYS = 35;
const MAX_COPPER = 10_000_000 * 10_000;
const DAY = 86400_000;

export class UserError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type IngestResult = { sessionId: number; items: number; listings: number; skipped: number; unknownNames: string[]; takenAt: string };
const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Turn item names into numbers. A name that fits no item, or several, is left out and reported. */
function resolveNames(named: AuctionData["named"]) {
  const ids = new Map<string, number | null>();
  const db = getDb();
  for (const { name } of named) {
    const key = name.toLowerCase();
    if (ids.has(key)) continue;
    const found = db.all<{ id: number }>("SELECT id FROM items WHERE lower(name) = ? AND NOT unobtainable LIMIT 2", key);
    ids.set(key, found.length === 1 ? found[0].id : null);
  }
  const listings = named.flatMap((n) => {
    const itemId = ids.get(n.name.toLowerCase());
    return itemId ? [{ itemId, unitPrice: n.unitPrice, quantity: n.quantity }] : [];
  });
  return { listings, unknown: [...new Set(named.filter((n) => !ids.get(n.name.toLowerCase())).map((n) => n.name))] };
}

export async function ingest(
  houseId: string,
  data: AuctionData,
  opts: { source: string; complete?: boolean; takenAt?: Date; refresh?: boolean },
): Promise<IngestResult> {
  const db = getDb();
  const at = (opts.takenAt ?? data.takenAt ?? new Date()).getTime();
  const complete = opts.complete ?? true;
  if (at > Date.now() + 3600_000) throw new UserError("The scan time is in the future.");
  if (at < Date.UTC(2004, 0, 1)) throw new UserError("The scan time is not valid.");
  const house = db.get<{ realm: string; faction: string }>("SELECT realm, faction FROM auction_houses WHERE id = ?", houseId);
  if (!house) throw new UserError("Unknown auction house.", 404);

  const { listings: fromNames, unknown } = resolveNames(data.named);
  const byId = new Map<number, PriceSummary>();
  for (const p of [...data.summaries, ...summarize([...data.listings, ...fromNames])]) byId.set(p.itemId, p);
  const prices = [...byId.values()].filter((p) => p.market > 0 && p.minBuyout > 0 && p.market < MAX_COPPER && p.minBuyout < MAX_COPPER && p.quantity < 2 ** 31);
  if (!prices.length) throw new UserError("None of the items in this scan are known, so nothing was saved.");
  const listings = prices.reduce((n, p) => n + (p.listings ?? 0), 0);
  const craft = craftAt(houseId, prices, complete, feesFor(house.faction));
  const day = utcDay(at);

  const sessionId = db.tx(() => {
    const session = db.get<{ id: number }>(
      `INSERT INTO scan_sessions (house_id, realm, faction, taken_at, source, listings, item_count, complete) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`,
      houseId, house.realm, house.faction, at, opts.source, listings, prices.length, complete,
    );
    if (!session) throw new UserError("A scan from this exact time is already saved.", 409);
    for (const p of prices) {
      const c = craft.get(p.itemId);
      const [cost, profit] = [c?.cost ?? null, c?.profit ?? null];
      // An item the catalog does not know yet still gets a price; its name is looked up when it is opened.
      db.run("INSERT INTO items (id, name) VALUES (?, 'Item ' || ?) ON CONFLICT DO NOTHING", p.itemId, p.itemId);
      db.run(
        "INSERT INTO price_snapshots (item_id, session_id, min_buyout, market, median, quantity, listings, craft_cost, craft_profit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        p.itemId, session.id, p.minBuyout, p.market, p.median, p.quantity, p.listings, cost, profit,
      );
      // Running average and variance (Welford), so a day can be updated without its older scans.
      db.run(
        `INSERT INTO price_daily AS d (house_id, item_id, day, avg_market, variance, low, high, min_buyout, avg_quantity, points, craft_profit, craft_cost, craft_points)
         VALUES (?1, ?2, ?3, ?4, 0, ?4, ?4, ?5, ?6, 1, ?7, ?8, ?7 IS NOT NULL)
         ON CONFLICT DO UPDATE SET
           avg_market = d.avg_market + (excluded.avg_market - d.avg_market) / (d.points + 1),
           variance = (d.points * d.variance + (excluded.avg_market - d.avg_market) * (excluded.avg_market - d.avg_market) * d.points / (d.points + 1.0)) / (d.points + 1),
           low = min(d.low, excluded.low), high = max(d.high, excluded.high), min_buyout = min(d.min_buyout, excluded.min_buyout),
           avg_quantity = d.avg_quantity + (excluded.avg_quantity - d.avg_quantity) / (d.points + 1), points = d.points + 1,
           craft_profit = CASE WHEN excluded.craft_points THEN coalesce(d.craft_profit, 0) + (excluded.craft_profit - coalesce(d.craft_profit, 0)) / (d.craft_points + 1) ELSE d.craft_profit END,
           craft_cost = CASE WHEN excluded.craft_points THEN coalesce(d.craft_cost, 0) + (excluded.craft_cost - coalesce(d.craft_cost, 0)) / (d.craft_points + 1) ELSE d.craft_cost END,
           craft_points = d.craft_points + excluded.craft_points`,
        houseId, p.itemId, day, p.market, p.minBuyout, p.quantity, profit, cost,
      );
    }
    return session.id;
  });
  if (data.lots && data.lotsAt && complete) trackSales(houseId, data.lots, data.lotsAt.getTime());
  if (opts.refresh !== false) refreshHouse(houseId);
  return { sessionId, items: prices.length, listings, skipped: data.skipped + unknown.length, unknownNames: unknown.slice(0, 20), takenAt: new Date(at).toISOString() };
}

type Latest = {
  item_id: number; session_id: number; taken_at: number; market: number; min_buyout: number; median: number | null; quantity: number; listings: number | null;
  vendor_sell: number | null; avg7: number | null; avg30: number | null; variance: number | null; mean_square: number | null; days: number | null;
};

/** Rebuild current prices, averages and flags for one auction house, thin out old scans, then check its alerts. */
export function refreshHouse(houseId: string) {
  const db = getDb();
  const ref = db.get<{ last: number | null; full: number | null; faction: string }>(
    `SELECT max(s.taken_at) AS last, max(CASE WHEN s.complete THEN s.taken_at END) AS full, h.faction FROM auction_houses h LEFT JOIN scan_sessions s ON s.house_id = h.id WHERE h.id = ?`,
    houseId,
  );
  if (!ref?.last) return void db.run("DELETE FROM current_prices WHERE house_id = ?", houseId);
  const last = ref.last;
  const fees = feesFor(ref.faction);
  db.tx(() => {
    const latest = db.all<Latest>(
      `WITH recent AS (SELECT id, taken_at FROM scan_sessions WHERE house_id = ?1 AND taken_at >= ?2),
       newest AS (SELECT p.item_id, p.session_id, r.taken_at, p.market, p.min_buyout, p.median, p.quantity, p.listings,
           row_number() OVER (PARTITION BY p.item_id ORDER BY r.taken_at DESC) AS n
         FROM recent r CROSS JOIN price_snapshots p ON p.session_id = r.id),
       hist AS (SELECT item_id, avg(CASE WHEN day > ?4 THEN avg_market END) AS avg7, avg(avg_market) AS avg30, avg(variance) AS variance, avg(avg_market * avg_market) AS mean_square, count(*) AS days
         FROM price_daily WHERE house_id = ?1 AND day > ?3 AND day <= ?5 GROUP BY item_id)
       SELECT n.*, i.vendor_sell, h.avg7, h.avg30, h.variance, h.mean_square, h.days
       FROM newest n JOIN items i ON i.id = n.item_id LEFT JOIN hist h ON h.item_id = n.item_id WHERE n.n = 1`,
      houseId, ref.full ?? 0, utcDay(last - 30 * DAY), utcDay(last - 7 * DAY), utcDay(last),
    );
    db.run("DELETE FROM current_prices WHERE house_id = ?", houseId);
    for (const p of latest) {
      const days = p.days ?? 0;
      // Swing between days plus swing within days, as a share of the average price.
      const spread = days > 1 && p.avg30 ? Math.sqrt(p.variance! + Math.max(0, p.mean_square! - p.avg30 ** 2)) / p.avg30 : null;
      const f = flags({ market: p.market, minBuyout: p.min_buyout, median: p.median, avg7: p.avg7, volatility: spread, historyDays: days, vendorSell: p.vendor_sell }, fees);
      db.run(
        `INSERT INTO current_prices (house_id, item_id, taken_at, market, min_buyout, median, quantity, listings, avg_7d, avg_30d, volatility, history_days, is_deal, is_flip, is_vendor_flip, flip_profit)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        houseId, p.item_id, p.taken_at, p.market, p.min_buyout, p.median, p.quantity, p.listings, p.avg7 && Math.round(p.avg7), p.avg30 && Math.round(p.avg30), spread, days,
        f.isDeal, f.isFlip, f.isVendorFlip, f.flipProfit,
      );
      if (f.flipProfit != null && p.taken_at === last) db.run("UPDATE price_snapshots SET flip_profit = ? WHERE item_id = ? AND session_id = ?", f.flipProfit, p.item_id, p.session_id);
    }
    const old = db.all<{ id: number }>(
      `SELECT id FROM scan_sessions WHERE house_id = ?1 AND taken_at < ?2 AND (taken_at < ?3 OR (taken_at < ?4 AND id NOT IN (
         SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY taken_at / 21600000 ORDER BY taken_at) AS n FROM scan_sessions WHERE house_id = ?1) WHERE n = 1)))`,
      houseId, ref.full ?? 0, last - KEEP_POINTS_DAYS * DAY, last - KEEP_ALL_DAYS * DAY,
    );
    for (const s of old) db.run("DELETE FROM price_snapshots WHERE session_id = ?", s.id);
  });
  checkAlerts(houseId);
}

/** One alert each time a price crosses a target. It ends when the price moves back, and can then fire again. */
export function checkAlerts(houseId: string) {
  const db = getDb();
  type Row = { id: number; buy_below: number | null; sell_above: number | null; min_buyout: number | null; market: number | null; open_buy: number | null; open_sell: number | null };
  db.tx(() => {
    const rows = db.all<Row>(
      `SELECT w.id, w.buy_below, w.sell_above, c.min_buyout, c.market,
         (SELECT id FROM alerts WHERE watchlist_item_id = w.id AND kind = 'buy' AND ended_at IS NULL) AS open_buy,
         (SELECT id FROM alerts WHERE watchlist_item_id = w.id AND kind = 'sell' AND ended_at IS NULL) AS open_sell
       FROM watchlist_items w LEFT JOIN current_prices c ON c.house_id = w.house_id AND c.item_id = w.item_id WHERE w.house_id = ?`,
      houseId,
    );
    const step = (id: number, kind: string, price: number | null, target: number | null, hit: boolean, open: number | null) => {
      if (hit && !open) db.run("INSERT INTO alerts (watchlist_item_id, kind, price, target, created_at) VALUES (?, ?, ?, ?, ?)", id, kind, price, target, Date.now());
      if (!hit && open) db.run("UPDATE alerts SET ended_at = ? WHERE id = ?", Date.now(), open);
    };
    for (const r of rows) {
      step(r.id, "buy", r.min_buyout, r.buy_below, r.min_buyout != null && r.buy_below != null && r.min_buyout <= r.buy_below, r.open_buy);
      step(r.id, "sell", r.market, r.sell_above, r.market != null && r.sell_above != null && r.market >= r.sell_above, r.open_sell);
    }
  });
}

export function markAlertsSeen(ids: number[]) {
  const db = getDb();
  db.tx(() => ids.forEach((id) => db.run("UPDATE alerts SET seen = 1 WHERE id = ?", id)));
}

const running = new Map<string, Promise<IngestResult>>();

/** Fetch a fresh scan from the house's live feed. Two requests at once share one fetch. */
export async function fetchFeed(houseId: string): Promise<IngestResult> {
  const busy = running.get(houseId);
  if (busy) return busy;
  const job = (async () => {
    const house = getDb().get<{ feed: string | null; feed_config: string | null }>("SELECT feed, feed_config FROM auction_houses WHERE id = ?", houseId);
    if (!house) throw new UserError("Unknown auction house.", 404);
    const feed = house.feed ? feeds[house.feed] : undefined;
    if (!feed) throw new UserError("This auction house has no live feed. Upload a scan instead.");
    const problem = feed.problem();
    if (problem) throw new UserError(problem, 503);
    let data: AuctionData;
    try {
      data = await feed.fetch(json<FeedConfig>(house.feed_config) ?? {});
    } catch (e) {
      throw new UserError(`${feed.label}: ${(e as Error).message}`, 502);
    }
    const result = await ingest(houseId, data, { source: feed.id });
    if (feed.id === "blizzard") void enrich(houseId); // in the background; prices are already saved
    return result;
  })().finally(() => running.delete(houseId));
  running.set(houseId, job);
  return job;
}

/** Hourly refresh for every auction house whose live feed is ready. Sample data is left alone. */
export async function refreshDueFeeds(everyMs = 3600_000) {
  const houses = getDb().all<{ id: string; feed: string | null; last: number | null }>(
    "SELECT id, feed, (SELECT max(taken_at) FROM scan_sessions WHERE house_id = h.id AND source = h.feed) AS last FROM auction_houses h WHERE NOT is_sample",
  );
  for (const h of houses) {
    if (!h.feed || !feeds[h.feed] || feeds[h.feed].problem()) continue;
    if (h.last && Date.now() - h.last < everyMs - 60_000) continue;
    await fetchFeed(h.id).then(
      (r) => console.log(`${h.id}: ${r.items} items saved.`),
      (e: Error) => console.warn(`${h.id}: ${e.message}`),
    );
  }
}
