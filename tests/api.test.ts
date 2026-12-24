import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "@/db";
import { checkAlerts, ingest, refreshHouse } from "@/lib/ingest";
import { SAMPLE_HOUSE, seedCatalog, seedSample } from "@/lib/seed";

process.env.MF_BIDS_OFFLINE = "1";
const HOUSE = "eu-test-horde";
const base = "http://127.0.0.1:8770";
const json = (method: string, b: unknown) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
async function call(mod: Promise<Any>, path: string, init?: RequestInit, id?: number | string): Promise<{ status: number; body: Any }> {
  const r: Response = await (await mod)[init?.method ?? "GET"](new Request(base + path, init), { params: Promise.resolve({ id: String(id) }) });
  return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? await r.json() : null };
}
const itemsApi = () => import("@/app/api/items/route");
const itemApi = () => import("@/app/api/items/[id]/route");
const snapsApi = () => import("@/app/api/ah/snapshots/route");
const summary = (itemId: number, price: number, quantity = 10) => ({ itemId, market: price, minBuyout: price, median: price, quantity, listings: 1 });
const scan = (list: ReturnType<typeof summary>[], at: string, complete = true) =>
  ingest(HOUSE, { listings: [], summaries: list, named: [], skipped: 0 }, { source: "test", takenAt: new Date(at), complete });

beforeAll(async () => {
  getDb(":memory:");
  await seedCatalog();
  await seedSample();
  const { status } = await call(import("@/app/api/houses/route"), "/api/houses", json("POST", { region: "EU", realm: "Test", faction: "Horde" }));
  expect(status).toBe(200);
}, 120000);
afterAll(closeDb);

describe("sample data", () => {
  it("has 14 days of scans and stays the same when seeded again", async () => {
    const { body } = await call(snapsApi(), `/api/ah/snapshots?house=${SAMPLE_HOUSE}&limit=500`);
    expect(body.snapshots).toHaveLength(85);
    const days = (Date.parse(body.snapshots[0].takenAt) - Date.parse(body.snapshots.at(-1).takenAt)) / 86400_000;
    expect(days).toBe(14);
    await seedCatalog();
    expect(getDb().get("SELECT count(*) AS n FROM recipes")).toEqual({ n: 2302 });
  });
});

describe("/api/items", () => {
  it("searches by name, number, Wowhead link, category and flags", async () => {
    const name = await call(itemsApi(), `/api/items?house=${SAMPLE_HOUSE}&q=lionheart+helm`);
    expect(name.body.items[0]).toMatchObject({ id: 12640, name: "Lionheart Helm" });
    expect(name.body.items[0].price.market).toBeGreaterThan(0);
    for (const q of ["12640", "https://www.wowhead.com/forever/item=12640/lionheart-helm"])
      expect((await call(itemsApi(), `/api/items?q=${encodeURIComponent(q)}`)).body.items.map((i: Any) => i.id)).toEqual([12640]);
    const heads = await call(itemsApi(), "/api/items?category=Armor&slot=Head&class=Rogue&size=20");
    expect(heads.body.items).toHaveLength(20);
    const listed = await call(itemsApi(), `/api/items?house=${SAMPLE_HOUSE}&listed=1&sort=market&dir=desc&size=200`);
    const prices = listed.body.items.map((i: Any) => i.price.market);
    expect(prices).toEqual([...prices].sort((a, b) => b - a));
    expect(listed.body.total).toBeGreaterThan(100);
  });
  it("treats % and _ as plain text and rejects bad input", async () => {
    expect((await call(itemsApi(), "/api/items?q=%25_%25")).body.total).toBe(0);
    expect((await call(itemsApi(), "/api/items?page=0")).status).toBe(400);
    expect((await call(itemsApi(), "/api/items?house=nope")).status).toBe(404);
  });
  it("hides raid leftovers from search but shows them by number", async () => {
    expect((await call(itemsApi(), "/api/items?q=bonescythe+breastplate")).body.total).toBe(0);
    expect((await call(itemsApi(), "/api/items?q=22476")).body.items[0].unobtainable).toBe(true);
  });
});

describe("waiting times", () => {
  it("belong to recipes in the catalog and read well", async () => {
    const { waitHours, waitText } = await import("@/lib/cooldowns");
    const names = getDb().all<{ name: string }>("SELECT DISTINCT name FROM recipes").map((r) => r.name).filter((n) => waitHours(n) != null);
    expect(names).toHaveLength(16);
    // A new transmute in the catalog needs a waiting time too.
    expect(getDb().all<{ name: string }>("SELECT DISTINCT name FROM recipes WHERE name LIKE 'Transmute:%'").filter((r) => waitHours(r.name) == null)).toEqual([]);
    expect([95, 47, 23, 2, 1, 1 / 6].map(waitText)).toEqual(["Once every 4 days", "Once every 2 days", "Once a day", "Once every 2 hours", "Once an hour", "Once every 10 minutes"]);
  });
});

describe("/api/upgrades", () => {
  it("splits gear for sale from the rest and names the best one per slot", async () => {
    const get = async (q: string) => (await call(import("@/app/api/upgrades/route"), `/api/upgrades?house=${SAMPLE_HOUSE}&class=Warrior&limit=200&${q}`)).body;
    const [ah, other, both] = [await get("slot=Head&from=ah&best=1"), await get("slot=Head&from=other"), await get("slot=Head")];
    expect(ah.items.length).toBeGreaterThan(0);
    expect(ah.items.every((x: Any) => x.price)).toBe(true);
    expect(other.items.every((x: Any) => !x.price)).toBe(true);
    expect(ah.total + other.total).toBe(both.total);
    expect(ah.best.Head.id).toBe(ah.items[0].id);
    expect(both.best).toBeUndefined();
  });

  const find = async (q: string) => call(import("@/app/api/upgrades/route"), `/api/upgrades?house=${SAMPLE_HOUSE}&${q}`);
  it("only lists gear the class can use, with a way to get it", async () => {
    const { CLASSES } = await import("@/lib/gear");
    for (const c of CLASSES) {
      const { body } = await find(`class=${c}&limit=200`);
      expect(body.items.length, c).toBeGreaterThan(50);
      for (const i of body.items) {
        expect(i.how).toBeTruthy();
        const row = getDb().get<{ classes: string; unobtainable: number }>("SELECT classes, unobtainable FROM items WHERE id = ?", i.id)!;
        expect(JSON.parse(row.classes), i.name).toContain(c);
        expect(row.unobtainable).toBe(0);
      }
    }
    const rogue = await find("class=Rogue");
    expect(rogue.body.types).not.toContain("Plate");
    expect(rogue.body.types).not.toContain("Mail");
    expect((await find("class=Mage&type=Plate")).body.total).toBe(0);
  });
  it("needs every stat asked for, most first, and respects level and slot", async () => {
    const { body } = await find("class=Warrior&slot=Head&stats=hit,crit&limit=200");
    expect(body.items.find((i: Any) => i.id === 12640)).toMatchObject({ name: "Lionheart Helm", how: "Crafted with Blacksmithing" });
    for (const i of body.items) expect([i.slot, i.stats.hit > 0, i.stats.crit > 0]).toEqual(["Head", true, true]);
    const hit = (await find("class=Rogue&stats=agi&limit=200")).body.items.map((i: Any) => i.stats.agi);
    expect(hit).toEqual([...hit].sort((a, b) => b - a));
    const low = await find("class=Warrior&level=30&limit=200");
    for (const i of low.body.items) expect(i.requiredLevel ?? 0).toBeLessThanOrEqual(30);
  });
  it("rejects unknown classes and stats", async () => {
    for (const q of ["class=Monk", "", "class=Mage&stats=luck", "class=Mage&level=61"]) expect((await find(q)).status, q).toBe(400);
  });
});

describe("/api/items/[id]", () => {
  it("gives details, sources, craft-or-buy and history", async () => {
    const { body } = await call(itemApi(), `/api/items/12640?house=${SAMPLE_HOUSE}`, undefined, 12640);
    expect(body.item.tooltip.length).toBeGreaterThan(3);
    expect(body.crafting[0].buying.reagents.length).toBeGreaterThan(3);
    expect(body.wowhead).toContain("item=12640");
    const history = () => import("@/app/api/items/[id]/history/route");
    const n = async (r: string) => (await call(history(), `/x?house=${SAMPLE_HOUSE}&range=${r}`, undefined, 12640)).body.points.length;
    expect([await n("24h"), await n("7d"), await n("all")]).toEqual([7, 43, 15]);
    expect(await n("30d")).toBe(15); // one per day once there are more than three days
    const month = (await call(history(), `/x?house=${SAMPLE_HOUSE}&range=30d`, undefined, 12640)).body;
    expect(month.daily).toBe(true);
    for (const p of month.points) expect(p.low <= p.market && p.market <= p.high).toBe(true);
    expect(month.points[0].avg7).toBe(month.points[0].market);
    expect(month.points.at(-1).profit).toEqual(expect.any(Number));
  });
  it("lists boss and quest sources, and 404s unknown items", async () => {
    const onyxia = await call(itemApi(), "/x", undefined, 278551);
    expect(onyxia.body.sources).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "boss", name: "Onyxia" })]));
    expect((await call(itemApi(), "/x", undefined, 999999999)).status).toBe(404);
    expect((await call(itemApi(), "/x", undefined, "abc")).status).toBe(400);
  });
});

describe("/api/margins", () => {
  it("sorts by profit and adds up", async () => {
    const { body } = await call(import("@/app/api/margins/route"), `/api/margins?house=${SAMPLE_HOUSE}`);
    expect(body.margins.length).toBeGreaterThan(20);
    for (const m of body.margins) {
      expect(m.cost).toBe(m.reagents.reduce((n: number, g: Any) => n + g.total, 0));
      expect(m.profit).toBe(m.revenue - m.deposit - m.cost);
      expect(m.recipe.unavailable).toBeNull();
    }
    const p = body.margins.map((m: Any) => m.profit);
    expect(p).toEqual([...p].sort((a, b) => b - a));
  });
  it("sorts by any column, both ways", async () => {
    const get = async (q: string) => (await call(import("@/app/api/margins/route"), `/api/margins?house=${SAMPLE_HOUSE}&limit=500&${q}`)).body.margins;
    const cheap = (await get("sort=cost&dir=asc")).map((m: Any) => m.cost);
    expect(cheap).toEqual([...cheap].sort((a, b) => a - b));
    const most = (await get("sort=quantity")).map((m: Any) => m.item.quantity);
    expect(most).toEqual([...most].sort((a, b) => b - a));
    const names = (await get("sort=name&dir=asc")).map((m: Any) => m.item.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect((await call(import("@/app/api/margins/route"), "/api/margins?sort=nope")).status).toBe(400);
  });
  it("counts a craft with a waiting time only as often as one character can make it", async () => {
    const [m] = (await call(import("@/app/api/margins/route"), `/api/margins?house=${SAMPLE_HOUSE}&q=transmute: arcanite&all=1`)).body.margins;
    expect(m.wait).toBe(47);
    if (m.sold != null) expect(m.daily).toBe(Math.round((m.profit / m.recipe.makes) * Math.min(m.sold, (m.recipe.makes * 24) / 47)));
  });
});

describe("scans", () => {
  it("averages by day, matches the plain formulas and flags a deal", async () => {
    const day = [100, 120, 80];
    for (const [i, p] of day.entries()) await scan([summary(2589, p)], `2026-12-0${i + 1}T10:00:00Z`);
    await scan([summary(2589, 140)], "2026-12-03T16:00:00Z");
    await scan([summary(2589, 60), summary(2592, 500)], "2026-12-04T10:00:00Z");
    const { body } = await call(itemsApi(), `/api/items?house=${HOUSE}&q=2589`);
    const p = body.items[0].price;
    expect(p.avg7).toBe(98); // days average 100, 120, 110, 60
    const v = Math.sqrt((900 / 4) + ((2.5 ** 2 + 22.5 ** 2 + 12.5 ** 2 + 37.5 ** 2) / 4)) / 97.5;
    expect(p.volatility).toBeCloseTo(v, 6);
    expect(p).toMatchObject({ historyDays: 4, isDeal: true, minBuyout: 60 });
  });
  it("an older scan fills history without changing current prices; the same scan twice is refused", async () => {
    await scan([summary(2589, 999)], "2026-12-02T20:00:00Z");
    expect((await call(itemsApi(), `/api/items?house=${HOUSE}&q=2589`)).body.items[0].price.market).toBe(60);
    await expect(scan([summary(2589, 1)], "2026-12-04T10:00:00Z")).rejects.toThrow(/already saved/);
  });
  it("a partial scan keeps other items; a full one removes what is no longer for sale", async () => {
    const listed = async () => (await call(itemsApi(), `/api/items?house=${HOUSE}&listed=1`)).body.items.map((i: Any) => i.id);
    await scan([summary(2589, 70)], "2026-12-04T11:00:00Z", false);
    expect(await listed()).toEqual(expect.arrayContaining([2589, 2592]));
    await scan([summary(2589, 75)], "2026-12-04T12:00:00Z", true);
    expect(await listed()).toEqual([2589]);
  });
  it("accepts uploads as JSON or a form and reports unknown names", async () => {
    const up = await call(snapsApi(), "/x", json("POST", { house: HOUSE, data: "name,price,quantity\nBlack Lotus,30g,4\nNo Such Thing,1g,1", takenAt: "2026-12-04T13:00:00Z" }));
    expect(up.body).toMatchObject({ format: "csv", items: 1, unknownNames: ["No Such Thing"] });
    const form = new FormData();
    form.set("file", new File(['D = { ["2589"] = 80 }'], "scan.lua"));
    form.set("house", HOUSE);
    form.set("takenAt", "2026-12-04T14:00:00Z");
    expect((await call(snapsApi(), "/x", { method: "POST", body: form })).body).toMatchObject({ format: "lua", items: 1 });
    expect((await call(snapsApi(), "/x", json("POST", { house: HOUSE, data: "junk" }))).status).toBe(400);
    expect((await call(snapsApi(), "/x", json("POST", { house: HOUSE, data: "id,price\n1,5", takenAt: "2099-01-01" }))).status).toBe(400);
  });
  it("thins old scans but keeps daily averages", async () => {
    for (const h of ["01", "02", "09"]) await scan([summary(3357, 10)], `2026-10-01T${h}:00:00Z`);
    for (const h of ["01", "02", "09"]) await scan([summary(3357, 10)], `2026-11-20T${h}:00:00Z`);
    await refreshHouse(HOUSE);
    const q = getDb().all("SELECT strftime('%m-%d', taken_at / 1000, 'unixepoch') AS d, count(*) AS n FROM price_history WHERE house_id = ? AND item_id = 3357 GROUP BY 1", HOUSE);
    expect(q).toEqual([{ d: "11-20", n: 2 }]);
    expect(getDb().get("SELECT sum(points) AS n FROM price_daily WHERE house_id = ? AND item_id = 3357", HOUSE)).toEqual({ n: 6 });
  });
});

describe("characters", () => {
  const list = () => import("@/app/api/characters/route");
  const one = () => import("@/app/api/characters/[id]/route");
  const margins = async (q: string) => (await call(import("@/app/api/margins/route"), `/api/margins?house=${SAMPLE_HOUSE}&limit=500&${q}`)).body.margins;
  const base = { name: " Thrall ", cls: "Shaman", level: 42, professions: ["Alchemy", "Cooking"], upgrades: true, stats: ["int", "sp"], recipes: [] as string[] };

  it("shows only the character's professions and ticked recipes", async () => {
    const { status, body: c } = await call(list(), "/api/characters", json("POST", base));
    expect(status).toBe(200);
    expect(c).toMatchObject({ name: "Thrall", cls: "Shaman", level: 42, professions: ["Alchemy", "Cooking"], stats: ["int", "sp"] });
    const all = await margins(`character=${c.id}&ticked=1`);
    expect(new Set(all.map((m: Any) => m.recipe.profession))).toEqual(new Set(["Alchemy", "Cooking"]));

    // Ticking one Alchemy recipe narrows Alchemy and leaves Cooking alone.
    const pick = all.find((m: Any) => m.recipe.profession === "Alchemy").recipe;
    const choices = (await call(import("@/app/api/recipes/route"), "/api/recipes?profession=Alchemy")).body.recipes;
    const key = choices.find((r: Any) => r.itemId === pick.itemId && r.name === pick.name).key;
    const changed = await call(one(), "/x", json("PUT", { ...base, recipes: [key] }), c.id);
    expect(changed.body.recipes).toEqual([key]);
    const mine = await margins(`character=${c.id}&ticked=1`);
    expect(mine.filter((m: Any) => m.recipe.profession === "Alchemy").map((m: Any) => m.recipe.name)).toEqual([pick.name]);
    expect(mine.filter((m: Any) => m.recipe.profession === "Cooking")).toHaveLength(all.filter((m: Any) => m.recipe.profession === "Cooking").length);
    expect(await margins(`character=${c.id}`)).toHaveLength(all.length);

    // The same recipes stay ticked when the catalog is loaded again.
    await seedCatalog();
    expect((await margins(`character=${c.id}&ticked=1`)).length).toBe(mine.length);

    // Leaving a profession or changing class drops what belonged to it.
    const moved = await call(one(), "/x", json("PUT", { ...base, cls: "Warrior", professions: ["Cooking"], stats: ["str", "sp"], recipes: [key] }), c.id);
    expect(moved.body).toMatchObject({ professions: ["Cooking"], stats: ["str"], recipes: [] });

    await call(one(), "/x", { method: "DELETE" }, c.id);
    expect((await call(list(), "/api/characters")).body.characters).toEqual([]);
    expect((await call(import("@/app/api/margins/route"), `/api/margins?character=${c.id}`)).status).toBe(404);
  });
  it("adds trainer recipes up to the skill level, and suggests a few others", async () => {
    const recipes = async (q: string) => (await call(import("@/app/api/recipes/route"), `/api/recipes?house=${SAMPLE_HOUSE}&${q}`)).body;
    const all = (await recipes("profession=Alchemy")).recipes;
    const known = new Map<string, Any>(all.map((r: Any) => [r.name, r]));
    expect(known.get("Greater Mana Potion")).toMatchObject({ skill: 205, trainer: true });
    expect(known.get("Flask of the Titans")).toMatchObject({ skill: 300, trainer: false });

    for (const skill of [150, 300]) {
      const { body: c } = await call(list(), "/api/characters", json("POST", { ...base, professions: ["Alchemy"], skills: { Alchemy: skill, Tailoring: 5 } }));
      expect(c.skills).toEqual({ Alchemy: skill });
      const names = (await margins(`character=${c.id}&ticked=1`)).map((m: Any) => m.recipe.name);
      const reach = (await margins(`character=${c.id}`)).map((m: Any) => m.recipe.name).filter((n: string) => known.get(n).trainer && known.get(n).skill <= skill);
      expect(names.sort()).toEqual(reach.sort());
      await call(one(), "/x", { method: "DELETE" }, c.id);
    }

    const { suggestions } = await recipes("profession=Alchemy&skill=300");
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.length).toBeLessThanOrEqual(12);
    const byKey = new Map<string, Any>(all.map((r: Any) => [r.key, r]));
    for (const s of suggestions) {
      expect(byKey.get(s.key).trainer).toBe(false);
      expect(s.profit).toBeGreaterThan(0);
    }
    for (const s of (await recipes("profession=Alchemy&skill=120")).suggestions) expect(byKey.get(s.key).skill).toBeLessThanOrEqual(120);
    expect((await call(import("@/app/api/recipes/route"), "/api/recipes?profession=Alchemy&skill=301")).status).toBe(400);
  });
  it("fills in a character from the armory, and looks again without losing the player's choices", async () => {
    const armory = await import("@/app/api/armory/route");
    const find = async (name: string) => { const r = await armory.POST(new Request("http://x/api/armory", json("POST", { region: "EU", name }))); return { status: r.status, body: (await r.json()) as Any }; };
    expect((await find("Test Person")).body.error).toMatch(/Offline/);

    let level = 41;
    const known = ["Greater Mana Potion", "Flask of the Titans", "Not In The App"];
    const piece = (slot: string, id: number, name: string, stats: [string, number][]) => ({ item: { id }, slot: { type: slot }, name, quality: { type: "RARE" }, stats: stats.map(([type, value]) => ({ type: { type }, value })) });
    const pages: Record<string, () => unknown> = {
      "": () => ({ name: "Test", surname: "Person", level, character_class: { name: "Shaman" }, last_login_timestamp: level, guild: { name: "Testers" } }),
      "/professions": () => ({ primaries: [{ profession: { name: "Alchemy" }, tiers: [{ skill_points: 300, known_recipes: known.map((name) => ({ name })) }] }, { profession: { name: "Herbalism" }, tiers: [{ skill_points: 200 }] }] }),
      "/equipment": () => ({ equipped_items: [
        piece("CHEST", 999999001, "Test Robe of the Sorcerer", [["INTELLECT", 9], ["CRIT_RATING", 14], ["HIT_RATING", 7], ["SPELL_POWER", 5]]), piece("SHIRT", 45, "Squire's Shirt", []), piece("FINGER_2", 999999002, "Test Ring", [["STAMINA", 3]]),
      ] }),
    };
    const real = globalThis.fetch;
    Object.assign(process.env, { MF_BIDS_OFFLINE: "0", BLIZZARD_CLIENT_ID: "test", BLIZZARD_CLIENT_SECRET: "test" });
    globalThis.fetch = (async (u: string) => {
      if (u.includes("oauth")) return Response.json({ access_token: "t" });
      const tail = /character\/test-person([^?]*)\?namespace=profile-forever-eu/.exec(u)?.[1];
      return tail !== undefined && pages[tail] ? Response.json(pages[tail]()) : new Response("{}", { status: 404 });
    }) as typeof fetch;
    try {
      expect((await find("Nobody Here")).status).toBe(404);
      expect((await find("Oneword")).status).toBe(400);
      const { body: f } = await find("  test  PERSON ");
      expect(f).toMatchObject({ name: "Test Person", cls: "Shaman", level: 41, professions: ["Alchemy"], skills: { Alchemy: 300 }, armory: { region: "eu", slug: "test-person", guild: "Testers", portrait: null } });
      expect(f.armory.gear).toMatchObject([{ slot: "Chest", stats: { int: 9, crit: 1, hit: 0.7, sp: 5, heal: 5 } }, { slot: "Ring", stats: { sta: 3 } }]);

      // Only the recipes from the armory count, not every trainer recipe up to 300.
      const { body: c } = await call(list(), "/api/characters", json("POST", { ...f, upgrades: true, stats: ["int"] }));
      const names = async () => (await margins(`character=${c.id}&ticked=1`)).map((m: Any) => m.recipe.name);
      expect(c.recipes.map((k: string) => k.split("|")[2]).sort()).toEqual(["Flask of the Titans", "Greater Mana Potion"]);
      const shown = await names(); // of those two, the ones with a price in the demo
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.every((n: string) => known.includes(n))).toBe(true);

      const again = async () => (await (await armory.PUT()).json()).changed;
      expect(await again()).toBe(0); // looked a moment ago
      const old = () => { const a = { ...f.armory, checked: 0 }; getDb().run("UPDATE characters SET armory = ?, name = 'My name' WHERE id = ?", JSON.stringify(a), c.id); };
      old();
      level = 43;
      expect(await again()).toBe(1);
      expect((await call(list(), "/api/characters")).body.characters[0]).toMatchObject({ name: "My name", level: 43, stats: ["int"], skills: { Alchemy: 300 } });
      await call(one(), "/x", { method: "DELETE" }, c.id);
    } finally {
      globalThis.fetch = real;
      process.env.MF_BIDS_OFFLINE = "1";
      delete process.env.BLIZZARD_CLIENT_ID;
      delete process.env.BLIZZARD_CLIENT_SECRET;
    }
  });
  it("refuses a bad name, class or level", async () => {
    for (const bad of [{ name: " " }, { cls: "Monk" }, { level: 61 }, { level: 0 }]) expect((await call(list(), "/api/characters", json("POST", { ...base, ...bad }))).status).toBe(400);
  });
  it("finds gear with any of the stats", async () => {
    const find = async (m: string) => (await call(import("@/app/api/upgrades/route"), `/api/upgrades?house=${SAMPLE_HOUSE}&class=Shaman&level=42&stats=int,sp,mp5&match=${m}&limit=200`)).body;
    const [any, every] = [await find("any"), await find("all")];
    expect(any.total).toBeGreaterThan(every.total);
    for (const i of any.items) expect(["int", "sp", "mp5"].some((s) => i.stats[s] > 0), i.name).toBe(true);
  });
});

describe("watchlists and alerts", () => {
  it("alerts once per crossing, ends, and can fire again", async () => {
    const lists = () => import("@/app/api/watchlists/route");
    const one = () => import("@/app/api/watchlists/[id]/route");
    const alerts = async () => (await call(import("@/app/api/alerts/route"), `/x?house=${HOUSE}`)).body.alerts;
    const list = (await call(lists(), "/x", json("POST", { name: "Cloth" }))).body;
    await call(one(), "/x", json("POST", { house: HOUSE, itemId: 2589, buyBelow: 50 }), list.id);
    expect(await alerts()).toHaveLength(0);
    await scan([summary(2589, 40)], "2026-12-05T10:00:00Z");
    await scan([summary(2589, 45)], "2026-12-05T11:00:00Z");
    await checkAlerts(HOUSE);
    expect(await alerts()).toMatchObject([{ kind: "buy", price: 40, endedAt: null }]);
    await scan([summary(2589, 90)], "2026-12-05T12:00:00Z");
    expect((await alerts())[0].endedAt).not.toBeNull();
    await scan([summary(2589, 30)], "2026-12-05T13:00:00Z");
    expect(await alerts()).toHaveLength(2);
    expect((await call(one(), "/x", json("POST", { house: HOUSE, itemId: 2589, buyBelow: -5 }), list.id)).status).toBe(400);
    await call(one(), "/x", { method: "DELETE" }, list.id);
    expect(await alerts()).toHaveLength(0);
  });
});

describe("outside services", () => {
  it("offline, item look-ups fall back to the catalog and the live feed explains itself", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await call(import("@/app/api/items/[id]/refresh/route"), "/x", { method: "POST" }, 12640);
    expect(r.body).toEqual({ from: "catalog" });
    const f = await call(import("@/app/api/ah/fetch/route"), "/x", json("POST", { house: "eu-normal-horde" }));
    expect(f).toMatchObject({ status: 503, body: { error: "Offline mode is on." } });
  });
});
