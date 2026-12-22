"use client";
import { useState } from "react";
import { useApp } from "@/components/shell";
import { Change, Check, Flags, ItemLink, Money, params, pretty, Select, Status, useApi, useSettled, type Item } from "@/components/ui";

const start = { q: "", category: "", slot: "", quality: "", cls: "", flag: "", listed: true };
type Sort = "name" | "market" | "quantity" | "change" | "flip";
const COLS: [Sort | null, string][] = [["name", "Item"], ["market", "Market price"], [null, "Cheapest"], [null, "7-day average"], ["change", "Cheapest vs 7 days"], ["quantity", "For sale"]];

export default function Items() {
  const { house, filters } = useApp();
  const [f, setF] = useState(start);
  const [sort, setSort] = useState<[Sort, "asc" | "desc"]>(["market", "desc"]);
  const [page, setPage] = useState(1);
  const q = useSettled(f.q);
  const set = (k: keyof typeof start) => (v: string | boolean) => {
    setF({ ...f, [k]: v });
    setPage(1);
  };
  const { cls, ...rest } = f;
  const { data, error, loading } = useApi<{ items: Item[]; total: number; size: number }>(
    house && `/api/items?${params({ house: house.id, ...rest, q, class: cls, sort: sort[0], dir: sort[1], page })}`,
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  const sortBy = (s: Sort) => {
    setSort(sort[0] === s ? [s, sort[1] === "asc" ? "desc" : "asc"] : [s, s === "name" || s === "change" ? "asc" : "desc"]);
    setPage(1);
  };
  return (
    <div className="space-y-4">
      <h1 className="heading text-2xl">Items &amp; prices</h1>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex grow flex-col gap-1 text-xs text-soft sm:max-w-80">Search
          <input type="search" className="field text-sm" placeholder="Name, item number or Wowhead link" value={f.q} onChange={(e) => set("q")(e.target.value)} />
        </label>
        <Select label="Category" value={f.category} onChange={set("category")} options={filters.categories} any="Any" />
        <Select label="Slot" value={f.slot} onChange={set("slot")} options={filters.slots} any="Any" />
        <Select label="Class" value={f.cls} onChange={set("cls")} options={filters.classes} any="Any" />
        <Select label="Quality" value={f.quality} onChange={set("quality")} options={filters.qualities.map((x) => [x, pretty(x)] as [string, string])} any="Any" />
        <Select label="Show" value={f.flag} onChange={set("flag")} options={[["deal", "Deals"], ["flip", "Flips"], ["vendor", "Vendor flips"]]} any="Everything" />
        <Check label="Only items for sale" checked={f.listed} onChange={set("listed")} />
        <button type="button" className="btn" onClick={() => { setF(start); setPage(1); }}>Clear</button>
      </div>
      <div className="panel overflow-x-auto">
        <div className="px-3"><Status error={error} loading={!data && loading} empty={!data?.items.length}>Nothing found. Try fewer filters{f.listed ? ', or untick "Only items for sale"' : ""}.</Status></div>
        {!!data?.items.length && !error && (
          <table className={`list ${loading ? "opacity-60" : ""}`}>
            <thead>
              <tr>
                {COLS.map(([k, name], n) => (
                  <th key={name} className={n ? "num" : ""} aria-sort={k && sort[0] === k ? (sort[1] === "asc" ? "ascending" : "descending") : undefined}>
                    {k ? <button type="button" className="hover:text-gold" onClick={() => sortBy(k)}>{name}{sort[0] === k ? (sort[1] === "asc" ? " ▲" : " ▼") : ""}</button> : name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id}>
                  <td><div className="flex items-center"><ItemLink item={i}>{[i.type ?? i.category, i.slot, i.requiredLevel && `level ${i.requiredLevel}`].filter(Boolean).join(", ")}</ItemLink><Flags price={i.price} /></div></td>
                  <td className="num"><Money value={i.price?.market} /></td>
                  <td className="num"><Money value={i.price?.minBuyout} /></td>
                  <td className="num"><Money value={i.price?.avg7} /></td>
                  <td className="num"><Change price={i.price} /></td>
                  <td className="num">{i.price?.quantity.toLocaleString("en-US") ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {!!data?.total && (
        <div className="flex items-center gap-3">
          <button type="button" className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {pages.toLocaleString("en-US")} ({data.total.toLocaleString("en-US")} items)</span>
          <button type="button" className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
