"use client";
import { useState } from "react";
import type { MarginRow } from "@/lib/queries";
import { MarginTable } from "@/components/margin-table";
import { useApp } from "@/components/shell";
import { Check, params, Select, Status, useApi, useSettled } from "@/components/ui";

export default function Crafting() {
  const { house, filters } = useApp();
  const [q, setQ] = useState("");
  const [profession, setProfession] = useState("");
  const [sort, setSort] = useState("profit");
  const [reliable, setReliable] = useState(true);
  const [craftMaterials, setCraftMaterials] = useState(false);
  const [profitable, setProfitable] = useState(true);
  const settled = useSettled(q);
  const { data, error, loading } = useApi<{ margins: MarginRow[]; total: number }>(
    house && `/api/margins?${params({ house: house.id, q: settled, profession, sort, reliable, craftMaterials, minProfit: profitable ? 1 : null, limit: 100 })}`,
  );
  return (
    <div className="space-y-4">
      <h1 className="heading text-2xl">Crafting profit</h1>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Profession">
        {["", ...filters.professions].map((p) => <button key={p} type="button" className="btn" aria-pressed={profession === p} onClick={() => setProfession(p)}>{p || "All"}</button>)}
      </div>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <label className="flex grow flex-col gap-1 text-xs text-soft sm:max-w-72">Search<input type="search" className="field text-sm" placeholder="Recipe name" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <Select label="Best first by" value={sort} onChange={setSort} options={[["profit", "Profit"], ["margin", "Profit on cost"], ["change", "Rise since last week"]]} />
        <Check label="Only profitable" checked={profitable} onChange={setProfitable} />
        <Check label="Hide shaky prices" checked={reliable} onChange={setReliable} title="Hides crafts with under 3 for sale, or whose price just doubled" />
        <Check label="Craft materials when cheaper" checked={craftMaterials} onChange={setCraftMaterials} title="You may need more than one profession" />
      </div>
      <div className="panel">
        <div className="px-3"><Status error={error} loading={!data && loading} empty={!data?.margins.length}>No crafts match. Crafts are left out when a material has no price.</Status></div>
        {!!data?.margins.length && !error && <div className={loading ? "opacity-60" : ""}><MarginTable margins={data.margins} /></div>}
      </div>
      {data && data.total > data.margins.length && <p className="text-soft">Showing the best {data.margins.length} of {data.total.toLocaleString("en-US")}.</p>}
    </div>
  );
}
