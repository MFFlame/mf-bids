import { z } from "zod";
import { query, route } from "@/lib/api";
import { recipeChoices, suggestRecipes } from "@/lib/characters";
import { MAX_SKILL } from "@/lib/gear";
import { houseOr } from "@/lib/queries";

const schema = z.object({ profession: z.string().max(40), house: z.string().optional(), skill: z.coerce.number().int().min(1).max(MAX_SKILL).optional() });

/** All recipes of a profession and, with a skill level, a few worth getting. */
export const GET = route(async (req: Request) => {
  const { profession, house, skill } = query(req, schema);
  return { recipes: recipeChoices(profession), ...(skill ? await suggestRecipes(await houseOr(house), profession, skill) : { suggestions: [], watched: 0 }) };
});
