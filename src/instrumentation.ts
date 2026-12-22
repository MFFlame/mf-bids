/** Runs once when the server starts: open the database, watch the addon files, and fetch each live feed every hour. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { prepareDatabase } = await import("./lib/seed");
  await prepareDatabase();
  if (process.env.MF_BIDS_NO_REFRESH === "1") return;
  const { startWatcher } = await import("./lib/watcher");
  startWatcher();
  const { refreshDueFeeds } = await import("./lib/ingest");
  const store = globalThis as typeof globalThis & { __mfBidsTimer?: NodeJS.Timeout };
  clearInterval(store.__mfBidsTimer);
  const run = () => refreshDueFeeds().catch((e: Error) => console.warn(`Hourly refresh: ${e.message}`));
  store.__mfBidsTimer = setInterval(run, 5 * 60_000);
  setTimeout(run, 3000);
}
