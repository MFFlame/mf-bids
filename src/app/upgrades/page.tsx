"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { CLASS_ICONS } from "@/components/class-icons";
import { useApp } from "@/components/shell";
import { ItemLink, Money, params, Status, useApi, useSettled } from "@/components/ui";
import { CLASS_STATS, CLASSES, RESIST, SLOTS, STATS, type ClassName } from "@/lib/gear";
import type { Upgrade } from "@/lib/upgrades";

type Want = { cls: ClassName; level: number; slot: string; type: string; stats: string[]; match: "all" | "any" };
const KEY = "mf-bids-upgrades";
const FIRST = 20;

export default function Upgrades() {
  const { house, character } = useApp();
  const [want, setWant] = useState<Want>({
    cls: character?.cls ?? "Warrior", level: character?.level ?? 60, slot: "", type: "", stats: character?.stats ?? [],
    // Few pieces have every stat on a character's list.
    match: character ? "any" : "all",
  });
  const [level, setLevel] = useState(String(want.level));
  const [ready, setReady] = useState(false);
  const [all, setAll] = useState(false);

  // The choices are remembered for next time.
  useEffect(() => {
    if (character) return setReady(true);
    try {
      const old = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Want>;
      if (old.cls && CLASSES.includes(old.cls)) {
        const lvl = Number(old.level) >= 1 && Number(old.level) <= 60 ? Math.floor(Number(old.level)) : 60;
        setWant((w) => ({ ...w, cls: old.cls!, level: lvl }));
        setLevel(String(lvl));
      }
    } catch {}
    setReady(true);
  }, [character]);
  useEffect(() => {
    if (ready && !character) localStorage.setItem(KEY, JSON.stringify({ cls: want.cls, level: want.level }));
  }, [ready, character, want.cls, want.level]);

  const change = (w: Partial<Want>) => {
    setAll(false);
    setWant((old) => ({ ...old, ...w }));
  };
  const pickClass = (cls: ClassName) => change({ cls, type: "", stats: want.stats.filter((s) => CLASS_STATS[cls].includes(s) || RESIST.includes(s)) });
  const toggle = (s: string) => change({ stats: want.stats.includes(s) ? want.stats.filter((x) => x !== s) : [...want.stats, s] });

  const settledLevel = useSettled(want.level, 350);
  const { data, error, loading } = useApi<{ items: Upgrade[]; total: number; types: string[] }>(
    ready && house ? `/api/upgrades?${params({ house: house.id, class: want.cls, level: settledLevel, slot: want.slot, type: want.type, stats: want.stats.join(","), match: want.match })}` : null,
  );
  const names = want.stats.map((s) => STATS[s][0]);
  const types = data?.types ?? [];
  const statButtons = (list: string[]) => list.map((s) => <Chip key={s} on={want.stats.includes(s)} onClick={() => toggle(s)}>{STATS[s][0]}</Chip>);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="heading text-2xl">Class Upgrades</h1>
        <p className="text-soft">{character ? `Gear ${character.name} can wear, and how to get it.` : "Click your class to see gear it can wear, and how to get it."}</p>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[21rem_minmax(0,1fr)]">
      <div className="panel space-y-4 p-4">
        {character ? (
          <p><span className="font-semibold">{character.name}</span>, level {character.level} {character.cls}. <Link className="text-gold underline" href={`/character?id=${character.id}`}>Change level or stats</Link></p>
        ) : <Group label={`Your class: ${want.cls}`}>
          {CLASSES.map((c) => (
            <button
              key={c} type="button" title={c} aria-label={c} aria-pressed={want.cls === c} onClick={() => pickClass(c)}
              className={`rounded border p-0.5 hover:border-gold ${want.cls === c ? "border-gold ring-2 ring-gold" : "border-trim opacity-60 hover:opacity-100"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={CLASS_ICONS[c]} alt="" width={48} height={48} className="block size-12 rounded-sm" />
            </button>
          ))}
        </Group>}
        <Group label="Stats you want (pick one or more)">{statButtons(CLASS_STATS[want.cls])}</Group>
        <Group label="Resistances">{RESIST.map((s) => <Chip key={s} on={want.stats.includes(s)} onClick={() => toggle(s)}>{STATS[s][0].replace(" Resistance", "")}</Chip>)}</Group>
        {want.stats.length > 1 && (
          <Group label="Show gear with">
            <Chip on={want.match === "any"} onClick={() => change({ match: "any" })}>Any of these stats</Chip>
            <Chip on={want.match === "all"} onClick={() => change({ match: "all" })}>All of them together</Chip>
          </Group>
        )}
        <Group label="Slot">
          {["", ...SLOTS].map((s) => <Chip key={s} on={want.slot === s} onClick={() => change({ slot: s, type: "" })}>{s || "Any slot"}</Chip>)}
        </Group>
        {(types.length > 1 || want.type) && (
          <Group label="Type">
            {["", ...types].map((t) => <Chip key={t} on={want.type === t} onClick={() => change({ type: t })}>{t || "Any type"}</Chip>)}
          </Group>
        )}
        {!character && <label className="block w-fit font-semibold">
          Your level
          <input
            type="number" min={1} max={60} value={level} className="field mt-1.5 block w-24 font-normal"
            onChange={(e) => {
              setLevel(e.target.value);
              const n = Math.floor(Number(e.target.value));
              if (n >= 1 && n <= 60) change({ level: n });
            }}
            onBlur={() => setLevel(String(want.level))}
          />
        </label>}
      </div>
      <section className="panel">
        <div className="px-4 pt-4 pb-2">
          <h2 className="heading text-lg">{[names.join(want.match === "any" ? " or " : " + "), want.type, want.slot].filter(Boolean).join(", ") || "Upgrades"} for a level {want.level} {want.cls}</h2>
          <p className="text-xs text-soft">
            {names.length > 1 ? (want.match === "any" ? "Gear with at least one of the stats you picked. Pieces that have more of them come first." : "Only gear that has all the stats you picked, most first.") : names.length ? `Most ${names[0]} first.` : "Strongest item level first. Pick a stat to see only gear that has it."}
          </p>
        </div>
        <div className="px-4"><Status error={error} loading={!data && loading} empty={!data?.items.length}>{names.length > 1 && want.match === "all" ? "Nothing has all of that together. Try \"Any of these stats\", or any slot." : "Nothing found. Try another stat, slot or type."}</Status></div>
        {!!data?.items.length && !error && (
          <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
            <table className="list">
              <thead><tr><th>Item</th><th>How to get it</th><th className="num">Cheapest</th><th className="num">For sale</th></tr></thead>
              <tbody>
                {data.items.slice(0, all ? undefined : FIRST).map((x) => (
                  <tr key={x.id}>
                    <td><ItemLink item={x} size={36}><StatLine stats={x.stats} picked={want.stats} /></ItemLink></td>
                    <td>
                      {x.how}
                      <span className="block text-xs text-soft">{[x.slot, x.type !== x.slot && x.type, (x.requiredLevel ?? 0) > 1 && `level ${x.requiredLevel}`].filter(Boolean).join(", ")}</span>
                    </td>
                    {x.price ? <><td className="num"><Money value={x.price.minBuyout} /></td><td className="num">{x.price.quantity.toLocaleString("en-US")}</td></> : <td colSpan={2} className="text-right text-xs text-soft">not on the auction house</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && !error && !all && data.items.length > FIRST && <div className="p-3"><button type="button" className="btn" onClick={() => setAll(true)}>Show {data.items.length - FIRST} more</button></div>}
      </section>
      </div>
    </div>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 font-semibold">{label}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="btn min-h-8 px-2.5 py-1 text-[13px]" aria-pressed={on} onClick={onClick}>{children}</button>;
}

/** The stats that were asked for first and in green, then the rest. */
function StatLine({ stats, picked }: { stats: Record<string, number>; picked: string[] }) {
  // Most healing gear lists the same number twice, as healing and as spell power.
  const has = Object.keys(STATS).filter((k) => k in stats && !(k === "heal" && stats.heal === stats.sp && !picked.includes("heal")));
  return [...has.filter((k) => picked.includes(k)), ...has.filter((k) => !picked.includes(k))].map((k, n) => (
    <span key={k}>
      {n > 0 && ", "}
      <span className={picked.includes(k) ? "text-good" : ""}>+{stats[k]}{STATS[k][1]} {STATS[k][0]}</span>
    </span>
  ));
}
