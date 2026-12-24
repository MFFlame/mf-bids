import { getDb, json, type TooltipLine } from "@/db";
import { idSchema, route, type Params } from "@/lib/api";

/** The item's text as the game shows it. Null when we do not have it. */
export const GET = route(async (_req: Request, { params }: Params) => {
  const id = idSchema.parse((await params).id);
  return { lines: json<TooltipLine[]>(getDb().get<{ tooltip: string | null }>("SELECT tooltip FROM items WHERE id = ?", id)?.tooltip ?? null) };
});
