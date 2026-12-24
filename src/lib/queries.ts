import { getDb, json, type Param, type TooltipLine } from "@/db";
import { feeds } from "./adapters/feeds";
import { computeMargin, unitCosts, type CraftRecipe, type Margin } from "./craft";
import { craftItems, loadRecipes } from "./craft-data";
import { waitHours } from "./cooldowns";
import { ENOUGH_HOURS } from "./demand";
import { checkAlerts, UserError } from "./ingest";
import { wornBy, type ClassName } from "./gear";
import { hoursWatched, perDay, salesSince, soldUnits } from "./sales";
import { feesFor } from "./settings";

const iso = (t: number | null) => (t == null ? null : new Date(t).toISOString());
const DAY = 86400_000;

/** The auction house asked for, or the first real one with prices, or the sample one. */
export async function houseOr(id?: string | null): Promise<string> {
  if (id) {
    const h = getDb().get<{ id: string }>("SELECT id FROM auction_houses WHERE id = ?", id);
    if (!h) throw new UserError("Unknown auction house.", 404);
    return h.id;
  }
  const all = await listHouses();
  const first = all.find((h) => !h.isSample && h.lastScan) ?? all.find((h) => h.isSample) ?? all[0];
  if (!first) throw new UserError("The database is empty. Restart MF Bids to fill it.", 503);
  return first.id;
}
const feesOf = (house: string) => feesFor(getDb().get<{ faction: string }>("SELECT faction FROM auction_houses WHERE id = ?", house)?.faction ?? "");

export async function listHouses() {
  type Row = { id: string; region: string; realm: string; faction: string; feed: string | null; is_sample: number; last: number | null; scans: number };
  return getDb()
    .all<Row>("SELECT h.*, max(s.taken_at) AS last, count(s.id) AS scans FROM auction_houses h LEFT JOIN scan_sessions s ON s.house_id = h.id GROUP BY h.id ORDER BY h.is_sample, h.id")
    .map((h) => ({
      id: h.id, region: h.region, realm: h.realm, faction: h.faction, feed: h.feed, isSample: !!h.is_sample, lastScan: iso(h.last), scans: h.scans,
      feedLabel: h.feed ? (feeds[h.feed]?.label ?? null) : null, feedProblem: h.feed ? (feeds[h.feed]?.problem() ?? null) : "Upload only",
    }));
}

const PRICE = "c.taken_at, c.market, c.min_buyout, c.median, c.quantity, c.listings, c.avg_7d, c.avg_30d, c.volatility, c.history_days, c.is_deal, c.is_flip, c.is_vendor_flip, c.flip_profit";
const BRIEF = "i.id, i.name, i.quality, i.category, i.type, i.slot, i.icon_id, i.item_level, i.required_level, i.vendor_sell, i.vendor_buy, i.unobtainable";
type Row = Record<string, never> & {
  id: number; name: string; quality: string; category: string; type: string | null; slot: string | null; icon_id: number | null; item_level: number | null; required_level: number | null;
  vendor_sell: number | null; vendor_buy: number | null; unobtainable: number; taken_at: number | null; market: number; min_buyout: number; median: number | null; quantity: number;
  listings: number | null; avg_7d: number | null; avg_30d: number | null; volatility: number | null; history_days: number; is_deal: number; is_flip: number; is_vendor_flip: number; flip_profit: number | null;
};
const toItem = (r: Row) => ({
  id: r.id, name: r.name, quality: r.quality, category: r.category, type: r.type, slot: r.slot, iconId: r.icon_id, itemLevel: r.item_level, requiredLevel: r.required_level,
  vendorSell: r.vendor_sell, vendorBuy: r.vendor_buy, unobtainable: !!r.unobtainable,
  price: r.taken_at == null ? null : {
    takenAt: iso(r.taken_at)!, market: r.market, minBuyout: r.min_buyout, median: r.median, quantity: r.quantity, listings: r.listings, avg7: r.avg_7d, avg30: r.avg_30d,
    volatility: r.volatility, historyDays: r.history_days, isDeal: !!r.is_deal, isFlip: !!r.is_flip, isVendorFlip: !!r.is_vendor_flip, flipProfit: r.flip_profit,
  },
});

export type ItemQuery = {
  house: string; q?: string; slot?: string; category?: string; quality?: string; cls?: ClassName; profession?: string; kind?: "crafted" | "materials" | "recipes"; flag?: "deal" | "flip" | "vendor"; listed?: boolean;
  sort?: "name" | "market" | "quantity" | "sold" | "change" | "flip" | "vendor" | "volatility"; dir?: "asc" | "desc"; page?: number; size?: number;
};
const SORTS = {
  name: "lower(i.name)", market: "c.market", quantity: "c.quantity", sold: "s.sold", flip: "c.flip_profit", volatility: "c.volatility", vendor: "i.vendor_sell - c.min_buyout",
  change: "1.0 * c.min_buyout / nullif(c.avg_7d, 0)",
};
const KINDS = {
  crafted: "SELECT item_id FROM recipes WHERE profession = ? AND unavailable_reason IS NULL",
  materials: "SELECT g.item_id FROM recipe_reagents g JOIN recipes r ON r.id = g.recipe_id WHERE r.profession = ? AND r.unavailable_reason IS NULL",
  recipes: "SELECT plan_item_id FROM recipes WHERE profession = ? AND plan_item_id IS NOT NULL AND unavailable_reason IS NULL",
};
const FLAGS = { deal: "c.is_deal = 1", flip: "c.is_flip = 1", vendor: "c.is_vendor_flip = 1" };

export async function searchItems(o: ItemQuery) {
  const db = getDb();
  const size = o.size ?? 50;
  const q = o.q?.trim().toLowerCase();
  const number = q ? (/^#?(\d{1,9})$/.exec(q)?.[1] ?? /[/=:](\d{1,9})(?:[/:?&#]|$)/.exec(q)?.[1]) : undefined;
  const where: string[] = [];
  const args: Param[] = [];
  const add = (sql: string, ...p: Param[]) => {
    where.push(sql);
    args.push(...p);
  };
  if (number) add("i.id = ?", Number(number));
  else {
    if (q) add("instr(lower(i.name), ?) > 0", q);
    add("(NOT i.unobtainable OR c.market IS NOT NULL)");
  }
  if (o.slot) add("i.slot = ?", o.slot);
  if (o.category) add("i.category = ?", o.category);
  if (o.quality) add("i.quality = ?", o.quality);
  if (o.cls) {
    const [sql, values] = wornBy(o.cls);
    // Next to a profession, things every class can use stay: potions, bags, materials.
    add(o.profession ? `(i.classes IS NULL OR ${sql})` : sql, ...values);
  }
  if (o.profession) {
    const kinds = o.kind ? [KINDS[o.kind]] : Object.values(KINDS);
    add(`i.id IN (${kinds.join(" UNION ")})`, ...kinds.map(() => o.profession));
  }
  if (o.flag) add(FLAGS[o.flag]);
  if (o.listed) add("c.market IS NOT NULL");
  const watched = hoursWatched(o.house);
  const from = `FROM items i LEFT JOIN current_prices c ON c.item_id = i.id AND c.house_id = ?
    LEFT JOIN (SELECT item_id, sum(sold) AS sold FROM sales_daily WHERE house_id = ? AND day >= ? GROUP BY item_id) s ON s.item_id = i.id WHERE ${where.join(" AND ") || "1"}`;
  const exact = q && !number ? "(lower(i.name) = ?) DESC, " : "";
  const sales: Param[] = [o.house, salesSince(o.house)];
  const list = db.all<Row & { sold: number | null }>(
    `SELECT ${BRIEF}, ${PRICE}, s.sold ${from} ORDER BY ${exact}${SORTS[o.sort ?? "name"]} ${o.dir === "desc" ? "DESC" : "ASC"} NULLS LAST, i.id LIMIT ? OFFSET ?`,
    o.house, ...sales, ...args, ...(exact ? [q] : []), size, ((o.page ?? 1) - 1) * size,
  );
  const total = db.get<{ n: number }>(`SELECT count(*) AS n ${from}`, o.house, ...sales, ...args)!.n;
  return { items: list.map((r) => ({ ...toItem(r), soldPerDay: perDay(r.sold, watched) })), watched, total, page: o.page ?? 1, size };
}

type Filters = Record<"categories" | "slots" | "professions" | "classes" | "qualities", string[]>;
let options: { items: number; value: Filters } | undefined;
/** Asked for every few seconds, so it is kept until the number of items changes. */
export async function filterOptions(): Promise<Filters> {
  const items = getDb().get<{ n: number }>("SELECT count(*) AS n FROM items")!.n;
  if (options?.items === items) return options.value;
  const list = (sql: string) => getDb().all<{ v: string }>(sql).map((r) => r.v);
  const value = {
    categories: list("SELECT DISTINCT category AS v FROM items ORDER BY 1"), slots: list("SELECT DISTINCT slot AS v FROM items WHERE slot IS NOT NULL ORDER BY 1"),
    professions: list("SELECT DISTINCT profession AS v FROM recipes ORDER BY 1"), classes: list("SELECT DISTINCT j.value AS v FROM items, json_each(items.classes) j ORDER BY 1"),
    qualities: ["POOR", "COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY"],
  };
  options = { items, value };
  return value;
}

export const MARGIN_SORTS = ["profit", "margin", "change", "sold", "daily", "name", "cost", "get", "quantity"] as const;
export type MarginSort = (typeof MARGIN_SORTS)[number];
export type MarginQuery = {
  house: string; profession?: string; cls?: ClassName; q?: string; craftMaterials?: boolean; reliable?: boolean; minProfit?: number; sort?: MarginSort; dir?: "asc" | "desc"; limit?: number; all?: boolean;
  /** Keeps only the recipes this says yes to. */
  only?: (r: CraftRecipe) => boolean;
};
/** change: today's profit against its average over the 7 days before, for one craft. */
export type MarginRow = Margin & {
  change: number | null;
  /** Items sold per day, by everyone together. Null while no sales are known. */
  sold: number | null;
  /** Hours before the same character can make it again. */
  wait: number | null;
  /** What one character can earn with it in a day: profit per item, times the items sold per day or the number it can make (20 crafts, fewer with a wait), whichever is lower. */
  daily: number | null;
};

/** Nobody makes thousands of one thing, however many sell. Without this limit, cheap goods that sell in bulk would always win. */
const CRAFTS_A_DAY = 20;

const sortValue = (m: MarginRow, sort: Exclude<MarginSort, "name">) =>
  sort === "quantity" ? m.item.quantity : sort === "get" ? (m.revenue == null ? null : m.revenue - m.deposit) : m[sort];

export async function getMargins(o: MarginQuery): Promise<{ margins: MarginRow[]; total: number; watched: number }> {
  const items = craftItems(o.house);
  const recipes = loadRecipes();
  const costs = unitCosts(items, recipes, !!o.craftMaterials);
  const fees = feesOf(o.house);
  const last = getDb().get<{ t: number | null }>("SELECT max(taken_at) AS t FROM scan_sessions WHERE house_id = ?", o.house)?.t ?? 0;
  const day = (n: number) => new Date(last - n * DAY).toISOString().slice(0, 10);
  const before = new Map(
    getDb().all<{ item_id: number; p: number }>("SELECT item_id, avg(craft_profit) AS p FROM price_daily WHERE house_id = ? AND day >= ? AND day < ? AND craft_points > 0 GROUP BY item_id", o.house, day(7), day(0)).map((r) => [r.item_id, r.p]),
  );
  const watched = hoursWatched(o.house);
  const units = soldUnits(o.house);
  let fits: ((item: number) => boolean) | undefined;
  if (o.cls) {
    const [sql, values] = wornBy(o.cls);
    const no = new Set(getDb().all<{ id: number }>(`SELECT i.id FROM items i JOIN recipes r ON r.item_id = i.id WHERE i.classes IS NOT NULL AND NOT ${sql}`, ...values).map((r) => r.id));
    fits = (item) => !no.has(item);
  }
  const q = o.q?.trim().toLowerCase();
  // Ranking by sales needs some sales to go on.
  const sort = o.sort === "daily" && watched < ENOUGH_HOURS ? "profit" : (o.sort ?? "profit");
  const down = o.dir === "asc" ? -1 : 1;
  const list = recipes
    .filter((r) => (!o.only || o.only(r)) && (!o.profession || r.profession === o.profession) && (!q || r.name.toLowerCase().includes(q)) && (!fits || fits(r.itemId)) && (o.all || !r.unavailable))
    .map((r) => computeMargin(r, items, costs, fees))
    .filter((m): m is Margin => !!m && (o.all || (m.profit != null && m.profit >= (o.minProfit ?? -Infinity) && (!o.reliable || m.reliable))))
    .map((m) => {
      const old = before.get(m.item.id);
      const sold = perDay(units.get(m.item.id), watched);
      const wait = waitHours(m.recipe.name);
      const most = m.recipe.makes * Math.min(CRAFTS_A_DAY, wait ? 24 / wait : Infinity);
      return { ...m, sold, wait, daily: sold == null || m.profit == null || m.sellTo !== "ah" ? null : Math.round((m.profit / m.recipe.makes) * Math.min(sold, most)), change: old == null || m.profit == null ? null : Math.round(m.profit - old * m.recipe.makes) };
    })
    .sort((a, b) => {
      const byProfit = (b.profit ?? -Infinity) - (a.profit ?? -Infinity);
      if (sort === "name") return a.item.name.localeCompare(b.item.name) * -down || byProfit;
      const [x, y] = [sortValue(a, sort), sortValue(b, sort)];
      // Unknown numbers go last both ways.
      if (x == null || y == null) return x === y ? byProfit : x == null ? 1 : -1;
      return (y - x) * down || byProfit;
    });
  return { margins: list.slice(0, o.limit ?? 100), total: list.length, watched };
}

type Source = { id: number; kind: string; name: string | null; location: string | null; chance: number | null; side: string | null; note: string | null; price: number | null };

export async function getItem(id: number, house: string) {
  const db = getDb();
  const row = db.get<Row & { bind_type: string | null; classes: string | null; stats: string | null; tooltip: string | null }>(
    `SELECT ${BRIEF}, i.bind_type, i.classes, i.stats, i.tooltip, ${PRICE} FROM items i LEFT JOIN current_prices c ON c.item_id = i.id AND c.house_id = ? WHERE i.id = ?`, house, id,
  );
  if (!row) throw new UserError("Unknown item.", 404);
  const items = craftItems(house);
  const recipes = loadRecipes();
  const fees = feesOf(house);
  const [buying, crafting] = [false, true].map((deep) => unitCosts(items, recipes, deep));
  const plan = (planId: number | null) =>
    planId == null ? null
      : (db.get<{ id: number; name: string; minBuyout: number | null; quantity: number | null }>(
          "SELECT i.id, i.name, c.min_buyout AS minBuyout, c.quantity FROM items i LEFT JOIN current_prices c ON c.item_id = i.id AND c.house_id = ? WHERE i.id = ?", house, planId) ?? null);
  const watched = hoursWatched(house);
  const units = db.get<{ n: number | null }>("SELECT sum(sold) AS n FROM sales_daily WHERE house_id = ? AND item_id = ? AND day >= ?", house, id, salesSince(house))?.n;
  return {
    watched,
    item: { ...toItem(row), soldPerDay: perDay(units, watched), bindType: row.bind_type, classes: json<string[]>(row.classes), stats: json<Record<string, number>>(row.stats), tooltip: json<TooltipLine[]>(row.tooltip) },
    sources: db.all<Source>("SELECT id, kind, name, location, chance, side, note, price FROM item_sources WHERE item_id = ? ORDER BY chance DESC NULLS LAST, id", id),
    crafting: recipes.filter((r) => r.itemId === id).map((r) => ({
      buying: computeMargin(r, items, buying, fees), crafting: computeMargin(r, items, crafting, fees), plan: plan(r.planItemId),
    })),
    usedIn: recipes.filter((r) => !r.unavailable && r.reagents.some((g) => g.itemId === id)).map((r) => computeMargin(r, items, buying, fees))
      .filter((m): m is Margin => !!m).sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity)).slice(0, 12)
      .map((m) => ({ id: m.item.id, name: m.item.name, quality: m.item.quality, iconId: m.item.iconId, profession: m.recipe.profession, profit: m.profit })),
    wowhead: `https://www.wowhead.com/forever/item=${id}`,
  };
}

export type Range = "24h" | "7d" | "30d" | "all";
/** profit is per item. Days also have the lowest and highest market price, and the averages up to that day. */
export type HistoryPoint = { t: number; market: number; min: number; quantity: number; profit: number | null; low?: number; high?: number; avg7?: number; avg30?: number };
export type History = { range: Range; daily: boolean; points: HistoryPoint[] };

/** Ranges count back from the house's latest scan, so older imports still show a chart. */
export async function getHistory(id: number, house: string, range: Range): Promise<History> {
  const db = getDb();
  const last = db.get<{ t: number | null }>("SELECT max(taken_at) AS t FROM scan_sessions WHERE house_id = ?", house)?.t;
  if (!last) return { range, daily: false, points: [] };
  if (range === "30d" || range === "all") {
    type Day = { day: string; market: number; min: number; low: number; high: number; quantity: number; profit: number | null; avg7: number; avg30: number };
    const days = db.all<Day>(
      `SELECT * FROM (SELECT day, avg_market AS market, min_buyout AS min, low, high, avg_quantity AS quantity, craft_profit AS profit,
         avg(avg_market) OVER (ORDER BY julianday(day) RANGE BETWEEN 6 PRECEDING AND CURRENT ROW) AS avg7,
         avg(avg_market) OVER (ORDER BY julianday(day) RANGE BETWEEN 29 PRECEDING AND CURRENT ROW) AS avg30
       FROM price_daily WHERE house_id = ? AND item_id = ?) WHERE day > ? ORDER BY day`,
      house, id, range === "all" ? "" : new Date(last - 30 * DAY).toISOString().slice(0, 10),
    );
    // With under four days there is more to see in the single scans.
    if (days.length > 3)
      return {
        range, daily: true,
        points: days.map((d) => ({
          t: Date.parse(d.day + "T12:00:00Z"), market: Math.round(d.market), min: d.min, low: d.low, high: d.high, quantity: Math.round(d.quantity),
          profit: d.profit == null ? null : Math.round(d.profit), avg7: Math.round(d.avg7), avg30: Math.round(d.avg30),
        })),
      };
  }
  const hours = { "24h": 24, "7d": 168, "30d": 720, all: 1e6 }[range];
  const points = db.all<HistoryPoint>(
    "SELECT taken_at AS t, market, min_buyout AS min, quantity, craft_profit AS profit FROM price_history WHERE item_id = ? AND house_id = ? AND taken_at >= ? ORDER BY taken_at",
    id, house, last - hours * 3600_000,
  );
  return { range, daily: false, points };
}

export async function listSessions(house: string, limit = 50) {
  type S = { id: number; taken_at: number; source: string; listings: number; item_count: number; complete: number };
  return getDb().all<S>("SELECT id, taken_at, source, listings, item_count, complete FROM scan_sessions WHERE house_id = ? ORDER BY taken_at DESC LIMIT ?", house, limit)
    .map((s) => ({ id: s.id, takenAt: iso(s.taken_at)!, source: s.source, listings: s.listings, itemCount: s.item_count, complete: !!s.complete }));
}

export async function listWatchlists(house: string) {
  const db = getDb();
  const entries = db.all<Row & { watch_id: number; watchlist_id: number; buy_below: number | null; sell_above: number | null }>(
    `SELECT w.id AS watch_id, w.watchlist_id, w.buy_below, w.sell_above, ${BRIEF}, ${PRICE} FROM watchlist_items w JOIN items i ON i.id = w.item_id
     LEFT JOIN current_prices c ON c.item_id = w.item_id AND c.house_id = w.house_id WHERE w.house_id = ? ORDER BY i.name`, house,
  );
  return db.all<{ id: number; name: string }>("SELECT id, name FROM watchlists ORDER BY id").map((l) => ({
    ...l, items: entries.filter((e) => e.watchlist_id === l.id).map((e) => ({ ...toItem(e), watchId: e.watch_id, buyBelow: e.buy_below, sellAbove: e.sell_above })),
  }));
}

export const addWatchlist = (name: string) => getDb().get<{ id: number; name: string }>("INSERT INTO watchlists (name, created_at) VALUES (?, ?) RETURNING id, name", name, Date.now())!;

export async function watchItem(listId: number, house: string, itemId: number, targets: { buyBelow?: number | null; sellAbove?: number | null }) {
  const db = getDb();
  if (!db.get("SELECT 1 FROM watchlists WHERE id = ?", listId)) throw new UserError("Unknown watchlist.", 404);
  if (!db.get("SELECT 1 FROM items WHERE id = ?", itemId)) throw new UserError("Unknown item.", 404);
  const row = db.get<{ id: number }>(
    `INSERT INTO watchlist_items (watchlist_id, house_id, item_id, buy_below, sell_above) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET buy_below = excluded.buy_below, sell_above = excluded.sell_above RETURNING id`,
    listId, house, itemId, targets.buyBelow, targets.sellAbove,
  )!;
  checkAlerts(house);
  return { id: row.id };
}

export async function listAlerts(house: string) {
  type A = { id: number; kind: string; price: number; target: number; created_at: number; ended_at: number | null; seen: number; item_id: number; name: string; quality: string; icon_id: number | null };
  return getDb()
    .all<A>(
      `SELECT a.*, i.id AS item_id, i.name, i.quality, i.icon_id FROM alerts a JOIN watchlist_items w ON w.id = a.watchlist_item_id JOIN items i ON i.id = w.item_id
       WHERE w.house_id = ? ORDER BY a.ended_at IS NOT NULL, a.created_at DESC, a.id DESC LIMIT 100`, house,
    )
    .map((a) => ({
      id: a.id, kind: a.kind, price: a.price, target: a.target, createdAt: iso(a.created_at)!, endedAt: iso(a.ended_at), seen: !!a.seen, itemId: a.item_id, name: a.name, quality: a.quality, iconId: a.icon_id,
    }));
}
