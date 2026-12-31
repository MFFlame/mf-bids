import { createHash } from "node:crypto";
import { existsSync, statSync, watch, type FSWatcher } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getDb } from "@/db";
import { writeAddonPrices } from "./addon-prices";
import { ADDON_FILES, readAddonFile, RULESETS, type AddonScan } from "./adapters/addons";
import { findOrAddHouse } from "./houses";
import { ingest, refreshHouse, UserError } from "./ingest";
import { depositRates, getSettings, setValue } from "./settings";
import { gameFolder, gameRegion, savedFolders } from "./wow-folder";

const MAX_BYTES = 200 * 1024 * 1024;
/** Auctionator keeps only the cheapest price, so it does not replace a fuller scan from about the same time. */
const FULLER_WITHIN = 3 * 3600_000;

type FileRow = { path: string; mtime: number; size: number; hash: string | null; read_at: number; result: string; ok: number };

async function saveScan(scan: AddonScan, region: string): Promise<string> {
  const db = getDb();
  const house = findOrAddHouse(scan.region ?? region, scan.realm ?? RULESETS.PvE, scan.faction ?? "Horde");
  const at = scan.takenAt.getTime();
  if (scan.source !== "forever-scanner") {
    const fuller = db.get("SELECT 1 FROM scan_sessions WHERE house_id = ? AND source IN ('blizzard', 'forever-scanner') AND taken_at BETWEEN ? AND ? LIMIT 1", house, at - FULLER_WITHIN, at + FULLER_WITHIN);
    if (fuller) return "a fuller scan from that time is already saved";
  }
  if (scan.deposits && JSON.stringify(scan.deposits) !== JSON.stringify(depositRates().rates)) setValue("measuredDeposits", scan.deposits);
  try {
    const r = await ingest(house, scan.data, { source: scan.source, complete: scan.complete, takenAt: scan.takenAt, refresh: false });
    refreshHouse(house);
    return `saved prices for ${r.items.toLocaleString("en-US")} items`;
  } catch (e) {
    if (e instanceof UserError && e.status === 409) return "already saved";
    throw e;
  }
}

/** Reads one addon file if it changed since last time, and saves every scan in it that is new. */
export async function readSavedFile(file: string, region: string): Promise<boolean> {
  const db = getDb();
  const s = statSync(file);
  const old = db.get<FileRow>("SELECT * FROM watched_files WHERE path = ?", file);
  const mtime = Math.floor(s.mtimeMs);
  if (old && old.mtime === mtime && old.size === s.size) return false;
  const note = (result: string, ok: boolean, hash: string | null) =>
    db.run(
      `INSERT INTO watched_files (path, mtime, size, hash, read_at, result, ok) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET mtime = excluded.mtime, size = excluded.size, hash = excluded.hash, read_at = excluded.read_at, result = excluded.result, ok = excluded.ok`,
      file, mtime, s.size, hash, Date.now(), result, ok,
    );
  if (s.size > MAX_BYTES) return note("The file is too big to read.", false, null), true;
  const bytes = await readFile(file);
  const hash = createHash("sha1").update(bytes).digest("hex");
  if (old?.hash === hash) return note(old.result, !!old.ok, hash), true; // the game rewrites unchanged files at every logout
  try {
    // Oldest first, so the newest scan ends up as the current prices.
    const scans = readAddonFile(path.basename(file), bytes.toString("latin1"), s.mtime).sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
    let last = /TradeSkillMaster/i.test(file) ? "No auction house scan in it. Current TradeSkillMaster versions do not save one." : "No auction house scan in it yet.";
    for (const scan of scans) last = await saveScan(scan, region);
    note(last[0].toUpperCase() + last.slice(1), true, hash);
  } catch (e) {
    note((e as Error).message, false, hash);
  }
  return true;
}

type State = { watchers: Map<string, FSWatcher>; timer?: NodeJS.Timeout; soon?: NodeJS.Timeout; busy?: Promise<void>; again?: boolean };
const store = globalThis as typeof globalThis & { __mfBidsWatcher?: State };
const state = (): State => (store.__mfBidsWatcher ??= { watchers: new Map() });

/** Looks at every known addon file once. Runs one at a time; a call during a run asks for one more. */
export async function checkFiles(): Promise<void> {
  const st = state();
  if (st.busy) {
    st.again = true;
    return st.busy;
  }
  st.busy = (async () => {
    do {
      st.again = false;
      const game = getSettings().watchAddons ? gameFolder() : null;
      const folders = game ? savedFolders(game) : [];
      follow(st, folders);
      for (const folder of folders)
        for (const name of ADDON_FILES) {
          const file = path.join(folder, name);
          if (!existsSync(file)) continue;
          // Still being written: the next look, a moment later, reads it.
          if (Date.now() - statSync(file).mtimeMs < 1000) {
            soon(st);
            continue;
          }
          await readSavedFile(file, gameRegion(game!)).catch((e: Error) => console.warn(`${name}: ${e.message}`));
        }
      // Also picks up the hourly prices, because this runs every 30 seconds.
      try {
        writeAddonPrices();
      } catch (e) {
        console.warn(`Prices for the addon: ${(e as Error).message}`);
      }
    } while (st.again);
  })().finally(() => (st.busy = undefined));
  return st.busy;
}

function soon(st: State) {
  clearTimeout(st.soon);
  st.soon = setTimeout(() => void checkFiles(), 1500);
}

/** Windows tells us about changes in these folders at once. */
function follow(st: State, folders: string[]) {
  for (const [folder, w] of st.watchers)
    if (!folders.includes(folder)) {
      w.close();
      st.watchers.delete(folder);
    }
  for (const folder of folders) {
    if (st.watchers.has(folder)) continue;
    try {
      const w = watch(folder, (_event, name) => {
        if (!name || ADDON_FILES.some((f) => String(name).toLowerCase().startsWith(f.toLowerCase()))) soon(st);
      });
      w.on("error", () => {
        w.close();
        st.watchers.delete(folder);
      });
      st.watchers.set(folder, w);
    } catch (e) {
      console.warn(`${folder}: ${(e as Error).message}`);
    }
  }
}

/** Watches the folders, and also looks every 30 seconds in case Windows missed a change or the game was just installed. */
export function startWatcher() {
  const st = state();
  clearInterval(st.timer);
  st.timer = setInterval(() => void checkFiles(), 30_000);
  void checkFiles();
}
export function stopWatcher() {
  const st = store.__mfBidsWatcher;
  if (!st) return;
  clearInterval(st.timer);
  clearTimeout(st.soon);
  for (const w of st.watchers.values()) w.close();
  store.__mfBidsWatcher = undefined;
}

export function watcherStatus() {
  const game = gameFolder();
  const files = getDb().all<FileRow>("SELECT * FROM watched_files ORDER BY read_at DESC LIMIT 20");
  return {
    folder: game, watching: store.__mfBidsWatcher?.watchers.size ?? 0,
    files: files.map((f) => ({ name: path.basename(f.path), changed: new Date(f.mtime).toISOString(), readAt: new Date(f.read_at).toISOString(), result: f.result, ok: !!f.ok })),
  };
}
