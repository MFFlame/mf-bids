"""Writes MF Bids' catalog files from what collect.py gathered in this folder.

    python tools/catalog/export.py            writes to data/
    python tools/catalog/export.py <folder>   writes somewhere else

Makes catalog.json.gz (items, sources, recipes), icons.json.gz (pictures) and sample-prices.json (base prices for the demo data).
"""
import gzip, json, base64, re, sqlite3, sys, os, collections, urllib.parse

sys.dont_write_bytecode = True
import collect as app  # noqa: E402  (its slot, class and quest rules)

out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(app.HERE, "..", "..", "data")

S = app.load_json(app.SOURCES_PATH)
D = app.load_json(app.DROPS_PATH)
R = app.load_json(app.RECIPES_PATH)
SKILLS = app.load_json(os.path.join(app.HERE, "skills.json"))  # from skills.py
con = sqlite3.connect("file:" + urllib.parse.quote(app.DB_PATH.replace("\\", "/"), safe="/:") + "?mode=ro", uri=True)
gone_ids, gone_recipes, gone_bosses = app.gone_items(con, S), S["_gone"]["recipes"], set(S["_gone"]["bosses"])
facts = app.gear_facts(con, S["_classes"])
gear = {r[0]: r for r in con.execute("SELECT item_id, slot, class, sub, need, level FROM gear")}
icons = {i: f for i, f in con.execute("SELECT item_id, file_id FROM item_icons")}
vendor = {i: (b, s) for i, b, s in con.execute("SELECT id, purchase_price, sell_price FROM items")}
tips = {i: json.loads(d) for i, d in con.execute("SELECT item_id, data FROM game_tooltips WHERE data IS NOT NULL")}
CATS = {0: "Consumable", 1: "Container", 2: "Weapon", 4: "Armor", 5: "Reagent", 6: "Projectile", 7: "Trade Goods", 9: "Recipe",
        11: "Quiver", 12: "Quest", 13: "Key", 15: "Miscellaneous", 18: "Token"}
BINDS = {"Binds when picked up": "Pickup", "Binds when equipped": "Equip", "Binds when used": "Use", "Quest Item": "Quest"}
flat = lambda line, side="l": "".join(t for t, _ in line[side])


def sell_price(lines):
    """Vendor sell price in copper, from the tooltip's coins."""
    for line in lines:
        if flat(line).startswith("Sell Price"):
            coin = {"g": 10000, "s": 100, "c": 1}
            return sum(int(re.sub(r"\D", "", t) or 0) * coin[s] for t, s in line["l"] if s in coin) or None


items, names = [], {}
for i, name, quality, kind in con.execute("SELECT item_id, name, quality, item_class FROM item_names WHERE name IS NOT NULL"):
    if app.JUNK_NAMES.search(name):
        continue
    names[i] = name
    tip, fact, g = tips.get(i), facts.get(i), gear.get(i)
    lines = [flat(x) for x in tip] if tip else []
    buy, sell = vendor.get(i, (None, None))
    need = g[4] if g else next((int(x[15:]) for x in lines if re.fullmatch(r"Requires Level \d+", x)), 0)
    items.append({"id": i, "name": name, "quality": quality or "COMMON", "category": CATS.get(kind if kind is not None else (g[2] if g else None), "Miscellaneous"),
                  "type": fact["type"] if fact else None, "slot": fact["slot"] if fact else None, "classes": fact["classes"] if fact else None,
                  "ilvl": g[5] if g else None, "req": need or None, "bind": next((BINDS[x] for x in lines if x in BINDS), None),
                  "stats": S["_stats"].get(str(i)), "tip": tip, "icon": icons.get(i), "sell": sell or (sell_price(tip) if tip else None),
                  "buy": buy if name in app.VENDOR_REAGENTS else None, "gone": i in gone_ids})

sources, seen = [], set()
def add(item, kind, name=None, location=None, chance=None, side=None, note=None, price=None, ref=None):
    key = (item, kind, name, location)
    if item in names and key not in seen:
        seen.add(key)
        sources.append({k: v for k, v in dict(item=item, kind=kind, name=name, location=location, chance=chance, side=side, note=note, price=price, ref=ref).items() if v is not None})
pct = lambda t: float(re.sub(r"[^\d.]", "", str(t)) or 0) or None

for i, x in S["_loot"].items():
    add(int(i), "boss" if x["by"] != "trash enemies" else "mob", x["by"] if x["by"] != "trash enemies" else "Trash enemies", x["raid"], pct(x.get("chance", "")))
for i, x in D.items():
    if isinstance(x, dict):
        for d in x.get("drops", []):
            add(int(i), "mob", d["who"], d["where"], pct(d["rate"]))
places = S["_places"]
for i, by, chance in con.execute("SELECT item_id, dropped_by, chance FROM item_drops WHERE dropped_by IS NOT NULL"):
    if by not in gone_bosses and i not in gone_ids and str(i) not in S["_loot"]:
        add(i, "boss" if by in places else "mob", by, places.get(by), pct(chance or ""))
for i in S["_quests"]:
    for q in app.real_quests(S, i):
        note = "; ".join(filter(None, [q.get("type") and q["type"] + " quest", q.get("reputation") and "Needs " + " and ".join(q["reputation"]),
                                       q.get("classes") and "For " + ", ".join(q["classes"]), q.get("first") and "First finish " + ", ".join(q["first"])]))
        add(int(i), "quest", q["title"], q.get("area"), side=q.get("side"), note=note or None, ref=q["id"])
for x in items:
    if x["buy"]:
        add(x["id"], "vendor", "Trade supply vendors", "Capital cities and most towns", price=x["buy"])

plans = collections.defaultdict(list)
for p, crafted, data in con.execute("SELECT plan_id, crafted_id, data FROM recipe_items WHERE data IS NOT NULL ORDER BY plan_id"):
    d = json.loads(data)
    plans[crafted].append((p, d))
    if d.get("dropped_by") and d["dropped_by"] not in gone_bosses:
        add(p, "boss" if d["dropped_by"] in places else "mob", d["dropped_by"], places.get(d["dropped_by"]), pct(d.get("drop_chance") or ""))

recipes = []
for n, r in enumerate(R, 1):
    learn, mine = S.get(r["profession"], {}).get(r["name"]), plans.get(r["item_id"], [])
    kind = None
    if learn:
        kind = "vendor" if re.match(r"(Sold|A vendor)", learn) else "trainer" if re.search(r"[Tt]rainer|Taught", learn) else "quest" if "quest" in learn.lower() else "mob" if re.search(r"drop", learn, re.I) else "other"
        for p, _ in mine:
            add(p, kind, None, None, note=learn)
    recipes.append({"id": n, "name": r["name"], "item": r["item_id"], "profession": r["profession"], "makes": r["makes"], "plan": mine[0][0] if mine else None,
                    "requires": [q.replace("Requires ", "") for q in mine[0][1]["requires"]] if mine else [], "learn": learn,
                    "gone": gone_recipes.get(str(r["item_id"])), "reagents": [[m["item_id"], m["count"]] for m in r["materials"]],
                    **{k: v for k, v in SKILLS.get(f"{r['profession']}|{r['item_id']}|{r['name']}", {}).items() if v}})
known = {x["id"] for x in items}
for r in R:  # every item a recipe mentions must exist
    for i, name in [(r["item_id"], r["item_name"]), *((m["item_id"], m["name"]) for m in r["materials"])]:
        if i not in known:
            known.add(i)
            items.append({"id": i, "name": name, "quality": "COMMON", "category": "Trade Goods", "gone": False, "icon": icons.get(i)})

dump = lambda name, v: gzip.open(os.path.join(out, name), "wt", encoding="utf-8", compresslevel=9).write(json.dumps(v, ensure_ascii=False, separators=(",", ":")))
os.makedirs(out, exist_ok=True)
dump("catalog.json.gz", {"items": [{k: v for k, v in x.items() if v not in (None, False)} for x in items], "sources": sources, "recipes": recipes})
dump("icons.json.gz", {str(f): base64.b64encode(b).decode() for f, b in con.execute("SELECT file_id, image FROM icon_files")})

# Base prices for the demo data: the outputs and materials of the busiest crafts, plus a few well-known items.
snap = con.execute("SELECT max(id) FROM snapshots").fetchone()[0]
price = {i: (m, q) for i, m, q in con.execute("SELECT item_id, market, quantity FROM prices WHERE snapshot_id=?", (snap,))}
picks = {}
for want in ("Lionheart Helm", "Sageblade", "Greenhammer", "Arcanite Bar", "Black Lotus", "Mooncloth", "Runecloth Bag", "Flask of the Titans", "Rugged Leather", "Core Leather", "Devilsaur Leather", "Light Leather"):
    picks.update({i: 1 for i, n in names.items() if n == want and i in price})
busy = sorted((r for r in R if r["item_id"] in price and price[r["item_id"]][1] >= 8 and str(r["item_id"]) not in gone_recipes and all(m["item_id"] in price or m["name"] in app.VENDOR_REAGENTS for m in r["materials"])),
              key=lambda r: -price[r["item_id"]][1])
per = collections.Counter()
for r in busy:
    if per[r["profession"]] < 8:
        per[r["profession"]] += 1
        picks[r["item_id"]] = 1
for r in R:
    if r["item_id"] in picks:
        picks.update({m["item_id"]: 1 for m in r["materials"] if m["item_id"] in price})
json.dump([[i, *price[i]] for i in picks], open(os.path.join(out, "sample-prices.json"), "w"))
print(f"{len(items)} items, {len(sources)} sources, {len(recipes)} recipes, {len(picks)} demo items;", {f: os.path.getsize(os.path.join(out, f)) // 1024 for f in ("catalog.json.gz", "icons.json.gz", "sample-prices.json")}, "KB")
print(collections.Counter(x["kind"] for x in sources), collections.Counter(x["category"] for x in items))
