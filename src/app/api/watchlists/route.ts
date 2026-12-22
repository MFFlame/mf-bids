import { z } from "zod";
import { body, query, route } from "@/lib/api";
import { addWatchlist, houseOr, listWatchlists } from "@/lib/queries";

export const GET = route(async (req: Request) => {
  const house = await houseOr(query(req, z.object({ house: z.string().optional() })).house);
  return { house, watchlists: await listWatchlists(house) };
});

export const POST = route(async (req: Request) => {
  const { name } = await body(req, z.object({ name: z.string().trim().min(1).max(60) }));
  return addWatchlist(name);
});
