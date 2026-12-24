"use client";
import { useState } from "react";
import { useApp } from "@/components/shell";
import { ago, api, ItemLink, Money, Panel, Status, useApi, type Item } from "@/components/ui";

type List = { id: number; name: string; items: (Item & { watchId: number; buyBelow: number | null; sellAbove: number | null })[] };
type Alert = { id: number; kind: "buy" | "sell"; price: number; target: number; createdAt: string; endedAt: string | null; seen: boolean; itemId: number; name: string; quality: string; iconId: number | null };

export default function Watchlists() {
  const { house, changed } = useApp();
  const h = house && encodeURIComponent(house.id);
  const lists = useApi<{ watchlists: List[] }>(h && `/api/watchlists?house=${h}`);
  const alerts = useApi<{ alerts: Alert[] }>(h && `/api/alerts?house=${h}`);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const run = (job: Promise<unknown>) => job.then(() => { setError(undefined); changed(); }, (e: Error) => setError(e.message));
  const all = alerts.data?.alerts ?? [];
  const unseen = all.filter((a) => !a.seen).map((a) => a.id);
  return (
    <div className="space-y-6">
      <h1 className="heading text-[21px]">Watchlists</h1>
      {error && <p role="alert" className="text-bad">{error}</p>}
      <Panel title="Alerts" right={!!unseen.length && <button type="button" className="btn" onClick={() => run(api("/api/alerts", "PATCH", { ids: unseen }))}>Mark all as seen</button>}>
        <Status error={alerts.error} loading={!alerts.data} empty={!all.length}>No alerts yet. Prices are checked after every scan.</Status>
        <ul className="space-y-2">
          {all.slice(0, 20).map((a) => (
            <li key={a.id} className={`flex flex-wrap items-center gap-x-3 ${a.endedAt ? "opacity-60" : ""}`}>
              {!a.seen && !a.endedAt && <span className="rounded bg-gold px-1.5 text-xs font-bold text-ink">New</span>}
              <ItemLink item={{ id: a.itemId, name: a.name, quality: a.quality, iconId: a.iconId }} size={24} />
              <span>{a.kind === "buy" ? "Time to buy" : "Time to sell"}: reached <Money value={a.price} /> (your target: <Money value={a.target} />)</span>
              <span className="text-soft">{ago(a.createdAt)}{a.endedAt && ", over now"}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <Status error={lists.error} loading={!lists.data} />
      {lists.data?.watchlists.map((l) => (
        <Panel key={l.id} title={l.name} right={<button type="button" className="btn" onClick={() => confirm(`Delete the watchlist "${l.name}" and its targets for every auction house?`) && run(api(`/api/watchlists/${l.id}`, "DELETE"))}>Delete list</button>}>
          {!l.items.length ? <p className="text-soft">Nothing watched on this auction house. Open any item and use &quot;Watch this item&quot;.</p> : (
            <div className="overflow-x-auto">
              <table className="list">
                <thead><tr><th>Item</th><th className="num">Cheapest</th><th className="num">Buy at or below</th><th className="num">Market price</th><th className="num">Sell at or above</th><th>Now</th><th><span className="sr-only">Remove</span></th></tr></thead>
                <tbody>
                  {l.items.map((i) => {
                    const p = i.price;
                    const buy = p && i.buyBelow != null && p.minBuyout <= i.buyBelow;
                    const sell = p && i.sellAbove != null && p.market >= i.sellAbove;
                    return (
                      <tr key={i.watchId}>
                        <td><ItemLink item={i} /></td>
                        <td className="num"><Money value={p?.minBuyout} /></td>
                        <td className="num"><Money value={i.buyBelow} /></td>
                        <td className="num"><Money value={p?.market} /></td>
                        <td className="num"><Money value={i.sellAbove} /></td>
                        <td className={buy || sell ? "text-good" : "text-soft"}>{[buy && "Buy", sell && "Sell"].filter(Boolean).join(" and ") || (p ? "Wait" : "Not for sale")}</td>
                        <td className="num"><button type="button" className="btn" aria-label={`Stop watching ${i.name}`} onClick={() => run(api(`/api/watch-items/${i.watchId}`, "DELETE"))}>Remove</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ))}
      <form className="panel flex items-end gap-3 pt-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void run(api("/api/watchlists", "POST", { name }).then(() => setName(""))); }}>
        <label className="flex flex-col gap-1 text-xs text-soft">New watchlist<input className="field text-sm" maxLength={60} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <button className="btn" disabled={!name.trim()}>Add</button>
      </form>
    </div>
  );
}
