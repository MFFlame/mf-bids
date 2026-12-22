import { readFileSync } from "node:fs";
import { assets } from "@/db";
import type { Listing } from "../../metrics";
import type { AuctionFeed } from "../types";

/** Same seed, same numbers, so the demo and the tests are repeatable. */
export function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** [item id, real price on 22 Dec 2026, units on sale] */
let base: [number, number, number][] | undefined;
export const samplePrices = () => (base ??= JSON.parse(readFileSync(assets("data", "sample-prices.json"), "utf8")) as [number, number, number][]);

/** Made-up listings around a real price: slow drift, a weekend bump, noise and the odd cheap posting. */
export function sampleListings(at: Date): Listing[] {
  const hour = Math.floor(at.getTime() / 3600_000);
  const day = hour / 24;
  const weekend = [0, 6].includes(at.getUTCDay()) ? 0.05 : 0;
  return samplePrices().flatMap(([itemId, price, units]) => {
    const own = random(itemId); // stays the same for this item
    const now = random(itemId * 7919 + hour); // changes every hour
    const phase = own() * Math.PI * 2;
    const swing = 0.05 + own() * 0.15;
    const level = price * (1 + swing * Math.sin(day / 2.3 + phase) + weekend + (now() - 0.5) * 0.06);
    const bargain = now() < 0.06 ? 0.55 + now() * 0.15 : 1;
    const total = Math.max(1, Math.round(units * (0.7 + now() * 0.6)));
    const posts = Math.min(total, 1 + Math.floor(now() * 12));
    return Array.from({ length: posts }, (_, n) => ({
      itemId,
      quantity: Math.max(1, Math.floor(total / posts)),
      unitPrice: Math.max(1, Math.round(level * (n === 0 ? bargain : 1 + (n / posts) * 0.4 * now()))),
    }));
  });
}

export const mock: AuctionFeed = {
  id: "mock",
  label: "Sample data (made up)",
  problem: () => null,
  fetch: async () => ({ listings: sampleListings(new Date()), summaries: [], named: [], skipped: 0, takenAt: new Date() }),
};
