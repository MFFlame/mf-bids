/** npm run migrate:v0.1
 *  Moves the data of version 0.1 (built-in PostgreSQL in data/pg) into the new SQLite file data/local/mf-bids.db.
 *  data/pg is only read and stays where it is. Close version 0.1 first. Running it again skips what is already moved. */
import { existsSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { closeDb, dataFolder, getDb } from "@/db";
import { findOrAddHouse } from "@/lib/houses";
import { ingest, refreshHouse, UserError } from "@/lib/ingest";
import type { PriceSummary } from "@/lib/metrics";
import { prepareDatabase } from "@/lib/seed";

const from = process.argv[2] ?? "data/pg";
if (!existsSync(`${from}/PG_VERSION`)) {
  console.error(`No version 0.1 data in ${from}. Nothing to do.`);
  process.exit(1);
}
const old = await PGlite.create(from);
const rows = async <T>(sql: string, params: unknown[] = []) => (await old.query<T>(sql, params)).rows;
await prepareDatabase();
const db = getDb();

// Pictures and item details that version 0.1 already looked up, so they are not fetched again.
const icons = await rows<{ id: number; image: Uint8Array }>("select id, image from icons");
type Old = { id: number; name: string; quality: string; category: string; type: string | null; slot: string | null; item_level: number | null; required_level: number | null; bind_type: string | null; tooltip: unknown; icon_id: number | null; vendor_sell: string | number | null };
const items = await rows<Old>("select id, name, quality, category, type, slot, item_level, required_level, bind_type, tooltip, icon_id, vendor_sell from items");
db.tx(() => {
  for (const i of icons) db.run("INSERT INTO icons (id, image) VALUES (?, ?) ON CONFLICT DO NOTHING", i.id, new Uint8Array(i.image));
  for (const i of items)
    db.run(
      `INSERT INTO items AS o (id, name, quality, category, type, slot, item_level, required_level, bind_type, tooltip, icon_id, vendor_sell) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET name = excluded.name, quality = excluded.quality, category = excluded.category, type = excluded.type, slot = excluded.slot, item_level = excluded.item_level,
         required_level = excluded.required_level, bind_type = excluded.bind_type, tooltip = coalesce(excluded.tooltip, o.tooltip), icon_id = coalesce(excluded.icon_id, o.icon_id), vendor_sell = excluded.vendor_sell`,
      i.id, i.name, i.quality, i.category, i.type, i.slot, i.item_level, i.required_level, i.bind_type, i.tooltip == null ? null : JSON.stringify(i.tooltip), i.icon_id, i.vendor_sell == null ? null : Number(i.vendor_sell),
    );
});

let [moved, skipped, prices] = [0, 0, 0];
for (const h of await rows<{ id: string; region: string; realm: string; faction: string; feed: string | null; feed_config: unknown }>("select * from auction_houses where not is_sample")) {
  const house = findOrAddHouse(h.region, h.realm, h.faction);
  if (h.feed) db.run("UPDATE auction_houses SET feed = ?, feed_config = ? WHERE id = ? AND feed IS NULL", h.feed, JSON.stringify(h.feed_config), house);
  for (const s of await rows<{ id: number; taken_at: Date; source: string; complete: boolean }>("select id, taken_at, source, complete from snapshots where house_id = $1 order by taken_at", [h.id])) {
    const list = (await rows<Record<string, string | number | null>>("select item_id, market, min_buyout, median, quantity, listings from price_points where snapshot_id = $1", [s.id])).map(
      (p): PriceSummary => ({ itemId: Number(p.item_id), market: Number(p.market), minBuyout: Number(p.min_buyout), median: p.median == null ? null : Number(p.median), quantity: Number(p.quantity), listings: p.listings == null ? null : Number(p.listings) }),
    );
    if (!list.length) continue;
    try {
      const r = await ingest(house, { listings: [], summaries: list, named: [], skipped: 0 }, { source: s.source, complete: s.complete, takenAt: s.taken_at, refresh: false });
      moved++;
      prices += r.items;
    } catch (e) {
      if (!(e instanceof UserError && e.status === 409)) throw e;
      skipped++;
    }
  }
  refreshHouse(house);
  type W = { name: string; item_id: number; buy_below: string | null; sell_above: string | null };
  for (const w of await rows<W>("select l.name, w.item_id, w.buy_below, w.sell_above from watchlist_items w join watchlists l on l.id = w.watchlist_id where w.house_id = $1", [h.id])) {
    const list = db.get<{ id: number }>("SELECT id FROM watchlists WHERE name = ?", w.name) ?? db.get<{ id: number }>("INSERT INTO watchlists (name, created_at) VALUES (?, ?) RETURNING id", w.name, Date.now())!;
    db.run("INSERT INTO watchlist_items (watchlist_id, house_id, item_id, buy_below, sell_above) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", list.id, house, w.item_id, w.buy_below && Number(w.buy_below), w.sell_above && Number(w.sell_above));
  }
}
await old.close();
db.raw.exec("PRAGMA wal_checkpoint(TRUNCATE)");
closeDb();
console.log(`Moved ${moved} scans with ${prices.toLocaleString("en-US")} prices into ${dataFolder()}. ${skipped} were already there.`);
