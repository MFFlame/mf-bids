import { z } from "zod";
import { flag, query, route } from "@/lib/api";
import { getMargins, houseOr } from "@/lib/queries";

const schema = z.object({
  house: z.string().optional(),
  profession: z.string().max(40).optional(),
  q: z.string().max(200).optional(),
  craftMaterials: flag.optional(),
  reliable: flag.optional(),
  minProfit: z.coerce.number().int().optional(),
  sort: z.enum(["profit", "margin", "change"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  all: flag.optional(),
});

export const GET = route(async (req: Request) => {
  const q = query(req, schema);
  const house = await houseOr(q.house);
  return { house, ...(await getMargins({ ...q, house })) };
});
