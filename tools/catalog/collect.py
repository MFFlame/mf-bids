"""Collects what the item catalog is made from: recipes, item names, tooltips, icons and gear.

    python tools/catalog/collect.py                  get everything new, and one price scan for the demo prices
    python tools/catalog/collect.py Cooking Mining   the same, but reload only these professions' recipes

Afterwards, run export.py to write the catalog files. Needs a Blizzard key in data/local/blizzard-key.json.
"""
import json
import math
import os
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import base64
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(HERE, "collected.db")
RECIPES_PATH = os.path.join(HERE, "recipes.json")
SOURCES_PATH = os.path.join(HERE, "sources.json")
DROPS_PATH = os.path.join(HERE, "drops.json")
KEY_PATH = os.path.join(HERE, "..", "..", "data", "local", "blizzard-key.json")
MARKET = {"region": "eu", "namespace": "forever", "faction": "Horde", "ruleset_id": 2, "auction_house_id": 114}


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def load_config():
    if not os.path.exists(KEY_PATH):
        sys.exit("No Blizzard key found. Put client_id and client_secret in data/local/blizzard-key.json.")
    return {**MARKET, **load_json(KEY_PATH)}


def db():
    con = sqlite3.connect(DB_PATH, timeout=30)
    con.executescript("""
        CREATE TABLE IF NOT EXISTS snapshots (id INTEGER PRIMARY KEY, ts INTEGER, source TEXT);
        CREATE TABLE IF NOT EXISTS prices (
            snapshot_id INTEGER, item_id INTEGER, market INTEGER, min_buyout INTEGER, quantity INTEGER,
            PRIMARY KEY (snapshot_id, item_id));
        CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, name TEXT, purchase_price INTEGER, sell_price INTEGER);
        CREATE TABLE IF NOT EXISTS item_icons (item_id INTEGER PRIMARY KEY, file_id INTEGER, quality TEXT);
        CREATE TABLE IF NOT EXISTS icon_files (file_id INTEGER PRIMARY KEY, image BLOB);
        CREATE TABLE IF NOT EXISTS game_tooltips (item_id INTEGER PRIMARY KEY, data TEXT);
        CREATE TABLE IF NOT EXISTS item_names (item_id INTEGER PRIMARY KEY, name TEXT, quality TEXT, item_class INTEGER);
        CREATE TABLE IF NOT EXISTS recipe_items (plan_id INTEGER PRIMARY KEY, crafted_id INTEGER, data TEXT);
        CREATE TABLE IF NOT EXISTS item_drops (item_id INTEGER PRIMARY KEY, dropped_by TEXT, chance TEXT);
        CREATE TABLE IF NOT EXISTS gear (item_id INTEGER PRIMARY KEY, slot TEXT, class INTEGER, sub INTEGER, need INTEGER, level INTEGER);
    """)
    return con


class Blizzard:
    def __init__(self, cfg):
        self.cfg = cfg
        self.region = cfg["region"].lower()
        self.token = None
        self.token_expires = 0

    def _token(self):
        if self.token and time.time() < self.token_expires - 60:
            return self.token
        creds = base64.b64encode(f"{self.cfg['client_id']}:{self.cfg['client_secret']}".encode()).decode()
        req = urllib.request.Request(
            "https://oauth.battle.net/token",
            data=b"grant_type=client_credentials",
            headers={"Authorization": f"Basic {creds}",
                     "Content-Type": "application/x-www-form-urlencoded"})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.load(r)
        self.token = data["access_token"]
        self.token_expires = time.time() + data.get("expires_in", 3600)
        return self.token

    def get(self, path, namespace_kind, namespace=None, **params):
        ns = f"{namespace_kind}-{namespace or self.cfg['namespace']}-{self.region}"
        url = f"https://{self.region}.api.blizzard.com{path}?" + urllib.parse.urlencode(
            {"namespace": ns, "locale": "en_US", **params})
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {self._token()}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r)


def market_value(listings):
    """listings: list of (unit_price, quantity). Average of the cheapest 15% of units on sale,
    ignoring listings priced more than 50% above the cheapest one (TSM-style, simplified)."""
    listings = sorted(listings)
    total = sum(q for _, q in listings)
    if total == 0:
        return None
    target = max(1, math.ceil(total * 0.15))
    cheapest = listings[0][0]
    taken = spent = 0
    for price, qty in listings:
        if price > cheapest * 1.5 and taken > 0:
            break
        use = min(qty, target - taken)
        taken += use
        spent += use * price
        if taken >= target:
            break
    return round(spent / taken)


def store_snapshot(auctions, source):
    by_item = {}
    for a in auctions:
        buyout, qty = a.get("buyout", 0), a.get("quantity", 1)
        if not buyout or not qty:
            continue  # bid-only listing
        by_item.setdefault(a["item"]["id"], []).append((buyout / qty, qty))
    con = db()
    cur = con.execute("INSERT INTO snapshots (ts, source) VALUES (?, ?)", (int(time.time()), source))
    sid = cur.lastrowid
    con.executemany(
        "INSERT INTO prices VALUES (?, ?, ?, ?, ?)",
        [(sid, item, market_value(ls), round(min(p for p, _ in ls)), sum(q for _, q in ls))
         for item, ls in by_item.items()])
    con.commit()
    con.close()
    return sid, len(by_item)


def recipe_item_ids():
    ids = set()
    for r in load_json(RECIPES_PATH):
        ids.add(r["item_id"])
        ids.update(m["item_id"] for m in r["materials"])
    return ids


def cache_item_info(api):
    con = db()
    todo = recipe_item_ids() - {row[0] for row in con.execute("SELECT id FROM items")}

    def look_up(item_id):
        try:
            info = api.get(f"/data/wow/item/{item_id}", "static")
        except urllib.error.HTTPError as e:
            # 404: Blizzard has no details for it; remember that instead of retrying hourly
            return (item_id, None, None, None) if e.code == 404 else None
        except Exception:
            return None
        # purchase_price covers purchase_quantity items (vials are sold in packs of 5).
        buy = info.get("purchase_price")
        if buy is not None:
            buy = round(buy / (info.get("purchase_quantity") or 1))
        return item_id, info.get("name"), buy, info.get("sell_price")

    if todo:
        api._token()
        with ThreadPoolExecutor(8) as pool:
            con.executemany("INSERT OR REPLACE INTO items VALUES (?, ?, ?, ?)", [x for x in pool.map(look_up, todo) if x])
        con.commit()
    con.close()


def cache_icons(api, ids=None):
    """Download each item's icon and quality once. Items sharing a picture share one file."""
    con = db()
    todo = (ids or recipe_item_ids()) - {r[0] for r in con.execute("SELECT item_id FROM item_icons")}
    if not todo:
        con.close()
        return
    api._token()  # get the token once, before the worker threads need it

    def look_up(item_id):
        try:
            assets = api.get(f"/data/wow/media/item/{item_id}", "static").get("assets", [])
            icon = next(a for a in assets if a["key"] == "icon")
        except Exception:
            return None
        try:
            quality = api.get(f"/data/wow/item/{item_id}", "static")["quality"]["type"]
        except Exception:
            quality = None
        return item_id, icon["file_data_id"], icon["value"], quality

    def download(entry):
        file_id, url = entry
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return file_id, r.read()
        except Exception:
            return None

    with ThreadPoolExecutor(8) as pool:
        found = [x for x in pool.map(look_up, todo) if x]
        have = {r[0] for r in con.execute("SELECT file_id FROM icon_files")}
        files = [x for x in pool.map(download, {f: u for _, f, u, _ in found if f not in have}.items()) if x]
    have |= {f for f, _ in files}
    con.executemany("INSERT OR REPLACE INTO icon_files VALUES (?, ?)", files)
    con.executemany("INSERT OR REPLACE INTO item_icons VALUES (?, ?, ?)",
                    [(i, f, q) for i, f, _, q in found if f in have])
    con.commit()
    con.close()
    if ids is None:
        print(f"Icons: {len(found)} of {len(todo)} items, {len(files)} new pictures saved.")


class TooltipParser(HTMLParser):
    """Turn Wowhead's tooltip HTML into plain lines: {"l": [[text, style], ...], "r": [...]}.
    Styles: q0-q8 = item quality colours, q = yellow, g/s/c = coins."""
    BREAKS = {"br", "table", "tr", "div", "p"}

    def __init__(self):
        super().__init__()
        self.lines, self.stack = [], []
        self.new_line()

    def new_line(self):
        self.line = {"l": [], "r": []}

    def flush(self):
        for side in self.line.values():
            if side:
                side[0][0] = side[0][0].lstrip()
                side[-1][0] = side[-1][0].rstrip()
        if any(t for side in self.line.values() for t, _ in side):
            self.lines.append(self.line)
        self.new_line()

    def handle_starttag(self, tag, attrs):
        if tag in self.BREAKS:
            self.flush()
        if tag in ("br", "img", "input"):
            return
        cls = (dict(attrs).get("class") or "").split()
        style = next(({"moneygold": "g", "moneysilver": "s", "moneycopper": "c"}.get(c, c) for c in cls
                      if re.fullmatch(r"q\d?|money(gold|silver|copper)", c)), None)
        # Wowhead adds its own notes (drop source etc.); only the sell price is part of the game's tooltip.
        extra = any(c.startswith("whtt-") and c != "whtt-sellprice" for c in cls)
        self.stack.append((tag, style, extra))

    def handle_endtag(self, tag):
        if tag in self.BREAKS and tag != "br":
            self.flush()
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break

    def handle_data(self, text):
        text = re.sub(r"\s+", " ", text)
        if any(extra for _, _, extra in self.stack) or not text:
            return
        side = self.line["r" if any(t == "th" for t, _, _ in self.stack) else "l"]
        if text == " " and not side:
            return
        style = next((s for _, s, _ in reversed(self.stack) if s), "")
        if side and side[-1][1] == style and style not in ("g", "s", "c"):
            side[-1][0] += text
        else:
            side.append([text, style])


def solve_formula(text):
    """A few effects contain a level formula such as "[(60 < 24 ? 6 : 34)]": show its result."""
    step = re.compile(r"\((\d+) < (\d+) \? (\d+) : (\d+)\)")
    while step.search(text):
        text = step.sub(lambda m: m[3] if int(m[1]) < int(m[2]) else m[4], text)
    return re.sub(r"\[(\d+)\]", r"\1", text)


def tooltip_lines(html):
    p = TooltipParser()
    p.feed(html)
    p.close()
    p.flush()
    out = []
    for line in p.lines:
        plain = "".join(t for t, _ in line["l"])
        if re.match(r"Item Level \d+$", plain):
            continue  # not shown in the game's own tooltip
        if "damage per second" in plain:
            line["l"] = [[re.sub(r"\d+\.\d+", lambda m: f"{float(m[0]):.1f}", t), s] for t, s in line["l"]]
        for seg in line["l"]:
            seg[0] = solve_formula(seg[0]).replace(") Set : ", ") Set: ")
        out.append(line)
    return out


QUALITIES = ["POOR", "COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY"]


def wowhead_tooltip(item_id):
    """Wowhead's Forever tooltip as a dict; {} when it has no such item; None when the request failed."""
    req = urllib.request.Request(f"https://nether.wowhead.com/forever/tooltip/item/{item_id}",
                                 headers={"User-Agent": "Mozilla/5.0 (crafting price dashboard)"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        return {} if e.code == 404 else None
    except Exception:
        return None


def cache_tooltips():
    """Save each item's tooltip once. They come from Wowhead's Forever data because Blizzard's API
    gives raw ratings ("+10 Hit") and leaves out effects such as spell damage."""
    con = db()
    con.execute("DROP TABLE IF EXISTS tooltips")  # the old Blizzard version
    todo = sorted(recipe_item_ids() - {r[0] for r in con.execute("SELECT item_id FROM game_tooltips")})

    def look_up(item_id):
        tip = wowhead_tooltip(item_id)
        if tip is None:
            return None  # retried next time
        return item_id, json.dumps(tooltip_lines(tip["tooltip"])) if tip.get("tooltip") else None

    with ThreadPoolExecutor(6) as pool:
        found = [x for x in pool.map(look_up, todo) if x]
    con.executemany("INSERT OR REPLACE INTO game_tooltips VALUES (?, ?)", found)
    con.commit()
    con.close()
    if todo:
        print(f"Tooltips: {sum(1 for _, d in found if d)} of {len(todo)} saved.")


def fetch_forever(api):
    """WoW Forever: auctions are grouped by ruleset + auction house, not by realm.
    Stackable goods (herbs, potions...) live under /commodities with a unit_price."""
    cfg = api.cfg
    base = f"/data/wow/ruleset/{cfg['ruleset_id']}/auctions/{cfg['auction_house_id']}"
    listings = api.get(base, "dynamic").get("auctions") or []
    for c in api.get(base + "/commodities", "dynamic").get("auctions") or []:
        listings.append({"item": c["item"], "quantity": c["quantity"],
                         "buyout": c["unit_price"] * c["quantity"]})
    return listings


def cmd_fetch():
    api = Blizzard(load_config())
    print("Fetching auctions...")
    auctions = fetch_forever(api)
    sid, n = store_snapshot(auctions, "blizzard")
    con = db()  # only the newest scan is needed here
    con.execute("DELETE FROM prices WHERE snapshot_id <> ?", (sid,))
    con.execute("DELETE FROM snapshots WHERE id <> ?", (sid,))
    con.commit()
    con.close()
    cache_all(api)
    print(f"{len(auctions)} listings, {n} distinct items.")


# Reagents with unlimited vendor stock: priced at the vendor's price, not the AH.
VENDOR_REAGENTS = {
    "Weak Flux", "Strong Flux", "Elemental Flux", "Coal", "Empty Vial", "Leaded Vial", "Crystal Vial", "Imbued Vial",
    "Coarse Thread", "Fine Thread", "Silken Thread", "Heavy Silken Thread", "Rune Thread", "Bleach", "Salt",
    "Gray Dye", "Red Dye", "Blue Dye", "Green Dye", "Yellow Dye", "Purple Dye", "Black Dye", "Orange Dye", "Pink Dye",
    "Mild Spices", "Hot Spices", "Soothing Spices", "Refreshing Spring Water", "Ice Cold Milk",
    "Wooden Stock", "Heavy Stock", "Simple Wood", "Star Wood"}
PROFESSIONS = ["Alchemy", "Blacksmithing", "Cooking", "Enchanting", "Engineering", "First Aid", "Leatherworking",
               "Mining", "Tailoring"]


def cmd_import(*wanted):
    """Download every recipe of the given professions from Blizzard into recipes.json."""
    api = Blizzard(load_config())
    profs = {p["name"].lower(): p for p in api.get("/data/wow/profession/index", "static")["professions"]}
    recipes = load_json(RECIPES_PATH)
    for name in wanted:
        prof = profs.get(name.lower())
        if not prof:
            sys.exit(f"Unknown profession. Choose from: {', '.join(p['name'] for p in profs.values())}")
        todo = []
        for tier in api.get(f"/data/wow/profession/{prof['id']}", "static").get("skill_tiers", []):
            t = api.get(f"/data/wow/profession/{prof['id']}/skill-tier/{tier['id']}", "static")
            todo += [(cat["name"], rec["id"]) for cat in t.get("categories", []) for rec in cat.get("recipes", [])]

        def look_up(entry):
            for attempt in range(3):
                try:
                    return entry[0], api.get(f"/data/wow/recipe/{entry[1]}", "static")
                except urllib.error.HTTPError as e:
                    if e.code == 404:
                        return None
                except Exception:
                    pass
                time.sleep(1 + attempt)
            sys.exit(f"Could not download {prof['name']} recipe {entry[1]}. Nothing was changed; try again.")

        new = []
        with ThreadPoolExecutor(8) as pool:
            for found in pool.map(look_up, todo):
                if not found:
                    continue
                category, r = found
                side = "horde_crafted_item" if api.cfg["faction"].lower() == "horde" else "alliance_crafted_item"
                made = r.get("crafted_item") or r.get(side)
                if not made or not r.get("reagents"):
                    continue  # e.g. enchants cast straight onto gear: there is no item to sell
                q = r.get("crafted_quantity", {})
                makes = q.get("value") or ((q.get("minimum", 1) + q.get("maximum", 1)) / 2)
                new.append({
                    "name": r["name"], "item_id": made["id"], "item_name": made.get("name") or r["name"],
                    "profession": prof["name"], "category": category, "makes": makes,
                    "materials": [{"name": g["reagent"]["name"], "item_id": g["reagent"]["id"], "count": g["quantity"]}
                                  for g in r["reagents"]]})
        recipes = [r for r in recipes if r.get("profession") != prof["name"]] + new
        print(f"{prof['name']}: {len(new)} recipes ({len(todo) - len(new)} without a sellable item skipped).")
    with open(RECIPES_PATH, "w", encoding="utf-8") as f:
        json.dump(recipes, f, indent=1)
    cache_all(api)


def cache_item_names(api):
    """Names and quality for everything in the game, in bulk, so any auction can be searched by name."""
    con = db()
    if con.execute("SELECT count(*) FROM item_names").fetchone()[0] == 0:
        last = 0
        while True:
            res = api.get("/data/wow/search/item", "static", orderby="id", _pageSize=1000, id=f"[{last + 1},]").get("results", [])
            rows = [(d["id"], d["name"].get("en_US") or d["name"].get("en_GB"), d.get("quality", {}).get("type"),
                     d.get("item_class", {}).get("id")) for d in (x["data"] for x in res)]
            con.executemany("INSERT OR REPLACE INTO item_names VALUES (?, ?, ?, ?)", rows)
            if len(res) < 1000:
                break
            last = max(r[0] for r in rows)
        con.commit()
    # Quest rewards that Blizzard leaves out of its bulk list.
    con.executemany("INSERT OR IGNORE INTO item_names VALUES (?, ?, NULL, NULL)",
                    [(int(i), x["name"]) for i, x in load_json(SOURCES_PATH).get("_quests", {}).items() if x["name"]])
    con.commit()
    # Anything on the auction house that the bulk list lacks: ask Wowhead for just those, once.
    snap, prices = latest_prices(con)
    todo = sorted(set(prices) - {r[0] for r in con.execute("SELECT item_id FROM item_names")})
    with ThreadPoolExecutor(6) as pool:
        for item_id, tip in zip(todo, pool.map(wowhead_tooltip, todo)):
            if tip is not None:
                quality = QUALITIES[tip["quality"]] if tip.get("quality") in range(len(QUALITIES)) else None
                con.execute("INSERT OR REPLACE INTO item_names VALUES (?, ?, ?, NULL)", (item_id, tip.get("name"), quality))
    con.commit()
    if todo:
        print(f"Names: looked up {len(todo)} extra items.")
    con.close()


def cache_gear(api):
    """Slot, type and level of every weapon and armor piece, once, for the upgrade finder."""
    con = db()
    if con.execute("SELECT count(*) FROM gear").fetchone()[0] == 0:
        last, rows = 0, []
        while True:
            res = [x["data"] for x in api.get("/data/wow/search/item", "static", orderby="id", _pageSize=1000, id=f"[{last + 1},]").get("results", [])]
            rows += [(d["id"], d["inventory_type"]["type"], d["item_class"]["id"], d["item_subclass"]["id"], d.get("required_level") or 0, d.get("level") or 0)
                     for d in res if d.get("item_class", {}).get("id") in (2, 4) and d.get("inventory_type") and d.get("item_subclass")]
            if len(res) < 1000:
                break
            last = max(d["id"] for d in res)
        con.executemany("INSERT OR REPLACE INTO gear VALUES (?, ?, ?, ?, ?, ?)", rows)
        con.commit()
        print(f"Gear: {len(rows)} pieces saved for the upgrade finder.")
    add_raid_loot(con)
    con.close()


def add_raid_loot(con):
    """Forever's raid drops: Blizzard's service leaves them out, so they come with the app (sources.json)."""
    loot = {int(i): x for i, x in load_json(SOURCES_PATH).get("_loot", {}).items()}
    con.executemany("INSERT INTO item_names VALUES (?, ?, ?, ?) ON CONFLICT(item_id) DO UPDATE SET quality=excluded.quality, item_class=coalesce(item_class, excluded.item_class)",
                    [(i, x["name"], x["quality"], x["gear"][1] if "gear" in x else None) for i, x in loot.items()])
    con.executemany("INSERT OR REPLACE INTO gear VALUES (?, ?, ?, ?, ?, ?)", [(i, *x["gear"]) for i, x in loot.items() if "gear" in x])
    con.commit()


def real_quests(sources, item_id):
    """The quests that give an item, without those from raids Forever doesn't have."""
    gone = sources.get("_gone", {})
    old, ids = gone.get("areas", []), gone.get("quests", [])
    return [q for q in sources.get("_quests", {}).get(str(item_id), {}).get("quests", []) if q.get("area") not in old and q["id"] not in ids]


def gone_items(con, sources):
    """Leftovers in the item database from raids that aren't in Forever. Anything up for sale is never one."""
    gone, loot = sources.get("_gone", {}), sources.get("_loot", {})
    ids = set(gone.get("items", [])) | {int(i) for i in sources.get("_quests", {}) if not real_quests(sources, i)}
    bosses = gone.get("bosses", [])
    ids |= {r[0] for r in con.execute(f"SELECT item_id FROM item_drops WHERE dropped_by IN ({','.join('?' * len(bosses))})", bosses) if not real_quests(sources, r[0])}
    ids |= {r[0] for r in con.execute("SELECT item_id FROM item_drops WHERE dropped_by='Onyxia'")}  # her loot is new: only the list counts
    made = {r["item_id"] for r in load_json(RECIPES_PATH)} - {int(i) for i in gone.get("recipes", {})}
    return ids - {int(i) for i in loot} - made - latest_prices(con)[1].keys()


def cache_recipe_items(api):
    """Which plan/pattern/schematic teaches each recipe, what it requires and who drops it."""
    con = db()
    crafted = {r["item_id"] for r in load_json(RECIPES_PATH)}
    todo = [r[0] for r in con.execute("SELECT item_id FROM item_names WHERE item_class=9 AND item_id NOT IN (SELECT plan_id FROM recipe_items)")]

    def look_up(plan_id):
        try:
            tip = api.get(f"/data/wow/item/{plan_id}", "static").get("preview_item", {})
        except urllib.error.HTTPError as e:
            return (plan_id, None, None) if e.code == 404 else None
        except Exception:
            return None
        made = tip.get("recipe", {}).get("item", {}).get("item", {}).get("id")
        if made not in crafted:
            return plan_id, made, None
        notes = (wowhead_tooltip(plan_id) or {}).get("tooltip", "")
        return plan_id, made, json.dumps({
            "name": tip.get("name"), "quality": tip.get("quality", {}).get("type"),
            "requires": [r["display_string"] for r in tip.get("requirements", {}).values() if r.get("display_string")],
            "bound": tip.get("binding", {}).get("type") == "ON_ACQUIRE",
            "dropped_by": wowhead_note(notes, "whtt-droppedby"), "drop_chance": wowhead_note(notes, "whtt-dropchance")})

    if todo:
        api._token()
        with ThreadPoolExecutor(8) as pool:
            con.executemany("INSERT OR REPLACE INTO recipe_items VALUES (?, ?, ?)", [x for x in pool.map(look_up, todo) if x])
        con.commit()
        print(f"Recipe items: checked {len(todo)}.")
    con.close()


def wowhead_note(tooltip, cls):
    return next((html_text(m) for m in re.findall(rf'<div class="[^"]*{cls}[^"]*">(.*?)</div>', tooltip)), None)


def html_text(s):
    return re.sub(r"<.*?>", "", s).split(": ", 1)[-1].replace("&#039;", "'").replace("&amp;", "&").strip()


def cache_all(api):
    for step in (cache_item_info, cache_icons, lambda _: cache_tooltips(), cache_item_names, cache_gear, cache_recipe_items):
        try:
            step(api)
        except Exception as e:
            print(f"  skipped a lookup, will retry next hour: {e}")


def latest_prices(con):
    row = con.execute("SELECT id, ts, source FROM snapshots ORDER BY id DESC LIMIT 1").fetchone()
    if not row:
        return None, {}
    prices = {r[0]: {"market": r[1], "min": r[2], "qty": r[3]}
              for r in con.execute("SELECT item_id, market, min_buyout, quantity FROM prices WHERE snapshot_id=?", (row[0],))}
    return {"id": row[0], "ts": row[1], "source": row[2]}, prices


JUNK_NAMES = re.compile(r"\b(qa)?test\b|deprecated|unused|\bOLD\b|\[|monster -|npc equip|\bDND\b|\bDNT\b|template|^zz", re.I)


# What each class can use. Armor: 1 cloth, 2 leather, 3 mail, 4 plate, 6 shield, 7 libram, 8 idol, 9 totem.
# Weapons: 0/1 axes, 2 bow, 3 gun, 4/5 maces, 6 polearm, 7/8 swords, 10 staff, 13 fist, 15 dagger, 16 thrown, 18 crossbow, 19 wand.
CLASS_GEAR = {
    "Warrior": ((3, 4), {6}, {0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 13, 15, 16, 18}), "Paladin": ((3, 4), {6, 7}, {0, 1, 4, 5, 6, 7, 8}),
    "Hunter": ((2, 3), set(), {0, 1, 2, 3, 6, 7, 8, 10, 13, 15, 16, 18}), "Shaman": ((2, 3), {6, 9}, {0, 1, 4, 5, 10, 13, 15}),
    "Rogue": ((2, 2), set(), {2, 3, 4, 7, 13, 15, 16, 18}), "Druid": ((2, 2), {8}, {4, 5, 10, 13, 15}),
    "Priest": ((1, 1), set(), {4, 10, 15, 19}), "Mage": ((1, 1), set(), {7, 10, 15, 19}), "Warlock": ((1, 1), set(), {7, 10, 15, 19})}
BODY_SLOTS = {"Head": ("HEAD",), "Shoulders": ("SHOULDER",), "Chest": ("CHEST", "ROBE"), "Wrists": ("WRIST",), "Hands": ("HAND",),
              "Waist": ("WAIST",), "Legs": ("LEGS",), "Feet": ("FEET",)}
OTHER_SLOTS = {"Neck": ("NECK",), "Back": ("CLOAK",), "Ring": ("FINGER",), "Trinket": ("TRINKET",),
               "Weapon": ("WEAPON", "TWOHWEAPON", "WEAPONMAINHAND"), "Off hand": ("WEAPONOFFHAND", "SHIELD", "HOLDABLE"),
               "Ranged": ("RANGED", "RANGEDRIGHT", "THROWN", "RELIC")}
SLOT_NAMES = {code: name for name, codes in (*BODY_SLOTS.items(), *OTHER_SLOTS.items()) for code in codes}
ARMOR_TYPES = {1: "Cloth", 2: "Leather", 3: "Mail", 4: "Plate", 6: "Shield", 7: "Relic", 8: "Relic", 9: "Relic"}
WEAPON_TYPES = {0: "Axe", 1: "Axe", 2: "Bow", 3: "Gun", 4: "Mace", 5: "Mace", 6: "Polearm", 7: "Sword", 8: "Sword", 10: "Staff",
                13: "Fist Weapon", 15: "Dagger", 16: "Thrown", 18: "Crossbow", 19: "Wand"}
# The same in a tooltip's words, for the few pieces Blizzard's list lacks.
TIP_SLOTS = {"Head": "HEAD", "Neck": "NECK", "Shoulder": "SHOULDER", "Back": "CLOAK", "Chest": "CHEST", "Wrist": "WRIST", "Hands": "HAND",
             "Waist": "WAIST", "Legs": "LEGS", "Feet": "FEET", "Finger": "FINGER", "Trinket": "TRINKET", "One-Hand": "WEAPON",
             "Two-Hand": "TWOHWEAPON", "Main Hand": "WEAPONMAINHAND", "Off Hand": "WEAPONOFFHAND", "Held In Off-hand": "HOLDABLE",
             "Ranged": "RANGED", "Thrown": "THROWN", "Relic": "RELIC"}
TIP_TYPES = {"Idol": (4, 8), "Libram": (4, 7), "Totem": (4, 9), **{t: (2, i) for i, t in WEAPON_TYPES.items()},
             **{t: (4, i) for i, t in ARMOR_TYPES.items() if i < 7}}


def can_use(cls, slot, kind, sub):
    armor, special, weapons = CLASS_GEAR[cls]
    if kind == 2:
        return sub in weapons or sub not in WEAPON_TYPES
    return slot == "CLOAK" or sub not in ARMOR_TYPES or (sub <= armor[1] if sub <= 4 else sub in special)


def class_types():
    """The armor and weapon types each class can use, for the filter list."""
    return {c: [t for t in dict.fromkeys(ARMOR_TYPES[i] for i in ARMOR_TYPES if can_use(c, "", 4, i))] +
               [t for t in dict.fromkeys(WEAPON_TYPES[i] for i in WEAPON_TYPES if can_use(c, "", 2, i))] for c in CLASS_GEAR}


def gear_facts(con, only=()):
    """item id -> slot, type, level needed and the classes that can use it, for everything that can be worn."""
    rows = {r[0]: r[1:] for r in con.execute("SELECT item_id, slot, class, sub, need FROM gear")}
    only = {int(i): names for i, names in dict(only).items()}  # items made for certain classes; tooltips say so too
    for i, data in con.execute("SELECT item_id, data FROM game_tooltips WHERE data IS NOT NULL AND (data LIKE '%Classes: %' OR item_id NOT IN (SELECT item_id FROM gear))"):
        lines = [["".join(t for t, _ in line[side]) for side in "lr"] for line in json.loads(data)]
        only.update({i: left[9:].split(", ") for left, _ in lines if left.startswith("Classes: ")})
        worn = next(((left, right) for left, right in lines[:8] if left in TIP_SLOTS), None)
        if worn and i not in rows:
            need = next((int(left[15:]) for left, _ in lines if re.fullmatch(r"Requires Level \d+", left)), 0)
            kind, sub = TIP_TYPES.get(worn[1], (4, 0))
            if kind == 2 and worn[0] != "Two-Hand" and sub in (1, 5, 8):
                sub -= 1  # the one-handed kind of axe, mace or sword
            rows[i] = ("SHIELD" if worn[1] == "Shield" else TIP_SLOTS[worn[0]], kind, sub, need)
    return {i: {"slot": SLOT_NAMES[slot], "type": "" if slot == "CLOAK" else (WEAPON_TYPES if kind == 2 else ARMOR_TYPES).get(sub, ""),
                "need": need, "classes": [c for c in CLASS_GEAR if can_use(c, slot, kind, sub) and c in only.get(i, CLASS_GEAR)]}
            for i, (slot, kind, sub, need) in rows.items() if slot in SLOT_NAMES}


def gear_fits(fact, cls, slot, kind):
    return bool(fact) and (not cls or cls in fact["classes"]) and (not slot or fact["slot"] == slot) and (not kind or fact["type"] == kind)


if __name__ == "__main__":
    cmd_import(*(sys.argv[1:] or PROFESSIONS))
    cmd_fetch()
