// Looks for new versions on GitHub Releases. Nothing is downloaded until the user presses the button.
import { app, shell } from "electron";
import electronUpdater from "electron-updater";

const RELEASES = "https://github.com/MFFlame/mf-bids/releases/latest";
const AGAIN_EVERY = 4 * 3600_000;

/** GitHub sends the notes as HTML. The page shows plain text, so nothing in them can run. */
export function plainNotes(notes) {
  const html = Array.isArray(notes) ? notes.map((n) => `${n.version}\n${n.note ?? ""}`).join("\n\n") : String(notes ?? "");
  const names = { lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", amp: "&" };
  return html
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<\/(p|li|h\d|ul|ol|div)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => (name ? (names[name.toLowerCase()] ?? all) : String.fromCodePoint(Math.min(0x10ffff, dec ? Number(dec) : parseInt(hex, 16)))))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 8000);
}

/** Short words for the usual problems; the log keeps the rest. */
export function plainError(e) {
  const text = String(e?.message ?? e);
  if (/ENOTFOUND|ERR_INTERNET|ERR_NAME|ECONN|ETIMEDOUT|ERR_NETWORK|ERR_CONNECTION/i.test(text)) return "No connection to GitHub. Check the internet and try again.";
  if (/404|No published versions|Cannot find latest/i.test(text)) return "No published version was found on GitHub yet.";
  if (/sha512|checksum|signature|not signed/i.test(text)) return "The download was damaged or changed, so it was not installed. Try again.";
  return "The update did not work. Try again later.";
}

export function startUpdater({ log, send, beforeRestart }) {
  const { autoUpdater } = electronUpdater;
  const portable = !!process.env.PORTABLE_EXECUTABLE_FILE;
  const feed = process.env.MF_BIDS_UPDATE_URL; // for testing against a folder on this PC
  let state = { phase: "idle" };
  let asked = false;
  let checking = false;
  const set = (next) => {
    state = { ...next, asked };
    send(state);
  };
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = { info: (m) => log(`update: ${m}`), warn: (m) => log(`update: ${m}`), error: (m) => log(`update: ${m}`), debug: () => {} };
  if (feed && /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(feed)) {
    autoUpdater.setFeedURL({ provider: "generic", url: feed });
    autoUpdater.forceDevUpdateConfig = true;
  }
  const usable = app.isPackaged || !!feed;
  autoUpdater.on("update-available", (i) => set({ phase: "available", version: i.version, notes: plainNotes(i.releaseNotes) }));
  autoUpdater.on("update-not-available", () => set({ phase: "none" }));
  autoUpdater.on("download-progress", (p) => set({ ...state, phase: "downloading", percent: p.percent }));

  async function check(byHand) {
    if (checking || ["downloading", "ready"].includes(state.phase)) return;
    asked = byHand;
    if (!usable) return set({ phase: "error", error: "Updates only work in the installed app." });
    checking = true;
    const known = state.phase === "available" ? state : null;
    if (byHand) set({ phase: "checking" });
    try {
      await autoUpdater.checkForUpdates();
    } catch (e) {
      log(`update check: ${e?.stack ?? e}`);
      set(known ?? { phase: "error", error: plainError(e) });
    } finally {
      checking = false;
    }
  }

  async function downloadAndRestart() {
    if (portable) return void shell.openExternal(RELEASES);
    if (!["available", "error"].includes(state.phase) || !state.version) return;
    const { version, notes } = state;
    set({ phase: "downloading", version, notes, percent: 0 });
    try {
      await autoUpdater.downloadUpdate();
      set({ phase: "ready", version, notes });
      setTimeout(() => {
        beforeRestart();
        autoUpdater.quitAndInstall(true, true); // installs without questions, then opens the new version
      }, 1200);
    } catch (e) {
      log(`update download: ${e?.stack ?? e}`);
      set({ phase: "error", version, notes, error: plainError(e) });
    }
  }

  setInterval(() => void check(false), AGAIN_EVERY);
  return { portable, state: () => state, check, downloadAndRestart };
}
