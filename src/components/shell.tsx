"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Character } from "@/lib/characters";
import { CLASS_ICONS } from "./class-icons";
import { ItemDetail } from "./item-detail";
import { Tooltips } from "./tooltip";
import { ago, api, Icon } from "./ui";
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

/** Name and icon. Flipping for Profit joins these once its numbers can be trusted. */
const MAIN = [["/", "Crafting for Profit", 133057], ["/upgrades", "Class Upgrades", 133138], ["/items", "Check Prices", 133217]] as const;
const MORE = [["/watchlists", "Watchlists"], ["/data", "Scans"], ["/settings", "Settings"]] as const;
/** A book from the bundled icons, for "all of them". */
export const ALL_ICON = 133745;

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
  const linked = !!people?.list.some((c) => c.armory);
  useEffect(() => {
    if (!linked) return;
    // The server decides who is due. The page is not reset, so nothing typed is lost.
    const look = () =>
      api<{ changed: number }>("/api/armory", "PUT").then(async ({ changed: n }) => {
        if (!n) return;
        const { characters } = await api<{ characters: Character[] }>("/api/characters");
        setPeople((p) => p && { ...p, list: characters });
        changed();
      }).catch(() => {});
    void look();
    const t = setInterval(look, 3600_000);
    return () => clearInterval(t);
  }, [linked, changed]);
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
      <div className="px-2 sm:px-8">
        <div className="frame">
          <Corners />
          <p className="nameplate heading">MF Bids</p>
          <Portrait characters={characters} character={character} onPick={(id) => {
            showAs(id);
            // The pages of the last character may not fit this one.
            router.push(path === "/character" ? homeOf(characters.find((c) => c.id === id) ?? null) : path);
          }} />
          <div className="absolute top-[18px] right-3.5 sm:right-6">
            <Dropdown label={<>Menu{unseen > 0 && <span className="ml-2 rounded-full bg-gold px-1.5 font-sans text-xs text-ink" title={`${unseen} new alerts`}>{unseen}</span>}</>} className="btn" place="right-0 mt-2">
              <nav aria-label="Menu">
                {MORE.map(([href, name]) => <Link key={href} href={href} aria-current={isOn(href) ? "page" : undefined}>{name}{href === "/watchlists" && unseen > 0 && ` (${unseen} new)`}</Link>)}
              </nav>
              <label className="mt-1 block border-t border-line px-3 pt-2.5 pb-2 text-[13px] text-soft">
                Auction house
                <select
                  className="field mt-1 block w-full text-[15px] text-text"
                  value={houseId ?? ""}
                  onChange={(e) => {
                    setHouseId(e.target.value);
                    localStorage.setItem("mf-bids-house", e.target.value);
                  }}
                >
                  {houses.map((h) => <option key={h.id} value={h.id}>{h.isSample ? h.realm : `${h.region} ${h.realm} ${h.faction}`}</option>)}
                </select>
              </label>
            </Dropdown>
          </div>
          <nav aria-label="Main" className="mb-7 grid auto-cols-fr grid-flow-col gap-2 sm:gap-3.5">
            {MAIN.filter(([href]) => !isHidden(character, href)).map(([href, name, icon]) => (
              <Link key={href} href={href} aria-current={isOn(href) ? "page" : undefined} className="tile flex items-center justify-center gap-3.5 px-2 py-3 text-center font-display text-lg font-bold text-parch [text-shadow:0_1px_2px_#000] max-sm:flex-col max-sm:gap-2 max-sm:text-sm">
                <Icon id={icon} iconId={icon} size={42} eager />{name}
              </Link>
            ))}
          </nav>
          <main>
            {house?.isSample && <p className="mb-5 text-center text-bad">These are demo prices. They are made up, so do not trade on them.</p>}
            {error ? <p role="alert" className="py-4 text-bad">{error}</p> : !people || hidden ? <p className="py-4 text-soft">Loading...</p> : <Fragment key={`${character?.id}-${people.edit}`}>{children}</Fragment>}
          </main>
          {house && !error && <p className="mt-7 text-[13px] text-soft">Prices from {ago(house.lastScan)}. Profits already have the auction house&apos;s cut and expected deposits taken off.</p>}
        </div>
      </div>
      {shown && house && <ItemWindow id={shown} onClose={() => setItem(null)} />}
      <Tooltips />
    </Ctx>
  );
}

/** Who the pages are shown for, like your own portrait in the game. */
function Portrait({ characters, character, onPick }: { characters: Character[]; character: Character | null; onPick: (id: number | null) => void }) {
  const face = (
    <>
      <span className="face">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={character ? character.armory?.portrait ?? CLASS_ICONS[character.cls] : `/api/icons/${ALL_ICON}`} alt="" />
        {character && <span className="level" aria-label={`Level ${character.level}`}>{character.level}</span>}
      </span>
      <span className="plate">
        <span className="block truncate font-semibold text-gold">{character?.name ?? "Everyone"}</span>
        <span className="block text-[13px] text-soft">{character ? character.cls : "Click to add a character"}</span>
      </span>
    </>
  );
  return (
    <div className="absolute -top-[34px] -left-2 z-3 sm:-left-[26px]">
      <Dropdown label={face} name={`Character: ${character?.name ?? "Everyone"}`} className="portrait" place="left-20 -mt-4">
        {characters.length > 0 && [null, ...characters].map((c) => (
          <button key={c?.id ?? 0} type="button" aria-current={(c?.id ?? null) === (character?.id ?? null) || undefined} onClick={() => onPick(c?.id ?? null)}>
            {c?.name ?? "Everyone"}<span className="block text-[13px] text-soft">{c ? `Level ${c.level} ${c.cls}` : "Shows everything"}</span>
          </button>
        ))}
        {character && <Link href={`/character?id=${character.id}`}>Change {character.name}</Link>}
        <Link href="/character">Add a character</Link>
      </Dropdown>
    </div>
  );
}

/** A button that opens a small list. A click on anything in the list, outside it, or Escape closes it. */
function Dropdown({ label, name, className, place, children }: { label: ReactNode; name?: string; className: string; place: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button ref={button} type="button" aria-label={name} aria-expanded={open} className={className} onClick={() => setOpen(!open)}>{label}</button>
      {open && <div className={`dropdown ${place}`} onClick={(e) => (e.target as Element).closest("a, button") && setOpen(false)}>{children}</div>}
    </div>
  );
}

function Corners() {
  return (
    <>
      <svg width="0" height="0" className="absolute" aria-hidden>
        <defs>
          <linearGradient id="bronze" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f3d98f" /><stop offset=".4" stopColor="#a67c33" /><stop offset="1" stopColor="#4a3414" /></linearGradient>
          <g id="corner">
            <path d="M1 1H50L57 8 50 16H27L22 22 16 27V50L8 57 1 50Z" fill="url(#bronze)" stroke="#000" strokeWidth="2" />
            <path d="M6 6H47L50 8.5 47 11H24L11 24V47L8.5 50 6 47Z" fill="none" stroke="#2c1f0b" strokeWidth="1.5" />
            <circle cx="14" cy="14" r="5" fill="#f3d98f" stroke="#000" strokeWidth="1.5" />
          </g>
        </defs>
      </svg>
      {["tr", "bl", "br"].map((c) => <svg key={c} className={`corner ${c}`} viewBox="0 0 58 58" aria-hidden><use href="#corner" /></svg>)}
    </>
  );
}

function ItemWindow({ id, onClose }: { id: number; onClose: () => void }) {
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
      className="tile m-auto max-h-[calc(100dvh-2rem)] w-[min(56rem,calc(100vw-1rem))] text-text backdrop:bg-black/70"
    >
      <div className="relative p-5 sm:p-7">
        <button type="button" className="btn absolute top-5 right-5" onClick={onClose}>Close</button>
        <ItemDetail id={id} />
      </div>
    </dialog>
  );
}
