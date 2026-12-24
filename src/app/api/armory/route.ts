import { z } from "zod";
import { body, route } from "@/lib/api";
import { findOnArmory, refreshCharacters } from "@/lib/armory";

const schema = z.object({ region: z.string().toLowerCase().pipe(z.enum(["us", "eu", "kr", "tw"])), name: z.string().trim().min(1, "Type a name").max(60) });

/** Finds a character. Nothing is saved yet. */
export const POST = route(async (req: Request) => {
  const { region, name } = await body(req, schema);
  return findOnArmory(region, name);
});

/** Looks up the saved characters again when that is due. */
export const PUT = route(async () => ({ changed: await refreshCharacters() }));
