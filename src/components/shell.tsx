"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Character } from "@/lib/characters";
import { ItemDetail } from "./item-detail";
import { ago, api } from "./ui";
import { UpdateBanner } from "./updates";

export type House = {
  id: string; region: string; realm: string; faction: string; isSample: boolean; lastScan: string | null; scans: number; feed: string | null; feedLabel: string | null; feedProblem: string | null;
};
type Filters = { categories: string[]; slots: string[]; professions: string[]; classes: string[]; qualities: string[] };
type App = {
  house: House | null; houses: House[]; filters: Filters; openItem: (id: number) => void; version: number; changed: () => void;
  characters: Character[];
  /** Who the pages are shown for. Null shows everything. */
  character: Character | null;
  /** Loads the characters again after a change and switches to this one. */
  saveCharacters: (pick: number | null) => Promise<void>;
};

const none: Filters = { categories: [], slots: [], professions: [], classes: [], qualities: [] };
const Ctx = createContext<App>({ house: null, houses: [], filters: none, openItem: () => {}, version: 0, changed: () => {}, characters: [], character: null, saveCharacters: async () => {} });
export const useApp = () => useContext(Ctx);

/** Flipping for Profit joins these once its numbers can be trusted. */
const MAIN = [["/", "Crafting for Profit"], ["/upgrades", "Class Upgrades"]] as const;
const MORE = [["/items", "Items & prices"], ["/watchlists", "Watchlists"], ["/data", "Scans"], ["/settings", "Settings"]] as const;

/** Pages this character has no use for. */
const isHidden = (c: Character | null, path: string) => !!c && ((path === "/" && !c.professions.length) || (path === "/upgrades" && !c.upgrades));
/** The first page for a character. */
export const homeOf = (c: Character | null) => (!isHidden(c, "/") ? "/" : !isHidden(c, "/upgrades") ? "/upgrades" : "/items");
const CHARACTER = "mf-bids-character";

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
  const [people, setPeople] = useState<{ list: Character[]; pick: number | null; edit: number }>();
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

  const showAs = useCallback((pick: number | null) => {
    if (pick) localStorage.setItem(CHARACTER, String(pick));
    else localStorage.removeItem(CHARACTER);
    setPeople((p) => p && { ...p, pick });
  }, []);
  const saveCharacters = useCallback(async (pick: number | null) => {
    const { characters } = await api<{ characters: Character[] }>("/api/characters");
    setPeople((p) => ({ list: characters, pick, edit: (p?.edit ?? 0) + 1 }));
    showAs(pick);
  }, [showAs]);
  useEffect(() => {
    // Without an answer the app still opens, showing everything.
    saveCharacters(Number(localStorage.getItem(CHARACTER)) || null).catch((e: Error) => {
      setPeople({ list: [], pick: null, edit: 0 });
      setError(e.message);
    });
  }, [saveCharacters]);
  const characters = useMemo(() => people?.list ?? [], [people]);
  const character = characters.find((c) => c.id === people?.pick) ?? null;
  const hidden = isHidden(character, path);
  useEffect(() => {
    if (hidden) router.replace(homeOf(character));
  }, [hidden, character, router]);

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
  const app = useMemo<App>(() => ({ house, houses, filters, openItem: setItem, version, changed, characters, character, saveCharacters }), [house, houses, filters, setItem, version, changed, characters, character, saveCharacters]);
  const shown = Number(search.get("item")) || null;

  const isOn = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <Ctx value={app}>
      <UpdateBanner />
      <header className="border-b border-trim bg-panel">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href={homeOf(character)} className="heading text-2xl">MF Bids</Link>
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
        <div className="mx-auto flex max-w-7xl flex-wrap-reverse items-end justify-between gap-x-6 gap-y-2 px-4">
        <nav aria-label="Main" className="flex flex-wrap gap-2">
          {MAIN.filter(([href]) => !isHidden(character, href)).map(([href, name]) => (
            <Link key={href} href={href} aria-current={isOn(href) ? "page" : undefined} className={`heading rounded-t border border-b-0 px-5 py-2.5 text-lg max-sm:px-3 max-sm:text-base ${isOn(href) ? "border-trim bg-raised" : "border-line opacity-70 hover:opacity-100"}`}>{name}</Link>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-2 pb-2">
          {!!characters.length && (
            <label className="flex items-center gap-2 text-xs text-soft">
              Character
              <select className="field max-w-64 text-sm" value={character?.id ?? ""} onChange={(e) => showAs(Number(e.target.value) || null)}>
                <option value="">Everyone (show everything)</option>
                {characters.map((c) => <option key={c.id} value={c.id}>{c.name}, level {c.level} {c.cls}</option>)}
              </select>
            </label>
          )}
          {character && <Link href={`/character?id=${character.id}`} className="btn">Change</Link>}
          <Link href="/character" className="btn">Add a character</Link>
        </div>
        </div>
      </header>
      {house?.isSample && <p className="bg-[#3a2c10] px-4 py-2 text-center">These are demo prices. They are made up, so do not trade on them.</p>}
      <main className="mx-auto max-w-7xl px-4 py-5">
        {error ? <p role="alert" className="panel p-4 text-bad">{error}</p> : !people || hidden ? <p className="py-4 text-soft">Loading...</p> : <Fragment key={`${character?.id}-${people.edit}`}>{children}</Fragment>}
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
