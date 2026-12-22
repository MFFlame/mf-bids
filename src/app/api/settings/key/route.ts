import { z } from "zod";
import { forgetKey, saveKey } from "@/lib/adapters/feeds/blizzard";
import { body, route } from "@/lib/api";
import { refreshDueFeeds, UserError } from "@/lib/ingest";

const text = z.string().trim().min(8).max(200);
const schema = z.union([z.object({ file: z.string().min(1).max(400) }), z.object({ id: text, secret: text })]);

/** Save a Blizzard key on this PC. It is tried first, and never sent back. */
export const POST = route(async (req: Request) => {
  const key = await body(req, schema);
  try {
    await saveKey(key);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  if (process.env.MF_BIDS_NO_REFRESH !== "1") void refreshDueFeeds();
});
export const DELETE = route(async () => forgetKey());
