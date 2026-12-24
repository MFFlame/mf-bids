import { z } from "zod";
import { flag, query, route } from "@/lib/api";
import { CLASSES, SLOTS, STATS } from "@/lib/gear";
import { houseOr } from "@/lib/queries";
import { bestPerSlot, findUpgrades } from "@/lib/upgrades";

const schema = z.object({
  house: z.string().optional(),
  class: z.enum(CLASSES),
  level: z.coerce.number().int().min(1).max(60).default(60),
  slot: z.enum(SLOTS).optional(),
  type: z.string().max(40).optional(),
  stats: z.string().max(200).transform((s) => s.split(",")).refine((l) => l.every((s) => Object.hasOwn(STATS, s)), "Unknown stat").optional(),
  /** any: gear with at least one of the stats, instead of all of them. */
  match: z.enum(["all", "any"]).optional(),
  from: z.enum(["ah", "other"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  /** Also answer with the best piece for sale in every slot. */
  best: flag.optional(),
});

/** Gear for a class, best first, with how to get it. */
export const GET = route(async (req: Request) => {
  const { class: cls, best, ...q } = query(req, schema);
  const house = await houseOr(q.house);
  return { house, ...findUpgrades({ ...q, cls, house }), ...(best && { best: bestPerSlot({ house, cls, level: q.level, stats: q.stats, match: q.match }) }) };
});
