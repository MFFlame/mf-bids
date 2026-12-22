import { getDb, json } from "@/db";
import { computeMargin, unitCosts, type CraftItem, type CraftRecipe } from "./craft";
import type { Fees, PriceSummary } from "./metrics";

/** All recipes. Kept in memory: they only change when the catalog is loaded again (see clearRecipes). */
let cache: CraftRecipe[] | undefined;
export const clearRecipes = () => void (cache = undefined);

export function loadRecipes(): CraftRecipe[] {
  if (cache) return cache;
  const db = getDb();
  const byRecipe = new Map<number, CraftRecipe["reagents"]>();
  for (const g of db.all<{ recipe_id: number; item_id: number; count: number }>("SELECT recipe_id, item_id, count FROM recipe_reagents")) {
    const list = byRecipe.get(g.recipe_id) ?? [];
    list.push({ itemId: g.item_id, count: g.count });
    byRecipe.set(g.recipe_id, list);
  }
  type Row = { id: number; name: string; item_id: number; profession: string; makes: number; plan_item_id: number | null; requires: string; learn: string | null; unavailable_reason: string | null; skill: number | null; skill_about: number; trainer: number };
  cache = db.all<Row>("SELECT * FROM recipes").map((r) => ({
    id: r.id, name: r.name, itemId: r.item_id, profession: r.profession, makes: r.makes, planItemId: r.plan_item_id, requires: json<string[]>(r.requires) ?? [], learn: r.learn,
    unavailable: r.unavailable_reason, skill: r.skill, skillAbout: !!r.skill_about, trainer: !!r.trainer, reagents: byRecipe.get(r.id) ?? [],
  }));
  return cache;
}

/** Every item that crafting touches, with its current price on this auction house. */
export function craftItems(house: string): Map<number, CraftItem> {
  const list = getDb().all<CraftItem>(
    `SELECT i.id, i.name, i.quality, i.icon_id AS iconId, i.vendor_sell AS vendorSell, i.vendor_buy AS vendorBuy, c.market, c.min_buyout AS minBuyout,
       coalesce(c.quantity, 0) AS quantity, coalesce(c.history_days, 0) AS historyDays, c.avg_7d AS avg7
     FROM items i LEFT JOIN current_prices c ON c.item_id = i.id AND c.house_id = ?
     WHERE i.id IN (SELECT item_id FROM recipes UNION SELECT item_id FROM recipe_reagents)`,
    house,
  );
  return new Map(list.map((i) => [i.id, i]));
}

/** Best craft per item at the prices of one scan: what is written into the price history. */
export function craftAt(house: string, prices: PriceSummary[], complete: boolean, fees: Fees): Map<number, { cost: number; profit: number }> {
  const items = craftItems(house);
  // A full scan stands on its own; a partial one is laid over what is already known.
  if (complete) for (const i of items.values()) Object.assign(i, { market: null, minBuyout: null, quantity: 0 });
  for (const p of prices) {
    const i = items.get(p.itemId);
    if (i) Object.assign(i, { market: p.market, minBuyout: p.minBuyout, quantity: p.quantity });
  }
  const recipes = loadRecipes();
  const costs = unitCosts(items, recipes, false);
  const best = new Map<number, { cost: number; profit: number }>();
  for (const r of recipes) {
    if (r.unavailable) continue;
    const m = computeMargin(r, items, costs, fees);
    if (m?.cost == null || m.profit == null) continue;
    const per = { cost: Math.round(m.cost / r.makes), profit: Math.round(m.profit / r.makes) };
    if (per.profit > (best.get(r.itemId)?.profit ?? -Infinity)) best.set(r.itemId, per);
  }
  return best;
}
