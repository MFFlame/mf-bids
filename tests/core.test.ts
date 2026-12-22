import { describe, expect, it } from "vitest";
import { parseAuctionFile } from "@/lib/adapters/parsers";
import { gearKind, sellPrice, tooltipLines } from "@/lib/adapters/itemdb/tooltip";
import { computeMargin, unitCosts, type CraftItem, type CraftRecipe } from "@/lib/craft";
import { flags, summarize } from "@/lib/metrics";
import { formatMoney, parseMoney } from "@/lib/money";

describe("money", () => {
  it("reads and writes prices", () => {
    expect(parseMoney("12g 34s 5c")).toBe(123405);
    expect(parseMoney("1.5g")).toBe(15000);
    expect(parseMoney("250")).toBe(250);
    expect(parseMoney("lots")).toBeNull();
    expect(parseMoney("")).toBeNull();
    expect(formatMoney(123405)).toBe("12g 34s 5c");
    expect(formatMoney(-100)).toBe("-1s");
    expect(formatMoney(0)).toBe("0c");
  });
});

describe("metrics", () => {
  it("summarises listings and ignores bid-only ones", () => {
    const [p] = summarize([
      { itemId: 1, unitPrice: 100, quantity: 10 },
      { itemId: 1, unitPrice: 120, quantity: 10 },
      { itemId: 1, unitPrice: 1000, quantity: 20 },
      { itemId: 1, unitPrice: 0, quantity: 5 },
    ]);
    // 15% of 40 = 6 units, all at 100
    expect(p).toEqual({ itemId: 1, market: 100, minBuyout: 100, median: 120, quantity: 40, listings: 3 });
  });
  const base = { market: 700, minBuyout: 700, median: 1000, avg7: 1000, volatility: 0.1, historyDays: 7, vendorSell: null };
  it("flags deals and flips", () => {
    expect(flags(base)).toEqual({ isDeal: true, isFlip: true, isVendorFlip: false, flipProfit: 250 });
    expect(flags({ ...base, minBuyout: 900 }).isDeal).toBe(false);
  });
  it("does not trust short history, wild prices or a fallen market", () => {
    expect(flags({ ...base, historyDays: 3 }).isDeal).toBe(false);
    expect(flags({ ...base, volatility: 0.9 })).toMatchObject({ isDeal: true, isFlip: false });
    expect(flags({ ...base, median: 720 })).toMatchObject({ isDeal: true, isFlip: false });
  });
  it("spots items cheaper than a vendor pays", () => expect(flags({ ...base, vendorSell: 800 }).isVendorFlip).toBe(true));
});

describe("file readers", () => {
  it("reads CSV with quotes, gold prices and names", () => {
    const d = parseAuctionFile('Item ID,Name,Unit Price,Quantity\n2589,"Linen, Cloth",1s 20c,20\n,Sageblade,500g,1\nx,,,\n');
    expect(d.listings).toEqual([{ itemId: 2589, unitPrice: 120, quantity: 20 }]);
    expect(d.named).toEqual([{ name: "Sageblade", unitPrice: 5_000_000, quantity: 1 }]);
    expect(d.skipped).toBe(1);
  });
  it("reads Auctionator-style CSV", () => {
    expect(parseAuctionFile('"Price","Name","Item Level","Owned?","Available"\n1500,"Black Lotus",60,"",7').named).toEqual([{ name: "Black Lotus", unitPrice: 1500, quantity: 7 }]);
  });
  it("reads Blizzard JSON: stack buyouts, unit prices, and the item's number rather than the auction's", () => {
    const d = parseAuctionFile(JSON.stringify({ auctions: [{ id: 999, item: { id: 5 }, buyout: 1000, quantity: 10 }, { id: 998, item: { id: 6 }, unit_price: 7, quantity: 3 }, { id: 997, item: { id: 7 }, bid: 3, quantity: 1 }] }));
    expect(d.listings).toEqual([{ itemId: 5, unitPrice: 100, quantity: 10 }, { itemId: 6, unitPrice: 7, quantity: 3 }]);
    expect(d.skipped).toBe(1);
  });
  it("reads addon Lua: lists, number tables, comments, escapes and the scan time", () => {
    const a = parseAuctionFile('-- saved\nMFBids = {\n ["scannedAt"] = 1766400000,\n ["listings"] = {\n  { itemId = 2589, unitPrice = 55, quantity = 20, note = "a \\"b\\"" }, -- [1]\n },\n}');
    expect(a.listings).toEqual([{ itemId: 2589, unitPrice: 55, quantity: 20 }]);
    expect(a.takenAt?.getTime()).toBe(1766400000_000);
    const b = parseAuctionFile('DB = { ["Realm"] = { ["2589"] = { ["mr"] = 60 }, ["i:2592"] = { ["mr"] = 90 } } }');
    expect(b.summaries.map((s) => [s.itemId, s.minBuyout])).toEqual([[2589, 60], [2592, 90]]);
  });
  it("explains bad files", () => {
    expect(() => parseAuctionFile("X = { 1, 2", { format: "lua" })).toThrow(/line 1/);
    expect(() => parseAuctionFile("{oops", { format: "json" })).toThrow(/valid JSON/);
    expect(() => parseAuctionFile("a,b\n1,2")).toThrow(/first line/);
    expect(() => parseAuctionFile("[]")).toThrow(/No prices/);
    expect(() => parseAuctionFile("X = " + "{".repeat(5000), { format: "lua" })).toThrow(/nested/);
  });
});

describe("Wowhead tooltips", () => {
  it("become plain text, without scripts or Wowhead's own notes", () => {
    const lines = tooltipLines(
      '<table><tr><td><!--n--><b class="q4">Matron&#x27;s Call</b><script>alert(1)</script><br><table><tr><td>Main Hand</td><th>Speed 2.30</th></tr></table><div class="whtt-droppedby">Dropped by: Onyxia</div><div class="whtt-sellprice">Sell Price: <span class="moneygold">10</span> <span class="moneysilver">35</span></div></td></tr></table>',
    );
    expect(lines[0].l[0]).toEqual(["Matron's Call", "q4"]);
    expect(JSON.stringify(lines)).not.toContain("Dropped by");
    expect(lines.some((l) => l.r[0]?.[0] === "Speed 2.30")).toBe(true);
    expect(sellPrice(lines)).toBe(103500);
    expect(gearKind(lines)).toEqual({ category: "Weapon", slot: "Weapon", type: "Speed 2.30" });
  });
});

describe("craft or buy", () => {
  const item = (id: number, market: number | null, extra: Partial<CraftItem> = {}): CraftItem => ({
    id, name: `#${id}`, quality: "COMMON", iconId: null, vendorSell: null, vendorBuy: null, market, minBuyout: market, quantity: 100, historyDays: 7, avg7: market, ...extra,
  });
  const recipe = (id: number, itemId: number, reagents: [number, number][], makes = 1): CraftRecipe => ({
    id, name: `r${id}`, itemId, profession: "Alchemy", makes, planItemId: null, requires: [], learn: null, unavailable: null, skill: null, skillAbout: false, trainer: false, reagents: reagents.map(([itemId, count]) => ({ itemId, count })),
  });
  const map = (...list: CraftItem[]) => new Map(list.map((i) => [i.id, i]));

  it("takes the 5% cut, uses the vendor's price for vendor goods and picks craft over buy", () => {
    const items = map(item(1, 1000), item(2, 100), item(3, 90, { vendorBuy: 10 }));
    const r = recipe(1, 1, [[2, 5], [3, 10]]);
    const m = computeMargin(r, items, unitCosts(items, [r], false))!;
    expect(m).toMatchObject({ cost: 600, revenue: 950, profit: 350, sellTo: "ah", cheaper: "craft", saving: 400, canMake: 20, reliable: true });
  });
  it("sells to a vendor when that pays more, and says what has no price", () => {
    const items = map(item(1, 100, { vendorSell: 500 }), item(2, 10), item(3, null));
    expect(computeMargin(recipe(1, 1, [[2, 1]]), items, unitCosts(items, [], false))).toMatchObject({ sellTo: "vendor", profit: 490 });
    expect(computeMargin(recipe(2, 1, [[3, 1]]), items, unitCosts(items, [], false))).toMatchObject({ cost: null, profit: null, missing: ["#3"] });
  });
  it("crafts materials when cheaper, and survives recipes that loop", () => {
    const items = map(item(1, 1000), item(2, 500), item(3, 50));
    const all = [recipe(1, 1, [[2, 1]]), recipe(2, 2, [[3, 2]]), recipe(3, 3, [[2, 1]], 2)];
    expect(unitCosts(items, all, true).get(2)).toEqual({ cost: 100, via: "craft", recipeId: 2 });
    expect(computeMargin(all[0], items, unitCosts(items, all, true))).toMatchObject({ cost: 100, profit: 850 });
  });
});
