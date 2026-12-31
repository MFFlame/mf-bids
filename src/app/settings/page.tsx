"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useApp } from "@/components/shell";
import { ago, api, Check, Panel, Select, Status, useApi } from "@/components/ui";
import { CheckForUpdates, useDesktop } from "@/components/updates";
import type { Settings } from "@/lib/settings";

type Info = {
  settings: Settings;
  deposits: { rates: [number, number, number]; measured: boolean };
  key: { ready: boolean; saved: boolean };
  dataFolder: string;
  watcher: { folder: string | null; watching: number; files: { name: string; changed: string; readAt: string; result: string; ok: boolean }[] };
  addon: { installed: string | null; available: string | null };
};
type Say = [string, boolean] | undefined;

export default function SettingsPage() {
  const { changed } = useApp();
  const { desktop } = useDesktop();
  const { data, error, reload } = useApi<Info>("/api/settings");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<Record<string, Say>>({});

  /** Runs one action, and shows how it went inside its own box. */
  const run = async (box: string, job: () => Promise<string>) => {
    setBusy(box);
    setMsg((m) => ({ ...m, [box]: undefined }));
    let say: Say;
    try {
      say = [await job(), true];
    } catch (e) {
      say = [(e as Error).message, false];
    }
    setMsg((m) => ({ ...m, [box]: say }));
    setBusy("");
    reload();
    changed();
  };
  const save = (box: string, change: Partial<Settings>, done = "Saved.") => run(box, async () => (await api("/api/settings", "PUT", change), done));
  const note = (box: string) => msg[box] && <p role="status" className={`mt-3 ${msg[box]![1] ? "text-good" : "text-bad"}`}>{msg[box]![0]}</p>;

  if (!data) return <Status error={error} loading={!error} />;
  const { settings: s, watcher, addon, key, deposits } = data;
  const rate = deposits.rates[{ 12: 0, 24: 1, 48: 2 }[s.postHours]];
  return (
    <div className="space-y-6">
      <h1 className="heading text-[21px]">Settings</h1>
      <Panel title="Updates"><CheckForUpdates /></Panel>
      <div className="grid items-start gap-x-10 gap-y-6 md:grid-cols-2">
        <Panel title="Prices from the game" note="With the MF Bids addon. No Blizzard key needed">
          <p className={watcher.folder ? "" : "text-bad"}>{watcher.folder ? <>WoW Forever: <span className="break-all">{watcher.folder}</span></> : "WoW Forever was not found. Choose the folder named World of Warcraft."}</p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <PathInput button={watcher.folder ? "Change folder" : "Choose folder"} hint="C:\Program Files (x86)\World of Warcraft" pick={desktop?.chooseFolder} disabled={!!busy} onPath={(wowPath) => save("game", { wowPath }, "Folder saved.")} />
            <button type="button" className="btn" disabled={!!busy || !watcher.folder || addon.installed === addon.available} onClick={() => run("game", async () => (await api("/api/addon", "POST"), "Addon installed. Restart WoW if it is open, so it sees the addon."))}>
              {addon.installed === addon.available && addon.installed ? "Addon installed" : addon.installed ? "Update the addon" : "Install the addon"}
            </button>
          </div>
          <Check label="Read new scans by itself" checked={s.watchAddons} onChange={(watchAddons) => save("game", { watchAddons })} title="Also reads Auctionator's own scans" />
          {note("game")}
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-soft">
            <li>Open the auction house in the game.</li>
            <li>Click <b>Scan</b> above the window. It takes about a minute, and works once every 15 minutes.</li>
            <li>Type <b>/reload</b>. The new prices show up here within seconds.</li>
            <li>In the game, type <b>/mfbids</b> to search items and see what to craft. Tooltips show prices too.</li>
          </ol>
          {!!watcher.files.length && (
            <ul className="mt-3 space-y-1 text-xs">
              {watcher.files.map((f, i) => <li key={i}><b>{f.name}</b>, {ago(f.changed)}: <span className={f.ok ? "text-soft" : "text-bad"}>{f.result}</span></li>)}
            </ul>
          )}
        </Panel>

        <Panel title="Live prices from Blizzard" note="Every hour, without opening the game. Needs a free key">
          <p className={key.ready ? "text-good" : ""}>{key.ready ? "A key is set up." : "No key yet."}</p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <PathInput button="Choose a key file" hint="C:\...\blizzard-key.json" pick={desktop && (() => desktop.chooseFile("key"))} disabled={!!busy} onPath={(file) => run("key", async () => (await api("/api/settings/key", "POST", { file }), "The key works. Prices arrive in a moment."))} />
            {key.saved && <button type="button" className="btn" disabled={!!busy} onClick={() => run("key", async () => (await api("/api/settings/key", "DELETE"), "Key removed from this PC."))}>Remove the key</button>}
          </div>
          <p className="mt-2 text-xs text-soft">A key file is a .json file with client_id and client_secret in it.</p>
          <KeyForm disabled={!!busy} onSave={(k) => run("key", async () => (await api("/api/settings/key", "POST", k), "The key works. Prices arrive in a moment."))} />
          {note("key")}
          <p className="mt-3 text-xs text-soft">The key stays on this PC, in the data folder. It is only sent to Blizzard.</p>
        </Panel>

        <Panel title="Cost of selling" note="Taken off every profit, together with the auction house's cut">
          <div className="flex flex-wrap items-end gap-3">
            <Select label="You post for" value={String(s.postHours)} onChange={(v) => save("cost", { postHours: Number(v) as Settings["postHours"] })} options={[["12", "12 hours"], ["24", "24 hours"], ["48", "48 hours"]]} />
            <Select label="Times it runs out before it sells" value={String(s.failedPosts)} onChange={(v) => save("cost", { failedPosts: Number(v) })} options={["0", "1", "2", "3", "5", "10"]} />
          </div>
          {note("cost")}
          <p className="mt-3 text-soft">
            A deposit costs {Math.round(rate * 1000) / 10}% of what a vendor pays for the item. {deposits.measured ? "The addon measured this in the game." : "This is the usual rate; the addon measures the real one on your first scan."} You get it back when the item sells, so only postings that run out cost you.
          </p>
        </Panel>

        <Panel title="Add older prices" note="From Crafting Profit (prices.db) or another MF Bids (mf-bids.db)">
          <PathInput button={busy === "import" ? "Working..." : "Choose a file"} hint="C:\...\prices.db" pick={desktop && (() => desktop.chooseFile("database"))} disabled={!!busy}
            onPath={(file) => run("import", async () => {
              const r = await api<{ scans: number; skipped: number }>("/api/import", "POST", { file });
              return `${r.scans} scans added.${r.skipped ? ` ${r.skipped} were already here or empty.` : ""}`;
            })} />
          {note("import")}
          <p className="mt-3 text-xs text-soft">The file is only read. Your own data is kept in <span className="break-all">{data.dataFolder}</span>. Updates do not touch it.</p>
        </Panel>
      </div>
    </div>
  );
}

/** Windows' own chooser in the desktop app; a text field in a browser, which may not know full paths. */
function PathInput({ button, hint, pick, disabled, onPath }: { button: string; hint: string; pick?: () => Promise<string | null>; disabled: boolean; onPath: (path: string) => void }): ReactNode {
  const [text, setText] = useState("");
  if (pick) return <button type="button" className="btn" disabled={disabled} onClick={() => void pick().then((p) => p && onPath(p))}>{button}</button>;
  return (
    <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) onPath(text.trim()); }}>
      <input className="field w-64" aria-label={button} placeholder={hint} value={text} onChange={(e) => setText(e.target.value)} />
      <button className="btn" disabled={disabled}>{button}</button>
    </form>
  );
}

function KeyForm({ disabled, onSave }: { disabled: boolean; onSave: (k: { id: string; secret: string }) => void }) {
  const [k, setK] = useState({ id: "", secret: "" });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ id: k.id.trim(), secret: k.secret.trim() });
    setK({ id: "", secret: "" });
  };
  return (
    <details className="mt-3">
      <summary className="text-gold">Or type the key</summary>
      <form className="mt-2 flex flex-wrap items-end gap-3" onSubmit={submit}>
        <label className="flex flex-col gap-1 text-xs text-soft">Client ID<input className="field w-56 text-sm" autoComplete="off" required value={k.id} onChange={(e) => setK({ ...k, id: e.target.value })} /></label>
        <label className="flex flex-col gap-1 text-xs text-soft">Client secret<input className="field w-56 text-sm" type="password" autoComplete="off" required value={k.secret} onChange={(e) => setK({ ...k, secret: e.target.value })} /></label>
        <button className="btn" disabled={disabled}>Save</button>
      </form>
      <p className="mt-2 text-xs text-soft">Get one for free at <a className="text-gold underline" href="https://develop.battle.net/access/clients" target="_blank" rel="noreferrer">develop.battle.net</a>.</p>
    </details>
  );
}
