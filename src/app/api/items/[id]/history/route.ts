import { z } from "zod";
import { idSchema, query, route, type Params } from "@/lib/api";
import { getHistory, houseOr } from "@/lib/queries";

const schema = z.object({ house: z.string().optional(), range: z.enum(["24h", "7d", "30d", "all"]).default("7d") });

export const GET = route(async (req: Request, { params }: Params) => {
  const id = idSchema.parse((await params).id);
  const q = query(req, schema);
  const house = await houseOr(q.house);
  return { house, ...(await getHistory(id, house, q.range)) };
});
