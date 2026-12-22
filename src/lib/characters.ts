import { z } from "zod";
import { getDb } from "@/db";
import { loadRecipes } from "./craft-data";
import type { CraftRecipe } from "./craft";
import { CLASS_STATS, CLASSES, RESIST, type ClassName } from "./gear";
import { UserError } from "./ingest";

export type Character = {
  id: number; name: string; cls: ClassName; level: number; professions: string[];
  /** Show Class Upgrades for this character. */
  upgrades: boolean;
  /** Stats wanted on gear. Empty: no preference. */
  stats: string[];
  /** Keys of the recipes this character has (see recipeKey). A profession with none ticked counts as "all of them". */
  recipes: string[];
};

/** Recipe ids are handed out again with every new catalog, so a character remembers this instead. */
export const recipeKey = (r: Pick<CraftRecipe, "profession" | "itemId" | "name">) => `${r.profession}|${r.itemId}|${r.name}`;

export const characterSchema = z.object({
  name: z.string().trim().min(1, "Give the character a name").max(40),
  cls: z.enum(CLASSES),
  level: z.number().int().min(1).max(60),
  professions: z.array(z.string().max(40)).max(20).default([]),
  upgrades: z.boolean().default(true),
  stats: z.array(z.string().max(20)).max(40).default([]),
  recipes: z.array(z.string().max(200)).max(5000).default([]),
});
type Input = z.infer<typeof characterSchema>;

type Row = { id: number; name: string; class: ClassName; level: number; professions: string; upgrades: number; stats: string; recipes: string };
const toCharacter = (r: Row): Character => ({
  id: r.id, name: r.name, cls: r.class, level: r.level, professions: JSON.parse(r.professions), upgrades: !!r.upgrades, stats: JSON.parse(r.stats), recipes: JSON.parse(r.recipes),
});

export const listCharacters = () => getDb().all<Row>("SELECT * FROM characters ORDER BY lower(name), id").map(toCharacter);

export function getCharacter(id: number): Character {
  const row = getDb().get<Row>("SELECT * FROM characters WHERE id = ?", id);
  if (!row) throw new UserError("That character is gone.", 404);
  return toCharacter(row);
}

/** Drops choices that do not fit together, such as recipes of a profession that was unticked. */
function values(c: Input) {
  const known = loadRecipes().filter((r) => !r.unavailable);
  const professions = [...new Set(known.map((r) => r.profession))].filter((p) => c.professions.includes(p)).sort();
  const wanted = new Set(c.recipes);
  const recipes = [...new Set(known.filter((r) => professions.includes(r.profession)).map(recipeKey))].filter((k) => wanted.has(k));
  const stats = [...CLASS_STATS[c.cls], ...RESIST].filter((s) => c.stats.includes(s));
  return [c.name, c.cls, c.level, JSON.stringify(professions), c.upgrades, JSON.stringify(stats), JSON.stringify(recipes)] as const;
}

export function addCharacter(c: Input): Character {
  const { lastInsertRowid } = getDb().run("INSERT INTO characters (name, class, level, professions, upgrades, stats, recipes) VALUES (?, ?, ?, ?, ?, ?, ?)", ...values(c));
  return getCharacter(Number(lastInsertRowid));
}

export function changeCharacter(id: number, c: Input): Character {
  getCharacter(id);
  getDb().run("UPDATE characters SET name = ?, class = ?, level = ?, professions = ?, upgrades = ?, stats = ?, recipes = ? WHERE id = ?", ...values(c), id);
  return getCharacter(id);
}

/** Which recipes to show: the character's professions, and only the ticked recipes where any are ticked. */
export function recipeFilter(c: Character, onlyTicked: boolean): (r: CraftRecipe) => boolean {
  const ticked = new Set(c.recipes);
  const narrowed = new Set(onlyTicked ? c.recipes.map((k) => k.split("|")[0]) : []);
  return (r) => c.professions.includes(r.profession) && (!narrowed.has(r.profession) || ticked.has(recipeKey(r)));
}

export type RecipeChoice = { key: string; name: string; itemId: number; iconId: number | null; quality: string; skill: number | null; learn: string | null };

/** Every recipe of a profession that can be learned, easiest first. */
export function recipeChoices(profession: string): RecipeChoice[] {
  const items = new Map(getDb().all<{ id: number; icon_id: number | null; quality: string }>("SELECT id, icon_id, quality FROM items WHERE id IN (SELECT item_id FROM recipes WHERE profession = ?)", profession).map((i) => [i.id, i]));
  const out = new Map<string, RecipeChoice>();
  for (const r of loadRecipes()) {
    if (r.profession !== profession || r.unavailable) continue;
    const skill = r.requires.map((q) => (q.startsWith(`${profession} (`) ? Number(/\((\d+)\)$/.exec(q)?.[1]) : NaN)).find((n) => n > 0) ?? null;
    const i = items.get(r.itemId);
    const key = recipeKey(r);
    if (!out.has(key)) out.set(key, { key, name: r.name, itemId: r.itemId, iconId: i?.icon_id ?? null, quality: i?.quality ?? "COMMON", skill, learn: r.learn });
  }
  return [...out.values()].sort((a, b) => (a.skill ?? 0) - (b.skill ?? 0) || a.name.localeCompare(b.name));
}
