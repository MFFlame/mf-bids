import { z } from "zod";
import { getDb, json } from "@/db";
import { loadRecipes } from "./craft-data";
import type { CraftRecipe } from "./craft";
import { CLASS_STATS, CLASSES, MAX_SKILL, RESIST, type ClassName } from "./gear";
import { UserError } from "./ingest";
import { getMargins } from "./queries";

const wornSchema = z.object({ slot: z.string().max(20), id: z.number().int().positive(), name: z.string().max(100), quality: z.string().max(20), iconId: z.number().int(), stats: z.record(z.string().max(20), z.number()) });
/** A piece the character has on. */
export type Worn = z.infer<typeof wornSchema>;
export const armorySchema = z.object({
  region: z.enum(["us", "eu", "kr", "tw"]), slug: z.string().min(3).max(60),
  /** When we last looked, and when the character last logged in according to Blizzard. */
  checked: z.number(), login: z.number().nullable(),
  guild: z.string().max(60).nullable(), portrait: z.string().max(60_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/).nullable(), gear: z.array(wornSchema).max(20),
});
export type Armory = z.infer<typeof armorySchema>;

export type Character = {
  id: number; name: string; cls: ClassName; level: number; professions: string[];
  /** Show Class Upgrades for this character. */
  upgrades: boolean;
  /** Stats wanted on gear. Empty: no preference. */
  stats: string[];
  /** Skill level per profession. Trainer recipes up to that level count as known. */
  skills: Record<string, number>;
  /** Keys of the other recipes this character has (see recipeKey). */
  recipes: string[];
  /** Set when the character came from Blizzard's armory. Its recipes are then the exact list, so none are guessed from the skill level. */
  armory: Armory | null;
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
  skills: z.record(z.string().max(40), z.number().int().min(1).max(MAX_SKILL)).default({}),
  recipes: z.array(z.string().max(200)).max(5000).default([]),
  armory: armorySchema.nullable().default(null),
});
type Input = z.infer<typeof characterSchema>;

type Row = { id: number; name: string; class: ClassName; level: number; professions: string; upgrades: number; stats: string; skills: string; recipes: string; armory: string | null };
const toCharacter = (r: Row): Character => ({
  id: r.id, name: r.name, cls: r.class, level: r.level, professions: JSON.parse(r.professions), upgrades: !!r.upgrades, stats: JSON.parse(r.stats), skills: JSON.parse(r.skills), recipes: JSON.parse(r.recipes), armory: json<Armory>(r.armory) ?? null,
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
  const skills = Object.fromEntries(professions.flatMap((p) => (c.skills[p] ? [[p, c.skills[p]]] : [])));
  return [c.name, c.cls, c.level, JSON.stringify(professions), c.upgrades, JSON.stringify(stats), JSON.stringify(skills), JSON.stringify(recipes), c.armory && JSON.stringify(c.armory)] as const;
}

export function addCharacter(c: Input): Character {
  const { lastInsertRowid } = getDb().run("INSERT INTO characters (name, class, level, professions, upgrades, stats, skills, recipes, armory) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", ...values(c));
  return getCharacter(Number(lastInsertRowid));
}

export function changeCharacter(id: number, c: Input): Character {
  getCharacter(id);
  getDb().run("UPDATE characters SET name = ?, class = ?, level = ?, professions = ?, upgrades = ?, stats = ?, skills = ?, recipes = ?, armory = ? WHERE id = ?", ...values(c), id);
  return getCharacter(id);
}

const canLearn = (r: CraftRecipe, skill: number) => r.trainer && r.skill != null && r.skill <= skill;

/**
 * Which recipes to show: those of the character's professions. onlyKnown narrows that to trainer recipes up to its skill, plus the ticked ones.
 * A profession without a skill level (saved in 1.4.0) shows its ticked recipes, or all of them when none are ticked.
 */
export function recipeFilter(c: Character, onlyKnown: boolean): (r: CraftRecipe) => boolean {
  const ticked = new Set(c.recipes);
  const some = new Set(c.recipes.map((k) => k.split("|")[0]));
  return (r) => {
    if (!c.professions.includes(r.profession)) return false;
    if (!onlyKnown || ticked.has(recipeKey(r))) return true;
    if (c.armory) return false;
    const skill = c.skills[r.profession];
    return skill ? canLearn(r, skill) : !some.has(r.profession);
  };
}

export type RecipeChoice = { key: string; name: string; itemId: number; iconId: number | null; quality: string; skill: number | null; skillAbout: boolean; trainer: boolean; learn: string | null };

/** Every recipe of a profession that can be learned, easiest first. */
export function recipeChoices(profession: string): RecipeChoice[] {
  const items = new Map(getDb().all<{ id: number; icon_id: number | null; quality: string }>("SELECT id, icon_id, quality FROM items WHERE id IN (SELECT item_id FROM recipes WHERE profession = ?)", profession).map((i) => [i.id, i]));
  const out = new Map<string, RecipeChoice>();
  for (const r of loadRecipes()) {
    if (r.profession !== profession || r.unavailable) continue;
    const i = items.get(r.itemId);
    const key = recipeKey(r);
    if (!out.has(key)) out.set(key, { key, name: r.name, itemId: r.itemId, iconId: i?.icon_id ?? null, quality: i?.quality ?? "COMMON", skill: r.skill, skillAbout: r.skillAbout, trainer: r.trainer, learn: r.learn });
  }
  return [...out.values()].sort((a, b) => (a.skill ?? 0) - (b.skill ?? 0) || a.name.localeCompare(b.name));
}

export type Suggestion = { key: string; why: "profit" | "popular"; profit: number; sold: number | null };
const EACH = 6;
/** From this skill on, "popular" means popular among the high recipes, not the leveling ones. */
const HIGH = 250;

/** A few recipes no trainer teaches that are within reach and worth having: the ones that earn most, then the ones that sell most. */
export async function suggestRecipes(house: string, profession: string, skill: number): Promise<{ suggestions: Suggestion[]; watched: number }> {
  const { margins, watched } = await getMargins({ house, profession, reliable: true, minProfit: 1, limit: 5000, only: (r) => !r.trainer && r.skill != null && r.skill <= skill });
  const level = new Map(loadRecipes().map((r) => [r.id, r.skill ?? 0]));
  const seen = new Set<string>();
  const take = (list: typeof margins, why: Suggestion["why"]) =>
    list.flatMap((m) => {
      const key = recipeKey(m.recipe);
      if (seen.size >= (why === "profit" ? EACH : EACH * 2) || seen.has(key)) return [];
      seen.add(key);
      return [{ key, why, profit: m.profit!, sold: m.sold }];
    });
  // A high price nobody pays is no profit. Without sales numbers there is nothing to go on but the price.
  const sells = margins.filter((m) => m.sellTo === "ah" && (watched ? !!m.sold : true));
  const popular = sells.filter((m) => !!m.sold && (skill < HIGH || (level.get(m.recipe.id) ?? 0) >= HIGH)).sort((a, b) => b.sold! - a.sold!);
  return { suggestions: [...take(sells, "profit"), ...take(popular, "popular")], watched };
}
