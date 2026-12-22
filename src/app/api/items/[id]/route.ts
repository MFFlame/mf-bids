import { z } from "zod";
import { idSchema, query, route, type Params } from "@/lib/api";
import { getItem, houseOr } from "@/lib/queries";

export const GET = route(async (req: Request, { params }: Params) => {
  const id = idSchema.parse((await params).id);
  const house = await houseOr(query(req, z.object({ house: z.string().optional() })).house);
  return { house, ...(await getItem(id, house)) };
});
