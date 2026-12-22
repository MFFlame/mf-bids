"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TooltipLine } from "@/db";
import type { Margin } from "@/lib/craft";
import { formatMoney, parseMoney } from "@/lib/money";
import { PriceChart } from "./price-chart";
import { Demand, SoldRate } from "./demand";
import { useApp } from "./shell";
import { ago, api, Change, Check, Flags, Icon, ItemLink, Money, Panel, pretty, Status, useApi, type Item } from "./ui";

type Source = { id: number; kind: string; name: string | null; location: string | null; chance: number | null; side: string | null; note: string | null; price: number | null };
type Crafting = { buying: Margin | null; crafting: Margin | null; plan: { id: number; name: string; minBuyout: number | null; quantity: number | null } | null };
type Detail = {
  watched: number;
  item: Item & { soldPerDay: number | null; bindType: string | null; classes: string[] | null; stats: Record<string, number> | null; tooltip: TooltipLine[] | null };
  sources: Source[]; crafting: Crafting[]; usedIn: { id: number; name: string; quality: string; iconId: number | null; profession: string; profit: number | null }[]; wowhead: string;
};

const KINDS: [string, string][] = [
  ["boss", "Boss drops"], ["mob", "Enemy drops"], ["quest", "Quests"], ["vendor", "Vendors"], ["trainer", "Trainers"], ["container", "Chests"], ["node", "Gathering"], ["other", "Other"],
];

export function ItemDetail({ id }: { id: number }) {
  const { house } = useApp();
  const { data, error, loading, reload } = useApi<Detail>(house && `/api/items/${id}?house=${encodeURIComponent(house.id)}`);
  const asked = useRef<number>(0);
  const item = data?.item;
  useEffect(() => {
    // The catalog has no text for every item: look it up once, the first time it is opened.
    if (!item || item.id !== id || item.tooltip || asked.current === id) return;
    asked.current = id;
    api(`/api/items/${id}/refresh`, "POST").then(reload, () => {});
  }, [item, id, reload]);

  if (!data || item?.id !== id) return <Status error={error} loading={loading || !error} />;
  const p = item.price;
  return (
    <div className="space-y-4">
      <header className="flex items-start gap-3">
        <Icon id={item.id} iconId={item.iconId} size={56} />
        <div className="min-w-0 flex-1">
          <h1 className={`q-${item.quality} text-xl font-semibold`}>{item.name}</h1>
          <p className="text-soft">
            {[pretty(item.quality), item.type ?? item.category, item.slot, item.itemLevel && `item level ${item.itemLevel}`, item.requiredLevel && `needs level ${item.requiredLevel}`,
              item.bindType && { Pickup: "binds when picked up", Equip: "binds when equipped", Use: "binds when used", Quest: "quest item" }[item.bindType]].filter(Boolean).join(", ")}
          </p>
          <p className="mt-1"><a className="text-gold underline" href={data.wowhead} target="_blank" rel="noreferrer">Check it on Wowhead.com</a><Flags price={p} /></p>
        </div>
      </header>
      {item.unobtainable && <p className="panel p-3 text-bad">You probably can&apos;t get this in Forever right now. It came from a raid that isn&apos;t in the game.</p>}

      {data.crafting.map((c) => c.buying && <Craft key={c.buying.recipe.id} data={c} />)}
      <Panel title="Auction house" note={p ? `Seen ${ago(p.takenAt)}` : undefined}>
        {p ? (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat name="Market price" tip="Average of the cheapest 15% on sale"><Money value={p.market} /></Stat>
            <Stat name="Cheapest"><Money value={p.minBuyout} /></Stat>
            <Stat name="Median" tip="Half of all units cost this or less"><Money value={p.median} /></Stat>
            <Stat name="For sale">{p.quantity.toLocaleString("en-US")}{p.listings ? <span className="text-xs text-soft"> in {p.listings} listings</span> : null}</Stat>
            <Stat name="Sells" tip={`An estimate, from ${Math.round(data.watched)} hours of scans in the last 7 days`}><SoldRate perDay={item.soldPerDay} watched={data.watched} /></Stat>
            <Stat name="Offer and demand"><Demand forSale={p.quantity} perDay={item.soldPerDay} watched={data.watched} /></Stat>
            <Stat name="7-day average"><Money value={p.avg7} /></Stat>
            <Stat name="30-day average"><Money value={p.avg30} /></Stat>
            <Stat name="Price swings" tip="How far the price usually moves from its average">{p.volatility == null ? "-" : `${Math.round(p.volatility * 100)}%`}</Stat>
            <Stat name="Cheapest vs 7 days"><Change price={p} /></Stat>
          </dl>
        ) : <p className="text-soft">Not on this auction house right now.</p>}
        {p && p.historyDays < 7 && <p className="mt-3 text-xs text-soft">Averages use the {p.historyDays} {p.historyDays === 1 ? "day" : "days"} of prices saved so far.{p.historyDays < 4 && " Deals are only marked from the 4th day."}</p>}
        {(item.vendorSell || item.vendorBuy) && (
          <p className="mt-3">{item.vendorSell && <>Vendors pay <Money value={item.vendorSell} />. </>}{item.vendorBuy && <>Vendors sell it for <Money value={item.vendorBuy} />.</>}</p>
        )}
      </Panel>

      <Panel title="Price history"><PriceChart id={id} avg7={p?.avg7 ?? null} /></Panel>
      <Sources data={data} />
      <Watch item={item} />
      {item.tooltip && <Panel title="In-game text"><GameTooltip lines={item.tooltip} /></Panel>}
      {!!data.usedIn.length && (
        <Panel title="Used to craft" note="Best profit first">
          <ul className="grid gap-2 sm:grid-cols-2">
            {data.usedIn.map((u) => <li key={`${u.id}-${u.profession}`}><ItemLink item={u}>{u.profession}{u.profit != null && <>, <Money value={u.profit} sign /></>}</ItemLink></li>)}
          </ul>
        </Panel>
      )}
    </div>
  );
}

function Stat({ name, tip, children }: { name: string; tip?: string; children: ReactNode }) {
  return <div title={tip}><dt className="text-xs text-soft">{name}</dt><dd className="text-base">{children}</dd></div>;
}

const COINS: Record<string, [string, string]> = { g: ["g ", "#ffd100"], s: ["s ", "#c7c7cf"], c: ["c", "#e08a4e"] };
const QUALITY = ["POOR", "COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY"];
function GameTooltip({ lines }: { lines: TooltipLine[] }) {
  const piece = ([t, s]: [string, string], n: number) =>
    COINS[s] ? <span key={n}>{t}<b style={{ color: COINS[s][1] }}>{COINS[s][0]}</b></span> : <span key={n} className={s === "q" ? "text-gold" : s ? `q-${QUALITY[Number(s[1])] ?? "COMMON"}` : ""}>{t}</span>;
  return (
    <div className="max-w-sm rounded border border-[#8d8d9b] bg-[#080a1a] p-3 text-white">
      {lines.map((l, i) => <p key={i} className={`flex justify-between gap-4 ${i ? "" : "text-base"}`}><span>{l.l.map(piece)}</span>{!!l.r.length && <span>{l.r.map(piece)}</span>}</p>)}
    </div>
  );
}

/** Craft or buy, for any number of items. */
function Craft({ data }: { data: Crafting }) {
  const [deep, setDeep] = useState(false);
  const [want, setWant] = useState("1");
  const m = (deep ? data.crafting : data.buying)!;
  const r = m.recipe;
  const crafts = Math.max(1, Math.ceil((Math.min(1e6, Math.floor(Number(want))) || 1) / r.makes));
  const made = Math.round(crafts * r.makes);
  return (
    <Panel title={`Recipe: ${r.profession}`} note={r.makes > 1 ? `One craft makes ${r.makes}` : undefined}>
      {r.unavailable && <p className="mb-3 text-bad">You probably can&apos;t craft this in Forever right now. {r.unavailable}</p>}
      <div className="mb-3 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2">How many? <input className="field w-20" inputMode="numeric" value={want} onChange={(e) => setWant(e.target.value.replace(/\D/g, ""))} /></label>
        <Check label="Craft materials when that is cheaper" checked={deep} onChange={setDeep} title="Counts crafted materials at what they cost to make. You may need another profession for them." />
      </div>
      <table className="list">
        <thead><tr><th>Material</th><th className="num">Need</th><th className="num">Each</th><th className="num">Total</th></tr></thead>
        <tbody>
          {m.reagents.map((g) => (
            <tr key={g.item.id}>
              <td><ItemLink item={g.item} size={24}>{g.via === "vendor" ? "from a vendor" : g.via === "craft" ? "craft it" : g.via === "ah" && g.item.quantity < g.count * crafts ? `only ${g.item.quantity} for sale` : null}</ItemLink></td>
              <td className="num">{(g.count * crafts).toLocaleString("en-US")}</td>
              <td className="num"><Money value={g.unit} /></td>
              <td className="num"><Money value={g.total == null ? null : g.total * crafts} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Stat name={`Cost to craft ${made}`}><Money value={m.cost == null ? null : m.cost * crafts} /></Stat>
        <Stat name={m.sellTo === "vendor" ? "A vendor pays" : "You get after the cut"}><Money value={m.revenue == null ? null : m.revenue * crafts} /></Stat>
        <Stat name="Lost deposits" tip="Deposits you can expect to lose before it sells. Change this under Settings"><Money value={m.deposit * crafts} /></Stat>
        <Stat name="Profit"><Money value={m.profit == null ? null : m.profit * crafts} sign /></Stat>
        <Stat name="Profit on cost">{m.margin == null ? "-" : `${Math.round(m.margin * 100)}%`}</Stat>
      </dl>
      <p className="mt-3">
        {m.missing.length ? <span className="text-soft">No price for {m.missing.join(", ")}, so the cost is unknown.</span>
          : m.cheaper ? <>Want it yourself? <b className="text-gold">{m.cheaper === "craft" ? "Craft it" : "Buy it"}</b>. It saves <Money value={m.saving} /> each.</> : null}
        {!m.reliable && m.profit != null && <span className="block text-soft">Careful: very few are for sale, or the price just jumped, so it may not sell for this much.</span>}
      </p>
      <p className="mt-2 text-soft">
        {data.plan?.minBuyout ? <>Buy {data.plan.name} on the auction house from <Money value={data.plan.minBuyout} />. </> : null}
        {r.learn ? `Where to learn it: ${r.learn}` : data.plan?.minBuyout ? "" : "We don't know where to learn this recipe yet."}
        {!!r.requires.length && ` Needs ${r.requires.join(", ")}.`}
      </p>
    </Panel>
  );
}

function Sources({ data }: { data: Detail }) {
  const { sources, crafting } = data;
  const [all, setAll] = useState(false);
  return (
    <Panel title="Where it comes from">
      {!sources.length && !crafting.length && <p className="text-soft">No source known yet. Wowhead may have more.</p>}
      {!!crafting.length && <p className="mb-3">Crafted with {[...new Set(crafting.map((c) => c.buying?.recipe.profession))].join(", ")}.</p>}
      {KINDS.map(([kind, title]) => {
        const list = sources.filter((s) => s.kind === kind);
        if (!list.length) return null;
        return (
          <div key={kind} className="mb-3 last:mb-0">
            <h3 className="mb-1 font-semibold">{title}</h3>
            <ul className="space-y-1">
              {list.slice(0, all ? undefined : 5).map((s) => (
                <li key={s.id} className="flex flex-wrap gap-x-2">
                  {s.name && <span>{s.name}</span>}
                  {s.location && <span className="text-soft">{s.location}</span>}
                  {s.chance != null && <span className="text-gold">{s.chance}%</span>}
                  {s.price != null && <Money value={s.price} />}
                  {s.side && s.side !== "Both" && <span className="text-soft">{s.side} only</span>}
                  {s.note && <span className="text-soft">{s.note}</span>}
                </li>
              ))}
            </ul>
            {!all && list.length > 5 && <button type="button" className="mt-1 text-gold underline" onClick={() => setAll(true)}>Show all {list.length}</button>}
          </div>
        );
      })}
    </Panel>
  );
}

function Watch({ item }: { item: Item }) {
  const { house, changed } = useApp();
  const { data, reload } = useApi<{ watchlists: { id: number; name: string; items: { id: number; buyBelow: number | null; sellAbove: number | null }[] }[] }>(house && `/api/watchlists?house=${encodeURIComponent(house.id)}`);
  const lists = data?.watchlists ?? [];
  const [listId, setListId] = useState<number>();
  const list = lists.find((l) => l.id === listId) ?? lists.find((l) => l.items.some((i) => i.id === item.id)) ?? lists[0];
  const saved = list?.items.find((i) => i.id === item.id);
  const [buy, setBuy] = useState<string>();
  const [sell, setSell] = useState<string>();
  const [msg, setMsg] = useState<[string, boolean]>();
  useEffect(() => {
    setBuy(undefined);
    setSell(undefined);
    setMsg(undefined);
  }, [item.id, list?.id]);
  const text = (v: number | null | undefined) => (v ? formatMoney(v) : "");
  const save = async () => {
    const read = (t: string | undefined, old?: number | null) => (t === undefined ? (old ?? null) : t.trim() ? parseMoney(t) || NaN : null);
    const [buyBelow, sellAbove] = [read(buy, saved?.buyBelow), read(sell, saved?.sellAbove)];
    if (Number.isNaN(buyBelow) || Number.isNaN(sellAbove)) return setMsg(["Write prices like 12g 50s.", false]);
    try {
      const to = list?.id ?? (await api<{ id: number }>("/api/watchlists", "POST", { name: "My watchlist" })).id;
      await api(`/api/watchlists/${to}`, "POST", { house: house!.id, itemId: item.id, buyBelow, sellAbove });
      setMsg(["Saved.", true]);
      reload();
      changed();
    } catch (e) {
      setMsg([(e as Error).message, false]);
    }
  };
  return (
    <Panel title="Watch this item" note="You get an alert when the price reaches your target. Write prices like 12g 50s.">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {lists.length > 1 && (
          <label className="flex flex-col gap-1 text-xs text-soft">Watchlist
            <select className="field text-sm" value={list?.id} onChange={(e) => setListId(Number(e.target.value))}>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          </label>
        )}
        <label className="flex flex-col gap-1 text-xs text-soft">Buy at or below<input className="field w-32 text-sm" placeholder="no target" value={buy ?? text(saved?.buyBelow)} onChange={(e) => setBuy(e.target.value)} /></label>
        <label className="flex flex-col gap-1 text-xs text-soft">Sell at or above<input className="field w-32 text-sm" placeholder="no target" value={sell ?? text(saved?.sellAbove)} onChange={(e) => setSell(e.target.value)} /></label>
        <button className="btn">{saved ? "Update" : "Watch"}</button>
        {msg && <span role="status" className={msg[1] ? "text-good" : "text-bad"}>{msg[0]}</span>}
      </form>
    </Panel>
  );
}
