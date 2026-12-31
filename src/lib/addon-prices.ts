import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getDb } from "@/db";
import { RULESETS } from "./adapters/addons";
import { feesFor } from "./settings";
import { addonFolder, gameFolder } from "./wow-folder";

const FILE = "AppData.lua";
/** The addon's name for an auction house, for example EU-PvE-Horde. */
const rulesetOf = Object.fromEntries(Object.entries(RULESETS).map(([short, realm]) => [realm.toLowerCase(), short]));

type House = { id: string; region: string; realm: string; faction: string; last: number; scan: number };
type Price = { item_id: number; market: number; min_buyout: number; median: number | null; quantity: number; avg_7d: number | null; history_days: number; volatility: number | null };

/** Everything the addon should know, as a Lua file. The first line tells which prices it holds. Prices only: no key, no account and no character. */
export function addonPrices(): { mark: string; lua: () => string } {
  const db = getDb();
  const houses = db
    .all<House>(
      `SELECT h.id, h.region, h.realm, h.faction, max(s.taken_at) AS last, max(s.id) AS scan FROM auction_houses h JOIN scan_sessions s ON s.house_id = h.id
       WHERE NOT h.is_sample GROUP BY h.id ORDER BY h.id`,
    )
    .flatMap((h) => {
      const ruleset = rulesetOf[h.realm.toLowerCase()];
      return ruleset && /^[A-Z]{2}$/.test(h.region) && /^(Horde|Alliance|Neutral)$/.test(h.faction) ? [{ ...h, key: `${h.region}-${ruleset}-${h.faction}`, deposit: feesFor(h.faction).deposit }] : [];
    });
  const mark = `-- MF Bids prices: ${houses.map((h) => `${h.key} ${h.scan} ${h.deposit}`).join(", ") || "none"}`;
  const lua = () => {
    const parts = houses.map((h) => {
      const prices = db.all<Price>("SELECT item_id, market, min_buyout, median, quantity, avg_7d, history_days, volatility FROM current_prices WHERE house_id = ? ORDER BY item_id", h.id);
      const items = prices.map((p) => [p.item_id, p.market, p.min_buyout, p.median ?? 0, p.quantity, p.avg_7d ?? 0, p.history_days, p.volatility == null ? -1 : Math.round(p.volatility * 1000)].join(","));
      return `["${h.key}"] = { time = ${Math.floor(h.last / 1000)}, deposit = ${h.deposit}, items = "${items.join(";")}" },\n`;
    });
    return `${mark}\n-- Written by the MF Bids app. Changes here are lost.\nMFBids_AppData = { version = 1, houses = {\n${parts.join("")}} }\n`;
  };
  return { mark, lua };
}

/** Hands the newest prices to the addon, if it is installed. The game reads them at the next /reload or login. */
export function writeAddonPrices(): boolean {
  const game = gameFolder();
  if (!game || !existsSync(path.join(addonFolder(game), "MFBids.toc"))) return false;
  const file = path.join(addonFolder(game), FILE);
  const { mark, lua } = addonPrices();
  if (existsSync(file) && readFileSync(file, "utf8").split("\n", 1)[0] === mark) return false;
  // Written next to it first, so the game never reads half a file.
  const half = `${file}.tmp`;
  try {
    writeFileSync(half, lua());
    renameSync(half, file);
    return true;
  } catch (e) {
    rmSync(half, { force: true });
    throw e;
  }
}
