import { z } from "zod";
import { getDb, json } from "@/db";
import { keyStatus, portrait, profile } from "./adapters/feeds/blizzard";
import { armorySchema, changeCharacter, listCharacters, recipeKey, type Armory, type Character, type Worn } from "./characters";
import { loadRecipes } from "./craft-data";
import { CLASS_STATS, CLASSES, MAX_SKILL, type ClassName } from "./gear";
import { UserError } from "./ingest";

/** What the armory knows about a character, in the app's own words. */
export type Found = Pick<Character, "name" | "cls" | "level" | "professions" | "skills" | "recipes" | "stats"> & { armory: Armory };

/** "Judgement Judy" is judgement-judy: names are unique in a region, so there is no realm. */
export const slugOf = (name: string) => name.trim().toLowerCase().split(/[\s-]+/).filter(Boolean).join("-");

const named = z.object({ name: z.string() });
const typed = z.object({ type: z.string() });
const summary = z.object({ name: z.string(), surname: z.string().nullish(), level: z.number(), character_class: named, last_login_timestamp: z.number().nullish(), guild: named.nullish() });
const trade = z.object({ profession: named, tiers: z.array(z.object({ skill_points: z.number().nullish(), known_recipes: z.array(named).nullish() })).nullish() });
const trades = z.object({ primaries: z.array(trade).nullish(), secondaries: z.array(trade).nullish() });
const gear = z.object({
  equipped_items: z.array(z.object({ item: z.object({ id: z.number() }), slot: typed, name: z.string(), quality: typed, stats: z.array(z.object({ type: typed, value: z.number(), is_negated: z.boolean().nullish() })).nullish() })).nullish(),
});

const SLOT: Record<string, string> = {
  HEAD: "Head", NECK: "Neck", SHOULDER: "Shoulders", BACK: "Back", CHEST: "Chest", WRIST: "Wrists", HANDS: "Hands", WAIST: "Waist", LEGS: "Legs", FEET: "Feet",
  FINGER_1: "Ring", FINGER_2: "Ring", TRINKET_1: "Trinket", TRINKET_2: "Trinket", MAIN_HAND: "Weapon", OFF_HAND: "Off hand", RANGED: "Ranged",
};
/** The app's names, and how many points make one of them: 14 critical strike rating is 1%. */
const STAT: Record<string, [string[], number?]> = {
  STRENGTH: [["str"]], AGILITY: [["agi"]], STAMINA: [["sta"]], INTELLECT: [["int"]], SPIRIT: [["spi"]], ATTACK_POWER: [["ap"]], SPELL_POWER: [["sp", "heal"]], SPELL_DAMAGE_DONE: [["sp"]],
  SPELL_HEALING_DONE: [["heal"]], MANA_REGENERATION: [["mp5"]], DEFENSE_SKILL_RATING: [["def"]], HIT_RATING: [["hit"], 10], CRIT_RATING: [["crit"], 14],
  FIRE_RESISTANCE: [["rfire"]], FROST_RESISTANCE: [["rfrost"]], NATURE_RESISTANCE: [["rnature"]], SHADOW_RESISTANCE: [["rshadow"]], ARCANE_RESISTANCE: [["rarcane"]],
  BONUS_STAT_FIRE_DAMAGE_DONE: [["fire"]], BONUS_STAT_FROST_DAMAGE_DONE: [["frost"]], BONUS_STAT_SHADOW_DAMAGE_DONE: [["shadow"]], BONUS_STAT_ARCANE_DAMAGE_DONE: [["arcane"]],
  BONUS_STAT_NATURE_DAMAGE_DONE: [["nature"]], BONUS_STAT_HOLY_DAMAGE_DONE: [["holy"]],
};

export function readGear(raw: unknown): Worn[] {
  return (gear.parse(raw).equipped_items ?? []).flatMap((i) => {
    const slot = SLOT[i.slot.type];
    if (!slot) return []; // shirts and tabards
    // The app's own numbers are the ones the upgrades are listed with. A piece "of the Sorcerer" has its stats only here.
    const known = getDb().get<{ name: string; stats: string | null; icon_id: number | null }>("SELECT name, stats, icon_id FROM items WHERE id = ?", i.item.id);
    const stats: Record<string, number> = (known?.name === i.name && json<Record<string, number>>(known.stats)) || {};
    if (!Object.keys(stats).length)
      for (const s of i.stats ?? []) {
        const [names, per = 1] = STAT[s.type.type] ?? [[]];
        for (const n of names) if (!s.is_negated) stats[n] = Math.round(((stats[n] ?? 0) + s.value / per) * 10) / 10;
      }
    return [{ slot, id: i.item.id, name: i.name, quality: i.quality.type, iconId: known?.icon_id ?? -i.item.id, stats }];
  });
}

/** Professions with crafts, their skill, and every known recipe the app has too. */
export function readTrades(raw: unknown): Pick<Found, "professions" | "skills" | "recipes"> {
  const { primaries, secondaries } = trades.parse(raw);
  const all = loadRecipes().filter((r) => !r.unavailable);
  const skills: Record<string, number> = {};
  const recipes = new Set<string>();
  for (const t of [...(primaries ?? []), ...(secondaries ?? [])]) {
    const mine = all.filter((r) => r.profession === t.profession.name);
    if (!mine.length) continue;
    skills[t.profession.name] = Math.min(MAX_SKILL, Math.max(1, ...(t.tiers ?? []).map((x) => x.skill_points ?? 0)));
    const known = new Set((t.tiers ?? []).flatMap((x) => x.known_recipes ?? []).map((r) => r.name));
    for (const r of mine) if (known.has(r.name)) recipes.add(recipeKey(r));
  }
  return { professions: Object.keys(skills).sort(), skills, recipes: [...recipes] };
}

/** The stats that come up most on what a character wears, as a first guess at what it wants. */
export function likelyStats(cls: ClassName, worn: Worn[]): string[] {
  const often = (s: string) => worn.filter((w) => w.stats[s] > 0).length;
  // Spell power counts as healing too, so healing says something only on pieces made for it.
  const heals = worn.some((w) => (w.stats.heal ?? 0) > (w.stats.sp ?? 0));
  // Stamina is on nearly everything, so it says nothing.
  return CLASS_STATS[cls].filter((s) => s !== "sta" && (s !== "heal" || heals) && often(s) >= 4).sort((a, b) => often(b) - often(a)).slice(0, 3);
}

export async function findOnArmory(region: string, name: string): Promise<Found> {
  if (process.env.MF_BIDS_OFFLINE === "1") throw new UserError("Offline mode is on.");
  if (!keyStatus().ready) throw new UserError("Finding a character needs a free Blizzard key. Add one under Menu, Settings, or fill in the character yourself.");
  const slug = slugOf(name);
  if (!slug.includes("-")) throw new UserError("Type the first name and the surname, like Judgement Judy.");
  const ask = async (tail: string) => {
    try {
      return await profile(region, slug, tail);
    } catch (e) {
      console.warn(`Armory: ${(e as Error).message}`);
      throw new UserError("Blizzard's armory did not answer. Try again in a few minutes.", 502);
    }
  };
  const [who, jobs, worn] = await Promise.all([ask(""), ask("/professions"), ask("/equipment")]);
  if (!who) throw new UserError(`No ${name.trim()} on the ${region.toUpperCase()} armory. Check the spelling. A character shows up from level 10, after it has logged out once.`, 404);
  const s = summary.parse(who);
  const cls = CLASSES.find((c) => c === s.character_class.name);
  if (!cls) throw new UserError(`MF Bids does not know the class ${s.character_class.name}.`);
  const gear = worn ? readGear(worn) : [];
  return {
    name: [s.name, s.surname].filter(Boolean).join(" "), cls, level: Math.min(60, Math.max(1, s.level)), ...readTrades(jobs ?? {}), stats: likelyStats(cls, gear),
    armory: armorySchema.parse({ region, slug, checked: Date.now(), login: s.last_login_timestamp ?? null, guild: s.guild?.name ?? null, portrait: await portrait(region, slug).catch(() => null), gear }),
  };
}

const EVERY = 6 * 3600_000;

/** Looks up the characters that came from the armory again. What the player chose stays: name, stats and extra recipes. */
export async function refreshCharacters(): Promise<number> {
  if (process.env.MF_BIDS_OFFLINE === "1" || !keyStatus().ready) return 0;
  let changed = 0;
  for (const c of listCharacters()) {
    if (!c.armory || Date.now() - c.armory.checked < EVERY) continue;
    try {
      const f = await findOnArmory(c.armory.region, c.armory.slug);
      // Not played since: changes made by hand are newer than the armory.
      const same = f.armory.login != null && f.armory.login === c.armory.login;
      changeCharacter(c.id, same ? { ...c, armory: { ...c.armory, checked: Date.now(), portrait: f.armory.portrait ?? c.armory.portrait } } : { ...c, level: f.level, professions: f.professions, skills: f.skills, recipes: [...new Set([...f.recipes, ...c.recipes])], armory: { ...f.armory, portrait: f.armory.portrait ?? c.armory.portrait } });
      changed++;
    } catch (e) {
      console.warn(`Armory, character ${c.id}: ${(e as Error).message}`);
    }
  }
  return changed;
}
