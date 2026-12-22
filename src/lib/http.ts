import { getDb } from "@/db";

/** At most one request per `gapMs` to each host. In memory, because the app is a single process. */
const nextSlot = new Map<string, number>();
export async function rateLimit(host: string, gapMs: number) {
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, at + gapMs);
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

const pausedUntil = new Map<string, number>();

/** A polite GET: spaced out per host, and a host that says 403 or 429 is left alone for a while. Some file hosts say 403 for "no such file": see forbiddenIsMissing. */
export async function politeFetch(url: string, gapMs: number, forbiddenIsMissing = false): Promise<Response> {
  const host = new URL(url).host;
  if (process.env.MF_BIDS_OFFLINE === "1") throw new Error("Offline mode is on.");
  if ((pausedUntil.get(host) ?? 0) > Date.now()) throw new Error(`${host} asked us to slow down.`);
  await rateLimit(host, gapMs);
  const r = await fetch(url, { headers: { "User-Agent": "mf-bids" }, signal: AbortSignal.timeout(15000) });
  if (r.status === 429 || (r.status === 403 && !forbiddenIsMissing)) {
    pausedUntil.set(host, Date.now() + (Number(r.headers.get("retry-after")) || 600) * 1000);
    throw new Error(`${host} refused the request (${r.status}).`);
  }
  return r;
}

/** politeFetch with a saved copy: a fresh copy is used without asking, an old one when the site cannot be reached. */
export async function cachedText(url: string, opts: { gapMs: number; maxAgeMs: number }): Promise<{ status: number; body: string }> {
  const db = getDb();
  const saved = db.get<{ status: number; body: string; fetched_at: number }>("SELECT status, body, fetched_at FROM http_cache WHERE key = ?", url);
  if (saved && Date.now() - saved.fetched_at < opts.maxAgeMs) return saved;
  try {
    const r = await politeFetch(url, opts.gapMs);
    if (!r.ok && r.status !== 404) throw new Error(`${new URL(url).host} answered ${r.status}.`);
    const body = r.ok ? await r.text() : "";
    db.run("INSERT INTO http_cache (key, status, body, fetched_at) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET status = excluded.status, body = excluded.body, fetched_at = excluded.fetched_at", url, r.status, body, Date.now());
    return { status: r.status, body };
  } catch (e) {
    if (saved) return saved;
    throw e;
  }
}
