import { lastsText, perDayText, perHourText, ROUGH_HOURS, verdict } from "@/lib/demand";

/** How many sell per day, and in small text how that compares with the number for sale. */
export function SoldRate({ perDay, forSale, watched }: { perDay: number | null; forSale: number; watched: number }) {
  if (perDay == null) return <span className="text-soft" title="Known once sales are counted">Counting</span>;
  const v = verdict(forSale, perDay, watched);
  if (!perDay) return <span className="text-soft" title={v.tip}>None seen</span>;
  return (
    <span title={`${perHourText(perDay)}. What is for sale now lasts about ${lastsText(forSale / perDay)}`}>
      {watched < ROUGH_HOURS && "about "}{perDayText(perDay)}
      <span className={`block text-[13px] ${v.tone === "good" ? "text-good" : v.tone === "bad" ? "text-bad" : "text-soft"}`}>{v.label}</span>
    </span>
  );
}
