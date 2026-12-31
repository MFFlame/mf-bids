import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db";
import { addonPrices, writeAddonPrices } from "@/lib/addon-prices";
import { readAddonFile } from "@/lib/adapters/addons";
import { ingest } from "@/lib/ingest";
import { flags, summarize } from "@/lib/metrics";
import { getMargins } from "@/lib/queries";
import { MAIN_HOUSE, seedCatalog } from "@/lib/seed";
import { setValue } from "@/lib/settings";
import { installAddon } from "@/lib/wow-folder";
import { buildCatalog } from "../scripts/addon-catalog";
import { playGame } from "./play-game";

process.env.MF_BIDS_OFFLINE = "1";
const NOW = Math.floor(Date.now() / 1000);
const tmp = mkdtempSync(path.join(os.tmpdir(), "mfbids-addon-"));
const game = path.join(tmp, "World of Warcraft", "_forever_");
const lots = (list: [number, number, number][]) => `{ ${list.map((l) => `{ ${l.join(", ")} }`).join(", ")} }`;
/** 2589 Linen Cloth, 2996 Bolt of Linen Cloth (2 cloth each). Rows are item, units, price for all of them. */
const ROWS = lots([[2589, 20, 1000], [2589, 10, 600], [2996, 5, 10000], [2996, 1, 2100]]);
const SCAN = 'fire("AUCTION_HOUSE_SHOW"); click("Scan"); fire("REPLICATE_ITEM_LIST_UPDATE"); run(10)';

/** The same numbers every time. */
function dice(seed: number) {
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
}

beforeAll(async () => {
  mkdirSync(path.join(game, "WTF"), { recursive: true });
  getDb(":memory:");
  seedCatalog();
  setValue("wowPath", path.dirname(game));
  // Six days of prices for everything that crafting touches.
  const ids = getDb().all<{ id: number; sell: number | null }>("SELECT id, vendor_sell AS sell FROM items WHERE id IN (SELECT item_id FROM recipes UNION SELECT item_id FROM recipe_reagents)");
  const roll = dice(7);
  const base = new Map(ids.map((i) => [i.id, Math.ceil((i.sell || 50) * (1 + roll() * 6))]));
  for (let d = 5; d >= 0; d--) {
    const listings = ids.filter(() => roll() > 0.1).flatMap(({ id }) => Array.from({ length: 1 + Math.floor(roll() * 5) }, () => ({ itemId: id, unitPrice: Math.ceil(base.get(id)! * (0.5 + roll())), quantity: 1 + Math.floor(roll() * 20) })));
    await ingest(MAIN_HOUSE, { listings, summaries: [], named: [], skipped: 0 }, { source: "test", takenAt: new Date((NOW - 60 - d * 86400) * 1000), refresh: d === 0 });
  }
});
afterAll(() => {
  closeDb();
  rmSync(tmp, { recursive: true, force: true });
});

describe("the addon without the app", () => {
  it("shows prices on tooltips right after a scan, and nothing before", () => {
    expect(playGame({ now: NOW, rows: ROWS, script: "return hover(2589)" }).result).toBe("");
    const { result } = playGame({ now: NOW, rows: ROWS, script: `${SCAN}; return hover(2589)` });
    expect(result).toContain("Market price: 50c");
    expect(result).toContain("A vendor pays more");
    expect(playGame({ now: NOW, rows: ROWS, script: `${SCAN}; return hover(12640)` }).result).toBe("");
  });
  it("builds averages from scans on different days and calls out a deal", () => {
    let saved = "";
    for (let d = 5; d >= 1; d--) saved = playGame({ now: NOW - d * 86400, saved, rows: lots([[2996, 10, 10000]]), script: SCAN }).saved;
    const today = playGame({ now: NOW, saved, rows: lots([[2996, 1, 500], [2996, 99, 99000]]), script: `${SCAN}; return hover(2996)` });
    expect(today.result).toMatch(/7-day average: /);
    expect(today.result).toMatch(/Deal: \d+% under/);
    const later = playGame({ now: NOW + 3 * 86400, saved: today.saved, script: "return hover(2996)" });
    expect(later.result).toContain("Prices from 3 days ago");
    // Days older than two weeks are forgotten.
    const muchLater = playGame({ now: NOW + 40 * 86400, saved: today.saved, rows: ROWS, script: `${SCAN}; local n = 0 for _ in pairs(MFBidsDB.houses["EU-PvE-Horde"].days) do n = n + 1 end return tostring(n)` });
    expect(muchLater.result).toBe("1");
    expect(readAddonFile("MFBids.lua", today.saved, new Date())).toHaveLength(5);
  });
  it("searches items in the window", () => {
    const { result } = playGame({ now: NOW, rows: ROWS, script: `${SCAN}; SlashCmdList.MFBIDS("linen cloth"); local a = screen(); return a` });
    expect(result).toContain("Bolt of Linen Cloth");
    expect(result).toContain("Prices from your scan");
    expect(playGame({ now: NOW, script: 'SlashCmdList.MFBIDS(""); return screen()' }).result).toContain("click Scan above it");
  });
  it("lists crafts that pay, and only known ones on request", () => {
    const { result } = playGame({
      now: NOW, rows: ROWS,
      script: `${SCAN}; fire("TRADE_SKILL_SHOW"); SlashCmdList.MFBIDS("craft"); local known = screen()
        local m = ns.crafts(nil, "", true); assert(#m == 1 and m[1].recipe.name == "Bolt of Linen Cloth"); return known`,
    });
    expect(result).toContain("Bolt of Linen Cloth");
    expect(result).toContain("Only what I know");
    expect(result).not.toContain("Runecloth Bag");
  });
  it("shows an item's materials, profit and sources when its line is clicked", () => {
    const { result } = playGame({ now: NOW, rows: ROWS, script: `${SCAN}; SlashCmdList.MFBIDS("bolt of linen"); clickRow("Bolt of Linen Cloth"); return screen()` });
    expect(result).toContain("Craft it with Tailoring");
    expect(result).toMatch(/2 x Linen Cloth {2}1s/);
    expect(result).toMatch(/Profit {2}\d/);
  });
});

describe("ways into the addon", () => {
  const run = (script: string) => playGame({ now: NOW, rows: ROWS, script }).result;
  it("adds the Scan button when the auction window loads after the auction house opens", () => {
    const late = 'local a = AuctionHouseFrame; AuctionHouseFrame = nil; fire("AUCTION_HOUSE_SHOW"); AuctionHouseFrame = a; fire("ADDON_LOADED", "Blizzard_AuctionHouseUI")';
    expect(run(`${late}; click("Scan"); fire("REPLICATE_ITEM_LIST_UPDATE"); run(10); return hover(2589)`)).toContain("Market price: 50c");
  });
  it("searches from chat whatever the window was showing", () => {
    for (const before of ["", "craft"]) {
      const shown = run(`SlashCmdList.MFBIDS("${before}"); SlashCmdList.MFBIDS("linen cloth"); assert(MFBidsWindow:IsShown()); return screen()`);
      expect(shown).toContain("Bolt of Linen Cloth");
    }
  });
  it("opens and closes with /mfbids, and reads commands in any case", () => {
    expect(run('SlashCmdList.MFBIDS(""); local a = MFBidsWindow:IsShown(); SlashCmdList.MFBIDS(""); return tostring(a) .. tostring(MFBidsWindow:IsShown())')).toBe("truefalse");
    expect(run('SlashCmdList.MFBIDS("Craft"); return screen()')).toContain("Only what I know");
    expect(run('SlashCmdList.MFBIDS("help"); return table.concat(said, " ")')).toContain("/mfbids scan");
  });
  it("says where to start at login, until there are prices", () => {
    expect(run('fire("PLAYER_LOGIN"); return table.concat(said, " ")')).toContain("no prices yet");
    expect(run(`${SCAN}; local n = #said; fire("PLAYER_LOGIN"); return tostring(#said - n)`)).toBe("0");
  });
  it("opens from the minimap away from the auction house, with the scanned prices", () => {
    const scanned = playGame({ now: NOW, rows: ROWS, script: SCAN }).saved;
    const { result } = playGame({
      now: NOW + 7200, saved: scanned,
      script: `fire("PLAYER_LOGIN"); local b = MFBidsMinimapButton; GameTooltip.lines = {}; b.scripts.OnEnter(b)
        assert(not ns.atAuctionHouse and table.concat(GameTooltip.lines, " "):find("Prices from your scan, 2 h ago"))
        b.scripts.OnClick(b); MFBidsWindow.search:SetText("linen cloth"); return screen() .. hover(2589)`,
    });
    expect(result).toContain("Bolt of Linen Cloth");
    expect(result).toContain("Market price: 50c");
  });
  it("remembers where the minimap button was dragged, and whether it is hidden", () => {
    const { saved } = playGame({ now: NOW, script: 'fire("PLAYER_LOGIN"); local b = MFBidsMinimapButton; CURSOR = { 500, 600 }; b.scripts.OnDragStart(b); run(1); b.scripts.OnDragStop(b); CURSOR = { 0, 0 }; run(1); SlashCmdList.MFBIDS("minimap")' });
    expect(playGame({ now: NOW, saved, script: 'fire("PLAYER_LOGIN"); return MFBidsDB.minimap.angle .. " " .. tostring(MFBidsMinimapButton)' }).result).toBe("90.0 nil");
    expect(playGame({ now: NOW, saved, script: 'fire("PLAYER_LOGIN"); SlashCmdList.MFBIDS("minimap"); return tostring(MFBidsMinimapButton:IsShown())' }).result).toBe("true");
  });
  it("measures what posting costs", () => {
    expect(run(`${SCAN}; return table.concat(MFBidsDB.scans[1].deposits, ",")`)).toBe("0.1,0.2,0.4");
  });
});

describe("the addon and the app agree", () => {
  it("on market price and median", () => {
    const roll = dice(42);
    const cases = Array.from({ length: 300 }, () => Array.from({ length: 1 + Math.floor(roll() * 12) }, () => [Math.ceil(roll() * 5000), Math.ceil(roll() * 40)] as [number, number]).sort((a, b) => a[0] - b[0]));
    const { result } = playGame({
      now: NOW,
      script: `local out = {} for _, lots in ipairs({ ${cases.map((c) => `{ ${c.map(([p, q]) => `{ ${p}, ${q}, 1 }`).join(", ")} }`).join(", ")} }) do
        local s = ns.summarize(lots) out[#out + 1] = ("%d,%d,%d,%d"):format(s.market, s.min, s.median, s.quantity) end return table.concat(out, ";")`,
    });
    const app = cases.map((c) => summarize(c.map(([unitPrice, quantity]) => ({ itemId: 1, unitPrice, quantity })))[0]).map((s) => [s.market, s.minBuyout, s.median, s.quantity].join(","));
    expect(result.split(";")).toEqual(app);
  });
  it("on deals and flips", () => {
    const roll = dice(99);
    const cases = Array.from({ length: 300 }, () => ({ min: Math.ceil(roll() * 1000), market: Math.ceil(roll() * 1500), median: Math.ceil(roll() * 1500), avg7: Math.ceil(roll() * 1500), days: Math.ceil(roll() * 8), volatility: Math.round(roll() * 1000) / 1000, sell: Math.ceil(roll() * 300) }));
    const { result } = playGame({
      now: NOW,
      script: `local out = {} for _, c in ipairs({ ${cases.map((c) => `{ ${Object.entries(c).map(([k, v]) => `${k} = ${v}`).join(", ")} }`).join(", ")} }) do
        local f = ns.flags(c, c.sell, 0.05, 0.3) out[#out + 1] = ("%s,%s,%s,%s"):format(tostring(f.deal or false), tostring(f.flip or false), tostring(f.vendorFlip), f.flipProfit and ("%d"):format(f.flipProfit) or "nil") end return table.concat(out, ";")`,
    });
    const app = cases.map((c) => flags({ market: c.market, minBuyout: c.min, median: c.median, avg7: c.avg7, volatility: c.volatility, historyDays: c.days, vendorSell: c.sell }, { cut: 0.05, deposit: 0.3 }));
    expect(result.split(";")).toEqual(app.map((f) => [f.isDeal, f.isFlip, f.isVendorFlip, f.flipProfit == null ? "nil" : f.flipProfit].join(",")));
  });
  it("on the profit of every craft, using the prices the app hands over", async () => {
    const { result } = playGame({
      now: NOW, appData: addonPrices().lua(),
      script: 'local out = {} for _, m in ipairs(ns.crafts()) do out[#out + 1] = ("%s,%d,%d"):format(m.recipe.name, m.cost, m.profit) end return table.concat(out, ";")',
    });
    const app = (await getMargins({ house: MAIN_HOUSE, reliable: true, minProfit: 1, sort: "profit", limit: 5000 })).margins.map((m) => `${m.recipe.name},${m.cost},${m.profit}`);
    expect(app.length).toBeGreaterThan(200);
    expect(result.split(";").sort()).toEqual(app.sort());
  });
});

describe("prices from the app", () => {
  it("are used until you scan yourself, and lend their averages to a newer scan", () => {
    const appData = addonPrices().lua();
    expect(playGame({ now: NOW, appData, script: 'return tostring(ns.prices().source) .. " " .. hover(2996)' }).result).toMatch(/^app[\s\S]*Market price/);
    const own = playGame({ now: NOW, appData, rows: ROWS, script: `${SCAN}; return ns.prices().source .. " " .. tostring(ns.prices().items[2589].days)` });
    const days = getDb().get<{ n: number }>("SELECT history_days AS n FROM current_prices WHERE house_id = ? AND item_id = 2589", MAIN_HOUSE)!.n;
    expect(days).toBeGreaterThan(1);
    expect(own.result).toBe(`scan ${days}`);
  });
  it("are written only when the addon is installed, and only when something changed", () => {
    expect(writeAddonPrices()).toBe(false);
    installAddon();
    const file = path.join(game, "Interface", "AddOns", "MFBids", "AppData.lua");
    expect(writeAddonPrices()).toBe(true);
    expect(readFileSync(file, "utf8")).toContain('["EU-PvE-Horde"]');
    expect(writeAddonPrices()).toBe(false);
    writeFileSync(file, "MFBids_AppData = nil\n"); // an addon update puts the empty file back
    expect(writeAddonPrices()).toBe(true);
  });
});

it("the bundled catalog matches data/catalog.json.gz (npm run addon:catalog makes it again)", () => {
  expect(readFileSync(path.join("addon", "MFBids", "Catalog.lua"), "utf8").replace(/\r\n/g, "\n") === buildCatalog(process.cwd())).toBe(true);
});
