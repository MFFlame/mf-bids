"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CraftList } from "@/components/craft-list";
import { ProfessionButtons } from "@/components/filters";
import { useApp } from "@/components/shell";
import { Panel, useSettled } from "@/components/ui";

const KEY = "mf-bids-crafting";

/** Pick a profession and see what pays when you buy the materials, craft and sell. */
export default function CraftingForProfit() {
  const { house, filters } = useApp();
  const [profession, setProfession] = useState("");
  const [text, setText] = useState("");
  const [ready, setReady] = useState(false);
  const q = useSettled(text);

  // The profession is remembered for next time.
  useEffect(() => {
    try {
      const old = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { profession?: string };
      if (typeof old.profession === "string") setProfession(old.profession);
    } catch {}
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) localStorage.setItem(KEY, JSON.stringify({ profession }));
  }, [ready, profession]);

  if (house && !house.scans)
    return <Panel title="No prices yet"><p>This auction house has no scans. <Link className="text-gold underline" href="/data">Get one on the Scans page</Link>, or pick the demo data at the top to look around.</p></Panel>;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="heading text-2xl">Crafting for Profit</h1>
        <p className="text-soft">Click a profession to see what pays best when you buy the materials, craft and sell.</p>
      </div>
      <div className="panel space-y-4 p-4">
        <ProfessionButtons value={profession} options={filters.professions} onChange={setProfession} />
        <div className="flex flex-wrap items-center gap-3">
          <input type="search" aria-label="Search crafts" className="field grow sm:max-w-96" placeholder="Search for a craft" value={text} onChange={(e) => setText(e.target.value)} />
          {(profession || text) && <button type="button" className="btn" onClick={() => { setProfession(""); setText(""); }}>Clear all</button>}
        </div>
      </div>
      {ready && <CraftList key={profession} profession={profession} q={q} />}
    </div>
  );
}
