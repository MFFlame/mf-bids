"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { formatMoney, splitMoney } from "@/lib/money";
import { useApp } from "./shell";

export type Price = {
  takenAt: string; market: number; minBuyout: number; median: number | null; quantity: number; listings: number | null; avg7: number | null; avg30: number | null;
  volatility: number | null; historyDays: number; isDeal: boolean; isFlip: boolean; isVendorFlip: boolean; flipProfit: number | null;
};
export type Item = {
  id: number; name: string; quality: string; category: string; type: string | null; slot: string | null; iconId: number | null; itemLevel: number | null;
  requiredLevel: number | null; vendorSell: number | null; vendorBuy: number | null; unobtainable: boolean; price: Price | null;
};

export async function api<T = unknown>(url: string, method = "GET", data?: unknown): Promise<T> {
  const form = data instanceof FormData;
  const r = await fetch(url, { method, headers: data && !form ? { "Content-Type": "application/json" } : undefined, body: data ? (form ? data : JSON.stringify(data)) : undefined }).catch(() => {
    throw new Error("MF Bids is not running. Start it again, then reload this page.");
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `Request failed (${r.status}).`);
  return b as T;
}

/** Loads a URL and keeps the last result on screen while a new one loads. Pass null to wait. */
export function useApi<T>(url: string | null) {
  const { version } = useApp();
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [again, setAgain] = useState(0);
  const latest = useRef(0);
  useEffect(() => {
    if (!url) return;
    const mine = ++latest.current;
    set((s) => ({ ...s, loading: true }));
    api<T>(url).then(
      (data) => mine === latest.current && set({ data, loading: false }),
      (e: Error) => mine === latest.current && set((s) => ({ ...s, error: e.message, loading: false })),
    );
  }, [url, again, version]);
  return { ...state, reload: useCallback(() => setAgain((n) => n + 1), []) };
}

export function Money({ value, sign }: { value: number | null | undefined; sign?: boolean }) {
  if (value == null) return <span className="text-soft">-</span>;
  const m = splitMoney(value);
  const parts = [["gold", m.gold, "g"], ["silver", m.silver, "s"], ["copper", m.copper, "c"]] as const;
  // Copper on a price of a few gold is noise, and so is silver on a price of a thousand.
  const some = parts.filter(([k, n]) => n > 0 && !(k === "copper" && m.gold >= 1) && !(k === "silver" && m.gold >= 1000));
  const shown = some.length ? some : [parts[2]];
  return (
    <span className={`tabular-nums whitespace-nowrap ${sign ? (value < 0 ? "text-bad" : "text-good") : ""}`} title={formatMoney(value)}>
      {m.negative && "-"}
      {shown.map(([k, n, coin], i) => (
        <span key={k}>
          {n.toLocaleString("en-US")}
          <span className="sr-only"> {k} </span>
          <i aria-hidden className={`coin ${coin} ${i === shown.length - 1 ? "last" : ""}`} />
        </span>
      ))}
    </span>
  );
}

/** eager: load at once, for the few icons that are always on the page. */
export function Icon({ id, iconId, size = 32, eager }: { id: number; iconId: number | null; size?: number; eager?: boolean }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [id, iconId]);
  if (iconId == null || bad) return <span aria-hidden className="icon text-center text-soft" style={{ width: size, height: size, lineHeight: `${size - 4}px` }}>?</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/icons/${iconId}`} alt="" width={size} height={size} loading={eager ? "eager" : "lazy"} className="icon" onError={() => setBad(true)} />;
}

export type Named = { id: number; name: string; quality: string; iconId: number | null };
/** Icon and name. Pointing at it shows the item's text from the game. */
export function ItemName({ item, size = 32, after, children }: { item: Named; size?: number; after?: ReactNode; children?: ReactNode }) {
  return (
    <span data-tip={item.id} className={`q-${item.quality} flex w-fit min-w-0 items-center gap-3 text-left`}>
      <Icon id={item.id} iconId={item.iconId} size={size} />
      <span className="min-w-0">
        <span className="q-name font-semibold">{item.name}</span>{after}
        {children && <span className="block text-[13px] text-soft">{children}</span>}
      </span>
    </span>
  );
}
/** The same, and a click opens the item. */
export function ItemLink(props: Parameters<typeof ItemName>[0]) {
  const { openItem } = useApp();
  return <button type="button" onClick={() => openItem(props.item.id)} className="block max-w-full hover:brightness-125"><ItemName {...props} /></button>;
}

/** Flips are left unmarked until their numbers can be trusted. */
export function Flags({ price }: { price: Price | null }) {
  if (!price?.isDeal) return null;
  return <span title="The cheapest one is at least 20% below its 7-day average" className="ml-3 whitespace-nowrap text-good">Deal</span>;
}

/** Cheapest price against the 7-day average. Below average is good for a buyer. */
export function Change({ price }: { price: Price | null }) {
  if (!price?.avg7 || price.historyDays < 2) return <span className="text-soft">-</span>;
  const c = price.minBuyout / price.avg7 - 1;
  if (Math.abs(c) < 0.005) return <span className="text-soft">same</span>;
  return <span className={c < 0 ? "text-good" : "text-bad"}>{c < 0 ? "▼" : "▲"} {Math.abs(c) > 9.99 ? "999%+" : `${Math.round(Math.abs(c) * 100)}%`}</span>;
}

export function Panel({ title, note, right, children, className = "" }: { title?: ReactNode; note?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel pt-4 ${className}`}>
      {(title || right) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            {title && <h2 className="heading text-xl">{title}</h2>}
            {note && <p className="text-[13px] text-soft">{note}</p>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Status({ error, loading, empty, children }: { error?: string; loading?: boolean; empty?: boolean; children?: ReactNode }) {
  if (error) return <p role="alert" className="py-4 text-bad">{error}</p>;
  if (loading) return <p className="py-4 text-soft">Loading...</p>;
  if (empty) return <p className="py-4 text-soft">{children}</p>;
  return null;
}

export function Select({ label, value, onChange, options, any }: { label: string; value: string; onChange: (v: string) => void; options: readonly (string | [string, string])[]; any?: string }) {
  return (
    <label className="flex flex-col gap-1 text-[13px] text-soft">
      {label}
      <select className="field text-[15px] text-text" value={value} onChange={(e) => onChange(e.target.value)}>
        {any != null && <option value="">{any}</option>}
        {options.map((o) => {
          const [v, t] = typeof o === "string" ? [o, o] : o;
          return <option key={v} value={v}>{t}</option>;
        })}
      </select>
    </label>
  );
}

export function Check({ label, checked, onChange, title }: { label: string; checked: boolean; onChange: (v: boolean) => void; title?: string }) {
  return (
    <label className="flex min-h-9 items-center gap-2" title={title}>
      <input type="checkbox" className="size-[18px]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** Waits until typing pauses. */
export function useSettled<T>(value: T, ms = 250): T {
  const [v, set] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => set(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

export const pretty = (q: string) => q[0] + q.slice(1).toLowerCase();
export const params = (o: Record<string, string | number | boolean | null | undefined>) =>
  new URLSearchParams(Object.entries(o).flatMap(([k, v]) => (v == null || v === "" || v === false ? [] : [[k, v === true ? "1" : String(v)]]))).toString();
