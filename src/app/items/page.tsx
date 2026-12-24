"use client";
import { useEffect, useState } from "react";
import { ClassButtons, NoPrices, ProfessionButtons } from "@/components/filters";
import { ItemList } from "@/components/item-list";
import { useApp } from "@/components/shell";
import { CLASSES, type ClassName } from "@/lib/gear";

const KEY = "mf-bids-market";

/** Every item and its price, filtered by class and profession. */
export default function Items() {
  const { house, filters, character } = useApp();
  const [cls, setCls] = useState<ClassName | "">("");
  const [profession, setProfession] = useState("");
  const [ready, setReady] = useState(false);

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

  return (
    <>
      <h1 className="sr-only">Check Prices</h1>
      {house && !house.scans ? <NoPrices /> : (
        <>
          <div className="mb-7 space-y-4">
            <ProfessionButtons all value={profession} options={filters.professions} known={character?.professions} onChange={setProfession} />
            <div role="group" aria-label="Class" className="flex flex-wrap items-center gap-2.5"><ClassButtons value={cls} onChange={setCls} /></div>
          </div>
          {ready && <ItemList profession={profession} cls={cls} />}
        </>
      )}
    </>
  );
}
