import { z } from "zod";
import { flag, query, route } from "@/lib/api";
import { CLASSES } from "@/lib/gear";
import { getMargins, houseOr } from "@/lib/queries";

const schema = z.object({
  house: z.string().optional(),
  profession: z.string().max(40).optional(),
  class: z.enum(CLASSES).optional(),
  q: z.string().max(200).optional(),
  craftMaterials: flag.optional(),
  reliable: flag.optional(),
  minProfit: z.coerce.number().int().optional(),
  sort: z.enum(["profit", "margin", "change", "sold", "daily"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  all: flag.optional(),
});

export const GET = route(async (req: Request) => {
  const { class: cls, ...q } = query(req, schema);
  const house = await houseOr(q.house);
  return { house, ...(await getMargins({ ...q, cls, house })) };
});
