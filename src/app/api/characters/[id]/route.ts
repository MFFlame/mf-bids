import { getDb } from "@/db";
import { body, idSchema, route, type Params } from "@/lib/api";
import { changeCharacter, characterSchema } from "@/lib/characters";

export const PUT = route(async (req: Request, { params }: Params) => changeCharacter(idSchema.parse((await params).id), await body(req, characterSchema)));

export const DELETE = route(async (_req: Request, { params }: Params) => {
  getDb().run("DELETE FROM characters WHERE id = ?", idSchema.parse((await params).id));
});
