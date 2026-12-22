"""Works out the skill level each recipe needs and whether a trainer teaches it. Writes skills.json, which export.py puts in the catalog.

    python tools/catalog/skills.py 1.60.1.71619 1.15.9.71313       the Forever and the Classic build to compare (see wago.tools)

A recipe item says its own skill level. For the rest, LibCrafts knows the level in Classic. Forever moved many recipes:
the game's tables hold the level where a recipe turns yellow, and the difference between both games is how far it moved.
Checked against 605 recipe items, that gives the exact level for 94% of them. New recipes only have the yellow level ("about").
"""
import csv
import gzip
import io
import json
import os
import re
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LINES = {"Alchemy": 171, "Blacksmithing": 164, "Cooking": 185, "Enchanting": 333, "Engineering": 202, "First Aid": 129, "Leatherworking": 165, "Mining": 186, "Tailoring": 197}
MAX = 300
# Trainers teach these only to one specialization, so they are never added on their own.
SPECIAL = {"The Shatterer", "Phantom Blade", "Truesilver Champion", "Truesilver Gauntlets", "Truesilver Breastplate", "Blight", "Inlaid Mithril Cylinder Plans", "The Big One", "The Mortar: Reloaded",
           "Ultrasafe Transporter - Gadgetzan", "Dimensional Ripper - Everlook", "Feathered Breastplate", "Gauntlets of the Sea", "Wolfshead Helm", "Helm of Fire", "Dragonscale Gauntlets",
           "Green Dragonscale Gauntlets", "Dragonscale Breastplate", "Blue Dragonscale Leggings"}
is_special = lambda name: name in SPECIAL or name.startswith(("Goblin ", "Gnomish "))


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "mf-bids"}), timeout=120) as r:
        return r.read().decode("utf-8")


def yellow(build):
    """(skill line, spell name) -> {spell: level where it turns yellow}"""
    rows = lambda table: csv.DictReader(io.StringIO(get(f"https://wago.tools/db2/{table}/csv?build={build}")))
    names = {r["ID"]: r["Name_lang"].lower() for r in rows("SpellName")}
    found = {}
    for r in rows("SkillLineAbility"):
        found.setdefault((int(r["SkillLine"]), names.get(r["Spell"])), {})[int(r["Spell"])] = int(r["TrivialSkillLineRankLow"])
    return found


def classic(profession):
    """name and spell number -> (skill level, taught by a trainer or known from the start)"""
    text, keep, turtle = get(f"https://raw.githubusercontent.com/refaim/LibCrafts-1.0/master/Professions/{profession.replace(' ', '')}.lua"), [], False
    for line in text.split("\n"):  # leave out what only another server has
        if line.startswith("if lib.env.is_turtle_wow"):
            turtle = True
        elif turtle and re.match(r"(end|else)\b", line):
            turtle = False
        elif not turtle:
            keep.append(line)
    out = {}
    for m in re.finditer(r'NewCraft\((\d+), "((?:[^"\\]|\\.)*)", (\d+), \{([^}]*)\}\)', "\n".join(keep)):
        out[m[2].replace("\\", "")] = out[int(m[1])] = (int(m[3]), "Trainer" in m[4] or "LearnedAutomatically" in m[4])
    return out


def main(forever_build, classic_build):
    with gzip.open(os.path.join(HERE, "..", "..", "data", "catalog.json.gz"), "rt", encoding="utf-8") as f:
        recipes = json.load(f)["recipes"]
    now, then, books = yellow(forever_build), yellow(classic_build), {p: classic(p) for p in LINES}
    then_by_spell = {s: v for spells in then.values() for s, v in spells.items()}
    out, right, checked = {}, 0, 0
    for r in recipes:
        p, name, learn = r["profession"], r["name"], r.get("learn") or ""
        own = next((int(m[1]) for q in r["requires"] if (m := re.fullmatch(re.escape(p) + r" \((\d+)\)", q))), None)
        a, b, old = now.get((LINES[p], name.lower()), {}), then.get((LINES[p], name.lower()), {}), books[p].get(name)
        old = old or next((books[p][s] for s in sorted(a) if s in books[p]), None)  # Forever renamed some
        if old and not b:
            b = then_by_spell
        level, about = None, False
        if old:
            same = min(set(a) & set(b), default=None)
            level = min(MAX, max(1, old[0] + (a[same] - b[same] if same else 0)))
        if own:
            checked, right = checked + bool(level), right + (level == own)
            level = own
        elif not level and any(a.values()):
            level, about = min(MAX, min(v for v in a.values() if v)), True
        taught = bool(re.search(r"trainer|automatically|as soon as you learn", learn, re.I)) or (not learn and (p == "Mining" or not r.get("plan")) and bool(old and old[1]))
        out[f"{p}|{r['item']}|{name}"] = {"skill": level, "about": about, "trainer": taught and not is_special(name)}
    with open(os.path.join(HERE, "skills.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0, sort_keys=True)
    print(f"{len(out)} recipes, {sum(x['trainer'] for x in out.values())} from trainers, {sum(x['skill'] is None for x in out.values())} without a level; right for {right} of {checked} recipe items")


if __name__ == "__main__":
    main(*sys.argv[1:3])
