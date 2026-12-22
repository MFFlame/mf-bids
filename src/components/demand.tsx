import { ROUGH_HOURS, lastsText, perDayText, perHourText, verdict } from "@/lib/demand";

const TONE = { good: "border-good/60 text-good", ok: "border-trim text-text", bad: "border-bad/60 text-bad" };

/** How many sell per day, and per hour underneath. */
export function SoldRate({ perDay, watched }: { perDay: number | null; watched: number }) {
  if (perDay == null) return <span className="text-soft">counting</span>;
  if (perDay === 0) return <span className="text-soft">none seen</span>;
  if (watched < ROUGH_HOURS) return <>about {perDayText(perDay)} a day<span className="block text-xs text-soft">{Math.round((perDay * watched) / 24).toLocaleString("en-US")} seen in {Math.max(1, Math.round(watched))} h</span></>;
  return <>{perDayText(perDay)} a day<span className="block text-xs text-soft">{perHourText(perDay)}</span></>;
}

/** Offer against demand: a verdict, and how long the stock lasts. */
export function Demand({ forSale, perDay, watched }: { forSale: number; perDay: number | null; watched: number }) {
  if (perDay == null) return <span className="text-soft" title="Known once sales are counted">-</span>;
  const v = verdict(forSale, perDay, watched);
  return (
    <span title={v.tip}>
      <span className={`rounded border px-1.5 py-0.5 text-xs whitespace-nowrap ${TONE[v.tone]}`}>{v.label}</span>
      {!!perDay && <span className="mt-1 block text-xs text-soft">stock lasts {lastsText(forSale / perDay)}</span>}
    </span>
  );
}
