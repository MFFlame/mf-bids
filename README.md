# MF Bids

Auction house prices, price history, item sources and crafting profit for World of Warcraft Forever. A Windows app that keeps everything on your own PC.

## Install

1. Download **MF-Bids-Setup** from the [newest release](https://github.com/MFFlame/mf-bids/releases/latest) and open it.
2. If Windows says "Windows protected your PC", click **More info**, then **Run anyway**. It says that because the app has no paid certificate.
3. Open **Settings** in the app and choose where prices come from. You can use both:
   - **From the game:** click **Install the addon**, and restart WoW. At the auction house, click **Scan**, wait until it says it saved, and type `/reload`.
   - **From Blizzard:** add a free Blizzard key. Prices then arrive every hour while the app is open.

### The addon in the game

The addon also works on its own, without the app and without a Blizzard key.

- **Tooltips** show the market price, the cheapest one, the 7-day average, and whether it is a deal.
- `/mfbids` opens the window: search items, or see which crafts make a profit. `/mfbids linen` searches at once, `/mfbids craft` opens crafting.
- Open your profession window once, and **Only what I know** shows just your own recipes.
- The **minimap button** opens the window anywhere, with the prices of your last scan. Drag it to move it; `/mfbids minimap` hides it.
- **Scan** above the auction house, or `/fscan`, gets new prices.

With the app installed, the addon also gets the app's prices and longer history, at every `/reload` or login.

New versions show up in a bar at the top of the app. **Download & Restart** does the rest. Your prices and watchlists stay.

## For developers

You need [Node.js](https://nodejs.org) 24 or newer.

| Command | What it does |
| --- | --- |
| `npm ci` | Get the building blocks |
| `npm run dev` | The pages in a browser, at <http://127.0.0.1:8770>. Data goes in `data/local` |
| `npm run desktop` | The desktop app, without making an installer |
| `npm run dist` | The installer and the portable .exe, in `release` |
| `npm test`, `npm run typecheck` | The checks |

[MIGRATION.md](MIGRATION.md) explains how the app was moved to the desktop, the database, and how to publish a release.

```
electron/            the window, updates and the bridge to the page
addon/MFBids         the game addon; Catalog.lua is made by `npm run addon:catalog`
data/                the bundled items, recipes, icons and demo prices
scripts/             packing, release notes, moving data from version 0.1
tools/catalog/       rebuilds the item catalog (needs Python): collect.py gets the data, skills.py the recipe skill levels, export.py writes the files
src/db/              SQLite: opening it and its migrations
src/lib/adapters/    feeds (Blizzard, demo), file readers (CSV, JSON, Lua, addons), item databases
src/lib/ingest.ts    saves scans, averages, flags, alerts, hourly prices
src/lib/watcher.ts   watches the addon files
src/lib/metrics.ts   market price, median, fees, deal and flip rules
src/lib/craft.ts     craft-or-buy arithmetic
src/lib/queries.ts   everything the pages read
src/app/             the pages and the API
tests/
```

## API

| Address | What it gives |
| --- | --- |
| `GET /api/houses` | Auction houses and filter choices. `POST` adds one |
| `GET /api/items` | Search: `q` (name, number or Wowhead link), `category`, `slot`, `class`, `profession`, `kind` (crafted, materials, recipes), `quality`, `flag` (deal, flip, vendor), `listed`, `sort`, `dir`, `page`, `size` |
| `GET /api/items/[id]` | Details, prices, sources, craft or buy |
| `GET /api/items/[id]/history` | Chart data: `range` = 24h, 7d, 30d or all |
| `POST /api/items/[id]/refresh` | Look the item up on Wowhead |
| `GET /api/ah/snapshots` | Saved scans. `POST` adds one, as a form with `file`, or JSON with `data` |
| `POST /api/ah/fetch` | Get live prices now |
| `GET /api/margins` | Crafts by profit: `profession`, `class`, `q`, `craftMaterials`, `reliable`, `minProfit`, `sort`, `limit` |
| `/api/settings`, `/api/addon`, `/api/import` | Settings, installing the addon, adding older prices |
| `/api/watchlists`, `/api/watch-items`, `/api/alerts` | Watchlists, targets and alerts |

All of them take `house` (an auction house's id). Money is always in copper.

## Uploading a scan

- **CSV:** the first line names the columns, for example `item_id,unit_price,quantity`. `name` works instead of `item_id`, and prices can be copper or `12g 50s`.
- **JSON:** a list of rows with the same names, or Blizzard's own auction format.
- **Lua:** an addon's SavedVariables file: MFBids, Auctionator, or any other that stores prices as readable tables. The file is only read, never run.

Tick "whole auction house" only for full scans: items missing from it then count as not for sale.

## What the numbers mean

- **Market price:** average of the cheapest 15% of units, ignoring anything over 1.5 times the cheapest.
- **7 and 30-day averages:** the average of each day's average.
- **Price swings:** how far prices usually are from the 30-day average.
- **Deal:** the cheapest one is at least 20% below its 7-day average. Needs prices saved on at least 4 different days.
- **Flip:** a deal that still returns 15% or more after the cut and lost deposits, reselling at the median asking price or the 7-day average, whichever is lower.
- **Vendor flip:** costs less than a vendor pays for it.
- **Lost deposits:** a posting that runs out loses its deposit; one that sells gets it back. By default the app counts on one lost 24-hour deposit per sale. Change it under Settings.
- **vs last week:** today's crafting profit against its average over the 7 days before.

Every scan is kept for 8 days, then one per 6 hours up to 35 days, then each day's average, low and high for good.

## Assumptions and limits

**Live auction house**
- Blizzard's official API needs a free key. Everybody uses their own. The key is saved as plain text in `%APPDATA%\MF Bids\blizzard-key.json` and only sent to Blizzard. It is not part of the app or of this repository.
- Forever has no realm names there: auctions are grouped by ruleset number and auction house number. EU Normal Horde is ruleset 2, auction house 114. For any other one you need its numbers.
- Blizzard shows what is for sale, not what was sold. "For sale" is the number listed, not sales volume, and a listed price is not a promise that it sells.
- It is refreshed hourly, and only while the app is running.

**Item database**
- Wowhead blocks programs from reading its full pages, and MF Bids does not get around that. It uses Wowhead's public tooltip service only: at most one request a second, each reply kept for two weeks, and a pause if Wowhead refuses. That gives the name, text, quality, icon and one drop source.
- Vendors, quests and other drops come from the bundled catalog, collected on 21 Dec 2026. Vendor prices are only filled in for common trade supplies. No chest or gathering spots are in it yet, although the app can show them.
- About 1,000 of the 2,302 recipes have no exact source yet.
- Blizzard's item list still holds gear from Classic raids that Forever does not have. The app hides what it recognises. Raid loot comes from Method.gg and Wowhead.
- With no internet, or with `MF_BIDS_OFFLINE=1`, everything runs on saved data.

**The addon**
- It uses the game's own full scan, only when you click its button or type `/fscan`. The game allows one per account every 15 minutes, shared with other addons.
- The game writes addon data to disk only on `/reload` or logout, so the app cannot see a scan before that.
- The app writes its prices to `AppData.lua` in the addon's folder. That file holds prices only, never a key.
- Without the app, averages come from your own scans of the last 14 days, and a deal needs scans on 4 different days.
- Item names are in English, so searching needs English words.
- Before version 2 the addon was called ForeverScanner. Installing the new one removes it; its saved scans are still read.
- The addon loads and learns recipes in the real game. Its full scan has only been tested in a simulation of the game's functions.
- Other players report that a full scan can miss some stackable goods.
- Auctionator is read too, but it only stores the cheapest price, so it is skipped when a fuller scan is close in time.
- TradeSkillMaster no longer saves its scans in its file. Files from old versions are read.

**Crafting**
- Crafting cooldowns (Mooncloth, transmutes) are not counted.
- Deposit rates for Forever are not published. The app starts with 15, 30 and 60% of the vendor price for 12, 24 and 48 hours, and replaces them with what the addon measures in the game.

**Safety**
- The app only answers this PC, and it refuses requests from other websites.

## Credits

Item data and tooltips: Wowhead. Prices and icons: Blizzard Entertainment. Recipe sources: Warcraft Wiki (CC BY-SA) and wow-professions.com. Raid loot: Method.gg. Recipe skill levels: LibCrafts (MIT, by refaim) and the game tables on wago.tools. Not affiliated with any of them.
