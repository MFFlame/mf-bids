import { z } from "zod";
import { getDb } from "@/db";
import { body, route } from "@/lib/api";
import { houseId } from "@/lib/houses";
import { UserError } from "@/lib/ingest";
import { filterOptions, listHouses } from "@/lib/queries";

export const GET = route(async () => ({ houses: await listHouses(), filters: await filterOptions() }));

const label = z.string().trim().min(1).max(40);
const schema = z.object({
  region: z.enum(["EU", "US", "KR", "TW"]),
  realm: label,
  faction: z.enum(["Horde", "Alliance", "Neutral"]),
  /** Blizzard's numbers, for live prices. Leave out for an upload-only auction house. */
  ruleset: z.number().int().positive().optional(),
  auctionHouse: z.number().int().positive().optional(),
});

export const POST = route(async (req: Request) => {
  const h = await body(req, schema);
  const id = houseId(h.region, h.realm, h.faction);
  const config = h.ruleset && h.auctionHouse ? JSON.stringify({ region: h.region.toLowerCase(), ruleset: h.ruleset, auctionHouse: h.auctionHouse }) : null;
  const db = getDb();
  if (db.get("SELECT 1 FROM auction_houses WHERE id = ? OR (NOT is_sample AND region = ? AND lower(realm) = lower(?) AND faction = ?)", id, h.region, h.realm, h.faction)) throw new UserError("That auction house is already there.", 409);
  db.run("INSERT INTO auction_houses (id, region, realm, faction, feed, feed_config) VALUES (?, ?, ?, ?, ?, ?)", id, h.region, h.realm, h.faction, config && "blizzard", config);
  return { id };
});
