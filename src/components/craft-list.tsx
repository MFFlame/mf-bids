"use client";
import { Fragment, useState } from "react";
import { sharesWait, waitText } from "@/lib/cooldowns";
import { ENOUGH_HOURS, perDayText, ROUGH_HOURS } from "@/lib/demand";
import type { History, MarginRow, MarginSort } from "@/lib/queries";
import { SoldRate } from "./demand";
import { ListHead, SortHead, type Sorting } from "./filters";
import { useApp } from "./shell";
import { Check, ItemLink, ItemName, Money, params, Status, useApi, useSettled } from "./ui";

type Margins = { margins: MarginRow[]; total: number; watched: number };
const FIRST = 25;
const COLUMNS: [MarginSort, string, string?][] = [
  ["cost", "Materials cost"], ["get", "You get", "After the auction house's cut and expected lost deposits"], ["profit", "Profit"], ["sold", "Sells per day", "Estimated sales by everyone together"], ["quantity", "For sale"],
];
const wait = (m: MarginRow) => m.wait != null && waitText(m.wait).toLowerCase();

/** The best crafts right now, then all of them. `character` limits both to its recipes. */
export function Crafts({ profession, character, knows }: { profession: string; character?: number; knows: boolean }) {
  const { house } = useApp();
  const [mine, setMine] = useState(true);
  const [text, setText] = useState("");
  const [gold, setGold] = useState("");
  const [shaky, setShaky] = useState(false);
  const [filters, setFilters] = useState(false);
  const [sort, setSort] = useState<Sorting<MarginSort>>();
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<number>();
  const [q, least] = [useSettled(text), useSettled(gold)];
  const who = { house: house?.id, profession, character, ticked: knows && mine };
  const top = useApi<Margins>(house && `/api/margins?${params({ ...who, sort: "daily", reliable: true, minProfit: 1, limit: 4 })}`);
  const { data, error, loading } = useApi<Margins>(
    house && `/api/margins?${params({ ...who, q, sort: sort?.[0] ?? "daily", dir: sort?.[1], reliable: !shaky, minProfit: Math.max(1, Math.round(Number(least) * 10000) || 0), limit: more ? 200 : FIRST })}`,
  );
  const watched = top.data?.watched ?? 0;
  const show = (m: MarginRow) => {
    // The list starts in the same order, so the craft is near its top once nothing narrows it.
    setText("");
    setGold("");
    setSort(undefined);
    setOpen(m.recipe.id);
    setTimeout(() => document.getElementById(`craft-${m.recipe.id}`)?.scrollIntoView({ block: "center" }), 400);
  };
  return (
    <>
      <section aria-label="What to craft right now" className="mb-9">
        <h2 className="heading text-[21px]">What to craft right now</h2>
        <Status error={top.error} loading={!top.data && top.loading} empty={!top.data?.margins.length}>Nothing makes a profit right now{knows && mine ? " with your recipes" : ""}.</Status>
        <div className="mt-3.5 grid grid-cols-2 gap-2 sm:gap-3.5 lg:grid-cols-4">
          {top.data?.margins.map((m) => (
            <button key={m.recipe.id} type="button" onClick={() => show(m)} className="tile p-3 text-left sm:p-4">
              <ItemName item={m.item} size={54}>{m.recipe.profession}</ItemName>
              <span className="mt-3 block text-[21px] font-semibold"><Money value={m.profit} sign /></span>
              <span className="block text-[13px] text-soft">
                {m.wait != null ? `You can make it ${wait(m)}` : m.sellTo === "vendor" ? "Sell it to a vendor" : m.sold == null ? "Sales are still being counted" : `${watched < ROUGH_HOURS ? "About " : ""}${perDayText(m.sold)} sell per day`}
              </span>
            </button>
          ))}
        </div>
        {!!top.data?.margins.length && (
          <p className="mt-3 text-[13px] text-soft">
            {watched < ENOUGH_HOURS ? "Best profit first. Once enough sales are counted, crafts that also sell come first. This needs a Blizzard key and MF Bids open for a few hours."
              : `Best first by what you could earn in a day, with at most 20 crafts of each.${watched < ROUGH_HOURS ? ` Sales were counted for ${Math.round(watched)} hours so far, so they are rough.` : ""}`}
          </p>
        )}
      </section>
      <section aria-label="All crafts">
        <ListHead title={profession || (character ? "All your crafts" : "All crafts")} placeholder="Search crafts" search={text} onSearch={setText} open={filters} onOpen={setFilters}>
          {knows && <Check label="Only recipes I have" checked={mine} onChange={setMine} title="Trainer recipes up to your skill, and the ones you ticked" />}
          <label className="flex items-center gap-2">Profit of at least <input type="number" min={0} className="field w-24" value={gold} onChange={(e) => setGold(e.target.value)} /> gold</label>
          <Check label="Show crafts with shaky prices" checked={shaky} onChange={setShaky} title="Fewer than 3 for sale, or the price just doubled" />
        </ListHead>
        <Status error={error} loading={!data && loading} empty={!data?.margins.length}>No craft matches. {text || gold ? "Clear the search or the filters." : knows && mine ? "Under Filters you can untick \"Only recipes I have\"." : ""}</Status>
        {!!data?.margins.length && !error && (
          <div className={`relative mt-3.5 overflow-x-auto ${loading ? "opacity-60" : ""}`}>
            <table className="list">
              <thead>
                <tr>
                  <SortHead k="name" low sort={sort} onSort={setSort}>Craft</SortHead>
                  {COLUMNS.map(([k, name, tip]) => <SortHead key={k} k={k} sort={sort} onSort={setSort} low={k === "cost"} className="num" title={tip}>{name}</SortHead>)}
                </tr>
              </thead>
              <tbody>
                {data.margins.map((m) => {
                  const on = open === m.recipe.id;
                  return (
                    <Fragment key={m.recipe.id}>
                      <tr id={`craft-${m.recipe.id}`} className={`cursor-pointer ${on ? "open" : ""}`} onClick={() => setOpen(on ? undefined : m.recipe.id)}>
                        {/* The click lands on the row; the button is for the keyboard. */}
                        <td className="min-w-56">
                          <button type="button" aria-expanded={on} className="block">
                            <ItemName item={m.item} size={42}>{[!profession && m.recipe.profession, m.recipe.makes > 1 && `makes ${m.recipe.makes}`, wait(m), !m.reliable && "shaky price"].filter(Boolean).join(", ") || null}</ItemName>
                          </button>
                        </td>
                        <td className="num"><Money value={m.cost} /></td>
                        <td className="num"><Money value={m.revenue == null ? null : m.revenue - m.deposit} /></td>
                        <td className="num text-base font-semibold"><Money value={m.profit} sign /></td>
                        <td className="num">{m.sellTo === "vendor" ? <>Any number<span className="block text-[13px] text-soft">to a vendor</span></> : <SoldRate perDay={m.sold} forSale={m.item.quantity} watched={data.watched} />}</td>
                        <td className="num">{m.item.quantity.toLocaleString("en-US")}</td>
                      </tr>
                      {on && <tr className="under"><td colSpan={6} className="pt-1! pb-5!"><Opened m={m} /></td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!!data && !error && data.total > FIRST && <button type="button" className="btn mx-auto mt-5 block" onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show ${Math.min(200, data.total) - FIRST} more`}</button>}
      </section>
    </>
  );
}

/** What to buy for one craft, how its price moved and where the recipe is. */
function Opened({ m }: { m: MarginRow }) {
  const { openItem } = useApp();
  return (
    <div className="blue grid gap-x-10 gap-y-5 px-5 py-4 text-left md:grid-cols-[5fr_4fr]">
      <section>
        <h3 className="mb-1 font-semibold text-gold">Materials</h3>
        <table className="list">
          <tbody>
            {m.reagents.map((g) => (
              <tr key={g.item.id}>
                <td><ItemLink item={g.item} size={30} after={<> x{g.count}</>}>{g.via === "vendor" ? "from a vendor" : g.item.quantity < g.count * 5 ? `only ${g.item.quantity} for sale` : null}</ItemLink></td>
                <td className="num text-[13px] text-soft">{g.count > 1 && <><Money value={g.unit} /> each</>}</td>
                <td className="num"><Money value={g.total} /></td>
              </tr>
            ))}
            <tr><td className="font-semibold">Total</td><td /><td className="num font-semibold"><Money value={m.cost} /></td></tr>
          </tbody>
        </table>
        {m.canMake != null && <p className="mt-2 text-[13px] text-soft">There is enough for sale for {m.canMake.toLocaleString("en-US")} {m.canMake === 1 ? "craft" : "crafts"}. Buying many pushes the price up.</p>}
      </section>
      <section className="space-y-4">
        <PriceLine item={m.item.id} name={m.item.name} />
        {m.wait != null && <div><h3 className="font-semibold text-gold">Waiting time</h3><p>You can make it {wait(m)}.{sharesWait(m.recipe.name) && " Most transmutes share this wait, so making another one can start it too."}</p></div>}
        <div><h3 className="font-semibold text-gold">Where to get the recipe</h3><p>{m.recipe.learn ?? "We don't know yet."}</p></div>
        <button type="button" className="btn" onClick={() => openItem(m.item.id)}>More about this item</button>
      </section>
    </div>
  );
}

/** The last 7 days of the price as one line. A small move looks small: the picture covers at least 15% up and down. */
function PriceLine({ item, name }: { item: number; name: string }) {
  const { house } = useApp();
  const { data, error } = useApi<History>(house && `/api/items/${item}/history?${params({ house: house.id, range: "7d" })}`);
  const p = data?.points ?? [];
  if (error || (data && p.length < 2)) return null;
  const v = p.map((x) => x.market);
  const [lo, hi] = [Math.min(...v), Math.max(...v)];
  const middle = (lo + hi) / 2;
  const half = Math.max(hi - middle, middle * 0.15, 1);
  const from = p[0]?.t ?? 0;
  const span = (p.at(-1)?.t ?? 1) - from || 1;
  const points = p.map((x) => `${(((x.t - from) / span) * 400).toFixed(1)},${(42 - ((x.market - middle) / half) * 36).toFixed(1)}`).join(" ");
  const when = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="min-h-32">
      <h3 className="font-semibold text-gold">Price history</h3>
      {p.length > 1 && (
        <>
          <svg viewBox="0 0 400 84" preserveAspectRatio="none" className="block h-20 w-full overflow-visible" role="img" aria-label={`Price of ${name} in the last days`}>
            <polyline points={points} fill="none" stroke="var(--color-gold)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </svg>
          <p className="flex flex-wrap justify-between gap-x-4 text-[13px] text-soft"><span>{when(p[0].t)}: <Money value={v[0]} /></span><span>{when(p.at(-1)!.t)}: <Money value={v.at(-1)} /></span></p>
        </>
      )}
    </div>
  );
}
