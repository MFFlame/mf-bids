"use client";
import { useEffect, useState } from "react";
import { Crafts } from "@/components/craft-list";
import { NoPrices, ProfessionButtons } from "@/components/filters";
import { useApp } from "@/components/shell";

const KEY = "mf-bids-crafting";

/** Pick a profession and see what pays when you buy the materials, craft and sell. */
export default function CraftingForProfit() {
  const { house, filters, character } = useApp();
  const [profession, setProfession] = useState("");
  const [ready, setReady] = useState(false);
  const knows = !!character && (!!character.recipes.length || !!Object.keys(character.skills).length);

  // The profession is remembered for next time.
  useEffect(() => {
    if (character) return setReady(true);
    try {
      const old = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { profession?: string };
      if (typeof old.profession === "string") setProfession(old.profession);
    } catch {}
    setReady(true);
  }, [character]);
  useEffect(() => {
    if (ready && !character) localStorage.setItem(KEY, JSON.stringify({ profession }));
  }, [ready, character, profession]);

  // Another profession can be looked at too; then it shows every recipe.
  const own = !!character && (!profession || character.professions.includes(profession));
  return (
    <>
      <h1 className="sr-only">Crafting for Profit</h1>
      {house && !house.scans ? <NoPrices /> : (
        <>
          <div className="mb-7"><ProfessionButtons all value={profession} options={filters.professions} known={character?.professions} onChange={setProfession} /></div>
          {ready && <Crafts key={profession} profession={profession} character={own ? character.id : undefined} knows={own && knows} />}
        </>
      )}
    </>
  );
}
