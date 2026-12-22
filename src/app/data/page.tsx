"use client";
import { useRef, useState, type FormEvent } from "react";
import { useApp } from "@/components/shell";
import { api, Check, Panel, Select, Status, useApi } from "@/components/ui";

type Snap = { id: number; takenAt: string; source: string; listings: number; itemCount: number; complete: boolean };
type Result = { items: number; skipped: number; unknownNames: string[] };
const FROM: Record<string, string> = { blizzard: "Blizzard", mock: "Made up", sample: "Made up", "crafting-profit": "Crafting Profit", "upload-csv": "CSV file", "upload-json": "JSON file", "upload-lua": "Addon file", "forever-scanner": "ForeverScanner addon", auctionator: "Auctionator", tsm: "TradeSkillMaster" };

export default function Data() {
  const { house, changed } = useApp();
  const { data, error } = useApi<{ snapshots: Snap[] }>(house && `/api/ah/snapshots?house=${encodeURIComponent(house.id)}`);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<[string, boolean]>();
  const [complete, setComplete] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const run = async (job: () => Promise<Result>) => {
    setBusy(true);
    setMsg(undefined);
    try {
      const r = await job();
      setMsg([`Saved prices for ${r.items.toLocaleString("en-US")} items.${r.unknownNames.length ? ` Not recognised: ${r.unknownNames.join(", ")}.` : r.skipped ? ` ${r.skipped.toLocaleString("en-US")} rows without a price were skipped.` : ""}`, true]);
      changed();
    } catch (e) {
      setMsg([(e as Error).message, false]);
    }
    setBusy(false);
  };
  const upload = (e: FormEvent) => {
    e.preventDefault();
    const f = file.current?.files?.[0];
    if (!f || !house) return setMsg(["Choose a file first.", false]);
    const form = new FormData();
    form.set("house", house.id);
    form.set("file", f);
    form.set("complete", String(complete));
    void run(() => api<Result>("/api/ah/snapshots", "POST", form));
  };
  return (
    <div className="space-y-5">
      <h1 className="heading text-2xl">Scans</h1>
      {msg && <p role="status" className={`panel p-3 ${msg[1] ? "text-good" : "text-bad"}`}>{msg[0]}</p>}
      <div className="grid items-start gap-5 md:grid-cols-2">
        <Panel title="Live prices">
          <p className="mb-3">
            {!house ? "..." : house.feedProblem ? house.feedProblem === "Upload only" ? "This auction house has no live feed. Upload a scan instead." : house.feedProblem
              : house.isSample ? "Adds one more made-up scan." : `Fetched every hour from ${house.feedLabel} while MF Bids is running.`}
          </p>
          <button type="button" className="btn" disabled={busy || !house || !!house.feedProblem} onClick={() => run(() => api<Result>("/api/ah/fetch", "POST", { house: house!.id }))}>{busy ? "Working..." : "Get prices now"}</button>
        </Panel>
        <Panel title="Upload a scan" note="CSV, JSON or an addon's .lua file, added to the auction house chosen at the top">
          <form className="space-y-3" onSubmit={upload}>
            <input ref={file} type="file" accept=".csv,.tsv,.txt,.json,.lua" aria-label="Scan file" className="field w-full" />
            <Check label="This is a scan of the whole auction house" checked={complete} onChange={setComplete} title="Items missing from the file will count as not for sale" />
            <button className="btn" disabled={busy || !house}>{busy ? "Working..." : "Upload"}</button>
          </form>
        </Panel>
      </div>
      <Panel title="Saved scans">
        <Status error={error} loading={!data} empty={!data?.snapshots.length}>No scans yet.</Status>
        {!!data?.snapshots.length && (
          <div className="overflow-x-auto">
            <table className="list">
              <thead><tr><th>Time</th><th>From</th><th className="num">Items</th><th className="num">Listings</th><th>Kind</th></tr></thead>
              <tbody>
                {data.snapshots.map((s) => (
                  <tr key={s.id}><td>{new Date(s.takenAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td><td>{FROM[s.source] ?? s.source}</td><td className="num">{s.itemCount.toLocaleString("en-US")}</td>
                    <td className="num">{s.listings ? s.listings.toLocaleString("en-US") : "-"}</td><td>{s.complete ? "Whole auction house" : "Some items"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <NewHouse />
    </div>
  );
}

function NewHouse() {
  const { changed } = useApp();
  const [f, setF] = useState({ region: "EU", realm: "", faction: "Horde", ruleset: "", auctionHouse: "" });
  const [msg, setMsg] = useState<[string, boolean]>();
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const add = (e: FormEvent) => {
    e.preventDefault();
    const num = (s: string) => (s ? Number(s) : undefined);
    api("/api/houses", "POST", { ...f, ruleset: num(f.ruleset), auctionHouse: num(f.auctionHouse) }).then(() => { setMsg(["Added. Pick it at the top of the page.", true]); changed(); }, (x: Error) => setMsg([x.message, false]));
  };
  const input = (k: "realm" | "ruleset" | "auctionHouse", label: string, hint: string) => (
    <label className="flex flex-col gap-1 text-xs text-soft">{label}<input className="field w-44 text-sm" placeholder={hint} value={f[k]} required={k === "realm"} inputMode={k === "realm" ? "text" : "numeric"} onChange={(e) => set(k)(k === "realm" ? e.target.value : e.target.value.replace(/\D/g, ""))} /></label>
  );
  return (
    <details className="panel p-4">
      <summary className="heading text-lg">Add another auction house</summary>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={add}>
        <Select label="Region" value={f.region} onChange={set("region")} options={["EU", "US", "KR", "TW"]} />
        {input("realm", "Ruleset or realm", "Hardcore ruleset")}
        <Select label="Faction" value={f.faction} onChange={set("faction")} options={["Horde", "Alliance", "Neutral"]} />
        {input("ruleset", "Blizzard ruleset number", "only for live prices")}
        {input("auctionHouse", "Blizzard auction house number", "only for live prices")}
        <button className="btn">Add</button>
        {msg && <span role="status" className={msg[1] ? "text-good" : "text-bad"}>{msg[0]}</span>}
      </form>
    </details>
  );
}
