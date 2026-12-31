# From web app to Windows app

How MF Bids 0.1 (a local website with PostgreSQL) became MF Bids 1.0 (a desktop app with SQLite), and how to release it.

## Why Electron and not Tauri

The whole backend is TypeScript running in Node: the price rules, file readers, Blizzard feed and API. Electron ships Node, with SQLite built in, so all of that runs unchanged inside the app.

Tauri would need the backend rewritten in Rust, or a second Node program packed next to it, plus Rust and several GB of Microsoft build tools. Its benefit is a smaller download. Electron's cost is a setup file of about 115 MB.

## The steps

All of these are done.

| Step | What changed | Where |
| --- | --- | --- |
| 1. Storage | PostgreSQL and Drizzle replaced by SQLite in one file. The database updates itself at start, after making a copy | `src/db/migrations.ts`, `src/db/index.ts` |
| 2. Old data | Version 0.1's data moved over; `data/pg` is only read | `scripts/migrate-from-0.1.ts` |
| 3. History | Every scan stores the craft cost, craft profit and flip profit. Daily low, high and averages are kept for good | `src/lib/ingest.ts`, `src/lib/queries.ts` |
| 4. Costs | 5% cut (15% on the neutral auction house) and lost deposits | `src/lib/metrics.ts`, `src/lib/craft.ts` |
| 5. Scans from the game | The MF Bids addon (first called ForeverScanner), and a watcher that reads its file | `addon/`, `src/lib/watcher.ts`, `src/lib/adapters/addons.ts` |
| 6. Window | Electron starts the server on this PC only and shows it | `electron/`, `scripts/prepare-desktop.mjs`, `electron-builder.yml` |
| 7. Updates | Check at start and by button, notes, one click to install | `electron/updater.mjs`, `src/components/updates.tsx` |
| 8. Releases | A tag builds, signs and publishes | `.github/workflows/release.yml` |

Kept as it was: the item catalog, the pages and their look, the market price, deal and craft-or-buy rules, and the API addresses.

## Build the .exe on this PC

Node.js 24 or newer is needed. This folder has its own copy, so the first two lines are enough to use it. In PowerShell:

```powershell
cd "O:\MF Bids"
$env:Path = "O:\MF Bids\.tools\node;$env:Path"
npm ci
npm test
npm run dist
```

The files land in `release`:

- `MF-Bids-Setup-1.1.0.exe`: the installer. This is the one for friends, because it can update itself.
- `MF-Bids-Portable-1.1.0.exe`: runs without installing. It tells you about updates but cannot install them.
- `latest.yml` and the `.blockmap`: what the updater reads.

## Publish the first release

Once only:

1. Install Git. Close PowerShell afterwards and open it again.

   ```powershell
   winget install --id Git.Git -e
   ```

2. Make an empty **public** repository named `mf-bids` at <https://github.com/new>. Add no README, .gitignore or license there. Public, because the app must be able to read the releases without a password.

3. Upload the code. `git status` must not list `.env.local`, `data/local` or `data/pg`.

   ```powershell
   cd "O:\MF Bids"
   git init -b main
   git config user.name "MFFlame"
   git config user.email "MFFlame@users.noreply.github.com"
   git add .
   git status
   git commit -m "MF Bids 1.1.0"
   git remote add origin https://github.com/MFFlame/mf-bids.git
   git push -u origin main
   ```

   The first push opens the browser to sign in to GitHub.

4. Publish. The tag starts the build.

   ```powershell
   git tag v1.1.0
   git push origin v1.1.0
   ```

5. Watch it at <https://github.com/MFFlame/mf-bids/actions>. When it is green, the download is at <https://github.com/MFFlame/mf-bids/releases/latest>.

## Publish an update

1. Add a part on top of `CHANGELOG.md`, for example `## 1.2.0`, with what is new.
2. Then:

   ```powershell
   cd "O:\MF Bids"
   git add .
   git commit -m "MF Bids 1.2.0"
   git push
   git tag v1.2.0
   git push origin v1.2.0
   ```

The version number comes from the tag. Installed apps see the update at their next start, or within 4 hours while open.

## Signing

The workflow signs the `.exe` files when the repository has these secrets (Settings, Secrets and variables, Actions):

- `CSC_LINK`: a Windows code signing certificate (.pfx) as base64 text
- `CSC_KEY_PASSWORD`: its password

Such a certificate costs money every year. Without one, Windows shows "Windows protected your PC" the first time somebody runs the setup; they click **More info**, then **Run anyway**. The app still checks every update against the checksum in `latest.yml`, and each release carries GitHub's own signed proof that it was built from this code.

## The database

`%APPDATA%\MF Bids\mf-bids.db`. Updates and uninstalling leave it alone.

| Table | One row for |
| --- | --- |
| `items` | an item |
| `item_sources` | a place an item comes from |
| `scan_sessions` | a scan: time, realm, faction, where it came from |
| `price_snapshots` | an item in a scan: cheapest, market, median, number for sale, craft cost, craft profit, flip profit |
| `price_daily` | an item on a day: average, low, high, average craft profit |
| `price_history` (view) | `price_snapshots` with the scan's time, realm and faction, and the craft margin |

The other tables hold recipes, icons, current prices, watchlists, alerts and settings.

To change the database later, add a new entry at the end of the list in `src/db/migrations.ts`. Never change one that was released.
