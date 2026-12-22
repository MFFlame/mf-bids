import type { AuctionFeed } from "../types";
import { blizzard } from "./blizzard";
import { mock } from "./mock";

/** Every live auction source, by the name stored in auction_houses.feed. */
export const feeds: Record<string, AuctionFeed> = { [blizzard.id]: blizzard, [mock.id]: mock };
