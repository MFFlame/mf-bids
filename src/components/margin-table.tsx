"use client";
import type { MarginRow } from "@/lib/queries";
import { ItemLink, Money } from "./ui";

export function MarginTable({ margins, compact }: { margins: MarginRow[]; compact?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="list">
        <thead>
          <tr><th>Item</th>{!compact && <th>Profession</th>}<th className="num">Materials</th><th className="num">You get</th><th className="num">Profit</th><th className="num">On cost</th>{!compact && <><th className="num" title="Today's profit against its average over the 7 days before">vs last week</th><th className="num">For sale</th><th className="num">Can make</th></>}</tr>
        </thead>
        <tbody>
          {margins.map((m) => (
            <tr key={m.recipe.id}>
              <td><ItemLink item={m.item}>{[compact && m.recipe.profession, m.recipe.makes > 1 && `makes ${m.recipe.makes}`, m.sellTo === "vendor" && "sell to a vendor", !m.reliable && "price may not hold"].filter(Boolean).join(", ") || null}</ItemLink></td>
              {!compact && <td>{m.recipe.profession}</td>}
              <td className="num"><Money value={m.cost} /></td>
              <td className="num"><Money value={m.revenue == null ? null : m.revenue - m.deposit} /></td>
              <td className="num"><Money value={m.profit} sign /></td>
              <td className="num">{m.margin == null ? "-" : `${Math.round(m.margin * 100).toLocaleString("en-US")}%`}</td>
              {!compact && <><td className="num"><Money value={m.change} sign /></td><td className="num">{m.item.quantity.toLocaleString("en-US")}</td><td className="num" title="How many crafts the materials on sale are enough for">{m.canMake?.toLocaleString("en-US") ?? "-"}</td></>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
