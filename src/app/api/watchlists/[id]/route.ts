import { z } from "zod";
import { getDb } from "@/db";
import { body, idSchema, money, route, type Params } from "@/lib/api";
import { houseOr, watchItem } from "@/lib/queries";

const schema = z.object({ house: z.string(), itemId: idSchema, buyBelow: money, sellAbove: money });

/** Add an item to this list, or change its targets. */
export const POST = route(async (req: Request, { params }: Params) => {
  const b = await body(req, schema);
  return watchItem(idSchema.parse((await params).id), await houseOr(b.house), b.itemId, b);
});

export const DELETE = route(async (_req: Request, { params }: Params) => {
  getDb().run("DELETE FROM watchlists WHERE id = ?", idSchema.parse((await params).id));
});
