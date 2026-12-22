// The desktop window. It starts MF Bids' own server on this PC only, shows it, and keeps the app up to date.
import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, utilityProcess } from "electron";
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { startUpdater } from "./updater.mjs";

const HOST = "127.0.0.1";
const PORT = 8771; // kept the same when free, so the page remembers its choices
const root = import.meta.dirname;
const resources = app.isPackaged ? path.join(process.resourcesPath, "server") : path.join(root, "..", "build", "server");
/** Links the app may open in the normal browser. */
const OUTSIDE = new Set(["www.wowhead.com", "develop.battle.net", "github.com"]);

// Always the same folder, so an update finds the old data. MF_BIDS_DATA is for testing.
const data = process.env.MF_BIDS_DATA ?? path.join(app.getPath("appData"), "MF Bids");
app.setPath("userData", data);
app.setPath("sessionData", path.join(data, "browser"));
app.setAppUserModelId("com.mfflame.mfbids");

const logFile = path.join(data, "mf-bids.log");
function log(text) {
  try {
    mkdirSync(data, { recursive: true });
    if (existsSync(logFile) && statSync(logFile).size > 2_000_000) renameSync(logFile, logFile + ".old");
    appendFileSync(logFile, `${new Date().toISOString()} ${text.trimEnd()}\n`);
  } catch {
    // a full disk must not stop the app
  }
}

const freePort = (port) =>
  new Promise((resolve) => {
    const s = createServer();
    s.once("error", () => resolve(port ? freePort(0) : 0));
    s.listen(port, HOST, () => {
      const got = s.address().port;
      s.close(() => resolve(got));
    });
  });

let win;
let server;
let origin;
let quitting = false;

async function startServer() {
  const port = await freePort(PORT);
  origin = `http://${HOST}:${port}`;
  const env = { ...process.env, NODE_ENV: "production", HOSTNAME: HOST, PORT: String(port), MF_BIDS_DATA: data, MF_BIDS_ASSETS: path.join(resources, "assets"), NEXT_TELEMETRY_DISABLED: "1" };
  let lastLines = "";
  const child = utilityProcess.fork(path.join(resources, "server.js"), [], { cwd: resources, env, stdio: "pipe", serviceName: "MF Bids server" });
  server = child;
  for (const s of [child.stdout, child.stderr])
    s?.on("data", (d) => {
      lastLines = (lastLines + d).slice(-2000);
      log(String(d));
    });
  let ended = false;
  let failed = false;
  child.once("exit", (code) => {
    ended = true;
    if (quitting) return;
    log(`The server stopped (${code}).`);
    dialog.showErrorBox("MF Bids stopped", `Start it again. If this keeps happening, this file says why:\n${logFile}\n\n${lastLines.slice(-600)}`);
    app.exit(1);
  });
  // The first start fills the database, which takes a few seconds.
  for (let i = 0; i < 600 && !ended; i++) {
    try {
      const r = await fetch(`${origin}/api/status`, { signal: AbortSignal.timeout(60_000) });
      if (r.ok && (await r.json()).app === "mf-bids") return;
      failed = r.status >= 500;
    } catch {
      // not listening yet
    }
    if (failed) throw new Error("The price database could not be opened.");
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!ended) throw new Error("The server did not start.");
}

function openOutside(url) {
  if (!URL.canParse(url)) return;
  const u = new URL(url);
  if (u.protocol === "https:" && OUTSIDE.has(u.host)) void shell.openExternal(u.href);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 420, minHeight: 500, backgroundColor: "#14110d", title: "MF Bids", autoHideMenuBar: true,
    webPreferences: { preload: path.join(root, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (origin && URL.canParse(url) && new URL(url).origin === origin) return;
    e.preventDefault();
    openOutside(url);
  });
  win.on("closed", () => (win = undefined));
  void win.loadFile(path.join(root, "loading.html"));
}

/** Only our own page may use the buttons below. */
function handle(channel, fn) {
  ipcMain.handle(channel, (e, ...args) => {
    if (!origin || !e.senderFrame || new URL(e.senderFrame.url).origin !== origin) throw new Error("Not allowed.");
    return fn(...args);
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on("before-quit", () => {
    quitting = true;
    server?.kill();
  });
  app.on("window-all-closed", () => app.quit());

  void app.whenReady().then(async () => {
    // Keep copy, paste, reload and zoom, without showing a menu bar.
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: "editMenu" }, { role: "viewMenu" }]));
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, answer) => answer(false));
    createWindow();
    handle("app:choose-folder", async () => (await dialog.showOpenDialog(win, { title: "Choose the World of Warcraft folder", properties: ["openDirectory"] })).filePaths[0] ?? null);
    handle("app:choose-file", async (kind) => {
      const filters = kind === "key" ? [{ name: "Key file", extensions: ["json"] }] : [{ name: "Price database", extensions: ["db"] }];
      return (await dialog.showOpenDialog(win, { title: "Choose a file", properties: ["openFile"], filters })).filePaths[0] ?? null;
    });
    const updater = startUpdater({ log, send: (state) => win?.webContents.send("update:state", state), beforeRestart: () => { quitting = true; server?.kill(); } });
    handle("update:state", () => updater.state());
    handle("update:check", () => updater.check(true));
    handle("update:install", () => updater.downloadAndRestart());
    ipcMain.on("app:info", (e) => (e.returnValue = { version: app.getVersion(), portable: updater.portable }));
    try {
      await startServer();
      await win?.loadURL(origin);
      void updater.check(false);
    } catch (e) {
      if (quitting) return;
      log(String(e?.stack ?? e));
      dialog.showErrorBox("MF Bids could not start", `${e?.message ?? e}\n\nThis file says why:\n${logFile}`);
      app.exit(1);
    }
  });
}
