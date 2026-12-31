import { cpSync, existsSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { assets } from "@/db";
import { UserError } from "./ingest";
import { getSettings } from "./settings";

const GAME = "_forever_";
const ADDON = "MFBids";
/** What the addon was called before version 2, and the files it had. */
const OLD_ADDON = "ForeverScanner";
const OLD_FILES = ["ForeverScanner.toc", "ForeverScanner.lua"];

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** Accepts the World of Warcraft folder, or its _forever_ folder. */
function gameIn(folder: string): string | null {
  if (!folder) return null;
  const p = path.normalize(folder);
  if (path.basename(p).toLowerCase() === GAME && isDir(p)) return p;
  const inner = path.join(p, GAME);
  return isDir(inner) ? inner : null;
}

/** Forever's own folder: the one chosen in Settings, else the usual places on every drive. */
export function gameFolder(): string | null {
  const { wowPath } = getSettings();
  if (wowPath) return gameIn(wowPath);
  if (process.env.MF_BIDS_NO_DETECT === "1") return null;
  const places = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].filter((p): p is string => !!p).map((p) => path.join(p, "World of Warcraft"));
  for (const drive of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
    if (!existsSync(`${drive}:\\`)) continue;
    for (const sub of ["World of Warcraft", "Games\\World of Warcraft", "Program Files (x86)\\World of Warcraft", "Battle.net\\World of Warcraft"]) places.push(`${drive}:\\${sub}`);
  }
  for (const p of places) {
    const hit = gameIn(p);
    if (hit) return hit;
  }
  return null;
}

export function checkGameFolder(folder: string) {
  if (folder && !gameIn(folder)) throw new UserError("WoW Forever is not in that folder. Choose the folder named World of Warcraft.");
}

/** One SavedVariables folder per game account. */
export function savedFolders(game: string): string[] {
  const root = path.join(game, "WTF", "Account");
  if (!isDir(root)) return [];
  return readdirSync(root).map((a) => path.join(root, a, "SavedVariables")).filter(isDir);
}

/** EU or US, from the game's own settings file. */
export function gameRegion(game: string): string {
  try {
    const portal = /^SET portal "(\w+)"/im.exec(readFileSync(path.join(game, "WTF", "Config.wtf"), "utf8"))?.[1].toUpperCase();
    return portal && ["US", "EU", "KR", "TW"].includes(portal) ? portal : "EU";
  } catch {
    return "EU";
  }
}

const version = (folder: string) => {
  try {
    return /^## Version:\s*(\S+)/m.exec(readFileSync(path.join(folder, `${ADDON}.toc`), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
};
const bundled = () => assets("addon", ADDON);
export const addonFolder = (game: string) => path.join(game, "Interface", "AddOns", ADDON);

export function addonStatus(game: string | null) {
  return { installed: game ? version(addonFolder(game)) : null, available: version(bundled()) };
}

/** The old addon would show a second scan button. Only its own files go; its saved scans stay. */
function removeOldAddon(game: string) {
  const old = path.join(game, "Interface", "AddOns", OLD_ADDON);
  if (!isDir(old)) return;
  for (const f of OLD_FILES) rmSync(path.join(old, f), { force: true });
  if (!readdirSync(old).length) rmdirSync(old);
}

/** Copies the addon into the game. Only on the player's click. */
export function installAddon() {
  const game = gameFolder();
  if (!game) throw new UserError("WoW Forever was not found. Choose its folder first.");
  try {
    cpSync(bundled(), addonFolder(game), { recursive: true });
    removeOldAddon(game);
  } catch (e) {
    throw new UserError(`Windows did not allow the copy (${(e as NodeJS.ErrnoException).code ?? "error"}). Close the game and try again.`);
  }
  return addonStatus(game);
}
