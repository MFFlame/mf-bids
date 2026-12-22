import { getDb, json, type TooltipLine } from "@/db";
import { cachedText } from "../../http";
import type { ItemDatabase, ItemRecord } from "../types";
import { gearKind, lineText, sellPrice, tooltipLines } from "./tooltip";

const QUALITIES = ["POOR", "COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY"];
const BINDS: Record<string, string> = { "Binds when picked up": "Pickup", "Binds when equipped": "Equip", "Binds when used": "Use", "Quest Item": "Quest" };
const TWO_WEEKS = 14 * 86400_000;

/**
 * Wowhead's public Forever tooltip service: name, quality, icon, text and one drop source.
 * Its full item pages are closed to programs, so they are not read. Vendors, quests and
 * further drops come from the bundled catalog instead.
 */
export const wowhead: ItemDatabase = {
  id: "wowhead",
  async getItem(id) {
    const { status, body } = await cachedText(`https://nether.wowhead.com/forever/tooltip/item/${id}`, { gapMs: 1000, maxAgeMs: TWO_WEEKS });
    if (status === 404) return null;
    const data = JSON.parse(body) as { name?: string; quality?: number; icon?: string; tooltip?: string };
    if (!data.name) return null;
    const html = data.tooltip ?? "";
    const lines = tooltipLines(html);
    const find = (re: RegExp) => lines.map((l) => re.exec(lineText(l))?.[1]).find(Boolean);
    const note = (cls: string) => new RegExp(`class="[^"]*whtt-${cls}[^"]*"[^>]*>([^<]*)`).exec(html)?.[1];
    const tooltip = lines.filter((l) => !/^Item Level \d+$/.test(lineText(l)));
    return {
      id,
      name: data.name,
      quality: QUALITIES[data.quality ?? 1] ?? "COMMON",
      icon: data.icon,
      tooltip,
      itemLevel: Number(find(/^Item Level (\d+)$/)) || undefined,
      requiredLevel: Number(find(/^Requires Level (\d+)$/)) || undefined,
      bindType: lines.map((l) => BINDS[lineText(l)]).find(Boolean),
      vendorSell: sellPrice(tooltip),
      droppedBy: note("droppedby")?.replace(/^Dropped by:\s*/, "").trim() || undefined,
      dropChance: Number(/[\d.]+/.exec(note("dropchance") ?? "")?.[0]) || undefined,
      from: "wowhead",
    };
  },
};

type ItemRow = {
  name: string; quality: string; category: string; type: string | null; slot: string | null; tooltip: string | null; item_level: number | null; required_level: number | null;
  bind_type: string | null; vendor_sell: number | null; icon_id: number | null;
};
const itemRow = (id: number) => getDb().get<ItemRow>("SELECT * FROM items WHERE id = ?", id);

/** The bundled catalog, already in our database. Works offline. */
export const catalog: ItemDatabase = {
  id: "catalog",
  async getItem(id) {
    const x = itemRow(id);
    if (!x) return null;
    return {
      id,
      name: x.name,
      quality: x.quality,
      tooltip: json<TooltipLine[]>(x.tooltip) ?? undefined,
      itemLevel: x.item_level ?? undefined,
      requiredLevel: x.required_level ?? undefined,
      bindType: x.bind_type ?? undefined,
      vendorSell: x.vendor_sell ?? undefined,
      from: "catalog",
    };
  },
};

/** Asks each database in turn; one that cannot be reached is skipped. */
export async function lookUpItem(id: number, order: ItemDatabase[] = [wowhead, catalog]): Promise<ItemRecord | null> {
  for (const source of order) {
    try {
      const hit = await source.getItem(id);
      if (hit) return hit;
    } catch (e) {
      console.warn(`${source.id}: ${(e as Error).message}`);
    }
  }
  return null;
}

/** Fills the gaps the catalog has for one item. What the catalog already knows is kept. */
export async function refreshItem(id: number): Promise<ItemRecord | null> {
  const db = getDb();
  const hit = await lookUpItem(id);
  if (!hit || hit.from === "catalog") return hit;
  const old = itemRow(id);
  const kind = !old || (old.category === "Miscellaneous" && !old.type) ? gearKind(hit.tooltip ?? []) : undefined;
  db.run(
    `INSERT INTO items (id, name, quality, category, type, slot, tooltip, item_level, required_level, bind_type, vendor_sell, icon_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET name = excluded.name, quality = excluded.quality, category = excluded.category, type = excluded.type, slot = excluded.slot, tooltip = excluded.tooltip,
       item_level = excluded.item_level, required_level = excluded.required_level, bind_type = excluded.bind_type, vendor_sell = excluded.vendor_sell, icon_id = excluded.icon_id`,
    id, !old || /^Item \d+$/.test(old.name) ? hit.name : old.name, hit.quality, kind?.category ?? old?.category ?? "Miscellaneous", kind?.type ?? old?.type, kind?.slot ?? old?.slot,
    hit.tooltip?.length ? JSON.stringify(hit.tooltip) : old?.tooltip, old?.item_level ?? hit.itemLevel, old?.required_level ?? hit.requiredLevel, old?.bind_type ?? hit.bindType,
    old?.vendor_sell ?? hit.vendorSell, old?.icon_id ?? (hit.icon ? -id : null),
  );
  if (hit.droppedBy && !db.get("SELECT 1 FROM item_sources WHERE item_id = ?", id))
    db.run("INSERT INTO item_sources (item_id, kind, name, chance) VALUES (?, 'mob', ?, ?)", id, hit.droppedBy, hit.dropChance);
  return hit;
}
