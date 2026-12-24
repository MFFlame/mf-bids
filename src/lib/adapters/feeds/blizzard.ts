import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dataFolder } from "@/db";
import { rateLimit } from "../../http";
import type { Lot } from "../../sales";
import type { AuctionFeed } from "../types";

type Raw = { id: number; time_left?: string; item: { id: number }; quantity: number; buyout?: number; unit_price?: number };
const TIME_LEFT = ["SHORT", "MEDIUM", "LONG", "VERY_LONG"];
const REGIONS = new Set(["us", "eu", "kr", "tw"]);

/**
 * The key saved on the Settings page (blizzard-key.json next to the database), else BLIZZARD_CLIENT_ID and
 * BLIZZARD_CLIENT_SECRET, else a JSON file named by BLIZZARD_KEY_FILE.
 * It stays on this PC: it is never sent to the page, written to a log or built into the app.
 */
const savedKey = () => path.join(dataFolder(), "blizzard-key.json");
type Key = { id: string; secret: string };

/** Reads client_id and client_secret from a JSON file. */
function keyFrom(file: string): Key | null {
  try {
    const c = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return typeof c.client_id === "string" && typeof c.client_secret === "string" && c.client_id && c.client_secret ? { id: c.client_id, secret: c.client_secret } : null;
  } catch {
    return null;
  }
}

function readKey(): Key | null {
  const { BLIZZARD_CLIENT_ID: id, BLIZZARD_CLIENT_SECRET: secret, BLIZZARD_KEY_FILE: file } = process.env;
  return keyFrom(savedKey()) ?? (id && secret ? { id, secret } : file ? keyFrom(file) : null);
}

export const keyStatus = () => ({ ready: !!readKey(), saved: existsSync(savedKey()) });

/** Tries the key with Blizzard first and keeps it only when it works. */
export async function saveKey(from: Key | { file: string }) {
  const key = "file" in from ? keyFrom(from.file) : from;
  if (!key) throw new Error("That file holds no Blizzard key. It needs client_id and client_secret.");
  const fresh = process.env.MF_BIDS_OFFLINE === "1" ? undefined : await requestToken(key);
  mkdirSync(dataFolder(), { recursive: true });
  writeFileSync(savedKey(), JSON.stringify({ client_id: key.id, client_secret: key.secret }), { mode: 0o600 });
  token = fresh;
}
export function forgetKey() {
  rmSync(savedKey(), { force: true });
  token = undefined;
}

let token: { value: string; until: number } | undefined;

async function accessToken(): Promise<string> {
  if (token && Date.now() < token.until) return token.value;
  const key = readKey();
  if (!key) throw new Error("No Blizzard key is set up.");
  token = await requestToken(key);
  return token.value;
}

async function requestToken(key: Key) {
  const r = await fetch("https://oauth.battle.net/token", {
    method: "POST",
    body: "grant_type=client_credentials",
    headers: {
      Authorization: "Basic " + Buffer.from(`${key.id}:${key.secret}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Blizzard did not accept the key (${r.status}).`);
  const d = (await r.json()) as { access_token: string; expires_in?: number };
  return { value: d.access_token, until: Date.now() + ((d.expires_in ?? 3600) - 60) * 1000 };
}

/** An item's icon, or null when Blizzard has none. Uses the EU database; items are the same everywhere. */
export async function itemIcon(id: number): Promise<{ fileId: number; url: string } | null> {
  await rateLimit("eu.api.blizzard.com", 40); // Blizzard allows 100 a second and 36,000 an hour
  const r = await fetch(`https://eu.api.blizzard.com/data/wow/media/item/${id}?namespace=static-forever-eu`, {
    headers: { Authorization: `Bearer ${await accessToken()}` },
    signal: AbortSignal.timeout(30000),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Blizzard answered ${r.status}.`);
  const icon = ((await r.json()) as { assets?: { key: string; value: string; file_data_id?: number }[] }).assets?.find((a) => a.key === "icon");
  if (!icon?.file_data_id || new URL(icon.value).host !== "render.worldofwarcraft.com") return null;
  return { fileId: icon.file_data_id, url: icon.value };
}

/** One part of a character's public armory page, or null when there is no such character. */
export async function profile(region: string, slug: string, tail = ""): Promise<unknown> {
  if (!REGIONS.has(region)) throw new Error(`Unknown region: ${region}`);
  const host = `${region}.api.blizzard.com`;
  await rateLimit(host, 40);
  const r = await fetch(`https://${host}/profile/wow/character/${encodeURIComponent(slug)}${tail}?namespace=profile-forever-${region}&locale=en_US`, {
    headers: { Authorization: `Bearer ${await accessToken()}` },
    signal: AbortSignal.timeout(20000),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Blizzard answered ${r.status}.`);
  return r.json();
}

/** A character's face as a data: address, or null. Blizzard makes it some hours after a character first shows up. */
export async function portrait(region: string, slug: string): Promise<string | null> {
  const media = (await profile(region, slug, "/character-media")) as { assets?: { key: string; value: string }[] } | null;
  const url = media?.assets?.find((a) => a.key === "avatar")?.value;
  if (!url || new URL(url).host !== "render.worldofwarcraft.com") return null;
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const image = r.ok && r.headers.get("content-type") === "image/jpeg" ? Buffer.from(await r.arrayBuffer()) : null;
  return image && image.length < 40_000 ? `data:image/jpeg;base64,${image.toString("base64")}` : null;
}

/** WoW Forever groups auctions by ruleset + auction house. Stackable goods are a second list, priced per unit. */
export const blizzard: AuctionFeed = {
  id: "blizzard",
  label: "Blizzard (official)",
  problem() {
    if (process.env.MF_BIDS_OFFLINE === "1") return "Offline mode is on.";
    return readKey() ? null : "No Blizzard key yet. Add one under Settings, or scan with the addon instead.";
  },
  async fetch(config) {
    const region = String(config.region).toLowerCase();
    if (!REGIONS.has(region)) throw new Error(`Unknown region: ${region}`);
    const base = `https://${region}.api.blizzard.com/data/wow/ruleset/${Number(config.ruleset)}/auctions/${Number(config.auctionHouse)}`;
    const auth = { Authorization: `Bearer ${await accessToken()}` };
    const get = async (tail: string) => {
      const r = await fetch(`${base}${tail}?namespace=dynamic-forever-${region}&locale=en_US`, { headers: auth, signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw new Error(`Blizzard answered ${r.status}.`);
      return { made: Date.parse(r.headers.get("last-modified") ?? ""), auctions: ((await r.json()) as { auctions?: Raw[] }).auctions ?? [] };
    };
    const [gear, goods] = await Promise.all([get(""), get("/commodities")]);
    const all = [...gear.auctions, ...goods.auctions];
    const lots: Lot[] = [];
    const listings = all.flatMap((a) => {
      const quantity = a.quantity || 1;
      const unitPrice = a.unit_price ?? (a.buyout ?? 0) / quantity;
      if (!(unitPrice > 0)) return [];
      lots.push({ id: a.id, itemId: a.item.id, unitPrice, quantity, left: Math.max(0, TIME_LEFT.indexOf(a.time_left ?? "")) });
      return [{ itemId: a.item.id, unitPrice, quantity }];
    });
    if (!listings.length) throw new Error("Blizzard sent an empty auction house, so nothing was saved.");
    // The two lists are refreshed together, about once an hour. Without their time, or with half of the pair renewed, sales cannot be counted.
    const paired = Math.abs(gear.made - goods.made) < 10 * 60_000;
    return { listings, summaries: [], named: [], skipped: all.length - listings.length, takenAt: new Date(), ...(paired && { lots, lotsAt: new Date(gear.made) }) };
  },
};
