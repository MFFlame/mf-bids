/** What the upgrade finder knows about classes, slots and stats. Used by the page and the server. */
export const CLASSES = ["Warrior", "Paladin", "Hunter", "Rogue", "Priest", "Shaman", "Mage", "Warlock", "Druid"] as const;
export type ClassName = (typeof CLASSES)[number];

/** The highest profession skill. */
export const MAX_SKILL = 300;

export const BODY_SLOTS = ["Head", "Shoulders", "Chest", "Wrists", "Hands", "Waist", "Legs", "Feet"];
export const SLOTS = ["Head", "Neck", "Shoulders", "Back", "Chest", "Wrists", "Hands", "Waist", "Legs", "Feet", "Ring", "Trinket", "Weapon", "Off hand", "Ranged"] as const;

/** The best armor a class can wear, below level 40 and from level 40. */
export const ARMOR: Record<ClassName, [string, string]> = {
  Warrior: ["Mail", "Plate"], Paladin: ["Mail", "Plate"], Hunter: ["Leather", "Mail"], Shaman: ["Leather", "Mail"], Rogue: ["Leather", "Leather"], Druid: ["Leather", "Leather"],
  Priest: ["Cloth", "Cloth"], Mage: ["Cloth", "Cloth"], Warlock: ["Cloth", "Cloth"],
};
export const ARMOR_TYPES = ["Cloth", "Leather", "Mail", "Plate"];

/** SQL and values that pick gear this class would wear: no cloth for a warrior, although the game allows it. `i` is the items table. */
export const wornBy = (cls: ClassName): [string, string[]] => [
  `(EXISTS (SELECT 1 FROM json_each(i.classes) WHERE value = ?) AND (i.type IS NULL OR i.slot IS NULL OR i.type NOT IN (${marks(ARMOR_TYPES)}) OR i.slot NOT IN (${marks(BODY_SLOTS)}) OR i.type IN (?, ?)))`,
  [cls, ...ARMOR_TYPES, ...BODY_SLOTS, ...ARMOR[cls]],
];
const marks = (l: readonly string[]) => l.map(() => "?").join(", ");

/** Name, and the sign after the number. The order is the order on screen. */
export const STATS: Record<string, [string, string?]> = {
  hit: ["Hit", "%"], crit: ["Crit", "%"], str: ["Strength"], agi: ["Agility"], sta: ["Stamina"], int: ["Intellect"], spi: ["Spirit"], ap: ["Attack Power"], rap: ["Ranged Attack Power"],
  sp: ["Spell Power"], heal: ["Healing"], mp5: ["Mana per 5 sec"], fire: ["Fire Damage"], frost: ["Frost Damage"], shadow: ["Shadow Damage"], arcane: ["Arcane Damage"], nature: ["Nature Damage"],
  holy: ["Holy Damage"], def: ["Defense"], dodge: ["Dodge", "%"], parry: ["Parry", "%"], block: ["Block", "%"],
  rfire: ["Fire Resistance"], rfrost: ["Frost Resistance"], rnature: ["Nature Resistance"], rshadow: ["Shadow Resistance"], rarcane: ["Arcane Resistance"],
};
export const RESIST = ["rfire", "rfrost", "rnature", "rshadow", "rarcane"];
const list = (s: string) => s.split(" ");
export const CLASS_STATS: Record<ClassName, string[]> = {
  Warrior: list("hit crit str agi sta ap def dodge parry block"), Paladin: list("hit crit str sta int spi ap sp heal mp5 holy def dodge parry block"),
  Hunter: list("hit crit agi sta int spi ap rap mp5"), Rogue: list("hit crit agi str sta ap dodge parry"), Priest: list("hit crit int spi sta sp heal mp5 shadow holy"),
  Shaman: list("hit crit str agi sta int spi ap sp heal mp5 nature fire frost block"), Mage: list("hit crit int spi sta sp fire frost arcane mp5"),
  Warlock: list("hit crit int spi sta sp shadow fire mp5"), Druid: list("hit crit str agi sta int spi ap sp heal mp5 arcane nature def dodge"),
};

/** Stats that show a piece was made for another role. Such gear is listed last. */
const SPELL = list("sp heal mp5 fire frost shadow arcane nature holy");
const MELEE = list("str agi ap rap");
export const WRONG_STATS: Partial<Record<ClassName, string[]>> = {
  Warrior: [...SPELL, "int"], Rogue: [...SPELL, "int"], Hunter: SPELL.filter((s) => s !== "mp5"), Priest: MELEE, Mage: MELEE, Warlock: MELEE,
};
