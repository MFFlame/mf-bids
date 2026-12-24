/**
 * The SQLite database, step by step. The number of steps already done is kept in PRAGMA user_version,
 * so an update only runs the new ones. Never change a step that was released: add a new one below.
 * Money is whole copper. Times are milliseconds since 1970 (UTC). Yes/no is 1/0.
 */
export const migrations: string[] = [
  `
  CREATE TABLE items (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, quality TEXT NOT NULL DEFAULT 'COMMON', category TEXT NOT NULL DEFAULT 'Miscellaneous', type TEXT, slot TEXT,
    classes TEXT, item_level INTEGER, required_level INTEGER, bind_type TEXT, stats TEXT, tooltip TEXT, icon_id INTEGER, vendor_sell INTEGER, vendor_buy INTEGER,
    unobtainable INTEGER NOT NULL DEFAULT 0 -- leftovers from raids Forever does not have
  );
  CREATE INDEX items_name ON items (lower(name));
  CREATE INDEX items_category ON items (category);
  CREATE INDEX items_slot ON items (slot);
  CREATE TABLE icons (id INTEGER PRIMARY KEY, image BLOB NOT NULL);

  -- kind: boss, mob, quest, vendor, trainer, container, node, other. Crafting is in recipes.
  CREATE TABLE item_sources (
    id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items (id) ON DELETE CASCADE, kind TEXT NOT NULL, name TEXT, location TEXT, chance REAL,
    side TEXT, note TEXT, price INTEGER, ref_id INTEGER
  );
  CREATE INDEX item_sources_item ON item_sources (item_id);

  CREATE TABLE recipes (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES items (id), profession TEXT NOT NULL, makes REAL NOT NULL DEFAULT 1,
    plan_item_id INTEGER, requires TEXT NOT NULL DEFAULT '[]', learn TEXT, unavailable_reason TEXT
  );
  CREATE INDEX recipes_item ON recipes (item_id);
  CREATE TABLE recipe_reagents (
    recipe_id INTEGER NOT NULL REFERENCES recipes (id) ON DELETE CASCADE, item_id INTEGER NOT NULL REFERENCES items (id), count INTEGER NOT NULL,
    PRIMARY KEY (recipe_id, item_id)
  ) WITHOUT ROWID;

  CREATE TABLE auction_houses (
    id TEXT PRIMARY KEY, region TEXT NOT NULL, realm TEXT NOT NULL, faction TEXT NOT NULL, feed TEXT, feed_config TEXT, is_sample INTEGER NOT NULL DEFAULT 0
  );

  -- One row per scan of one auction house.
  CREATE TABLE scan_sessions (
    id INTEGER PRIMARY KEY, house_id TEXT NOT NULL REFERENCES auction_houses (id) ON DELETE CASCADE, realm TEXT NOT NULL, faction TEXT NOT NULL,
    taken_at INTEGER NOT NULL, source TEXT NOT NULL, listings INTEGER NOT NULL, item_count INTEGER NOT NULL,
    complete INTEGER NOT NULL DEFAULT 1, -- a full scan: anything missing from it is not for sale
    UNIQUE (house_id, taken_at)
  );

  -- One row per item per scan. The scan holds the time, realm and faction; see the price_history view.
  CREATE TABLE price_snapshots (
    item_id INTEGER NOT NULL, session_id INTEGER NOT NULL REFERENCES scan_sessions (id) ON DELETE CASCADE,
    min_buyout INTEGER NOT NULL, market INTEGER NOT NULL, median INTEGER, quantity INTEGER NOT NULL, listings INTEGER,
    craft_cost INTEGER, craft_profit INTEGER, flip_profit INTEGER,
    PRIMARY KEY (item_id, session_id)
  ) WITHOUT ROWID;
  CREATE INDEX price_snapshots_session ON price_snapshots (session_id);

  CREATE VIEW price_history AS
    SELECT p.item_id, s.house_id, s.realm, s.faction, s.taken_at, p.min_buyout, p.market, p.median, p.quantity, p.listings,
      p.craft_cost, p.craft_profit, CASE WHEN p.craft_cost > 0 THEN 1.0 * p.craft_profit / p.craft_cost END AS craft_margin, p.flip_profit, p.session_id
    FROM price_snapshots p JOIN scan_sessions s ON s.id = p.session_id;

  -- One row per item per UTC day, kept for good. Old scans can be thinned out without losing the trend.
  CREATE TABLE price_daily (
    house_id TEXT NOT NULL REFERENCES auction_houses (id) ON DELETE CASCADE, item_id INTEGER NOT NULL, day TEXT NOT NULL,
    avg_market REAL NOT NULL, variance REAL NOT NULL, low INTEGER NOT NULL, high INTEGER NOT NULL, min_buyout INTEGER NOT NULL, avg_quantity REAL NOT NULL, points INTEGER NOT NULL,
    craft_profit REAL, craft_cost REAL, craft_points INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (house_id, item_id, day)
  ) WITHOUT ROWID;

  -- The newest price of everything for sale, rebuilt after each scan so searching stays fast.
  CREATE TABLE current_prices (
    house_id TEXT NOT NULL REFERENCES auction_houses (id) ON DELETE CASCADE, item_id INTEGER NOT NULL, taken_at INTEGER NOT NULL,
    market INTEGER NOT NULL, min_buyout INTEGER NOT NULL, median INTEGER, quantity INTEGER NOT NULL, listings INTEGER, avg_7d INTEGER, avg_30d INTEGER,
    volatility REAL, history_days INTEGER NOT NULL DEFAULT 0, is_deal INTEGER NOT NULL DEFAULT 0, is_flip INTEGER NOT NULL DEFAULT 0, is_vendor_flip INTEGER NOT NULL DEFAULT 0,
    flip_profit INTEGER,
    PRIMARY KEY (house_id, item_id)
  ) WITHOUT ROWID;

  CREATE TABLE watchlists (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE watchlist_items (
    id INTEGER PRIMARY KEY, watchlist_id INTEGER NOT NULL REFERENCES watchlists (id) ON DELETE CASCADE, house_id TEXT NOT NULL REFERENCES auction_houses (id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items (id), buy_below INTEGER, sell_above INTEGER, UNIQUE (watchlist_id, house_id, item_id)
  );
  CREATE TABLE alerts (
    id INTEGER PRIMARY KEY, watchlist_item_id INTEGER NOT NULL REFERENCES watchlist_items (id) ON DELETE CASCADE, kind TEXT NOT NULL, price INTEGER NOT NULL,
    target INTEGER NOT NULL, created_at INTEGER NOT NULL, ended_at INTEGER, seen INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX alerts_item ON alerts (watchlist_item_id);

  CREATE TABLE http_cache (key TEXT PRIMARY KEY, status INTEGER NOT NULL, body TEXT NOT NULL, fetched_at INTEGER NOT NULL);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  -- Addon files the watcher has dealt with, so the same scan is not read twice.
  CREATE TABLE watched_files (path TEXT PRIMARY KEY, mtime INTEGER NOT NULL, size INTEGER NOT NULL, hash TEXT, read_at INTEGER NOT NULL, result TEXT NOT NULL, ok INTEGER NOT NULL);
  `,
  `
  -- Estimated sales, from auctions that disappeared between two scans (see lib/sales.ts).
  CREATE TABLE last_lots (house_id TEXT PRIMARY KEY REFERENCES auction_houses (id) ON DELETE CASCADE, taken_at INTEGER NOT NULL, lots BLOB NOT NULL);
  CREATE TABLE sales_watched (house_id TEXT NOT NULL REFERENCES auction_houses (id) ON DELETE CASCADE, day TEXT NOT NULL, hours REAL NOT NULL, PRIMARY KEY (house_id, day)) WITHOUT ROWID;
  CREATE TABLE sales_daily (
    house_id TEXT NOT NULL REFERENCES auction_houses (id) ON DELETE CASCADE, day TEXT NOT NULL, item_id INTEGER NOT NULL, sold INTEGER NOT NULL,
    PRIMARY KEY (house_id, day, item_id)
  ) WITHOUT ROWID;
  `,
  `
  -- The player's own characters. The lists are JSON; recipes holds keys from lib/characters.ts, because recipe ids change with the catalog.
  CREATE TABLE characters (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, class TEXT NOT NULL, level INTEGER NOT NULL, professions TEXT NOT NULL DEFAULT '[]',
    upgrades INTEGER NOT NULL DEFAULT 1, stats TEXT NOT NULL DEFAULT '[]', recipes TEXT NOT NULL DEFAULT '[]'
  );
  `,
  `
  -- The profession skill a recipe needs. skill_about: only roughly known. trainer: any trainer teaches it, or it is known from the start.
  ALTER TABLE recipes ADD COLUMN skill INTEGER;
  ALTER TABLE recipes ADD COLUMN skill_about INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE recipes ADD COLUMN trainer INTEGER NOT NULL DEFAULT 0;
  -- {"Alchemy": 225}. Characters from version 1.4.0 have none until they are saved again.
  ALTER TABLE characters ADD COLUMN skills TEXT NOT NULL DEFAULT '{}';
  `,
  `
  -- JSON (see Armory in lib/characters.ts), for characters found on Blizzard's armory. Null when filled in by hand.
  ALTER TABLE characters ADD COLUMN armory TEXT;
  `,
];
