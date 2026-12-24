/**
 * Hours before the same character can make a recipe again. Blizzard's catalog leaves these out, so they are listed by hand.
 * Checked on 24 December 2026 against kami-labs.fr (tooltips from the game) and wowcalc.net (game client 1.60.1).
 */
const ESSENCES = ["Air to Fire", "Fire to Earth", "Earth to Water", "Water to Air", "Undeath to Water", "Water to Undeath", "Life to Earth", "Earth to Life"];
const HOURS: Record<string, number> = {
  Mooncloth: 95, "Transmute: Arcanite": 47, "Transmute: Legionite": 47, "Transmute: Iron to Gold": 1, "Transmute: Mithril to Truesilver": 1, "Transmute: Elemental Fire": 1 / 6,
  ...Object.fromEntries(ESSENCES.map((e) => [`Transmute: ${e}`, 23])),
  // Only wowcalc.net lists these two.
  "Refined Scale of Onyxia": 2, "Snowmaster 9000": 23,
};
/** wowcalc.net: making one of these starts the wait for all of them. */
const SHARED = new Set(["Transmute: Arcanite", "Transmute: Legionite", "Transmute: Elemental Fire", "Refined Scale of Onyxia", ...ESSENCES.map((e) => `Transmute: ${e}`)]);

export const waitHours = (recipe: string): number | null => HOURS[recipe] ?? null;
export const sharesWait = (recipe: string) => SHARED.has(recipe);

/** "Once every 4 days" */
export function waitText(hours: number): string {
  if (hours < 1) return `Once every ${Math.round(hours * 60)} minutes`;
  if (hours < 20) return hours === 1 ? "Once an hour" : `Once every ${hours} hours`;
  const days = Math.round(hours / 24);
  return days <= 1 ? "Once a day" : `Once every ${days} days`;
}
