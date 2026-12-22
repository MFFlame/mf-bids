import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { assets, getDb } from "@/db";
import { random, sampleListings, samplePrices } from "./adapters/feeds/mock";
import { clearRecipes } from "./craft-data";
import { ingest, refreshHouse } from "./ingest";
import { addWatchlist, watchItem } from "./queries";
import { hoursWatched } from "./sales";
import { getValue, setValue } from "./settings";

export const SAMPLE_HOUSE = "sample-horde";
export const MAIN_HOUSE = "eu-normal-horde";
export const MAIN_REALM = "Normal ruleset";

type Json = string | number | null | undefined;
type CatalogItem = {
  id: number; name: string; quality?: string; category?: string; type?: string; slot?: string; classes?: string[]; ilvl?: number; req?: number; bind?: string; stats?: unknown; tip?: unknown;
  icon?: number; sell?: number; buy?: number; gone?: boolean;
};
type Catalog = {
  items: CatalogItem[];
  sources: { item: number; kind: string; name?: string; location?: string; chance?: number; side?: string; note?: string; price?: number; ref?: number }[];
  recipes: { id: number; name: string; item: number; profession: string; makes: number; plan?: number; requires?: string[]; learn?: string; gone?: string; skill?: number; about?: boolean; trainer?: boolean; reagents: [number, number][] }[];
};
const text = (v: unknown): Json => (v == null ? null : JSON.stringify(v));

/** Bundled items, sources, recipes and icons. Safe to run again: prices, watchlists and looked-up details stay. */
export function seedCatalog() {
  const db = getDb();
  const c = JSON.parse(gunzipSync(readFileSync(assets("data", "catalog.json.gz"))).toString("utf8")) as Catalog;
  const pictures = Object.entries(JSON.parse(gunzipSync(readFileSync(assets("data", "icons.json.gz"))).toString("utf8")) as Record<string, string>);
  db.tx(() => {
    for (const i of c.items)
      db.run(
        `INSERT INTO items AS o (id, name, quality, category, type, slot, classes, item_level, required_level, bind_type, stats, tooltip, icon_id, vendor_sell, vendor_buy, unobtainable)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET name = excluded.name, quality = excluded.quality, unobtainable = excluded.unobtainable, classes = excluded.classes, stats = excluded.stats, vendor_buy = excluded.vendor_buy,
           category = CASE WHEN excluded.type IS NULL AND o.type IS NOT NULL THEN o.category ELSE excluded.category END, type = coalesce(excluded.type, o.type), slot = coalesce(excluded.slot, o.slot),
           item_level = coalesce(excluded.item_level, o.item_level), required_level = coalesce(excluded.required_level, o.required_level), bind_type = coalesce(excluded.bind_type, o.bind_type),
           tooltip = coalesce(excluded.tooltip, o.tooltip), icon_id = coalesce(excluded.icon_id, o.icon_id), vendor_sell = coalesce(excluded.vendor_sell, o.vendor_sell)`,
        i.id, i.name, i.quality ?? "COMMON", i.category ?? "Miscellaneous", i.type, i.slot, text(i.classes), i.ilvl, i.req, i.bind, text(i.stats), text(i.tip), i.icon, i.sell, i.buy, !!i.gone,
      );
    db.run("DELETE FROM item_sources");
    for (const s of c.sources)
      db.run("INSERT INTO item_sources (item_id, kind, name, location, chance, side, note, price, ref_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", s.item, s.kind, s.name, s.location, s.chance, s.side, s.note, s.price, s.ref);
    db.run("DELETE FROM recipes");
    for (const r of c.recipes) {
      db.run("INSERT INTO recipes (id, name, item_id, profession, makes, plan_item_id, requires, learn, unavailable_reason, skill, skill_about, trainer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        r.id, r.name, r.item, r.profession, r.makes, r.plan, JSON.stringify(r.requires ?? []), r.learn, r.gone, r.skill, !!r.about, !!r.trainer);
      for (const [item, count] of r.reagents)
        db.run("INSERT INTO recipe_reagents (recipe_id, item_id, count) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET count = count + excluded.count", r.id, item, count);
    }
    for (const [id, image] of pictures) db.run("INSERT INTO icons (id, image) VALUES (?, ?) ON CONFLICT DO NOTHING", Number(id), Buffer.from(image, "base64"));
    const house = "INSERT INTO auction_houses (id, region, realm, faction, feed, feed_config, is_sample) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING";
    db.run(house, MAIN_HOUSE, "EU", MAIN_REALM, "Horde", "blizzard", JSON.stringify({ region: "eu", ruleset: 2, auctionHouse: 114 }), 0);
    db.run(house, SAMPLE_HOUSE, "Sample", "Demo data (made up)", "Horde", "mock", null, 1);
  });
  clearRecipes();
  return { items: c.items.length, sources: c.sources.length, recipes: c.recipes.length, icons: pictures.length };
}

/** 14 days of made-up scans, one every 4 hours, plus a watchlist to look at. */
export async function seedSample(days = 14, everyHours = 4) {
  const db = getDb();
  for (const t of ["scan_sessions", "price_daily", "current_prices", "sales_watched", "sales_daily"]) db.run(`DELETE FROM ${t} WHERE house_id = ?`, SAMPLE_HOUSE);
  const end = Math.floor(Date.now() / 3600_000) * 3600_000;
  const steps = (days * 24) / everyHours;
  for (let i = steps; i >= 0; i--) {
    const takenAt = new Date(end - i * everyHours * 3600_000);
    await ingest(SAMPLE_HOUSE, { listings: sampleListings(takenAt), summaries: [], named: [], skipped: 0 }, { source: "sample", takenAt, refresh: false });
  }
  db.tx(() => {
    for (let d = 1; d <= 7; d++) {
      const day = new Date(end - d * 86400_000).toISOString().slice(0, 10);
      db.run("INSERT INTO sales_watched (house_id, day, hours) VALUES (?, ?, 24)", SAMPLE_HOUSE, day);
      for (const [item, , units] of samplePrices())
        db.run("INSERT INTO sales_daily (house_id, day, item_id, sold) VALUES (?, ?, ?, ?)", SAMPLE_HOUSE, day, item, Math.round(units * random(item)() * (0.5 + random(item * 31 + d)())));
    }
  });
  refreshHouse(SAMPLE_HOUSE);
  if (!db.get("SELECT 1 FROM watchlists")) {
    const list = addWatchlist("My watchlist");
    const some = db.all<{ id: number; m: number }>("SELECT item_id AS id, market AS m FROM current_prices WHERE house_id = ? ORDER BY market DESC LIMIT 4", SAMPLE_HOUSE);
    for (const [n, p] of some.entries()) await watchItem(list.id, SAMPLE_HOUSE, p.id, { buyBelow: Math.round(p.m * (n ? 0.8 : 1.2)), sellAbove: Math.round(p.m * 1.3) });
  }
  return steps + 1;
}

/** Runs at every start: fills a new database, and loads the catalog again when an update brought a new one. */
export async function prepareDatabase() {
  const hash = createHash("sha1").update(readFileSync(assets("data", "catalog.json.gz"))).update(readFileSync(assets("data", "icons.json.gz"))).digest("hex");
  if (getValue("catalog") !== hash) {
    seedCatalog();
    setValue("catalog", hash);
  }
  // Demo data from before version 1.2 has no sales in it.
  if (!getValue("sampleLoaded") || !hoursWatched(SAMPLE_HOUSE)) {
    await seedSample();
    setValue("sampleLoaded", true);
  }
}
