import { z } from "zod";
import { flag, idSchema, query, route } from "@/lib/api";
import { getCharacter, recipeFilter } from "@/lib/characters";
import { CLASSES } from "@/lib/gear";
import { getMargins, houseOr, MARGIN_SORTS } from "@/lib/queries";

const schema = z.object({
  house: z.string().optional(),
  profession: z.string().max(40).optional(),
  class: z.enum(CLASSES).optional(),
  q: z.string().max(200).optional(),
  craftMaterials: flag.optional(),
  reliable: flag.optional(),
  minProfit: z.coerce.number().int().optional(),
  sort: z.enum(MARGIN_SORTS).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  all: flag.optional(),
  /** Only what this character can craft; ticked leaves out the recipes it does not know. */
  character: idSchema.optional(),
  ticked: flag.optional(),
});

export const GET = route(async (req: Request) => {
  const { class: cls, character, ticked, ...q } = query(req, schema);
  const house = await houseOr(q.house);
  return { house, ...(await getMargins({ ...q, cls, house, only: character ? recipeFilter(getCharacter(character), !!ticked) : undefined })) };
});
