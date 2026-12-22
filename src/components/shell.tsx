"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ItemDetail } from "./item-detail";
import { ago, api } from "./ui";
import { UpdateBanner } from "./updates";

export type House = {
  id: string; region: string; realm: string; faction: string; isSample: boolean; lastScan: string | null; scans: number; feed: string | null; feedLabel: string | null; feedProblem: string | null;
};
type Filters = { categories: string[]; slots: string[]; professions: string[]; classes: string[]; qualities: string[] };
type App = { house: House | null; houses: House[]; filters: Filters; openItem: (id: number) => void; version: number; changed: () => void };

const none: Filters = { categories: [], slots: [], professions: [], classes: [], qualities: [] };
const Ctx = createContext<App>({ house: null, houses: [], filters: none, openItem: () => {}, version: 0, changed: () => {} });
export const useApp = () => useContext(Ctx);

/** Flipping for Profit joins these once its numbers can be trusted. */
const MAIN = [["/", "Crafting for Profit"], ["/upgrades", "Class Upgrades"]] as const;
const MORE = [["/items", "Items & prices"], ["/watchlists", "Watchlists"], ["/data", "Scans"], ["/settings", "Settings"]] as const;

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const search = useSearchParams();
  const [houses, setHouses] = useState<House[]>([]);
  const [filters, setFilters] = useState(none);
  const [houseId, setHouseId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string>();
  const [unseen, setUnseen] = useState(0);
  const changed = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let live = true;
    const load = () =>
      api<{ houses: House[]; filters: Filters }>("/api/houses").then(
        (d) => {
          if (!live) return;
          setHouses((old) => {
            // A new scan arrived in the background: refresh what is on screen.
            if (old.length && old.some((h) => d.houses.find((n) => n.id === h.id)?.lastScan !== h.lastScan)) setTimeout(changed);
            return JSON.stringify(old) === JSON.stringify(d.houses) ? old : d.houses;
          });
          setFilters((old) => (JSON.stringify(old) === JSON.stringify(d.filters) ? old : d.filters));
          setError(undefined);
          setHouseId(() => {
            // Only the user's own choice is kept, so the demo gives way as soon as real prices arrive.
            const want = localStorage.getItem("mf-bids-house");
            return (d.houses.find((h) => h.id === want) ?? d.houses.find((h) => !h.isSample && h.lastScan) ?? d.houses.find((h) => h.isSample) ?? d.houses[0])?.id ?? null;
          });
        },
        (e: Error) => live && setError(e.message),
      );
    load();
    const t = setInterval(load, 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [version, changed]);

  useEffect(() => {
    if (!houseId) return;
    api<{ alerts: { seen: boolean; endedAt: string | null }[] }>(`/api/alerts?house=${encodeURIComponent(houseId)}`).then((d) => setUnseen(d.alerts.filter((a) => !a.seen && !a.endedAt).length), () => {});
  }, [houseId, version]);

  const setItem = useCallback(
    (id: number | null) => {
      const p = new URLSearchParams(window.location.search);
      if (id) p.set("item", String(id));
      else p.delete("item");
      router.push(`${window.location.pathname}${p.size ? `?${p}` : ""}`, { scroll: false });
    },
    [router],
  );
  const house = houses.find((h) => h.id === houseId) ?? null;
  const app = useMemo<App>(() => ({ house, houses, filters, openItem: setItem, version, changed }), [house, houses, filters, setItem, version, changed]);
  const shown = Number(search.get("item")) || null;

  const isOn = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <Ctx value={app}>
      <UpdateBanner />
      <header className="border-b border-trim bg-panel">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/" className="heading text-2xl">MF Bids</Link>
          <nav aria-label="More" className="flex flex-wrap gap-1">
            {MORE.map(([href, name]) => {
              const on = isOn(href);
              return (
                <Link key={href} href={href} aria-current={on ? "page" : undefined} className={`rounded px-3 py-1.5 hover:text-gold ${on ? "bg-raised text-gold" : ""}`}>
                  {name}
                  {href === "/watchlists" && unseen > 0 && <span className="ml-1.5 rounded-full bg-gold px-1.5 text-xs font-bold text-ink" title={`${unseen} new alerts`}>{unseen}</span>}
                </Link>
              );
            })}
          </nav>
          <label className="ml-auto flex items-center gap-2 text-xs text-soft max-sm:ml-0">
            Auction house
            <select
              className="field max-w-64 text-sm"
              value={houseId ?? ""}
              onChange={(e) => {
                setHouseId(e.target.value);
                localStorage.setItem("mf-bids-house", e.target.value);
              }}
            >
              {houses.map((h) => <option key={h.id} value={h.id}>{h.isSample ? h.realm : `${h.region} ${h.realm} ${h.faction}`}</option>)}
            </select>
          </label>
        </div>
        <nav aria-label="Main" className="mx-auto flex max-w-7xl flex-wrap gap-2 px-4">
          {MAIN.map(([href, name]) => (
            <Link key={href} href={href} aria-current={isOn(href) ? "page" : undefined} className={`heading rounded-t border border-b-0 px-5 py-2.5 text-lg max-sm:px-3 max-sm:text-base ${isOn(href) ? "border-trim bg-raised" : "border-line opacity-70 hover:opacity-100"}`}>{name}</Link>
          ))}
        </nav>
      </header>
      {house?.isSample && <p className="bg-[#3a2c10] px-4 py-2 text-center">These are demo prices. They are made up, so do not trade on them.</p>}
      <main className="mx-auto max-w-7xl px-4 py-5">
        {error ? <p role="alert" className="panel p-4 text-bad">{error}</p> : children}
        {house && !error && <p className="mt-6 text-xs text-soft">Last scan: {ago(house.lastScan)}. Profits already have the auction house&apos;s cut and expected deposits taken off.</p>}
      </main>
      {shown && house && <Drawer id={shown} onClose={() => setItem(null)} />}
    </Ctx>
  );
}

function Drawer({ id, onClose }: { id: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    d.scrollTop = 0;
  }, [id]);
  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => void (document.documentElement.style.overflow = "");
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label="Item details"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className="mt-0 mr-0 ml-auto h-dvh max-h-none w-full max-w-2xl border-l border-trim bg-ink text-text backdrop:bg-black/60"
    >
      <div className="min-h-full p-4">
        <div className="mb-3 flex justify-between">
          <Link href={`/items/${id}`} className="btn">Open full page</Link>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>
        <ItemDetail id={id} />
      </div>
    </dialog>
  );
}
