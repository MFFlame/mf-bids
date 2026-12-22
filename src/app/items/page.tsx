"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ClassButtons, ProfessionButtons } from "@/components/filters";
import { ItemList } from "@/components/item-list";
import { useApp } from "@/components/shell";
import { Panel, useSettled } from "@/components/ui";
import { CLASSES, type ClassName } from "@/lib/gear";

const KEY = "mf-bids-market";

/** Every item and its price, filtered by class and profession. */
export default function Items() {
  const { house, filters, character } = useApp();
  const [cls, setCls] = useState<ClassName | "">("");
  const [profession, setProfession] = useState("");
  const [text, setText] = useState("");
  const [ready, setReady] = useState(false);
  const q = useSettled(text);

  // The buttons are remembered for next time.
  useEffect(() => {
    if (character) return setReady(true);
    try {
      const old = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { cls?: ClassName; profession?: string };
      if (old.cls && CLASSES.includes(old.cls)) setCls(old.cls);
      if (typeof old.profession === "string") setProfession(old.profession);
    } catch {}
    setReady(true);
  }, [character]);
  useEffect(() => {
    if (ready && !character) localStorage.setItem(KEY, JSON.stringify({ cls, profession }));
  }, [ready, character, cls, profession]);

  if (house && !house.scans)
    return <Panel title="No prices yet"><p>This auction house has no scans. <Link className="text-gold underline" href="/data">Get one on the Scans page</Link>, or pick the demo data at the top to look around.</p></Panel>;
  return (
    <div className="space-y-5">
      <h1 className="heading text-2xl">Items &amp; prices</h1>
      <div className="panel space-y-4 p-4">
        <div className="grid gap-x-8 gap-y-4 lg:grid-cols-[auto_minmax(0,1fr)]">
          <ClassButtons value={cls} options={character ? [character.cls] : undefined} onChange={setCls} />
          {(!character || !!character.professions.length) && <ProfessionButtons value={profession} options={character?.professions ?? filters.professions} onChange={setProfession} />}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input type="search" aria-label="Search" className="field grow sm:max-w-96" placeholder="Search by name, item number or Wowhead link" value={text} onChange={(e) => setText(e.target.value)} />
          {(cls || profession || text) && <button type="button" className="btn" onClick={() => { setCls(""); setProfession(""); setText(""); }}>Clear all</button>}
        </div>
      </div>
      {ready && <ItemList profession={profession} cls={cls} q={q} />}
    </div>
  );
}
