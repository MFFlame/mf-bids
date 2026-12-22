import { z } from "zod";
import { body, idSchema, query, route } from "@/lib/api";
import { markAlertsSeen } from "@/lib/ingest";
import { houseOr, listAlerts } from "@/lib/queries";

export const GET = route(async (req: Request) => {
  const house = await houseOr(query(req, z.object({ house: z.string().optional() })).house);
  return { house, alerts: await listAlerts(house) };
});

/** Mark alerts as seen. */
export const PATCH = route(async (req: Request) => markAlertsSeen((await body(req, z.object({ ids: z.array(idSchema).max(500) }))).ids));
