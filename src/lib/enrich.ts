import { getDb } from "@/db";
import { itemIcon } from "./adapters/feeds/blizzard";
import { refreshItem } from "./adapters/itemdb";
import { politeFetch } from "./http";

let busy = false;

/**
 * After a live scan: get the icons that items on sale still lack (Blizzard, in small groups), and look up a few
 * items the catalog knows only by name (one a second). Dearest first. Each item is asked for once.
 */
export async function enrich(houseId: string, maxIcons = 1500, maxLookups = 40) {
  if (busy) return;
  busy = true;
  try {
    await Promise.all([
      fillIcons(houseId, maxIcons).catch((e: Error) => console.warn(`Icons: ${e.message} The rest follow after the next scan.`)),
      lookUpUnknown(houseId, maxLookups).catch((e: Error) => console.warn(`Item look-ups: ${e.message}`)),
    ]);
  } finally {
    busy = false;
  }
}

const onSale = (houseId: string, which: string, limit: number) =>
  getDb().all<{ id: number }>(`SELECT i.id FROM current_prices c JOIN items i ON i.id = c.item_id WHERE c.house_id = ? AND ${which} ORDER BY c.market DESC LIMIT ?`, houseId, limit);

async function lookUpUnknown(houseId: string, max: number) {
  for (const { id } of onSale(houseId, "i.category = 'Miscellaneous' AND i.tooltip IS NULL AND i.type IS NULL", max)) await refreshItem(id);
}

async function fillIcons(houseId: string, max: number) {
  const db = getDb();
  const todo = onSale(houseId, "i.icon_id IS NULL", max);
  for (let i = 0; i < todo.length; i += 8) {
    const found = await Promise.all(
      todo.slice(i, i + 8).map(async ({ id }) => {
        const icon = await itemIcon(id);
        if (!icon) return { id, iconId: -id }; // known by name only: /api/icons looks it up when shown
        if (!db.get("SELECT 1 FROM icons WHERE id = ?", icon.fileId)) {
          const r = await politeFetch(icon.url, 25, true);
          if (!r.ok) return null;
          db.run("INSERT INTO icons (id, image) VALUES (?, ?) ON CONFLICT DO NOTHING", icon.fileId, new Uint8Array(await r.arrayBuffer()));
        }
        return { id, iconId: icon.fileId };
      }),
    );
    db.tx(() => found.forEach((f) => f && db.run("UPDATE items SET icon_id = ? WHERE id = ?", f.iconId, f.id)));
  }
}
