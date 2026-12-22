/** The auction house keeps 5% of every sale. */
export const AH_CUT = 0.05;
/** The neutral (Blackwater) auction house keeps more. */
export const NEUTRAL_CUT = 0.15;
/** cut: share of the sale kept. deposit: expected lost deposits, as a share of what a vendor pays for the item. */
export type Fees = { cut: number; deposit: number };
export const DEFAULT_FEES: Fees = { cut: AH_CUT, deposit: 0 };
/** Deposits you can expect to lose before `count` items sell. At least 1 copper whenever a posting is expected to fail. */
export const depositCost = (vendorSell: number | null, count: number, fees: Fees) => (fees.deposit > 0 ? Math.max(1, Math.round((vendorSell ?? 0) * count * fees.deposit)) : 0);

export const DEAL_DISCOUNT = 0.2;
export const FLIP_MIN_RETURN = 0.15;
/** Counted in dates, so 4 means at least two full days: 28 hours can already touch 3 dates. */
export const MIN_HISTORY_DAYS = 4;

/** count: how many equal listings were added together; 1 when left out. */
export type Listing = { itemId: number; unitPrice: number; quantity: number; count?: number };
export type PriceSummary = { itemId: number; market: number; minBuyout: number; median: number | null; quantity: number; listings: number | null };
type Lot = Pick<Listing, "unitPrice" | "quantity">;

/** Average of the cheapest 15% of units, ignoring listings over 1.5x the cheapest. Same rule as Crafting Profit. */
export function marketValue(sorted: Lot[]): number {
  const total = sorted.reduce((n, l) => n + l.quantity, 0);
  const target = Math.max(1, Math.ceil(total * 0.15));
  let taken = 0;
  let spent = 0;
  for (const { unitPrice, quantity } of sorted) {
    if (taken > 0 && unitPrice > sorted[0].unitPrice * 1.5) break;
    const use = Math.min(quantity, target - taken);
    taken += use;
    spent += use * unitPrice;
    if (taken >= target) break;
  }
  return Math.round(spent / taken);
}

/** Middle unit on sale: half of all units cost this or less. */
export function medianPrice(sorted: Lot[]): number {
  const total = sorted.reduce((n, l) => n + l.quantity, 0);
  let seen = 0;
  for (const l of sorted) {
    seen += l.quantity;
    if (seen * 2 >= total) return Math.round(l.unitPrice);
  }
  return 0;
}

export function summarize(listings: Listing[]): PriceSummary[] {
  const byItem = new Map<number, Listing[]>();
  for (const l of listings) {
    if (!(l.unitPrice > 0) || !(l.quantity > 0)) continue; // bid-only
    const list = byItem.get(l.itemId);
    if (list) list.push(l);
    else byItem.set(l.itemId, [l]);
  }
  return [...byItem].map(([itemId, list]) => {
    list.sort((a, b) => a.unitPrice - b.unitPrice);
    return {
      itemId,
      market: Math.max(1, marketValue(list)),
      minBuyout: Math.max(1, Math.round(list[0].unitPrice)),
      median: Math.max(1, medianPrice(list)),
      quantity: list.reduce((n, l) => n + l.quantity, 0),
      listings: list.reduce((n, l) => n + (l.count ?? 1), 0),
    };
  });
}

export type FlagInput = {
  market: number;
  minBuyout: number;
  median: number | null;
  avg7: number | null;
  volatility: number | null;
  historyDays: number;
  vendorSell: number | null;
};

/**
 * deal: the cheapest one is 20%+ under its 7-day average.
 * flip: a deal that still returns 15%+ after the cut and deposits when resold at the median asking price or the 7-day average, whichever is lower.
 *   (Not the market price: one cheap posting pulls that down to itself.)
 * vendorFlip: the cheapest one costs less than a vendor pays for it.
 */
export function flags(p: FlagInput, fees: Fees = DEFAULT_FEES) {
  const isVendorFlip = p.vendorSell != null && p.vendorSell > p.minBuyout;
  if (p.avg7 == null || p.historyDays < MIN_HISTORY_DAYS) return { isDeal: false, isFlip: false, isVendorFlip, flipProfit: null };
  const isDeal = p.minBuyout <= p.avg7 * (1 - DEAL_DISCOUNT);
  const flipProfit = Math.floor(Math.min(p.avg7, p.median ?? p.market) * (1 - fees.cut)) - p.minBuyout - depositCost(p.vendorSell, 1, fees);
  const isFlip = isDeal && flipProfit >= p.minBuyout * FLIP_MIN_RETURN && (p.volatility ?? 1) <= 0.6;
  return { isDeal, isFlip, isVendorFlip, flipProfit };
}
