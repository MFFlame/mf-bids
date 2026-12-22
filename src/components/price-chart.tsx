"use client";
import { useState, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatMoney } from "@/lib/money";
import type { History, HistoryPoint, Range } from "@/lib/queries";
import { useApp } from "./shell";
import { Money, Status, useApi } from "./ui";

const RANGES: [Range, string][] = [["24h", "24 hours"], ["7d", "7 days"], ["30d", "30 days"], ["all", "All"]];
const MARKET = "#c98500";
const CHEAPEST = "#3987e5";
const MONTH = "#d55181";
const PROFIT = "#199e70";
const SOFT = "#b9ab94";
const axis = { stroke: "#3a2f20", tick: { fill: SOFT, fontSize: 11 }, tickLine: false } as const;
const margin = { top: 14, right: 12, bottom: 0, left: 0 };

const short = (c: number): string => {
  if (c < 0) return `-${short(-c)}`;
  if (c >= 10_000_000) return `${+(c / 10_000_000).toFixed(2)}Kg`;
  if (c >= 10_000) return `${+(c / 10_000).toFixed(2)}g`;
  return c >= 100 ? `${+(c / 100).toFixed(2)}s` : `${Math.round(c)}c`;
};
/** Round numbers for the money axis: steps of 1, 2 or 5 times a power of ten. */
function moneyTicks(values: number[]): number[] {
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const raw = Math.max(hi - lo, Math.abs(hi) * 0.02, 4) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * pow).find((s) => s >= raw)!);
  const from = Math.floor(lo / step);
  return Array.from({ length: Math.ceil(hi / step) - from + 1 }, (_, i) => (from + i) * step);
}
const when = (t: number, days: boolean) =>
  new Date(t).toLocaleString("en-GB", days ? { day: "numeric", month: "short" } : { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Hover({ active, payload, daily, profitOnly }: { active?: boolean; payload?: readonly { payload?: HistoryPoint }[]; daily: boolean; profitOnly?: boolean }) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  const row = (color: string, value: number, name: string, sign = false) => (
    <p className="flex items-center gap-2"><span className="h-0.5 w-3" style={{ background: color }} /><strong><Money value={value} sign={sign} /></strong> {name}</p>
  );
  return (
    <div className="panel p-2 text-xs shadow-lg">
      <p className="mb-1 text-soft">{when(p.t, daily)}</p>
      {!profitOnly && (
        <>
          {row(MARKET, p.market, daily ? "average that day" : "market price")}
          {p.low != null && <p className="pl-5"><Money value={p.low} /> to <Money value={p.high} />, low to high</p>}
          {row(CHEAPEST, p.min, "cheapest")}
          {p.avg7 != null && row(SOFT, p.avg7, "7-day average")}
          {p.avg30 != null && row(MONTH, p.avg30, "30-day average")}
          <p className="pl-5"><strong>{p.quantity.toLocaleString("en-US")}</strong> for sale</p>
        </>
      )}
      {p.profit != null && row(PROFIT, p.profit, "profit from crafting one", true)}
    </div>
  );
}

const Key = ({ color, dash, block, children }: { color: string; dash?: boolean; block?: boolean; children: ReactNode }) => (
  <span className="flex items-center gap-1.5">
    {block ? <span className="h-3 w-4 rounded-sm" style={{ background: color, opacity: 0.3 }} /> : <span className={`w-4 border-t-2 ${dash ? "border-dashed" : ""}`} style={{ borderColor: color }} />}
    {children}
  </span>
);

export function PriceChart({ id, avg7 }: { id: number; avg7: number | null }) {
  const { house } = useApp();
  const [range, setRange] = useState<Range>("7d");
  const [table, setTable] = useState(false);
  const { data, error, loading } = useApi<History>(house && `/api/items/${id}/history?house=${encodeURIComponent(house.id)}&range=${range}`);
  const points = data?.points ?? [];
  const daily = data?.daily ?? false;
  const span = points.length ? points.at(-1)!.t - points[0].t : 0;
  const tick = (t: number) => (span > 36 * 3600_000 ? when(t, true) : new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));
  const x = <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={tick} minTickGap={48} {...axis} />;
  const moneyAxis = (ticks: number[]) => <YAxis width={56} tickFormatter={short} ticks={ticks} domain={[ticks[0], ticks.at(-1)!]} {...axis} axisLine={false} />;
  const dot = points.length < 3 ? { r: 4, strokeWidth: 0 } : false;
  const line = (dataKey: keyof HistoryPoint, color: string, extra = {}) => (
    <Line dataKey={dataKey} stroke={color} strokeWidth={2} dot={dot && { ...dot, fill: color }} activeDot={{ r: 4, stroke: "#14110d", strokeWidth: 2 }} isAnimationActive={false} {...extra} />
  );
  const seen = points.flatMap((p) => (daily ? [p.low!, p.high!, p.avg7!, p.avg30!] : [p.market, p.min]));
  const priceTicks = points.length ? moneyTicks([...seen, ...(!daily && avg7 ? [avg7] : [])]) : [];
  const profits = points.flatMap((p) => (p.profit == null ? [] : [p.profit]));
  const grid = <CartesianGrid stroke="#2a231a" vertical={false} />;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {RANGES.map(([r, name]) => <button key={r} type="button" className="btn" aria-pressed={range === r} onClick={() => setRange(r)}>{name}</button>)}
        <button type="button" className="btn ml-auto" aria-pressed={table} onClick={() => setTable(!table)}>Table</button>
      </div>
      <Status error={error} loading={loading && !data} empty={!points.length}>No saved prices for this item in this period.</Status>
      {!!points.length && !error && (
        <div className={loading ? "opacity-60" : ""}>
          {table ? (
            <div className="max-h-80 overflow-auto">
              <table className="list">
                <thead>
                  <tr><th>{daily ? "Day" : "Time"}</th><th className="num">Market</th>{daily && <><th className="num">Low</th><th className="num">High</th></>}<th className="num">Cheapest</th><th className="num">For sale</th>{!!profits.length && <th className="num">Craft profit</th>}</tr>
                </thead>
                <tbody>
                  {points.toReversed().map((p) => (
                    <tr key={p.t}>
                      <td>{when(p.t, daily)}</td><td className="num"><Money value={p.market} /></td>
                      {daily && <><td className="num"><Money value={p.low} /></td><td className="num"><Money value={p.high} /></td></>}
                      <td className="num"><Money value={p.min} /></td><td className="num">{p.quantity.toLocaleString("en-US")}</td>
                      {!!profits.length && <td className="num"><Money value={p.profit} sign /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <div className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-soft">
                <Key color={MARKET}>{daily ? "Average that day" : "Market price"}</Key>
                {daily ? <><Key color={MARKET} block>Low to high that day</Key><Key color={SOFT} dash>7-day average</Key><Key color={MONTH}>30-day average</Key></>
                  : <><Key color={CHEAPEST}>Cheapest</Key>{avg7 && <Key color={SOFT} dash>7-day average, {formatMoney(avg7).split(" ").slice(0, 2).join(" ")}</Key>}</>}
              </div>
              <ResponsiveContainer width="100%" height={240}>
                <ComposedChart data={points} syncId={`item-${id}`} margin={margin} accessibilityLayer>
                  {grid}{x}{moneyAxis(priceTicks)}
                  <Tooltip content={(p) => <Hover active={p.active} payload={p.payload as never} daily={daily} />} cursor={{ stroke: "#8a6a33" }} isAnimationActive={false} />
                  {daily && <Area dataKey={(p: HistoryPoint) => [p.low, p.high]} stroke="none" fill={MARKET} fillOpacity={0.22} activeDot={false} isAnimationActive={false} />}
                  {!daily && avg7 && <ReferenceLine y={avg7} stroke={SOFT} strokeWidth={1.5} strokeDasharray="6 4" />}
                  {daily && line("avg30", MONTH)}
                  {daily && line("avg7", SOFT, { strokeWidth: 1.5, strokeDasharray: "6 4" })}
                  {!daily && line("min", CHEAPEST)}
                  {line("market", MARKET)}
                </ComposedChart>
              </ResponsiveContainer>
              {!!profits.length && (
                <>
                  <p className="mt-3 mb-1 text-xs text-soft">Profit from crafting one, at the material prices of that moment</p>
                  <ResponsiveContainer width="100%" height={130}>
                    <LineChart data={points} syncId={`item-${id}`} margin={margin} accessibilityLayer>
                      {grid}{x}{moneyAxis(moneyTicks([0, ...profits]))}
                      <Tooltip content={(p) => <Hover active={p.active} payload={p.payload as never} daily={daily} profitOnly />} cursor={{ stroke: "#8a6a33" }} isAnimationActive={false} />
                      <ReferenceLine y={0} stroke="#8a6a33" />
                      {line("profit", PROFIT)}
                    </LineChart>
                  </ResponsiveContainer>
                </>
              )}
              <p className="mt-3 mb-1 text-xs text-soft">Number for sale</p>
              <ResponsiveContainer width="100%" height={90}>
                <AreaChart data={points} syncId={`item-${id}`} margin={{ ...margin, top: 4 }} accessibilityLayer>
                  {grid}{x}
                  <YAxis width={56} tickCount={3} allowDecimals={false} tickFormatter={(n: number) => (n >= 10000 ? `${+(n / 1000).toFixed(1)}K` : n.toLocaleString("en-US"))} {...axis} axisLine={false} />
                  <Tooltip content={() => null} cursor={{ stroke: "#8a6a33" }} />
                  <Area dataKey="quantity" stroke={SOFT} strokeWidth={2} fill={SOFT} fillOpacity={0.1} dot={dot && { ...dot, fill: SOFT }} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </>
          )}
        </div>
      )}
    </div>
  );
}
