import type { TooltipLine } from "@/db";
import type { Listing, PriceSummary } from "../metrics";
import type { Lot } from "../sales";

/** What every auction source produces, wherever it came from. */
export type AuctionData = {
  /** Single listings. Prices per unit, in copper. */
  listings: Listing[];
  /** Already summarised prices, from exports that do not keep single listings. */
  summaries: PriceSummary[];
  /** Rows that name an item instead of giving its number; resolved against the item database. */
  named: { name: string; unitPrice: number; quantity: number }[];
  takenAt?: Date;
  skipped: number;
  /** Single auctions with their own numbers, when the source has them, and when the source made the list. Used to estimate sales. */
  lots?: Lot[];
  lotsAt?: Date;
};

export type FeedConfig = Record<string, string | number>;

/** A live auction source. Add one in feeds/ and list it in feeds/index.ts to support a new service. */
export interface AuctionFeed {
  id: string;
  label: string;
  /** Why the feed cannot run right now (e.g. missing key), or null when ready. */
  problem(): string | null;
  fetch(config: FeedConfig): Promise<AuctionData>;
}

/** A file format that can be uploaded. */
export interface AuctionParser {
  id: "csv" | "json" | "lua";
  matches(text: string): boolean;
  parse(text: string): AuctionData;
}

export type ItemRecord = {
  id: number;
  name: string;
  quality: string;
  icon?: string;
  tooltip?: TooltipLine[];
  itemLevel?: number;
  requiredLevel?: number;
  bindType?: string;
  vendorSell?: number;
  droppedBy?: string;
  dropChance?: number;
  from: string;
};

/** An item database. `null` = it has no such item; a thrown error = it could not be reached. */
export interface ItemDatabase {
  id: string;
  getItem(id: number): Promise<ItemRecord | null>;
}
