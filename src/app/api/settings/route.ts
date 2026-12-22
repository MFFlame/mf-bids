import { dataFolder, getDb } from "@/db";
import { keyStatus } from "@/lib/adapters/feeds/blizzard";
import { body, route } from "@/lib/api";
import { refreshHouse } from "@/lib/ingest";
import { depositRates, getSettings, settingsSchema, setValue } from "@/lib/settings";
import { checkFiles, watcherStatus } from "@/lib/watcher";
import { addonStatus, checkGameFolder } from "@/lib/wow-folder";

export const GET = route(async () => {
  const watcher = watcherStatus();
  return { settings: getSettings(), deposits: depositRates(), key: keyStatus(), dataFolder: dataFolder(), watcher, addon: addonStatus(watcher.folder) };
});

const change = settingsSchema.partial();
export const PUT = route(async (req: Request) => {
  const sent = (await req.clone().json().catch(() => ({}))) as object;
  const all = await body(req, change);
  // Only what was sent: the schema fills in defaults for the rest.
  const c = Object.fromEntries(Object.entries(all).filter(([k]) => k in sent)) as typeof all;
  if (c.wowPath) checkGameFolder(c.wowPath);
  for (const [k, v] of Object.entries(c)) setValue(k, v);
  if (c.postHours !== undefined || c.failedPosts !== undefined) for (const h of getDb().all<{ id: string }>("SELECT id FROM auction_houses")) refreshHouse(h.id);
  if (c.wowPath !== undefined || c.watchAddons !== undefined) void checkFiles();
});
