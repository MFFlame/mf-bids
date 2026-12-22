import { z } from "zod";
import { query, route } from "@/lib/api";
import { recipeChoices } from "@/lib/characters";

export const GET = route(async (req: Request) => ({ recipes: recipeChoices(query(req, z.object({ profession: z.string().max(40) })).profession) }));
