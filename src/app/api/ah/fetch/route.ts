import { z } from "zod";
import { body, route } from "@/lib/api";
import { fetchFeed } from "@/lib/ingest";

/** Get a fresh scan from the auction house's live feed now. */
export const POST = route(async (req: Request) => fetchFeed((await body(req, z.object({ house: z.string() }))).house));
