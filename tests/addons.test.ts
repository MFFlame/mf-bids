import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb, openDb } from "@/db";
import { readAddonFile } from "@/lib/adapters/addons";
import { decodeCbor } from "@/lib/adapters/parsers/cbor";
import { importHistory } from "@/lib/import-history";
import { getHistory, getMargins, listHouses, searchItems } from "@/lib/queries";
import { MAIN_HOUSE, seedCatalog } from "@/lib/seed";
import { depositRates, setValue } from "@/lib/settings";
import { checkFiles, startWatcher, stopWatcher, watcherStatus } from "@/lib/watcher";
import { addonStatus, installAddon } from "@/lib/wow-folder";
import { playGame as play } from "./play-game";

process.env.MF_BIDS_OFFLINE = "1";
const tmp = mkdtempSync(path.join(os.tmpdir(), "mfbids-"));
const game = path.join(tmp, "World of Warcraft", "_forever_");
const saved = path.join(game, "WTF", "Account", "TEST#1", "SavedVariables");
const NOW = Math.floor(Date.now() / 1000) - 600;

const playGame = (o: { rows: string; script: string; zone?: string }) => play({ now: NOW, ...o });

const ROWS = "{ { 2589, 20, 1100 }, { 2589, 10, 550 }, { 2589, 1, 90 }, { 12640, 1, 5000000 }, { 2592, 5, 0 } }";
const SCAN = 'fire("AUCTION_HOUSE_SHOW"); click("Scan"); fire("REPLICATE_ITEM_LIST_UPDATE"); run(10)';

/** Packs values the way Auctionator's saved file does. */
function cbor(v: unknown): string {
  const head = (type: number, n: number) => (n < 24 ? String.fromCharCode((type << 5) | n) : n < 256 ? String.fromCharCode((type << 5) | 24, n) : n < 65536 ? String.fromCharCode((type << 5) | 25, n >> 8, n & 255) : String.fromCharCode((type << 5) | 26, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255));
  if (typeof v === "number") return head(0, v);
  if (typeof v === "string") return head(2, v.length) + v;
  const e = Object.entries(v as object);
  return head(5, e.length) + e.map(([k, x]) => cbor(k) + cbor(x)).join("");
}
const quoted = (s: string) => `"${s.replace(/[\\"\n\r\0]/g, (c) => ({ "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\0": "\\000" })[c]!)}"`;

beforeAll(async () => {
  mkdirSync(saved, { recursive: true });
  writeFileSync(path.join(game, "WTF", "Config.wtf"), 'SET portal "EU"\n');
  getDb(":memory:");
  seedCatalog();
  setValue("wowPath", path.dirname(game));
});
afterAll(() => {
  stopWatcher();
  closeDb();
  rmSync(tmp, { recursive: true, force: true });
});

describe("scanning with the addon", () => {
  it("scans on a click, adds equal prices together and measures the deposit", () => {
    const { saved: file, said } = playGame({ rows: ROWS, script: SCAN });
    expect(said).toContain("saved prices for 2 items from 5 auctions");
    const [s] = readAddonFile("MFBids.lua", file, new Date());
    expect(s).toMatchObject({ region: "EU", realm: "Normal ruleset", faction: "Horde", complete: true, deposits: [0.1, 0.2, 0.4] });
    expect(s.data.listings.toSorted((a, b) => b.itemId - a.itemId || a.unitPrice - b.unitPrice)).toEqual([
      { itemId: 12640, unitPrice: 5000000, quantity: 1, count: 1 }, { itemId: 2589, unitPrice: 55, quantity: 30, count: 2 }, { itemId: 2589, unitPrice: 90, quantity: 1, count: 1 },
    ]);
  });
  it("does nothing by itself, asks the game once per 15 minutes, and saves nothing from a broken scan", () => {
    const idle = playGame({ rows: ROWS, script: 'fire("AUCTION_HOUSE_SHOW"); run(60); if asked > 0 then error("scanned alone") end' });
    expect(readAddonFile("MFBids.lua", idle.saved, new Date())).toEqual([]);
    const twice = playGame({ rows: ROWS, script: `${SCAN}; click("Scan"); if asked ~= 1 then error("asked twice") end; run(900); click("Scan"); if asked ~= 2 then error("not asked again") end` });
    expect(twice.said).toContain("one full scan every 15 minutes");
    const closed = playGame({ rows: ROWS, script: 'fire("AUCTION_HOUSE_SHOW"); click("Scan"); fire("AUCTION_HOUSE_CLOSED"); fire("REPLICATE_ITEM_LIST_UPDATE"); run(10)' });
    expect(readAddonFile("MFBids.lua", closed.saved, new Date())).toEqual([]);
    expect(playGame({ rows: "{}", script: `fire("AUCTION_HOUSE_SHOW"); click("Scan"); fire("REPLICATE_ITEM_LIST_UPDATE"); run(20)` }).said).toContain("sent no auctions");
    expect(playGame({ rows: ROWS, script: 'fire("AUCTION_HOUSE_SHOW"); click("Scan"); run(70)' }).said).toContain("did not answer");
    expect(playGame({ rows: ROWS, script: 'SlashCmdList.MFBIDSSCAN()' }).said).toContain("open the auction house first");
  });
  it("reads big lists over several frames and knows the neutral auction house", () => {
    const big = playGame({ rows: "(function() local t = {} for i = 1, 3001 do t[i] = { 2589, 1, i } end return t end)()", script: SCAN, zone: "Gadgetzan" });
    const [s] = readAddonFile("MFBids.lua", big.saved, new Date());
    expect(s.faction).toBe("Neutral");
    expect(s.data.listings).toHaveLength(3001);
  });
});

describe("other addons", () => {
  it("reads Auctionator's packed prices, only the newest day", () => {
    const day = Math.floor((NOW - new Date(2020, 0, 1).getTime() / 1000) / 86400);
    const part1 = cbor({ "2589": { l: {}, h: { [day]: 60, [day - 1]: 50 }, a: { [day]: 500 }, m: 60 }, "g:12640:60": { m: 1, h: { [day]: 1 } } });
    const part2 = cbor({ "2592": { h: { [day]: 70000 }, a: {}, m: 70000 }, "3357": { h: { [day - 2]: 5 }, m: 5 } });
    const file = `AUCTIONATOR_SAVEDVARS = { ["TimeOfLastReplicateScan"] = ${NOW} }\nAUCTIONATOR_PRICE_DATABASE = {\n["__dbversion"] = 8,\n["PvE Horde"] = {\n${quoted(part1)}, -- [1]\n${quoted(part2)}, -- [2]\n["serialized"] = true,\n},\n["Dentarg"] = "x",\n}`;
    const [s, ...more] = readAddonFile("Auctionator.lua", file, new Date());
    expect(more).toEqual([]);
    expect(s).toMatchObject({ realm: "Normal ruleset", faction: "Horde", complete: false });
    expect(s.takenAt.getTime()).toBe(NOW * 1000);
    expect(s.data.summaries.map((p) => [p.itemId, p.minBuyout, p.quantity])).toEqual([[2589, 60, 500], [2592, 70000, 1]]);
  });
  it("reads the scans older TradeSkillMaster versions kept", () => {
    const file = `TradeSkillMasterDB = {\n["f@Horde - Forever@internalData@csvAuctionDBScan"] = "itemString,minBuyout,marketValue,numAuctions,quantity,lastScan\\ni:2589,55,60,3,40,${NOW}\\ni:0,,,,,",\n}`;
    const [s] = readAddonFile("TradeSkillMaster.lua", file, new Date());
    expect(s.data.summaries).toEqual([{ itemId: 2589, market: 60, minBuyout: 55, median: null, quantity: 40, listings: 3 }]);
  });
  it("unpacks every kind of value and refuses damaged data", () => {
    expect(decodeCbor("\xa2\x61a\x20\x41b\x9f\xf5\xf6\xf9\x3e\x00\xfb\x3f\xf8\x00\x00\x00\x00\x00\x00\xff")).toEqual({ a: -1, b: [true, null, 1.5, 1.5] });
    expect(() => decodeCbor("\x5a\xff\xff\xff\xff")).toThrow(/cut off/);
    expect(() => decodeCbor("\x81".repeat(100) + "\x00")).toThrow(/nested/);
  });
});

describe("watching the game folder", () => {
  const file = path.join(saved, "MFBids.lua");
  const past = new Date(Date.now() - 5000);
  it("installs the addon on request, in place of the old one", () => {
    const old = path.join(game, "Interface", "AddOns", "ForeverScanner");
    mkdirSync(old, { recursive: true });
    for (const f of ["ForeverScanner.toc", "ForeverScanner.lua"]) writeFileSync(path.join(old, f), "old");
    expect(addonStatus(game)).toEqual({ installed: null, available: "2.0.0" });
    expect(installAddon().installed).toBe("2.0.0");
    expect(existsSync(old)).toBe(false);
  });
  it("saves a new scan, prices, deposits and craft profit, and skips a file it has read", async () => {
    writeFileSync(file, playGame({ rows: ROWS, script: SCAN }).saved);
    utimesSync(file, past, past);
    await checkFiles();
    expect(watcherStatus().files[0]).toMatchObject({ name: "MFBids.lua", ok: true, result: "Saved prices for 2 items" });
    expect(depositRates()).toEqual({ rates: [0.1, 0.2, 0.4], measured: true });
    const r = await searchItems({ house: MAIN_HOUSE, listed: true });
    expect(r.items.map((i) => [i.id, i.price!.minBuyout, i.price!.quantity]).sort()).toEqual([[12640, 5000000, 1], [2589, 55, 31]]);
    const sessions = () => getDb().get<{ n: number }>("SELECT count(*) AS n FROM scan_sessions WHERE source = 'forever-scanner'")!.n;
    expect(sessions()).toBe(1);
    utimesSync(file, new Date(Date.now() - 3000), new Date(Date.now() - 3000)); // logged out again without a new scan
    await checkFiles();
    expect(sessions()).toBe(1);
    // Bolt of Linen Cloth is made from 2589 but not for sale: a craft with no price has no profit, never a made-up one.
    expect((await getHistory(2589, MAIN_HOUSE, "24h")).points).toHaveLength(1);
  });
  it("notices a change by itself within seconds, and reports a damaged file without stopping", async () => {
    startWatcher();
    await checkFiles();
    writeFileSync(file, "MFBidsDB = { 1, 2");
    for (let i = 0; i < 80 && watcherStatus().files[0].ok; i++) await new Promise((r) => setTimeout(r, 100));
    expect(watcherStatus().files[0]).toMatchObject({ ok: false, result: expect.stringContaining("could not be read") });
    expect(watcherStatus().watching).toBe(1);
    stopWatcher();
  });
});

describe("profit history and import", () => {
  it("stores the craft profit of each scan with deposits taken off, and the change against the week before", async () => {
    // Bolt of Linen Cloth (2996) takes 2 Linen Cloth (2589).
    const { ingest } = await import("@/lib/ingest");
    const s = (itemId: number, p: number) => ({ itemId, market: p, minBuyout: p, median: p, quantity: 50, listings: 5 });
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400_000);
    for (const [d, bolt] of [[2, 400], [1, 500], [0, 900]]) await ingest(MAIN_HOUSE, { listings: [], summaries: [s(2589, 50), s(2996, bolt)], named: [], skipped: 0 }, { source: "test", takenAt: at(d) });
    const sell = getDb().get<{ v: number }>("SELECT vendor_sell AS v FROM items WHERE id = 2996")!.v;
    const deposit = Math.max(1, Math.round(sell * 0.2));
    const h = await getHistory(2996, MAIN_HOUSE, "7d");
    expect(h.points.map((p) => p.profit)).toEqual([380, 475, 855].map((r) => r - 100 - deposit));
    const row = getDb().get<{ m: number }>("SELECT craft_margin AS m FROM price_history WHERE item_id = 2996 ORDER BY taken_at DESC LIMIT 1")!;
    expect(row.m).toBeCloseTo((755 - deposit) / 100, 6);
    const bolt = (await getMargins({ house: MAIN_HOUSE, all: true })).margins.find((m) => m.item.id === 2996)!;
    expect(bolt).toMatchObject({ deposit, profit: 755 - deposit });
    expect(bolt.change).toBe(Math.round(755 - (280 + 375) / 2));
  });
  it("copies history, watchlists and other auction houses from another MF Bids file, once", async () => {
    const file = path.join(tmp, "copy.db");
    getDb().run("INSERT INTO watchlists (id, name, created_at) VALUES (7, 'Moved', 1)");
    getDb().run("INSERT INTO watchlist_items (watchlist_id, house_id, item_id, buy_below) VALUES (7, ?, 2589, 40)", MAIN_HOUSE);
    getDb().raw.prepare("VACUUM INTO ?").run(file);
    const before = getDb().get<{ n: number }>("SELECT count(*) AS n FROM scan_sessions")!.n;
    closeDb();
    getDb(":memory:");
    seedCatalog();
    expect(await importHistory(file)).toEqual({ scans: before, skipped: 0 });
    expect(await importHistory(file)).toEqual({ scans: 0, skipped: before });
    expect((await listHouses()).find((h) => h.id === MAIN_HOUSE)!.scans).toBe(before);
    expect(getDb().get("SELECT count(*) AS n FROM watchlist_items")).toEqual({ n: 1 });
    writeFileSync(path.join(tmp, "junk.db"), "not a database, only text that is long enough to be read as one".repeat(20));
    await expect(importHistory(path.join(tmp, "junk.db"))).rejects.toThrow(/not a price database/);
    await expect(importHistory(path.join(tmp, "none.db"))).rejects.toThrow(/not found/);
  });
  it("keeps the data when it opens again and refuses a file from a newer version", () => {
    const file = path.join(tmp, "own.db");
    const one = openDb(file);
    one.run("INSERT INTO settings (key, value) VALUES ('a', '1')");
    one.raw.close();
    const two = openDb(file);
    expect(two.get("SELECT value FROM settings WHERE key = 'a'")).toEqual({ value: "1" });
    two.raw.exec("PRAGMA user_version = 99");
    two.raw.close();
    expect(() => openDb(file)).toThrow(/newer version/);
  });
});
