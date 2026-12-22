import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { getDb } from "@/db";
import { findOrAddHouse } from "./houses";
import { ingest, refreshHouse, UserError } from "./ingest";
import type { PriceSummary } from "./metrics";
import { MAIN_HOUSE } from "./seed";

const breathe = () => new Promise((r) => setImmediate(r));

async function addScan(house: string, summaries: PriceSummary[], source: string, at: number, complete: boolean): Promise<boolean> {
  if (!summaries.length) return false;
  try {
    await ingest(house, { listings: [], summaries, named: [], skipped: 0 }, { source, complete, takenAt: new Date(at), refresh: false });
  } catch (e) {
    if (e instanceof UserError && e.status === 409) return false;
    throw e;
  }
  await breathe(); // let the window stay responsive between scans
  return true;
}

/** Crafting Profit's prices.db. Only real scans: that app could also make fake ones for testing. */
async function fromCraftingProfit(old: DatabaseSync) {
  const scans = old.prepare("SELECT id, ts FROM snapshots WHERE source = 'blizzard' ORDER BY ts").all() as { id: number; ts: number }[];
  const prices = old.prepare("SELECT item_id AS itemId, market, min_buyout AS minBuyout, quantity FROM prices WHERE snapshot_id = ?");
  let added = 0;
  for (const s of scans) {
    const list = (prices.all(s.id) as Pick<PriceSummary, "itemId" | "market" | "minBuyout" | "quantity">[]).map((p) => ({ ...p, median: null, listings: null }));
    if (await addScan(MAIN_HOUSE, list, "crafting-profit", s.ts * 1000, true)) added++;
  }
  if (added) refreshHouse(MAIN_HOUSE);
  return { scans: added, skipped: scans.length - added };
}

/** Another MF Bids database: scans, daily averages of older days, icons, looked-up items and watchlists. */
async function fromMfBids(old: DatabaseSync) {
  const db = getDb();
  const all = <T>(sql: string, ...p: (string | number)[]) => old.prepare(sql).all(...p) as T[];
  db.tx(() => {
    for (const i of all<{ id: number; image: Uint8Array }>("SELECT id, image FROM icons")) db.run("INSERT INTO icons (id, image) VALUES (?, ?) ON CONFLICT DO NOTHING", i.id, i.image);
    type I = { id: number; name: string; quality: string; category: string; type: string | null; slot: string | null; item_level: number | null; required_level: number | null; bind_type: string | null; tooltip: string | null; icon_id: number | null; vendor_sell: number | null };
    for (const i of all<I>("SELECT id, name, quality, category, type, slot, item_level, required_level, bind_type, tooltip, icon_id, vendor_sell FROM items"))
      db.run(
        `INSERT INTO items AS o (id, name, quality, category, type, slot, item_level, required_level, bind_type, tooltip, icon_id, vendor_sell) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET name = CASE WHEN o.name LIKE 'Item %' THEN excluded.name ELSE o.name END, category = CASE WHEN o.type IS NULL AND excluded.type IS NOT NULL THEN excluded.category ELSE o.category END,
           type = coalesce(o.type, excluded.type), slot = coalesce(o.slot, excluded.slot), tooltip = coalesce(o.tooltip, excluded.tooltip), icon_id = coalesce(o.icon_id, excluded.icon_id), vendor_sell = coalesce(o.vendor_sell, excluded.vendor_sell)`,
        i.id, i.name, i.quality, i.category, i.type, i.slot, i.item_level, i.required_level, i.bind_type, i.tooltip, i.icon_id, i.vendor_sell,
      );
  });
  let [added, skipped] = [0, 0];
  const houses = new Map<string, string>();
  for (const h of all<{ id: string; region: string; realm: string; faction: string; feed: string | null; feed_config: string | null }>("SELECT * FROM auction_houses WHERE NOT is_sample")) {
    const id = findOrAddHouse(h.region, h.realm, h.faction);
    houses.set(h.id, id);
    if (h.feed) db.run("UPDATE auction_houses SET feed = ?, feed_config = ? WHERE id = ? AND feed IS NULL", h.feed, h.feed_config, id);
    const had = new Set(db.all<{ day: string }>("SELECT DISTINCT day FROM price_daily WHERE house_id = ?", id).map((d) => d.day));
    for (const s of all<{ id: number; taken_at: number; source: string; complete: number }>("SELECT id, taken_at, source, complete FROM scan_sessions WHERE house_id = ? ORDER BY taken_at", h.id)) {
      const list = all<PriceSummary>("SELECT item_id AS itemId, market, min_buyout AS minBuyout, median, quantity, listings FROM price_snapshots WHERE session_id = ?", s.id);
      if (await addScan(id, list, s.source, s.taken_at, !!s.complete)) added++;
      else skipped++;
    }
    // The old file's daily averages also cover scans it has thinned out since, so they win for days that are new here.
    db.tx(() => {
      const cols = "item_id, day, avg_market, variance, low, high, min_buyout, avg_quantity, points, craft_profit, craft_cost, craft_points";
      for (const d of all<Record<string, string | number | null>>(`SELECT ${cols} FROM price_daily WHERE house_id = ?`, h.id))
        if (!had.has(String(d.day))) db.run(`INSERT OR REPLACE INTO price_daily (house_id, ${cols}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, ...cols.split(", ").map((c) => d[c]));
    });
    refreshHouse(id);
    await breathe();
  }
  type W = { list: string; house_id: string; item_id: number; buy_below: number | null; sell_above: number | null };
  db.tx(() => {
    for (const w of all<W>("SELECT l.name AS list, w.house_id, w.item_id, w.buy_below, w.sell_above FROM watchlist_items w JOIN watchlists l ON l.id = w.watchlist_id")) {
      const house = houses.get(w.house_id);
      if (!house) continue;
      const list = db.get<{ id: number }>("SELECT id FROM watchlists WHERE name = ?", w.list) ?? db.get<{ id: number }>("INSERT INTO watchlists (name, created_at) VALUES (?, ?) RETURNING id", w.list, Date.now())!;
      db.run("INSERT INTO watchlist_items (watchlist_id, house_id, item_id, buy_below, sell_above) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", list.id, house, w.item_id, w.buy_below, w.sell_above);
    }
  });
  return { scans: added, skipped };
}

/** Adds the price history in another database file. The file is only read. Running it again skips what is already here. */
export async function importHistory(file: string): Promise<{ scans: number; skipped: number }> {
  if (!existsSync(file)) throw new UserError("That file was not found.");
  let old: DatabaseSync | undefined;
  let tables: Set<string>;
  try {
    old = new DatabaseSync(file, { readOnly: true });
    tables = new Set((old.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name));
  } catch {
    old?.close();
    throw new UserError("That is not a price database. Choose prices.db from Crafting Profit, or mf-bids.db.");
  }
  try {
    if (tables.has("scan_sessions") && tables.has("price_snapshots")) return await fromMfBids(old);
    if (tables.has("snapshots") && tables.has("prices")) return await fromCraftingProfit(old);
    throw new UserError("That database holds no prices. Choose prices.db from Crafting Profit, or mf-bids.db.");
  } finally {
    old.close();
  }
}
