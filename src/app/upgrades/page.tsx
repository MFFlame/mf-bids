"use client";
import { useEffect, useState, type ReactNode } from "react";
import { CLASS_ICONS } from "@/components/class-icons";
import { ClassButtons } from "@/components/filters";
import { useApp } from "@/components/shell";
import { Check, ItemLink, Money, params, Select, Status, useApi, useSettled } from "@/components/ui";
import { CLASS_STATS, CLASSES, RESIST, SLOTS, STATS, type ClassName } from "@/lib/gear";
import type { Worn } from "@/lib/characters";
import type { Upgrade } from "@/lib/upgrades";

type Want = { cls: ClassName; level: number; slot: string; type: string; stats: string[]; match: "all" | "any" };
type Found = { items: Upgrade[]; total: number; types: string[]; best?: Record<string, Upgrade> };
const KEY = "mf-bids-upgrades";
const FIRST = 10;
/** Where the slots are in the game's character window. */
const LEFT = ["Head", "Neck", "Shoulders", "Back", "Chest", "Wrists"];
const RIGHT = ["Hands", "Waist", "Legs", "Feet", "Ring", "Trinket"];
const LOW = ["Weapon", "Off hand", "Ranged"];

export default function Upgrades() {
  const { house, character } = useApp();
  const [want, setWant] = useState<Want>({
    cls: character?.cls ?? "Warrior", level: character?.level ?? 60, slot: "Chest", type: "", stats: character?.stats ?? [],
    // Few pieces have every stat on a character's list.
    match: character ? "any" : "all",
  });
  const [level, setLevel] = useState(String(want.level));
  const [ready, setReady] = useState(false);
  const [resist, setResist] = useState(want.stats.some((s) => RESIST.includes(s)));

  // The choices are remembered for next time. A character has its own class and level.
  useEffect(() => {
    try {
      const old = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Want>;
      if (typeof old.slot === "string" && (!old.slot || (SLOTS as readonly string[]).includes(old.slot))) setWant((w) => ({ ...w, slot: old.slot! }));
      if (!character && old.cls && CLASSES.includes(old.cls)) {
        const lvl = Number(old.level) >= 1 && Number(old.level) <= 60 ? Math.floor(Number(old.level)) : 60;
        setWant((w) => ({ ...w, cls: old.cls!, level: lvl }));
        setLevel(String(lvl));
      }
    } catch {}
    setReady(true);
  }, [character]);
  useEffect(() => {
    if (!ready) return;
    const old = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as object; } catch { return {}; } })();
    localStorage.setItem(KEY, JSON.stringify({ ...old, slot: want.slot, ...(!character && { cls: want.cls, level: want.level }) }));
  }, [ready, character, want.cls, want.level, want.slot]);

  // Worn gear only says something about the character's own class.
  const gear = character?.armory && character.cls === want.cls ? character.armory.gear : null;
  const [better, setBetter] = useState(true);
  const compare: Compare | null = gear && { worn: (s) => weakest(gear.filter((g) => g.slot === s), want.stats), picked: want.stats, only: better && want.stats.length > 0 };

  const change = (w: Partial<Want>) => setWant((old) => ({ ...old, ...w }));
  const pickClass = (cls: ClassName | "") => cls && change({ cls, type: "", stats: want.stats.filter((s) => CLASS_STATS[cls].includes(s) || RESIST.includes(s)) });
  const pickSlot = (slot: string) => change({ slot: want.slot === slot ? "" : slot, type: "" });

  const settledLevel = useSettled(want.level, 350);
  const ask = (from: "ah" | "other", best: boolean) =>
    ready && house ? `/api/upgrades?${params({ house: house.id, class: want.cls, level: settledLevel, slot: want.slot, type: want.type, stats: want.stats.join(","), match: want.match, from, best, limit: 60 })}` : null;
  const buy = useApi<Found>(ask("ah", true));
  const other = useApi<Found>(ask("other", false));

  const statButtons = (list: string[]) => list.map((s) => (
    <button key={s} type="button" className="chip" aria-pressed={want.stats.includes(s)} onClick={() => change({ stats: want.stats.includes(s) ? want.stats.filter((x) => x !== s) : [...want.stats, s] })}>{STATS[s][0]}</button>
  ));
  const slot = (s: string) => <Slot key={s} name={s} best={gear ? gear.find((g) => g.slot === s) : buy.data?.best?.[s]} worn={!!gear} on={want.slot === s} onClick={() => pickSlot(s)} />;
  const types = buy.data?.types ?? [];
  const where = want.slot || "Every slot";
  const nothing = want.stats.length > 1 && want.match === "all" ? "Nothing has all of those stats. Try \"Any of these\"." : want.stats.length ? "Nothing with those stats." : "Nothing found.";
  const lists = [want.cls, want.slot, want.type, want.match, want.level, ...want.stats].join("|");
  return (
    <div className="grid items-start gap-x-9 gap-y-8 lg:grid-cols-[21.5rem_minmax(0,1fr)]">
      <h1 className="sr-only">Class Upgrades</h1>
      <div className="mx-auto grid w-full max-w-[21.5rem] grid-cols-[58px_1fr_58px] gap-x-3 gap-y-2.5 lg:border-r-2 lg:border-r-[#6b5128] lg:pr-8 lg:[border-right-style:groove]">
        <div className="grid content-start gap-2.5">{LEFT.map(slot)}</div>
        <div className="flex flex-col items-center justify-around gap-5 text-center">
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={CLASS_ICONS[want.cls]} alt="" width={118} height={118} className="mx-auto block rounded border-3 border-t-trim-hi border-r-trim border-b-trim-lo border-l-trim shadow-[0_0_0_2px_#000]" />
            <h2 className="heading mt-3 text-[21px]">{want.cls}</h2>
            <label className="mt-1 flex items-center justify-center gap-2">
              Level
              <input
                type="number" min={1} max={60} value={level} className="field min-h-9 w-[4.5rem] py-1"
                onChange={(e) => {
                  setLevel(e.target.value);
                  const n = Math.floor(Number(e.target.value));
                  if (n >= 1 && n <= 60) change({ level: n });
                }}
                onBlur={() => setLevel(String(want.level))}
              />
            </label>
          </div>
          <div role="group" aria-label="Class" className="grid grid-cols-3 gap-2"><ClassButtons value={want.cls} size={42} always onChange={pickClass} /></div>
        </div>
        <div className="grid content-start gap-2.5">{RIGHT.map(slot)}</div>
        <div className="col-span-3 mt-2 flex justify-center gap-6">{LOW.map(slot)}</div>
        <p className="col-span-3 mt-2 text-center text-[13px] text-soft">{gear ? "This is what you wear." : "Each picture is the best piece for sale."} Click a slot to see the rest, and again to see every slot.</p>
      </div>

      <div className="min-w-0 space-y-7">
        <section aria-label="Stats">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="heading text-[21px]">Stats you want</h2>
            {want.stats.length > 1 && (
              <div role="group" aria-label="Show gear with" className="flex gap-2">
                <button type="button" className="chip" aria-pressed={want.match === "any"} onClick={() => change({ match: "any" })}>Any of these</button>
                <button type="button" className="chip" aria-pressed={want.match === "all"} onClick={() => change({ match: "all" })}>All of these</button>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {statButtons(CLASS_STATS[want.cls])}
            {resist && statButtons(RESIST)}
            <button type="button" className="link px-2" aria-expanded={resist} onClick={() => { setResist(!resist); if (resist) change({ stats: want.stats.filter((s) => !RESIST.includes(s)) }); }}>{resist ? "Hide resistances" : "Resistances"}</button>
          </div>
          {gear && (want.stats.length > 0
            ? <div className="mt-3"><Check label="Only show gear with more of these stats than mine" checked={better} onChange={setBetter} /></div>
            : <p className="mt-3 text-soft">Pick the stats you want to see only gear that beats yours.</p>)}
        </section>
        {gear && want.slot && (
        <section aria-label={`Your ${want.slot}`}>
          <h2 className="heading mb-3 text-[19px]">{want.slot}: what you wear</h2>
          {gear.some((g) => g.slot === want.slot) ? (
            <div className="flex flex-wrap gap-x-10 gap-y-4">
              {gear.filter((g) => g.slot === want.slot).map((g, n) => <ItemLink key={n} item={g} size={42}><StatLine stats={g.stats} picked={want.stats} /></ItemLink>)}
            </div>
          ) : <p className="text-soft">Nothing.</p>}
          {["Weapon", "Off hand", "Ranged"].includes(want.slot) && <p className="mt-2 text-[13px] text-soft">Only stats are compared here, not weapon damage.</p>}
        </section>
        )}
        <Gear key={`ah|${lists}`} title={`${where}: buy on the auction house`} found={buy} picked={want.stats} empty={nothing} slots={!want.slot} compare={compare} forSale
          right={(types.length > 1 || want.type) && <Select label="Type" value={want.type} onChange={(type) => change({ type })} options={types} any="Any" />} />
        <Gear key={`other|${lists}`} title={`${where}: bosses, quests and crafting`} found={other} picked={want.stats} empty={nothing} slots={!want.slot} compare={compare} />
      </div>
    </div>
  );
}

type Compare = { worn: (slot: string) => Worn | undefined; picked: string[]; only: boolean };
/** Stats as one number. A percent counts for as much as the 14 points of critical strike it is made of. */
const worth = (stats: Record<string, number>, picked: string[]) => picked.reduce((n, s) => n + (stats[s] ?? 0) * (STATS[s][1] ? 14 : 1), 0);
/** With two rings or trinkets, the one to replace. */
const weakest = (worn: Worn[], picked: string[]) => [...worn].sort((a, b) => worth(a.stats, picked) - worth(b.stats, picked))[0] as Worn | undefined;

function Slot({ name, best, worn, on, onClick }: { name: string; best?: Upgrade | Worn; worn: boolean; on: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`slot ${best ? `q-${best.quality}` : ""}`} aria-pressed={on} aria-label={best ? `${name}. ${worn ? "You wear" : "Best for sale"}: ${best.name}` : name} data-tip={best?.id} onClick={onClick}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <span className="pic">{best && <img key={best.iconId} src={`/api/icons/${best.iconId}`} alt="" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />}</span>
      <span className="name">{name}</span>
    </button>
  );
}

function Gear({ title, found, picked, empty, slots, compare, forSale, right }: { compare: Compare | null; title: string; found: { data?: Found; error?: string; loading: boolean }; picked: string[]; empty: string; slots: boolean; forSale?: boolean; right?: ReactNode }) {
  const [all, setAll] = useState(false);
  const { data, error, loading } = found;
  const items = (data?.items ?? []).filter((x) => !compare?.only || worth(x.stats, compare.picked) > worth(compare.worn(x.slot)?.stats ?? {}, compare.picked));
  return (
    <section aria-label={title}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><h2 className="heading text-[19px]">{title}</h2>{right}</div>
      <Status error={error} loading={!data && loading} empty={!items.length}>{data?.items.length ? "Nothing here beats what you wear." : empty}</Status>
      {!!items.length && !error && (
        <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
          <table className="list">
            <thead><tr><th>Item</th>{forSale ? <><th className="num">Price</th><th className="num">For sale</th></> : <th className="w-[44%]">Where to get it</th>}</tr></thead>
            <tbody>
              {items.slice(0, all ? undefined : FIRST).map((x) => (
                <tr key={x.id}>
                  <td className="min-w-52"><ItemLink item={x} size={42}>
                    <StatLine stats={x.stats} picked={picked} />
                    {compare && <Change to={x.stats} from={compare.worn(x.slot)?.stats ?? {}} />}
                    <span className="block">{[slots && x.slot, x.type !== x.slot && x.type, (x.requiredLevel ?? 0) > 1 && `level ${x.requiredLevel}`].filter(Boolean).join(", ")}</span>
                  </ItemLink></td>
                  {forSale ? <><td className="num"><Money value={x.price?.minBuyout} /></td><td className="num">{x.price?.quantity.toLocaleString("en-US")}</td></> : <td>{x.how}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!data && !error && !all && items.length > FIRST && <button type="button" className="btn mx-auto mt-5 block" onClick={() => setAll(true)}>Show {items.length - FIRST} more</button>}
    </section>
  );
}

/** What changes against the piece being worn: gains in green, losses in red. */
function Change({ to, from }: { to: Record<string, number>; from: Record<string, number> }) {
  const diff = Object.keys(STATS).flatMap((k) => {
    const n = Math.round(((to[k] ?? 0) - (from[k] ?? 0)) * 10) / 10;
    // Healing usually moves together with spell power.
    return n && !(k === "heal" && n === Math.round(((to.sp ?? 0) - (from.sp ?? 0)) * 10) / 10) ? [[k, n] as const] : [];
  });
  return (
    <span className="block text-[13px] text-soft">
      Against yours: {diff.length ? diff.map(([k, n], i) => <span key={k}>{i > 0 && ", "}<span className={n > 0 ? "text-good" : "text-bad"}>{n > 0 ? "+" : "\u2212"}{Math.abs(n)}{STATS[k][1]} {STATS[k][0]}</span></span>) : "the same stats"}
    </span>
  );
}

/** The stats that were asked for first and bold, then the rest. */
function StatLine({ stats, picked }: { stats: Record<string, number>; picked: string[] }) {
  // Most healing gear lists the same number twice, as healing and as spell power.
  const has = Object.keys(STATS).filter((k) => k in stats && !(k === "heal" && stats.heal === stats.sp && !picked.includes("heal")));
  return (
    <span className="text-good">
      {[...has.filter((k) => picked.includes(k)), ...has.filter((k) => !picked.includes(k))].map((k, n) => (
        <span key={k}>{n > 0 && ", "}<span className={picked.includes(k) ? "font-semibold" : ""}>+{stats[k]}{STATS[k][1]} {STATS[k][0]}</span></span>
      ))}
    </span>
  );
}
