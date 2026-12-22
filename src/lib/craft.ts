import { DEFAULT_FEES, depositCost, type Fees } from "./metrics";

/** The craft-or-buy arithmetic, on plain data so it can be tested without a database. */
export type CraftItem = {
  id: number; name: string; quality: string; iconId: number | null; vendorSell: number | null; vendorBuy: number | null;
  market: number | null; minBuyout: number | null; quantity: number; historyDays: number; avg7: number | null;
};
export type CraftRecipe = {
  id: number; name: string; itemId: number; profession: string; makes: number; planItemId: number | null; requires: string[]; learn: string | null;
  unavailable: string | null;
  /** Profession skill needed. skillAbout: only roughly known. trainer: any trainer teaches it, or it is known from the start. */
  skill: number | null; skillAbout: boolean; trainer: boolean;
  reagents: { itemId: number; count: number }[];
};
type Via = "ah" | "vendor" | "craft";
export type UnitCost = { cost: number; via: Via; recipeId?: number };

export type Margin = {
  recipe: Omit<CraftRecipe, "reagents" | "skill" | "skillAbout" | "trainer">;
  item: CraftItem;
  reagents: { item: CraftItem; count: number; unit: number | null; total: number | null; via: Via | null }[];
  missing: string[];
  /** For one craft, which makes `recipe.makes` items. */
  cost: number | null;
  unitCost: number | null;
  /** Deposits you can expect to lose before it sells; already taken off the profit. */
  deposit: number;
  /** After the cut on the auction house, or the vendor's price if that pays more. */
  revenue: number | null;
  sellTo: "ah" | "vendor" | null;
  profit: number | null;
  /** Profit as a share of the cost. */
  margin: number | null;
  /** To own one: is it cheaper to craft or to buy? */
  cheaper: "craft" | "buy" | null;
  saving: number | null;
  /** Crafts the materials on sale are enough for. */
  canMake: number | null;
  /** False when the selling price rests on very few items or looks out of line. */
  reliable: boolean;
};

/** Cheapest way to get one of each item. Repeats until nothing improves, so recipes that loop are safe. */
export function unitCosts(items: Map<number, CraftItem>, recipes: CraftRecipe[], craftMaterials: boolean): Map<number, UnitCost> {
  const best = new Map<number, UnitCost>();
  for (const i of items.values()) {
    if (i.vendorBuy != null && (i.market == null || i.vendorBuy <= i.market)) best.set(i.id, { cost: i.vendorBuy, via: "vendor" });
    else if (i.market != null) best.set(i.id, { cost: i.market, via: "ah" });
  }
  if (!craftMaterials) return best;
  const usable = recipes.filter((r) => !r.unavailable && r.makes > 0);
  for (let round = 0; round < 12; round++) {
    let changed = false;
    for (const r of usable) {
      let sum = 0;
      for (const g of r.reagents) sum += (best.get(g.itemId)?.cost ?? Infinity) * g.count;
      const cost = sum / r.makes;
      if (cost < (best.get(r.itemId)?.cost ?? Infinity) - 0.5) {
        best.set(r.itemId, { cost, via: "craft", recipeId: r.id });
        changed = true;
      }
    }
    if (!changed) break;
  }
  return best;
}

export function computeMargin(r: CraftRecipe, items: Map<number, CraftItem>, costs: Map<number, UnitCost>, fees: Fees = DEFAULT_FEES): Margin | null {
  const item = items.get(r.itemId);
  if (!item) return null;
  const reagents = r.reagents.flatMap(({ itemId, count }) => {
    const x = items.get(itemId);
    const c = costs.get(itemId);
    return x ? [{ item: x, count, unit: c ? Math.round(c.cost) : null, total: c ? Math.round(c.cost * count) : null, via: c?.via ?? null }] : [];
  });
  const missing = reagents.filter((g) => g.total == null).map((g) => g.item.name);
  const cost = missing.length || !reagents.length ? null : reagents.reduce((n, g) => n + g.total!, 0);
  const atAh = item.market == null ? null : Math.floor(item.market * r.makes * (1 - fees.cut));
  const fee = depositCost(item.vendorSell, r.makes, fees);
  const atVendor = item.vendorSell ? Math.floor(item.vendorSell * r.makes) : null;
  const sellTo = atAh == null && atVendor == null ? null : (atAh == null ? -Infinity : atAh - fee) >= (atVendor ?? -Infinity) ? "ah" : "vendor";
  const revenue = sellTo === "ah" ? atAh : sellTo === "vendor" ? atVendor : null;
  const deposit = sellTo === "ah" ? fee : 0;
  const profit = cost != null && revenue != null ? revenue - deposit - cost : null;
  const unitCost = cost == null ? null : Math.round(cost / r.makes);
  const limits = reagents.filter((g) => g.via === "ah").map((g) => Math.floor(g.item.quantity / g.count));
  const spike = item.avg7 != null && item.historyDays >= 3 && item.market != null && item.market > item.avg7 * 2;
  return {
    recipe: { id: r.id, name: r.name, itemId: r.itemId, profession: r.profession, makes: r.makes, planItemId: r.planItemId, requires: r.requires, learn: r.learn, unavailable: r.unavailable },
    item, reagents, missing, cost, unitCost, revenue, deposit, sellTo, profit,
    margin: profit != null && cost ? profit / cost : null,
    cheaper: unitCost != null && item.minBuyout != null ? (unitCost < item.minBuyout ? "craft" : "buy") : null,
    saving: unitCost != null && item.minBuyout != null ? Math.abs(item.minBuyout - unitCost) : null,
    canMake: limits.length ? Math.min(...limits) : null,
    reliable: sellTo === "vendor" || (item.quantity >= 3 && !spike),
  };
}
