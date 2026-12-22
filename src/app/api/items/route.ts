import { z } from "zod";
import { flag, query, route } from "@/lib/api";
import { CLASSES } from "@/lib/gear";
import { houseOr, searchItems } from "@/lib/queries";

const schema = z.object({
  house: z.string().optional(),
  q: z.string().max(200).optional(),
  slot: z.string().max(40).optional(),
  category: z.string().max(40).optional(),
  quality: z.string().max(20).optional(),
  class: z.enum(CLASSES).optional(),
  profession: z.string().max(40).optional(),
  kind: z.enum(["crafted", "materials", "recipes"]).optional(),
  flag: z.enum(["deal", "flip", "vendor"]).optional(),
  listed: flag.optional(),
  sort: z.enum(["name", "market", "quantity", "sold", "change", "flip", "vendor", "volatility"]).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
  page: z.coerce.number().int().min(1).max(10000).optional(),
  size: z.coerce.number().int().min(1).max(200).optional(),
});

export const GET = route(async (req: Request) => {
  const { class: cls, ...q } = query(req, schema);
  const house = await houseOr(q.house);
  return { house, ...(await searchItems({ ...q, cls, house })) };
});
