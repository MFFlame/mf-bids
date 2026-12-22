"use client";
import { useEffect, useState } from "react";

export type UpdateState = {
  phase: "idle" | "checking" | "none" | "available" | "downloading" | "ready" | "error";
  version?: string; notes?: string; percent?: number; error?: string;
  /** The user pressed the button, so say what came out of it. */
  asked?: boolean;
};
/** What electron/preload.cjs offers. Missing when the page is open in a normal browser. */
export type Desktop = {
  version: string;
  /** The portable .exe cannot replace itself, so it opens the download page instead. */
  portable: boolean;
  updateState(): Promise<UpdateState>;
  onUpdate(fn: (s: UpdateState) => void): () => void;
  checkForUpdates(): Promise<void>;
  downloadAndRestart(): Promise<void>;
  chooseFolder(): Promise<string | null>;
  chooseFile(kind: "key" | "database"): Promise<string | null>;
};
declare global {
  interface Window { desktop?: Desktop }
}

export function useDesktop() {
  const [desktop, setDesktop] = useState<Desktop>();
  const [state, setState] = useState<UpdateState>({ phase: "idle" });
  useEffect(() => {
    const d = window.desktop;
    if (!d) return;
    setDesktop(d);
    void d.updateState().then(setState);
    return d.onUpdate(setState);
  }, []);
  return { desktop, state };
}

/** Shown on every page when a new version is out. */
export function UpdateBanner() {
  const { desktop, state } = useDesktop();
  const [hidden, setHidden] = useState<string>();
  const [notes, setNotes] = useState(false);
  const busy = state.phase === "downloading" || state.phase === "ready";
  const failed = state.phase === "error" && !!state.version;
  if (!desktop || !(state.phase === "available" || busy || failed) || (!busy && hidden === state.version)) return null;
  return (
    <section aria-label="Update" className="border-b border-trim bg-raised px-4 py-3">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3">
        <p role="status" className="mr-auto">
          <b className="text-gold">MF Bids {state.version}</b>{" "}
          {state.phase === "ready" ? "is ready. Restarting..." : state.phase === "downloading" ? `is downloading: ${Math.round(state.percent ?? 0)}%` : failed ? <span className="text-bad">could not be downloaded. {state.error}</span> : `is out. You have ${desktop.version}.`}
        </p>
        {!busy && (
          <>
            {state.notes && <button type="button" className="btn" aria-expanded={notes} onClick={() => setNotes(!notes)}>What&apos;s new</button>}
            <button type="button" className="btn font-semibold text-gold" onClick={() => void desktop.downloadAndRestart()}>{desktop.portable ? "Open the download page" : failed ? "Try again" : "Download & Restart"}</button>
            <button type="button" className="btn" onClick={() => setHidden(state.version)}>Later</button>
          </>
        )}
        {state.phase === "downloading" && <progress className="h-2 w-48 accent-gold" max={100} value={state.percent ?? 0} aria-label="Download" />}
      </div>
      {notes && state.notes && !busy && <div className="mx-auto mt-3 max-h-64 max-w-7xl overflow-auto whitespace-pre-line text-soft">{state.notes}</div>}
    </section>
  );
}

/** The manual button on the Settings page. */
export function CheckForUpdates() {
  const { desktop, state } = useDesktop();
  if (!desktop) return <p className="text-soft">Updates work in the desktop app. This page is open in a browser.</p>;
  const say = {
    idle: "", checking: "Checking...", none: "You have the newest version.", available: `Version ${state.version} is out. See the bar at the top.`, downloading: "Downloading...", ready: "Restarting...",
    error: state.error ?? "The check did not work.",
  }[state.phase];
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span>You have version <b>{desktop.version}</b>.</span>
      <button type="button" className="btn" disabled={["checking", "downloading", "ready"].includes(state.phase)} onClick={() => void desktop.checkForUpdates()}>Check for Updates</button>
      {(state.asked || state.phase !== "error") && <span role="status" className={state.phase === "error" ? "text-bad" : "text-soft"}>{say}</span>}
    </div>
  );
}
