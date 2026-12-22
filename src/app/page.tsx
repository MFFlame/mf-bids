"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import type { MarginRow } from "@/lib/queries";
import { MarginTable } from "@/components/margin-table";
import { useApp } from "@/components/shell";
import { ago, Change, ItemLink, Money, Panel, Status, useApi, type Item } from "@/components/ui";

type Items = { items: Item[]; total: number };

export default function Dashboard() {
  const { house } = useApp();
  const h = house && encodeURIComponent(house.id);
  const margins = useApi<{ margins: MarginRow[]; total: number }>(h && `/api/margins?house=${h}&reliable=1&minProfit=1&limit=10`);
  const flips = useApi<Items>(h && `/api/items?house=${h}&flag=flip&sort=flip&dir=desc&size=8`);
  const deals = useApi<Items>(h && `/api/items?house=${h}&flag=deal&size=1`);
  const vendor = useApi<Items>(h && `/api/items?house=${h}&flag=vendor&sort=vendor&dir=desc&size=5`);
  const listed = useApi<Items>(h && `/api/items?house=${h}&listed=1&size=1`);
  if (house && !house.scans)
    return <Panel title="No prices yet"><p>This auction house has no scans. <Link className="text-gold underline" href="/data">Get one on the Scans page</Link>, or pick the demo data at the top to look around.</p></Panel>;
  const n = (v?: number) => v?.toLocaleString("en-US") ?? "...";
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile name="Different items for sale" value={n(listed.data?.total)} />
        <Tile name="Crafts that make a profit" value={n(margins.data?.total)} />
        <Tile name="Deals, 20%+ below usual" value={n(deals.data?.total)} />
        <Tile name="Last scan" value={ago(house?.lastScan)} />
      </dl>
      <div className="grid items-start gap-5 lg:grid-cols-[3fr_2fr]">
        <Panel title="Best margins right now" note="Crafts with at least 3 for sale, after the cut and deposits" right={<Link href="/crafting" className="btn">All crafts</Link>}>
          <Status error={margins.error} loading={!margins.data} empty={!margins.data?.margins.length}>Nothing makes a profit right now.</Status>
          {!!margins.data?.margins.length && <MarginTable margins={margins.data.margins} compact />}
        </Panel>
        <div className="space-y-5">
          <Panel title="Best flips" note="Buy the cheapest one, sell it at the usual price">
            <Status error={flips.error} loading={!flips.data} empty={!flips.data?.items.length}>No flips right now. They need prices saved on at least 4 days.</Status>
            <ul className="space-y-2">
              {flips.data?.items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2">
                  <ItemLink item={i}>buy at <Money value={i.price!.minBuyout} />, <Change price={i.price} /></ItemLink>
                  <Money value={i.price!.flipProfit} sign />
                </li>
              ))}
            </ul>
          </Panel>
          {!!vendor.data?.items.length && (
            <Panel title="Cheaper than vendors pay" note="Buy these and sell them to any vendor">
              <ul className="space-y-2">
                {vendor.data.items.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-2">
                    <ItemLink item={i}>buy at <Money value={i.price!.minBuyout} /></ItemLink>
                    <span>vendor pays <Money value={i.vendorSell} /></span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function Tile({ name, value }: { name: string; value: ReactNode }) {
  return <div className="panel p-4"><dt className="text-xs text-soft">{name}</dt><dd className="heading text-2xl">{value}</dd></div>;
}
