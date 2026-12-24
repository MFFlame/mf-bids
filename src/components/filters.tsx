"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { CLASSES, type ClassName } from "@/lib/gear";
import { CLASS_ICONS } from "./class-icons";
import { ALL_ICON } from "./shell";
import { Icon } from "./ui";

/** A picture from the bundled icons for each profession. */
const PROFESSION_ICONS: Record<string, number> = {
  Alchemy: 134834, Blacksmithing: 133057, Cooking: 134021, Enchanting: 135225, Engineering: 134520, "First Aid": 133682, Leatherworking: 134251, Mining: 134708, Tailoring: 132904,
};

/** Clicking the chosen one again clears it, unless one is always chosen. */
export function ClassButtons({ value, options = CLASSES, size = 48, always, onChange }: { value: ClassName | ""; options?: readonly ClassName[]; size?: number; always?: boolean; onChange: (v: ClassName | "") => void }) {
  return options.map((c) => (
    <button
      key={c} type="button" title={c} aria-label={c} aria-pressed={value === c} onClick={() => onChange(value === c && !always ? "" : c)}
      className={`rounded-[3px] border shadow-[0_0_0_1px_#000] hover:opacity-100 ${value === c ? "border-gold ring-2 ring-gold" : `border-trim-lo hover:border-trim-hi ${value ? "opacity-70" : ""}`}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={CLASS_ICONS[c]} alt="" width={size} height={size} className="block rounded-xs" />
    </button>
  ));
}

/** The value is one profession, or a list when several can be on. `known` greys out the others; `all` adds a button for no choice. */
export function ProfessionButtons({ value, options, known, all, onChange }: { value: string | string[]; options: string[]; known?: string[]; all?: boolean; onChange: (v: string) => void }) {
  const many = Array.isArray(value);
  const on = (p: string) => (many ? value.includes(p) : value === p);
  const tile = (p: string, icon: number | undefined, name: string) => {
    const other = !!p && known && !known.includes(p);
    return (
      <button
        key={p} type="button" aria-pressed={on(p)} title={other ? "This character does not have it" : undefined} onClick={() => onChange(!many && on(p) ? "" : p)}
        className={`chip flex min-w-0 flex-col items-center gap-1.5 px-0.5 pt-2.5 pb-1.5 text-[13.5px] max-sm:text-[11.5px] ${other && !on(p) ? "text-soft [&_.icon]:opacity-55 [&_.icon]:grayscale" : ""}`}
      >
        <Icon id={0} iconId={icon ?? null} size={42} eager />{name}
      </button>
    );
  };
  return (
    <div role="group" aria-label="Profession" className="grid grid-cols-5 gap-2 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      {all && tile("", ALL_ICON, "All")}
      {options.map((p) => tile(p, PROFESSION_ICONS[p], p))}
    </div>
  );
}

export function NoPrices() {
  return <p className="py-6 text-center">There are no prices for this auction house yet. <Link className="link" href="/data">Get them on the Scans page</Link>, or pick the demo prices under Menu to look around.</p>;
}

export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string, string?])[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([v, name, tip]) => <button key={v} type="button" title={tip} aria-pressed={value === v} onClick={() => onChange(v)} className="chip">{name}</button>)}
    </div>
  );
}

/** Title on the left, search and the Filters button on the right. What is behind the button opens below. */
export function ListHead({ title, search, placeholder, onSearch, open, onOpen, children }: { title: ReactNode; search: string; placeholder: string; onSearch: (v: string) => void; open: boolean; onOpen: (v: boolean) => void; children: ReactNode }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h2 className="heading text-[21px]">{title}</h2>
        <div className="flex items-center gap-3 max-sm:w-full">
          <input type="search" aria-label={placeholder} className="field w-72 min-w-0 max-sm:grow" placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} />
          <button type="button" className="btn" aria-expanded={open} onClick={() => onOpen(!open)}>Filters</button>
        </div>
      </div>
      {open && <div className="mt-3.5 flex flex-wrap items-end gap-x-7 gap-y-3">{children}</div>}
    </>
  );
}

export type Sorting<T extends string> = [T, "asc" | "desc"];
/** A column title that sorts. Names and prices to pay start low, the rest starts high. */
export function SortHead<T extends string>({ k, sort, onSort, low, className, title, children }: { k: T; sort?: Sorting<T>; onSort: (s: Sorting<T>) => void; low?: boolean; className?: string; title?: string; children: ReactNode }) {
  const now = sort?.[0] === k ? sort[1] : undefined;
  const next = now ? (now === "asc" ? "desc" : "asc") : low ? "asc" : "desc";
  return (
    <th className={className} title={title} aria-sort={now && (now === "asc" ? "ascending" : "descending")}>
      <button type="button" onClick={() => onSort([k, next])}>{children}{now && <span aria-hidden> {now === "asc" ? "▴" : "▾"}</span>}</button>
    </th>
  );
}
