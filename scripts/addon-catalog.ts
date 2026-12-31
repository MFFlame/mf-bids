// npm run addon:catalog   packs data/catalog.json.gz into addon/MFBids/Catalog.lua, which the game can read.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { waitHours, waitText } from "../src/lib/cooldowns";

type Source = { item: number; kind: string; name?: string; location?: string; chance?: number; side?: string; note?: string; price?: number };
type Catalog = {
  items: { id: number; name: string; quality?: string; sell?: number; buy?: number; gone?: boolean }[];
  sources: Source[];
  recipes: { name: string; item: number; profession: string; makes: number; learn?: string; gone?: string; skill?: number; reagents: [number, number][] }[];
};
const QUALITIES = ["POOR", "COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY", "ARTIFACT", "HEIRLOOM"];
const MAX_SOURCES = 6;
const START: Record<string, string> = { boss: "Drops from ", mob: "Drops from ", quest: "Quest: ", vendor: "Sold by ", trainer: "Taught by ", container: "Inside ", node: "Gathered from " };

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
function sentence(s: Source) {
  const what = `${s.name ? (START[s.kind] ?? "") : ""}${[s.name, s.location].filter(Boolean).join(", ")}`;
  const more = [s.chance != null && `${s.chance}%`, s.side, s.note].filter(Boolean).join(", ");
  return clean(what && more ? `${what} (${more})` : what || more);
}

export function buildCatalog(root = path.join(import.meta.dirname, "..")): string {
  const c = JSON.parse(gunzipSync(readFileSync(path.join(root, "data", "catalog.json.gz"))).toString("utf8")) as Catalog;
  const exists = new Set(c.items.map((i) => i.id));
  const recipes = c.recipes.filter((r) => !r.gone && r.reagents.length && r.makes > 0 && [r.item, ...r.reagents.map(([id]) => id)].every((id) => exists.has(id)));
  const needed = new Set(recipes.flatMap((r) => [r.item, ...r.reagents.map(([id]) => id)]));
  const items = c.items.filter((i) => !i.gone || needed.has(i.id)).sort((a, b) => a.id - b.id);
  const known = new Set(items.map((i) => i.id));
  const bySource = new Map<number, string[]>();
  for (const s of [...c.sources].sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1))) {
    const list = bySource.get(s.item) ?? [];
    const line = sentence(s);
    if (known.has(s.item) && line && list.length < MAX_SOURCES && !list.includes(line)) bySource.set(s.item, [...list, line]);
  }
  const lines = {
    items: items.map((i) => [i.id, Math.max(0, QUALITIES.indexOf(i.quality ?? "COMMON")), i.sell ?? "", i.buy ?? "", clean(i.name)]),
    sources: [...bySource].sort((a, b) => a[0] - b[0]).flatMap(([id, list]) => list.map((l) => [id, l])),
    recipes: recipes.map((r) => {
      const wait = waitHours(r.name);
      const reagents = new Map<number, number>();
      for (const [id, count] of r.reagents) reagents.set(id, (reagents.get(id) ?? 0) + count);
      // The game has no links to click, so the sentence about one goes.
      const learn = clean((r.learn ?? "").replace(/The Wowhead link below shows more\./g, ""));
      return [clean(r.name), r.item, r.profession, r.makes, r.skill ?? "", wait == null ? "" : waitText(wait), learn, [...reagents].map(([id, n]) => `${id}:${n}`).join(",")];
    }),
  };
  const body = Object.entries(lines).map(([k, rows]) => {
    const text = rows.map((r) => r.join("\t")).join("\n");
    if (text.includes("]==]")) throw new Error(`${k} holds text that would end the Lua string early.`);
    return `  ${k} = [==[\n${text}\n]==],`;
  });
  return `-- Made by scripts/addon-catalog.ts from data/catalog.json.gz. Do not edit by hand.\nlocal _, ns = ...\nns.catalog = {\n${body.join("\n")}\n}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const file = path.join(import.meta.dirname, "..", "addon", "MFBids", "Catalog.lua");
  writeFileSync(file, buildCatalog());
  console.log(`Saved ${file}`);
}
