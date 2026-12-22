"use client";
import type { ReactNode } from "react";
import { CLASSES, type ClassName } from "@/lib/gear";
import { CLASS_ICONS } from "./class-icons";

/** A picture from the bundled icons for each profession. */
const PROFESSION_ICONS: Record<string, number> = {
  Alchemy: 134834, Blacksmithing: 133057, Cooking: 134021, Enchanting: 135225, Engineering: 134520, "First Aid": 133682, Leatherworking: 134251, Mining: 134708, Tailoring: 132904,
};

const box = (on: boolean) => `rounded border hover:border-gold ${on ? "border-gold bg-[#3a2c10] text-gold ring-1 ring-gold" : "border-line bg-raised"}`;

/** Clicking the chosen one again clears it. */
export function ClassButtons({ value, options = CLASSES, onChange }: { value: ClassName | ""; options?: readonly ClassName[]; onChange: (v: ClassName | "") => void }) {
  return (
    <Row label="Class" chosen={value}>
      {options.map((c) => (
        <button key={c} type="button" title={c} aria-label={c} aria-pressed={value === c} onClick={() => onChange(value === c ? "" : c)} className={`${box(value === c)} p-0.5 ${value && value !== c ? "opacity-50 hover:opacity-100" : ""}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={CLASS_ICONS[c]} alt="" width={44} height={44} className="block size-11 rounded-sm" />
        </button>
      ))}
    </Row>
  );
}

/** The value is one profession, or a list when several can be on. */
export function ProfessionButtons({ value, options, onChange }: { value: string | string[]; options: string[]; onChange: (v: string) => void }) {
  const many = Array.isArray(value);
  const on = (p: string) => (many ? value.includes(p) : value === p);
  return (
    <Row label={many ? "Picked" : "Profession"} chosen={many ? value.join(", ") : value}>
      {options.map((p) => (
        <button key={p} type="button" aria-pressed={on(p)} onClick={() => onChange(!many && on(p) ? "" : p)} className={`${box(on(p))} flex min-h-9 items-center gap-2 py-1 pr-3 pl-1`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {PROFESSION_ICONS[p] && <img src={`/api/icons/${PROFESSION_ICONS[p]}`} alt="" width={28} height={28} className="size-7 rounded-sm" />}
          {p}
        </button>
      ))}
    </Row>
  );
}

function Row({ label, chosen, children }: { label: string; chosen: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 font-semibold">{label}{chosen && <span className="text-gold">: {chosen}</span>}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string, string?])[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map(([v, name, tip]) => <button key={v} type="button" title={tip} aria-pressed={value === v} onClick={() => onChange(v)} className="btn min-h-8 px-2.5 py-1 text-[13px]">{name}</button>)}
    </div>
  );
}
