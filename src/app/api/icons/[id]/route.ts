import { z } from "zod";
import { getDb } from "@/db";
import { itemIcon, keyStatus } from "@/lib/adapters/feeds/blizzard";
import { wowhead } from "@/lib/adapters/itemdb";
import { route, type Params } from "@/lib/api";
import { politeFetch } from "@/lib/http";

const send = (image: Uint8Array) =>
  new Response(new Uint8Array(image), { headers: { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=604800" } });

/** Items whose picture nobody has. Not asked for again until the app restarts. */
const missing = new Set<number>();

/** Blizzard's picture host answers 403 when it lacks a file. */
async function download(url: string): Promise<Uint8Array | null> {
  const r = await politeFetch(url, 100, true);
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
}

async function find(item: number): Promise<Uint8Array | null> {
  if (keyStatus().ready) {
    const icon = await itemIcon(item).catch(() => null);
    const image = icon && (await download(icon.url));
    if (image) return image;
  }
  const name = (await wowhead.getItem(item))?.icon;
  return name && /^[\w-]+$/.test(name) ? download(`https://render.worldofwarcraft.com/eu/icons/56/${name}.jpg`) : null;
}

/** Saved icons. A negative number is an item whose icon we do not have yet: fetched once, then kept. */
export const GET = route(async (_req: Request, { params }: Params) => {
  const id = z.coerce.number().int().min(-(2 ** 31)).max(2 ** 31 - 1).parse((await params).id);
  const db = getDb();
  const saved = db.get<{ image: Uint8Array }>("SELECT image FROM icons WHERE id = ?", id);
  if (saved) return send(saved.image);
  if (id < 0 && !missing.has(id)) {
    try {
      const image = await find(-id);
      if (image) {
        db.run("INSERT INTO icons (id, image) VALUES (?, ?) ON CONFLICT DO NOTHING", id, image);
        return send(image);
      }
      missing.add(id);
    } catch (e) {
      console.warn(`Icon ${id}: ${(e as Error).message}`);
    }
  }
  return new Response(null, { status: 404 });
});
