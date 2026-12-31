import type { AuctionData } from "./types";
import { decodeCbor } from "./parsers/cbor";
import { luaToJson, parseLua, type LuaTable, type LuaValue } from "./parsers/lua";
import { csvRows, itemNumber } from "./parsers";

/** One auction house scan found in an addon's saved file. */
export type AddonScan = {
  source: "forever-scanner" | "auctionator" | "tsm";
  region?: string; realm?: string; faction?: string;
  takenAt: Date;
  complete: boolean;
  data: AuctionData;
  /** Deposit as a share of the vendor price for 12, 24 and 48 hours, measured in the game. */
  deposits?: [number, number, number];
};

/** The files worth watching in a SavedVariables folder. */
export const ADDON_FILES = ["MFBids.lua", "ForeverScanner.lua", "Auctionator.lua", "TradeSkillMaster.lua"];
export const RULESETS: Record<string, string> = { PvE: "Normal ruleset", PvP: "PvP ruleset", RP: "RP ruleset", RPPvP: "RP PvP ruleset", HC: "Hardcore ruleset" };

const isTable = (v: LuaValue | undefined): v is LuaTable => v instanceof Map;
const empty = (): AuctionData => ({ listings: [], summaries: [], named: [], skipped: 0 });

/** The MF Bids addon, called ForeverScanner before version 2. Scans from both are saved as "forever-scanner". */
function foreverScanner(vars: Record<string, LuaValue>): AddonScan[] {
  const db = vars.MFBidsDB ?? vars.ForeverScannerDB;
  const scans = isTable(db) ? db.get("scans") : undefined;
  if (!isTable(scans)) return [];
  return [...scans.values()].filter(isTable).flatMap((s): AddonScan[] => {
    const items = s.get("items");
    const time = Number(s.get("time"));
    if (!isTable(items) || !(time > 0)) return [];
    const data = empty();
    let listings = 0;
    for (const [key, packed] of items) {
      const itemId = itemNumber(key);
      if (!itemId || typeof packed !== "string") continue;
      for (const lot of packed.split(";")) {
        const [unitPrice, quantity, count] = lot.split(",").map(Number);
        if (!(unitPrice > 0) || !(quantity > 0)) {
          data.skipped++;
          continue;
        }
        data.listings.push({ itemId, unitPrice, quantity, count: count > 0 ? count : 1 });
        listings++;
      }
    }
    if (!listings) return [];
    const d = s.get("deposits");
    const rates = isTable(d) ? [d.get(1), d.get(2), d.get(3)].map(Number) : [];
    return [{
      source: "forever-scanner", takenAt: new Date(time * 1000), complete: s.get("complete") === true, data,
      region: String(s.get("region") ?? "") || undefined, realm: RULESETS[String(s.get("ruleset"))], faction: String(s.get("faction") ?? "") || undefined,
      deposits: rates.length === 3 && rates.every((r) => r > 0 && r < 20) ? (rates as [number, number, number]) : undefined,
    }];
  });
}

/** Auctionator's day numbers count from this moment, in this PC's own time zone. */
const SCAN_DAY_0 = new Date(2020, 0, 1).getTime() / 1000;
type AuctionatorPrice = { m?: number; h?: Record<string, number>; a?: Record<string, number> };

/** A realm's prices are either a plain table or a list of packed parts. */
function auctionatorPrices(v: LuaValue | unknown): Record<string, AuctionatorPrice> {
  if (typeof v === "string") return auctionatorPrices(decodeCbor(v));
  if (isTable(v as LuaValue)) {
    const t = v as LuaTable;
    if (typeof t.get(1) === "string" || t.get("serialized") === true)
      return Object.assign({}, ...[...t].filter(([k]) => typeof k === "number").map(([, part]) => auctionatorPrices(part)));
    return Object.fromEntries([...t].map(([k, x]) => [k, luaToJson(x)])) as Record<string, AuctionatorPrice>;
  }
  return v && typeof v === "object" ? (v as Record<string, AuctionatorPrice>) : {};
}
/** Lua lists and maps look alike once packed: find the value stored under a day number either way. */
const onDay = (t: Record<string, number> | undefined, day: number) => t?.[String(day)];

function auctionator(vars: Record<string, LuaValue>, modified: Date): AddonScan[] {
  const db = vars.AUCTIONATOR_PRICE_DATABASE;
  if (!isTable(db)) return [];
  const state = vars.AUCTIONATOR_SAVEDVARS;
  const lastFull = isTable(state) ? Number(state.get("TimeOfLastReplicateScan")) || 0 : 0;
  const out: AddonScan[] = [];
  for (const [key, value] of db) {
    // Forever's names look like "PvE Horde".
    const m = /^(PvE|PvP|RP|RPPvP|HC) (Horde|Alliance)$/.exec(String(key));
    if (!m) continue;
    const prices = Object.entries(auctionatorPrices(value)).filter(([id, p]) => /^\d+$/.test(id) && p && typeof p === "object" && Number(p.m) > 0);
    const newest = Math.max(0, ...prices.flatMap(([, p]) => Object.keys(p.h ?? {}).map(Number)));
    const today = prices.filter(([, p]) => onDay(p.h, newest) != null);
    if (!newest || !today.length) continue;
    const start = SCAN_DAY_0 + newest * 86400;
    const full = lastFull >= start && lastFull < start + 86400;
    const at = full ? lastFull * 1000 : Math.min(modified.getTime(), (start + 86399) * 1000);
    const data = empty();
    data.summaries = today.map(([id, p]) => {
      const price = Math.max(1, Math.round(Number(p.m)));
      return { itemId: Number(id), market: price, minBuyout: price, median: null, quantity: Math.max(1, Math.floor(Number(onDay(p.a, newest)) || 1)), listings: null };
    });
    // Only a full scan of the whole auction house may say that other items are gone.
    out.push({ source: "auctionator", realm: RULESETS[m[1]], faction: m[2], takenAt: new Date(at), complete: full && today.length > 1000, data });
  }
  return out;
}

/** TradeSkillMaster kept its own scans as text until schema 104. Newer versions save none, so there is nothing to read in them. */
function tsm(vars: Record<string, LuaValue>): AddonScan[] {
  const db = vars.TradeSkillMasterDB;
  if (!isTable(db)) return [];
  const out: AddonScan[] = [];
  for (const [key, value] of db) {
    const m = /^f@(Horde|Alliance|Neutral) - (.+)@internalData@csvAuctionDBScan$/.exec(String(key));
    if (!m || typeof value !== "string" || !value) continue;
    const [head, ...body] = csvRows(value.replace(/\\n/g, "\n"));
    const col = (n: string) => head.indexOf(n);
    const [id, min, market, count, quantity, last] = ["itemString", "minBuyout", "marketValue", "numAuctions", "quantity", "lastScan"].map(col);
    if (id < 0 || min < 0) continue;
    const data = empty();
    let at = 0;
    for (const r of body) {
      const itemId = itemNumber(r[id]);
      const minBuyout = Math.round(Number(r[min]));
      if (!itemId || !(minBuyout > 0)) {
        data.skipped++;
        continue;
      }
      at = Math.max(at, Number(r[last]) || 0);
      data.summaries.push({ itemId, market: Math.round(Number(r[market])) || minBuyout, minBuyout, median: null, quantity: Math.max(1, Number(r[quantity]) || 1), listings: Number(r[count]) || null });
    }
    if (data.summaries.length && at) out.push({ source: "tsm", faction: m[1], takenAt: new Date(at * 1000), complete: false, data });
  }
  return out;
}

/** Finds the scans in an addon's file. `bytes` must hold one character per byte (latin1), because packed data is not text. */
export function readAddonFile(name: string, bytes: string, modified: Date): AddonScan[] {
  const vars = parseLua(bytes);
  if ("MFBidsDB" in vars || "ForeverScannerDB" in vars) return foreverScanner(vars);
  if ("AUCTIONATOR_PRICE_DATABASE" in vars) return auctionator(vars, modified);
  if ("TradeSkillMasterDB" in vars) return tsm(vars);
  throw new Error(`${name} is not a scan file MF Bids knows.`);
}
