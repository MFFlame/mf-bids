/** Money is whole copper everywhere; these are the only places that turn it into text and back. */
export function splitMoney(copper: number) {
  const c = Math.abs(Math.round(copper));
  return { negative: copper < 0, gold: Math.floor(c / 10000), silver: Math.floor(c / 100) % 100, copper: c % 100 };
}

export function formatMoney(copper: number): string {
  const { negative, gold, silver, copper: c } = splitMoney(copper);
  const parts = [gold && `${gold.toLocaleString("en-US")}g`, silver && `${silver}s`, (c || (!gold && !silver)) && `${c}c`].filter(Boolean);
  return (negative ? "-" : "") + parts.join(" ");
}

/** "12g 34s 5c", "1.5g" or a plain number of copper. Returns null when it is not a price. */
export function parseMoney(text: unknown): number | null {
  if (text == null) return null;
  const t = String(text).trim().toLowerCase().replace(/,/g, "");
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t));
  const m = /^(?:(\d+(?:\.\d+)?)\s*g)?\s*(?:(\d+(?:\.\d+)?)\s*s)?\s*(?:(\d+)\s*c)?$/.exec(t);
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return Math.round(Number(m[1] ?? 0) * 10000 + Number(m[2] ?? 0) * 100 + Number(m[3] ?? 0));
}
