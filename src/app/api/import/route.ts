import { z } from "zod";
import { body, route } from "@/lib/api";
import { importHistory } from "@/lib/import-history";

/** Add the history in Crafting Profit's prices.db or another mf-bids.db on this PC. */
export const POST = route(async (req: Request) => importHistory((await body(req, z.object({ file: z.string().min(1).max(400) }))).file));
