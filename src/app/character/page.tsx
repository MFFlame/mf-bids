"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ClassButtons, ProfessionButtons } from "@/components/filters";
import { homeOf, useApp } from "@/components/shell";
import { ago, api, Check, Icon, Money, params, Status, useApi, useSettled } from "@/components/ui";
import type { Found } from "@/lib/armory";
import type { Character, RecipeChoice, Suggestion } from "@/lib/characters";
import { perDayText } from "@/lib/demand";
import { CLASS_STATS, MAX_SKILL, RESIST, STATS, type ClassName } from "@/lib/gear";

/** Add a character, or change the one in ?id=. */
export default function CharacterPage() {
  const id = Number(useSearchParams().get("id")) || null;
  const { characters } = useApp();
  const old = id ? characters.find((c) => c.id === id) : undefined;
  if (id && !old) return <p>That character is gone. Click the portrait at the top left to add a new one.</p>;
  return <CharacterForm key={id ?? "new"} old={old} />;
}

function CharacterForm({ old }: { old?: Character }) {
  const { filters, house, saveCharacters } = useApp();
  const router = useRouter();
  const [name, setName] = useState(old?.name ?? "");
  const [cls, setCls] = useState<ClassName | "">(old?.cls ?? "");
  const [level, setLevel] = useState(String(old?.level ?? 60));
  const [professions, setProfessions] = useState(old?.professions ?? []);
  const [skills, setSkills] = useState<Record<string, string>>(Object.fromEntries(Object.entries(old?.skills ?? {}).map(([p, n]) => [p, String(n)])));
  const [upgrades, setUpgrades] = useState(old?.upgrades ?? true);
  const [stats, setStats] = useState(old?.stats ?? []);
  const [recipes, setRecipes] = useState<ReadonlySet<string>>(new Set(old?.recipes));
  const [armory, setArmory] = useState(old?.armory ?? null);
  const [search, setSearch] = useState("");
  const [finding, setFinding] = useState(false);
  const [notFound, setNotFound] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const region = armory?.region ?? (house && !house.isSample ? house.region.toLowerCase() : "eu");
  const find = async (who: string) => {
    if (!who.trim()) return setNotFound("Type the character's name first.");
    setFinding(true);
    setNotFound(undefined);
    try {
      const f = await api<Found>("/api/armory", "POST", { region, name: who });
      const again = armory?.slug === f.armory.slug;
      if (!again) setName(f.name);
      setCls(f.cls);
      setLevel(String(f.level));
      setProfessions(f.professions);
      setSkills(Object.fromEntries(Object.entries(f.skills).map(([p, n]) => [p, String(n)])));
      setRecipes(new Set(again ? [...f.recipes, ...recipes] : f.recipes));
      if (!again || !stats.length) setStats(f.stats);
      setArmory(f.armory);
    } catch (e) {
      setNotFound((e as Error).message);
    }
    setFinding(false);
  };

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const save = () => {
    const lvl = Number(level);
    if (!name.trim()) return setError("Give the character a name.");
    if (!cls) return setError("Pick a class.");
    if (!Number.isInteger(lvl) || lvl < 1 || lvl > 60) return setError("The level must be a whole number from 1 to 60.");
    const unclear = professions.find((p) => !skillOf(skills[p]));
    if (unclear) return setError(`Fill in the ${unclear} skill level: a whole number from 1 to ${MAX_SKILL}.`);
    void run(async () => {
      const c = await api<Character>(old ? `/api/characters/${old.id}` : "/api/characters", old ? "PUT" : "POST", { name, cls, level: lvl, professions, skills: Object.fromEntries(professions.map((p) => [p, skillOf(skills[p])])), upgrades, stats, recipes: [...recipes], armory });
      await saveCharacters(c.id);
      router.push(homeOf(c));
    });
  };
  const remove = () => {
    if (!old || !confirm(`Delete ${old.name}? Your prices and watchlists stay.`)) return;
    void run(async () => {
      await api(`/api/characters/${old.id}`, "DELETE");
      await saveCharacters(null);
      router.push("/");
    });
  };
  const toggleStat = (s: string) => setStats((l) => (l.includes(s) ? l.filter((x) => x !== s) : [...l, s]));
  const statButtons = (list: string[]) => list.map((s) => (
    <button key={s} type="button" className="chip" aria-pressed={stats.includes(s)} onClick={() => toggleStat(s)}>{STATS[s][0]}</button>
  ));

  return (
    <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div>
        <h1 className="heading text-[21px]">{old ? `Change ${old.name}` : "Add a character"}</h1>
        <p className="text-soft">MF Bids then shows only what fits this character. Click the portrait at the top left to switch back to everything.</p>
      </div>

      <section className="panel space-y-3 pt-4" aria-label="Armory">
        {armory ? (
          <div className="flex flex-wrap items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {armory.portrait && <img src={armory.portrait} alt="" width={64} height={64} className="rounded border-2 border-trim" />}
            <div className="min-w-0">
              <p className="text-good">Found on the armory: {[`level ${level} ${cls}`, armory.guild].filter(Boolean).join(", ")}</p>
              <p className="text-soft">{recipes.size} {recipes.size === 1 ? "recipe" : "recipes"} and {armory.gear.length} worn items filled in. Last looked {ago(new Date(armory.checked).toISOString())}. MF Bids looks again by itself.</p>
              <a className="link" target="_blank" rel="noreferrer" href={`https://worldofwarcraft.blizzard.com/en-${armory.region === "eu" ? "gb" : "us"}/forever/${armory.region}/armory/character/${encodeURIComponent(armory.slug)}`}>Open the armory page</a>
            </div>
            <button type="button" className="btn ml-auto" disabled={finding} onClick={() => void find(armory.slug)}>{finding ? "Looking..." : "Look again"}</button>
          </div>
        ) : (
          <>
            <Heading title="Find your character">Type the full name, and MF Bids fills in the rest from Blizzard&apos;s armory. You can also fill it in yourself below.</Heading>
            <div className="flex flex-wrap gap-3">
              <input
                aria-label="First name and surname" className="field w-72 max-w-full" placeholder="First name and surname" maxLength={60} value={search} onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  void find(search);
                }}
              />
              <button type="button" className="btn" disabled={finding} onClick={() => void find(search)}>{finding ? "Looking..." : "Find my character"}</button>
            </div>
          </>
        )}
        {notFound && <p role="alert" className="text-bad">{notFound}</p>}
      </section>

      <section className="panel space-y-4 pt-4">
        <div className="flex flex-wrap gap-4">
          <label className="block font-semibold">Name<input className="field mt-1.5 block w-64 max-w-full font-normal" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="block font-semibold">Level<input type="number" min={1} max={60} className="field mt-1.5 block w-24 font-normal" value={level} onChange={(e) => setLevel(e.target.value)} /></label>
        </div>
        <Buttons label={cls ? `Class: ${cls}` : "Class"}>
          <ClassButtons
            value={cls}
            onChange={(c) => {
              setCls(c);
              if (c) setStats(stats.filter((s) => CLASS_STATS[c].includes(s) || RESIST.includes(s)));
            }}
          />
        </Buttons>
      </section>

      <section className="panel space-y-3 pt-4">
        <Heading title="Professions">Pick each one this character has. Herbalism and Skinning have no crafts, so they are not listed.</Heading>
        <ProfessionButtons value={professions} options={filters.professions} onChange={(p) => setProfessions((l) => (l.includes(p) ? l.filter((x) => x !== p) : [...l, p].sort()))} />
      </section>

      {professions.map((p) => (
        <ProfessionCard
          key={p} profession={p} exact={!!armory} skill={skills[p] ?? ""} onSkill={(v) => setSkills((l) => ({ ...l, [p]: v }))} ticked={recipes}
          onChange={(keys, on) => setRecipes((l) => {
            const next = new Set(l);
            for (const k of keys) if (on) next.add(k); else next.delete(k);
            return next;
          })}
        />
      ))}

      <section className="panel space-y-3 pt-4">
        <Heading title="Gear upgrades (optional)" />
        <Check label="Show gear upgrades for this character" checked={upgrades} onChange={setUpgrades} />
        {upgrades && (cls ? (
          <>
            <Buttons label="Stats you want">{statButtons(CLASS_STATS[cls])}</Buttons>
            <Buttons label="Resistances">{statButtons(RESIST)}</Buttons>
          </>
        ) : <p className="text-soft">Pick a class first to choose stats.</p>)}
      </section>

      {error && <p role="alert" className="text-bad">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn" disabled={busy}>{busy ? "Saving..." : old ? "Save changes" : "Save character"}</button>
        <button type="button" className="btn" onClick={() => router.back()}>Cancel</button>
        {old && <button type="button" className="btn ml-auto" disabled={busy} onClick={remove}>Delete character</button>}
      </div>
    </form>
  );
}

/** One profession: its skill level, what that brings, a few recipes worth adding, and all the others on request. */
function ProfessionCard({ profession, exact, skill, onSkill, ticked, onChange }: { profession: string; /** The recipes came from the armory, so none are added by skill. */ exact: boolean; skill: string; onSkill: (v: string) => void; ticked: ReadonlySet<string>; onChange: (keys: string[], on: boolean) => void }) {
  const { house } = useApp();
  const [all, setAll] = useState(false);
  const [text, setText] = useState("");
  const level = skillOf(skill);
  const settled = useSettled(level, 350);
  const { data, error, loading } = useApi<{ recipes: RecipeChoice[]; suggestions: Suggestion[]; watched: number }>(house && `/api/recipes?${params({ profession, house: house.id, skill: settled })}`);
  const recipes = data?.recipes ?? [];
  const [had] = useState(ticked); // a suggestion stays in place when it is ticked
  const byKey = new Map(recipes.map((r) => [r.key, r]));
  const fromTrainer = (r: RecipeChoice) => !exact && !!level && r.trainer && r.skill != null && r.skill <= level;
  const added = recipes.filter(fromTrainer).length;
  const suggested = level && level === settled ? (data?.suggestions ?? []).flatMap((s) => (byKey.has(s.key) && !(exact && had.has(s.key)) ? [{ ...s, r: byKey.get(s.key)! }] : [])) : [];
  const mine = recipes.filter((r) => ticked.has(r.key) && !fromTrainer(r)).length;
  const q = text.trim().toLowerCase();
  const shown = recipes.filter((r) => r.name.toLowerCase().includes(q));
  return (
    <section className="panel space-y-4 pt-4" aria-label={profession}>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div>
          <h2 className="heading text-xl">{profession}</h2>
          <label className="mt-1 block font-semibold">
            Skill level (1 to {MAX_SKILL})
            <input type="number" min={1} max={MAX_SKILL} className="field mt-1.5 block w-28 font-normal" value={skill} onChange={(e) => onSkill(e.target.value)} />
          </label>
        </div>
        {!error && !!data && (
          <p className="pb-2 text-soft">
            {exact ? <span className="text-good">{mine} {mine === 1 ? "recipe" : "recipes"} known.</span> : level ? <><span className="text-good">{added} trainer {added === 1 ? "recipe" : "recipes"} added for you.</span>{mine > 0 && ` Plus ${mine} you ticked.`}</> : "Fill in the skill level, and the recipes from the trainer are added for you."}
          </p>
        )}
      </div>
      <Status error={error} loading={!data && loading} />
      {!!level && !!data && !error && (
        <div className="space-y-2">
          <div>
            <h3 className="font-semibold">{exact ? "Worth getting" : "Worth adding, if you have them (optional)"}</h3>
            <p className="text-xs text-soft">{exact ? "Recipes you do not have yet, can use at this skill, and that no trainer teaches. Tick one when you learn it." : "Recipes you can use at this skill that no trainer teaches."} They earn or sell the most on your auction house right now.</p>
          </div>
          {suggested.length ? (
            <ul aria-label={`Suggested ${profession} recipes`} className={GRID}>
              {suggested.map(({ r, why, profit, sold }) => (
                <RecipeRow key={r.key} r={r} checked={ticked.has(r.key)} onChange={(on) => onChange([r.key], on)}>
                  {why === "profit" ? <><Money value={profit} sign /> profit</> : <>popular, about {perDayText(sold ?? 0)} sold a day</>}
                </RecipeRow>
              ))}
            </ul>
          ) : <p className="text-soft">{loading || level !== settled ? "Loading..." : "None stand out at this skill right now."}</p>}
        </div>
      )}
      <button type="button" className="btn" aria-expanded={all} disabled={!recipes.length} onClick={() => setAll(!all)}>{all ? "Hide the full list" : `See all ${profession} recipes in the game`}</button>
      {all && (
        <div className="space-y-3">
          <input
            type="search" aria-label={`Search ${profession} recipes`} className="field w-full sm:max-w-80" placeholder={`Search ${recipes.length} recipes`} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          />
          {shown.length ? (
            <ul aria-label={`All ${profession} recipes`} className={`${GRID} max-h-96 overflow-y-auto`}>
              {shown.map((r) => (
                <RecipeRow key={r.key} r={r} checked={ticked.has(r.key) || fromTrainer(r)} fixed={fromTrainer(r)} onChange={(on) => onChange([r.key], on)}>
                  {[r.skill && `${r.skillAbout ? "about skill" : "skill"} ${r.skill}`, fromTrainer(r) ? "added for you" : r.trainer && "from a trainer"].filter(Boolean).join(", ")}
                </RecipeRow>
              ))}
            </ul>
          ) : <p className="text-soft">No recipe has that name.</p>}
        </div>
      )}
    </section>
  );
}

const GRID = "grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3";
/** A whole number from 1 to the highest skill, or null. */
const skillOf = (v: string | undefined) => (/^\d+$/.test(v ?? "") && Number(v) >= 1 && Number(v) <= MAX_SKILL ? Number(v) : null);

function RecipeRow({ r, checked, fixed, onChange, children }: { r: RecipeChoice; checked: boolean; fixed?: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <li>
      <label className={`flex min-h-11 items-center gap-2 rounded px-2 py-1 ${fixed ? "cursor-not-allowed" : "cursor-pointer hover:bg-raised"}`} title={r.learn ?? undefined}>
        <input type="checkbox" className="size-[18px] shrink-0" checked={checked} disabled={fixed} onChange={(e) => onChange(e.target.checked)} />
        <Icon id={r.itemId} iconId={r.iconId} size={28} />
        <span className="min-w-0"><span className={`q-${r.quality} q-name`}>{r.name}</span><span className="block text-xs text-soft">{children}</span></span>
      </label>
    </li>
  );
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return <div><h2 className="heading text-xl">{title}</h2>{children && <p className="text-soft">{children}</p>}</div>;
}

function Buttons({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label}><p className="mb-1.5 font-semibold">{label}</p><div className="flex flex-wrap gap-2">{children}</div></div>;
}
