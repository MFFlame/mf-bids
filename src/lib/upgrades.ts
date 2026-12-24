import { getDb, json } from "@/db";
import { ARMOR, ARMOR_TYPES, BODY_SLOTS, WRONG_STATS, type ClassName } from "./gear";

export type UpgradeQuery = { house: string; cls: ClassName; level: number; slot?: string; type?: string; stats?: string[]; match?: "all" | "any"; limit?: number;
  /** ah: only what is for sale now. other: only what is not. */
  from?: "ah" | "other";
};
export type Upgrade = {
  id: number; name: string; quality: string; iconId: number; slot: string; type: string | null; requiredLevel: number | null; stats: Record<string, number>; how: string;
  price: { minBuyout: number; market: number; quantity: number } | null;
};
type Row = {
  id: number; name: string; quality: string; icon_id: number | null; slot: string; type: string | null; item_level: number | null; required_level: number | null; stats: string | null;
  min_buyout: number | null; market: number; quantity: number; crafted: string | null;
};
type Source = { item_id: number; kind: string; name: string | null; location: string | null; side: string | null; note: string | null };

const QUALITY_BONUS: Record<string, number> = { UNCOMMON: 0, RARE: 6, EPIC: 12, LEGENDARY: 20 };

/**
 * Gear this character can wear and that we know how to get. With stats asked for: only pieces that have all of them (or any, with match), most first.
 * Without: strongest item level first, in the class's best armor. `types` are the kinds to choose from for this class and slot.
 */
export function findUpgrades(o: UpgradeQuery): { items: Upgrade[]; total: number; types: string[] } {
  const { found, types } = search(o);
  const list = o.from ? found.filter((x) => (x.price != null) === (o.from === "ah")) : found;
  return { items: list.slice(0, o.limit ?? 60), total: list.length, types };
}

/** The best piece for sale in each slot. */
export function bestPerSlot(o: Omit<UpgradeQuery, "slot" | "type" | "from" | "limit">): Record<string, Upgrade> {
  const best: Record<string, Upgrade> = {};
  for (const x of search(o).found) if (x.price) best[x.slot] ??= x;
  return best;
}

function search(o: UpgradeQuery): { found: Upgrade[]; types: string[] } {
  const db = getDb();
  const wanted = o.stats ?? [];
  const side = db.get<{ faction: string }>("SELECT faction FROM auction_houses WHERE id = ?", o.house)?.faction;
  const rows = db.all<Row>(
    `SELECT i.id, i.name, i.quality, i.icon_id, i.slot, i.type, i.item_level, i.required_level, i.stats, c.min_buyout, c.market, c.quantity,
       (SELECT r.profession FROM recipes r WHERE r.item_id = i.id AND r.unavailable_reason IS NULL LIMIT 1) AS crafted
     FROM items i LEFT JOIN current_prices c ON c.item_id = i.id AND c.house_id = ?
     WHERE i.slot IS NOT NULL AND (? = '' OR i.slot = ?) AND NOT i.unobtainable AND i.quality IN ('UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY')
       AND coalesce(i.required_level, 0) <= ? AND (i.required_level > 1 OR coalesce(i.item_level, 0) <= ?)
       AND EXISTS (SELECT 1 FROM json_each(i.classes) WHERE value = ?)`,
    o.house, o.slot ?? "", o.slot ?? "", o.level, o.level + 5, o.cls,
  );
  const sources = new Map<number, Source[]>();
  for (const s of db.all<Source>("SELECT item_id, kind, name, location, side, note FROM item_sources ORDER BY chance DESC NULLS LAST, id")) {
    const list = sources.get(s.item_id);
    if (list) list.push(s);
    else sources.set(s.item_id, [s]);
  }
  const how = (r: Row): string | null => {
    if (r.crafted) return `Crafted with ${r.crafted}`;
    const known = sources.get(r.id) ?? [];
    const quest = known.find((s) => {
      const only = s.note && /(?:^|; )For ([^;]+)/.exec(s.note)?.[1].split(", ");
      return s.kind === "quest" && (!s.side || !side || side === "Neutral" || s.side === side) && (!only || only.includes(o.cls));
    });
    if (quest) return `Quest: ${quest.name}`;
    const drop = known.find((s) => (s.kind === "boss" || s.kind === "mob") && s.name);
    if (drop) return `Drops from ${drop.name === "Trash enemies" ? "trash enemies" : drop.name}${drop.location ? ` in ${drop.location}` : ""}`;
    return r.min_buyout != null ? "Auction house" : null;
  };

  const all = rows.flatMap((r) => {
    const way = how(r);
    return way ? [{ r, way, stats: json<Record<string, number>>(r.stats) ?? {} }] : [];
  });
  const types = [...new Set(all.map((x) => x.r.type).filter((t): t is string => !!t))].sort((a, b) => ARMOR_TYPES.indexOf(b) - ARMOR_TYPES.indexOf(a) || a.localeCompare(b));
  const best = ARMOR[o.cls][o.level >= 40 ? 1 : 0]; // mail and plate are learned at level 40
  const found = all.filter(
    ({ r, stats }) => (o.type ? r.type === o.type : wanted.length || !BODY_SLOTS.includes(r.slot) || r.type === best) && (!wanted.length || (o.match === "any" ? wanted.some((w) => stats[w] > 0) : wanted.every((w) => stats[w] > 0))),
  );
  const most = Object.fromEntries(wanted.map((w) => [w, Math.max(1, ...found.map((x) => x.stats[w] ?? 0))]));
  const wrong = (WRONG_STATS[o.cls] ?? []).filter((s) => !wanted.includes(s));
  const items = found
    .map((x) => ({
      ...x, other: wrong.some((s) => s in x.stats) ? 1 : 0, fit: wanted.reduce((n, w) => n + (x.stats[w] ?? 0) / most[w], 0), rank: (x.r.item_level ?? 0) + QUALITY_BONUS[x.r.quality],
    }))
    .sort((a, b) => a.other - b.other || b.fit - a.fit || b.rank - a.rank || a.r.name.localeCompare(b.r.name))
    .map(({ r, way, stats }) => ({
      id: r.id, name: r.name, quality: r.quality, iconId: r.icon_id ?? -r.id, slot: r.slot, type: r.type, requiredLevel: r.required_level, stats, how: way,
      price: r.min_buyout == null ? null : { minBuyout: r.min_buyout, market: r.market, quantity: r.quantity },
    }));
  return { found: items, types };
}
