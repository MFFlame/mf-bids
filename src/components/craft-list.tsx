"use client";
import { Fragment, useState } from "react";
import type { MarginRow } from "@/lib/queries";
import { Demand, SoldRate } from "./demand";
import { Chips } from "./filters";
import { useApp } from "./shell";
import { Check, ItemLink, Money, params, Status, useApi } from "./ui";

type Sort = "profit" | "daily" | "sold" | "margin";
const SORTS = [
  ["profit", "Most profit", "Profit on one craft"], ["daily", "Profit x sales", "Profit on one, times how many sell in a day. Finds crafts that pay well and also sell"],
  ["sold", "Sells most"], ["margin", "Best return", "Profit compared with what the materials cost"],
] as const;

const FIRST = 25;

/** The most profitable crafts when every material is bought. */
export function CraftList({ profession, q, ticked = false }: { profession: string; q: string; ticked?: boolean }) {
  const { house, character } = useApp();
  const [sort, setSort] = useState<Sort>("profit");
  const [reliable, setReliable] = useState(true);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<number>();
  const { data, error, loading } = useApi<{ margins: MarginRow[]; total: number; watched: number }>(
    house && `/api/margins?${params({ house: house.id, profession, q, sort, reliable, minProfit: 1, character: character?.id, ticked, limit: more ? 100 : FIRST })}`,
  );
  return (
    <section className="panel" aria-label="Most profitable crafts">
      <div className="flex flex-wrap items-end justify-between gap-3 p-4 pb-2">
        <div>
          <h2 className="heading text-xl">Most profitable {profession ? `${profession} crafts` : "crafts"}{character && ` for ${character.name}`}</h2>
          <p className="text-xs text-soft">Buy the materials on the auction house, craft, sell. </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Chips label="Sort crafts" value={sort} options={SORTS} onChange={setSort} />
          <Check label="Hide shaky prices" checked={reliable} onChange={setReliable} title="Hides crafts with under 3 for sale, or whose price just doubled" />
        </div>
      </div>
      <div className="px-4"><Status error={error} loading={!data && loading} empty={!data?.margins.length}>{ticked ? "None of your ticked recipes makes a profit right now. Untick \"Only recipes I have\" to see what else your professions can make." : "No craft makes a profit with these choices right now."}</Status></div>
      {!!data?.margins.length && !error && (
        <div className={`relative overflow-x-auto ${loading ? "opacity-60" : ""}`}>
          <table className="list">
            <thead>
              <tr>
                <th>Craft</th><th className="num">Materials cost</th><th className="num" title="After the auction house's cut and expected lost deposits">You get</th><th className="num">Profit</th>
                <th className="num" title="Estimated sales by everyone together">Sells</th><th className="num">For sale now</th><th>Offer and demand</th><th><span className="sr-only">Materials</span></th>
              </tr>
            </thead>
            <tbody>
              {data.margins.map((m) => (
                <Fragment key={m.recipe.id}>
                  <tr>
                    <td><ItemLink item={m.item} size={36}>{[!profession && m.recipe.profession, m.recipe.makes > 1 && `one craft makes ${m.recipe.makes}`, !m.reliable && "price may not hold"].filter(Boolean).join(", ") || null}</ItemLink></td>
                    <td className="num"><Money value={m.cost} /></td>
                    <td className="num"><Money value={m.revenue == null ? null : m.revenue - m.deposit} /></td>
                    <td className="num text-base font-semibold"><Money value={m.profit} sign /><span className="block text-xs font-normal text-soft">{m.margin == null ? "" : `${Math.round(m.margin * 100).toLocaleString("en-US")}% on cost`}</span></td>
                    {m.sellTo === "vendor" ? <td colSpan={3} className="text-soft">A vendor pays more than the auction house, and buys any number</td> : (
                      <><td className="num"><SoldRate perDay={m.sold} watched={data.watched} /></td><td className="num">{m.item.quantity.toLocaleString("en-US")}</td><td><Demand forSale={m.item.quantity} perDay={m.sold} watched={data.watched} /></td></>
                    )}
                    <td className="num"><button type="button" className="btn min-h-8 px-2.5 py-1 text-[13px]" aria-expanded={open === m.recipe.id} onClick={() => setOpen(open === m.recipe.id ? undefined : m.recipe.id)}>Materials</button></td>
                  </tr>
                  {open === m.recipe.id && <tr><td colSpan={8} className="bg-ink"><Shopping m={m} /></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && !error && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 pt-3">
          <SalesNote watched={data.watched} />
          {data.total > FIRST && <button type="button" className="btn" onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show ${Math.min(100, data.total) - FIRST} more`}</button>}
        </div>
      )}
    </section>
  );
}

/** What to buy for one craft. */
function Shopping({ m }: { m: MarginRow }) {
  return (
    <div className="grid gap-4 py-2 md:grid-cols-[3fr_2fr]">
      <ul className="space-y-1.5" aria-label="Materials for one craft">
        {m.reagents.map((g) => (
          <li key={g.item.id} className="flex items-center justify-between gap-3">
            <ItemLink item={g.item} size={24}><>{g.count} x <Money value={g.unit} />{g.via === "vendor" ? ", from a vendor" : `, ${g.item.quantity.toLocaleString("en-US")} for sale`}</></ItemLink>
            <Money value={g.total} />
          </li>
        ))}
      </ul>
      <ul className="space-y-1.5 text-soft">
        {m.canMake != null && <li>The materials for sale are enough for {m.canMake.toLocaleString("en-US")} crafts. Buying many pushes the price up.</li>}
        {m.daily != null && m.daily > 0 && <li>If you made every sale: <Money value={m.daily} sign /> a day.</li>}
        {m.change != null && <li>Against last week: <Money value={m.change} sign /> per craft.</li>}
        {m.recipe.learn && <li>Where to learn it: {m.recipe.learn}</li>}
      </ul>
    </div>
  );
}

export function SalesNote({ watched }: { watched: number }) {
  return (
    <p className="max-w-3xl text-xs text-soft">
      {watched > 0 ? <>Sales are an estimate from {Math.round(watched).toLocaleString("en-US")} {Math.round(watched) === 1 ? "hour" : "hours"} of watching{watched < 24 && ", so still rough. It gets better after a full day"}. Someone taking down their auction can look like a sale.</>
        : "Sales are still being counted. With a Blizzard key they show up after two hourly scans; keep MF Bids open. Scans from the addon can't show sales."}
    </p>
  );
}
