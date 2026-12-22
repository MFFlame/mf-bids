"use client";
import { useState } from "react";
import type { ClassName } from "@/lib/gear";
import { Demand, SoldRate } from "./demand";
import { Chips } from "./filters";
import { useApp } from "./shell";
import { Change, Check, Flags, ItemLink, Money, params, pretty, Select, Status, useApi, type Item } from "./ui";

type Sort = "name" | "market" | "quantity" | "sold" | "change";
type Kind = "" | "crafted" | "materials" | "recipes";
type Flag = "" | "deal";
const COLS: [Sort | null, string][] = [["name", "Item"], ["market", "Price"], [null, "Cheapest"], ["change", "Against usual"], ["sold", "Sells"], ["quantity", "For sale now"], [null, "Offer and demand"]];
const KINDS = [["", "Everything"], ["crafted", "What it makes"], ["materials", "Materials"], ["recipes", "Recipes to learn"]] as const;
const FLAGS = [
  ["", "All prices"], ["deal", "Deals", "The cheapest one is 20% or more below its 7-day average"],
] as const;

/** Every item that fits the class and profession picked above. */
export function ItemList({ profession, cls, q }: { profession: string; cls: ClassName | ""; q: string }) {
  const { house, filters } = useApp();
  const [kind, setKind] = useState<Kind>("");
  const [flag, setFlag] = useState<Flag>("");
  const [slot, setSlot] = useState("");
  const [category, setCategory] = useState("");
  const [quality, setQuality] = useState("");
  const [listed, setListed] = useState(true);
  const [sort, setSort] = useState<[Sort, "asc" | "desc"]>(["market", "desc"]);
  const [page, setPage] = useState(1);
  const kindNow = profession ? kind : "";
  const chosen = [profession, cls, q, kindNow, flag, slot, category, quality, listed].join("|");
  const [seen, setSeen] = useState(chosen);
  if (seen !== chosen) {
    // Another choice starts at the first page again.
    setSeen(chosen);
    setPage(1);
  }
  const { data, error, loading } = useApi<{ items: (Item & { soldPerDay: number | null })[]; total: number; size: number; watched: number }>(
    house && `/api/items?${params({ house: house.id, q, class: cls, profession, kind: kindNow, flag, slot, category, quality, listed, sort: sort[0], dir: sort[1], page, size: 25 })}`,
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  const sortBy = (s: Sort) => {
    setSort(sort[0] === s ? [s, sort[1] === "asc" ? "desc" : "asc"] : [s, s === "name" || s === "change" ? "asc" : "desc"]);
    setPage(1);
  };
  return (
    <section className="panel" aria-label="Items">
      <div className="space-y-3 p-4 pb-2">
        <div>
          <h2 className="heading text-xl">{[cls && !profession && `${cls} gear`, profession && `${profession} items`, cls && profession && `for a ${cls}`].filter(Boolean).join(" ") || "All items"}</h2>
          <p className="text-xs text-soft">{data ? `${data.total.toLocaleString("en-US")} items` : "Loading..."}. Click one for its recipe, price history and where to get it.</p>
        </div>
        {profession && <Chips label="Kind of item" value={kind} options={KINDS} onChange={setKind} />}
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <Chips label="Price" value={flag} options={FLAGS} onChange={setFlag} />
          <Select label="Slot" value={slot} onChange={setSlot} options={filters.slots} any="Any" />
          <Select label="Category" value={category} onChange={setCategory} options={filters.categories} any="Any" />
          <Select label="Quality" value={quality} onChange={setQuality} options={filters.qualities.map((x) => [x, pretty(x)] as [string, string])} any="Any" />
          <Check label="Only items for sale" checked={listed} onChange={setListed} />
        </div>
      </div>
      <div className="px-4"><Status error={error} loading={!data && loading} empty={!data?.items.length}>{flag === "deal" ? "None right now. Deals need prices saved on at least 4 days." : `Nothing found. Try fewer filters${listed ? ', or untick "Only items for sale"' : ""}.`}</Status></div>
      {!!data?.items.length && !error && (
        <div className={`relative overflow-x-auto ${loading ? "opacity-60" : ""}`}>
          <table className="list">
            <thead>
              <tr>
                {COLS.map(([k, name], n) => (
                  <th key={name} className={n && n < 6 ? "num" : ""} aria-sort={k && sort[0] === k ? (sort[1] === "asc" ? "ascending" : "descending") : undefined}>
                    {k ? <button type="button" className="hover:text-gold" onClick={() => sortBy(k)}>{name}{sort[0] === k ? (sort[1] === "asc" ? " ▲" : " ▼") : ""}</button> : name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id}>
                  <td><div className="flex items-center"><ItemLink item={i} size={36}>{[i.type ?? i.category, i.slot, i.requiredLevel && `level ${i.requiredLevel}`].filter(Boolean).join(", ")}</ItemLink><Flags price={i.price} /></div></td>
                  {i.price ? (
                    <>
                      <td className="num"><Money value={i.price.market} /></td>
                      <td className="num"><Money value={i.price.minBuyout} /></td>
                      <td className="num"><Change price={i.price} /></td>
                      <td className="num"><SoldRate perDay={i.soldPerDay} watched={data.watched} /></td>
                      <td className="num">{i.price.quantity.toLocaleString("en-US")}</td>
                      <td><Demand forSale={i.price.quantity} perDay={i.soldPerDay} watched={data.watched} /></td>
                    </>
                  ) : <td colSpan={6} className="text-soft">not on the auction house</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!data?.total && !error && (
        <div className="flex items-center gap-3 p-4 pt-3">
          <button type="button" className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {pages.toLocaleString("en-US")}</span>
          <button type="button" className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
}
