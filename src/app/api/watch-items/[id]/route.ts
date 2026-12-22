import { getDb } from "@/db";
import { idSchema, route, type Params } from "@/lib/api";

export const DELETE = route(async (_req: Request, { params }: Params) => {
  getDb().run("DELETE FROM watchlist_items WHERE id = ?", idSchema.parse((await params).id));
});
