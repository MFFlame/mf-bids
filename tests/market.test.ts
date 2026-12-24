import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db";
import { verdict } from "@/lib/demand";
import { ingest } from "@/lib/ingest";
import { getItem, getMargins, searchItems } from "@/lib/queries";
import { countSales, hoursWatched, soldUnits, type Lot } from "@/lib/sales";
import { MAIN_HOUSE, SAMPLE_HOUSE, seedCatalog, seedSample } from "@/lib/seed";

process.env.MF_BIDS_OFFLINE = "1";
const lot = (id: number, unitPrice: number, quantity: number, left = 3, itemId = 1): Lot => ({ id, itemId, unitPrice, quantity, left });

describe("countSales", () => {
  const sold = (before: Lot[], now: Lot[], gap = 1) => countSales(before, now, gap).get(1) ?? 0;
  it("counts what disappeared with time left, and stacks that got smaller", () => {
    expect(sold([lot(1, 10, 5), lot(2, 20, 5)], [lot(2, 20, 5)])).toBe(5);
    expect(sold([lot(1, 10, 50)], [lot(1, 10, 30)])).toBe(20);
    expect(sold([lot(1, 10, 5)], [lot(1, 10, 5), lot(9, 8, 5)])).toBe(0);
  });
  it("leaves out auctions that may have run out", () => {
    expect(sold([lot(1, 10, 5, 0), lot(2, 10, 5, 1)], [])).toBe(0);
    expect(sold([lot(1, 10, 5, 2)], [])).toBe(5);
  });
  it("leaves out dearer auctions that were taken down while a cheaper one stayed", () => {
    expect(sold([lot(1, 10, 5), lot(2, 12, 5)], [lot(1, 10, 5)])).toBe(0);
    expect(sold([lot(1, 10, 5), lot(2, 12, 5)], [lot(1, 10, 2)])).toBe(3);
  });
});

describe("verdict", () => {
  it("compares offer with demand", () => {
    expect([verdict(10, 0, 5), verdict(10, 0, 100), verdict(10, 20, 100), verdict(10, 5, 100), verdict(50, 10, 100), verdict(500, 10, 100)].map((v) => v.label)).toEqual([
      "None seen yet", "No sales seen", "Sells fast", "Sells well", "Slow", "Too many for sale",
    ]);
  });
});

describe("market", () => {
  beforeAll(async () => {
    getDb(":memory:");
    seedCatalog();
    await seedSample();
  }, 120000);
  afterAll(closeDb);

  it("adds up sales over scans, skips long gaps and repeated lists", async () => {
    const save = (lots: Lot[], hour: number, made = hour) =>
      ingest(MAIN_HOUSE, { listings: lots, summaries: [], named: [], skipped: 0, lots, lotsAt: new Date(Date.UTC(2026, 11, 1, made)) }, { source: "blizzard", takenAt: new Date(Date.UTC(2026, 11, 1, hour, 30)) });
    const all = [lot(1, 10, 5, 3, 2589), lot(2, 11, 5, 3, 2589), lot(3, 12, 5, 3, 2589)];
    await save(all, 1);
    expect(hoursWatched(MAIN_HOUSE)).toBe(0);
    await save(all.slice(1), 2);
    await save(all.slice(1), 3, 2); // Blizzard had nothing newer
    await save(all.slice(2), 4, 4);
    await save([lot(9, 5, 1, 3, 2589)], 12);
    expect(hoursWatched(MAIN_HOUSE)).toBe(3);
    expect(soldUnits(MAIN_HOUSE).get(2589)).toBe(10);
    const { items } = await searchItems({ house: MAIN_HOUSE, q: "2589" });
    expect(items[0].soldPerDay).toBeCloseTo(80);
  });

  it("filters items by class and profession", async () => {
    const find = (o: object) => searchItems({ house: SAMPLE_HOUSE, size: 200, ...o });
    const type = async (o: object) => new Set((await find(o)).items.map((i) => i.type));
    const body = await type({ cls: "Warrior", slot: "Chest" });
    expect([body.has("Plate"), body.has("Mail"), body.has("Leather"), body.has("Cloth")]).toEqual([true, true, false, false]);
    expect((await type({ cls: "Mage", slot: "Chest" })).has("Leather")).toBe(false);
    const total = async (o: object) => (await find(o)).total;
    const [all, made] = [await total({ profession: "Alchemy" }), await total({ profession: "Alchemy", kind: "crafted" })];
    expect(made).toBeGreaterThan(100);
    expect(all).toBeGreaterThan(made);
    expect(await total({ profession: "Alchemy", cls: "Rogue", kind: "crafted" })).toBeGreaterThan(100);
    const sold = (await find({ sort: "sold", dir: "desc", listed: true })).items.map((i) => i.soldPerDay!);
    expect(sold[0]).toBeGreaterThan(0);
    expect(sold).toEqual([...sold].sort((a, b) => b - a));
  });

  it("has a recipe with every material for each crafted item", async () => {
    const { margins, total } = await getMargins({ house: SAMPLE_HOUSE, all: true, limit: 1e6 });
    expect(total).toBe(2302);
    const count = new Map(getDb().all<{ id: number; n: number }>("SELECT recipe_id AS id, count(*) AS n FROM recipe_reagents GROUP BY recipe_id").map((r) => [r.id, r.n]));
    expect(margins.filter((m) => !m.reagents.length || m.reagents.length !== count.get(m.recipe.id))).toEqual([]);
    const helm = await getItem(250599, SAMPLE_HOUSE);
    expect(helm.crafting[0].buying).toMatchObject({ recipe: { name: "Stalwart Helm", profession: "Blacksmithing" } });
  });

  it("ranks crafts by profession, class and sales", async () => {
    const { margins, watched } = await getMargins({ house: SAMPLE_HOUSE, profession: "Blacksmithing", cls: "Mage", sort: "daily", all: true, limit: 500 });
    expect(watched).toBe(168);
    expect(margins.length).toBeGreaterThan(0);
    for (const m of margins) expect(m.recipe.profession).toBe("Blacksmithing");
    expect(margins.some((m) => m.item.name === "Lionheart Helm")).toBe(false);
    const { margins: w } = await getMargins({ house: SAMPLE_HOUSE, profession: "Blacksmithing", cls: "Warrior", q: "lionheart helm" });
    expect(w[0]).toMatchObject({ item: { name: "Lionheart Helm" }, sold: expect.any(Number) });
    expect(w[0].daily).toBe(Math.round((w[0].profit! / w[0].recipe.makes) * Math.min(w[0].sold!, 20 * w[0].recipe.makes)));
    expect(w[0].wait).toBeNull();
  });
});
