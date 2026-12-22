import { refreshItem } from "@/lib/adapters/itemdb";
import { idSchema, route, type Params } from "@/lib/api";
import { UserError } from "@/lib/ingest";

/** Look this item up in the outside item database and fill the gaps. */
export const POST = route(async (_req: Request, { params }: Params) => {
  const hit = await refreshItem(idSchema.parse((await params).id));
  if (!hit) throw new UserError("No item database knows this item, or none could be reached.", 404);
  return { from: hit.from };
});
