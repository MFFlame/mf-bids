import { z } from "zod";
import { getDb } from "@/db";
import { AH_CUT, NEUTRAL_CUT, type Fees } from "./metrics";

export const settingsSchema = z.object({
  /** The World of Warcraft folder; empty = look in the usual places. */
  wowPath: z.string().max(400).default(""),
  watchAddons: z.boolean().default(true),
  /** How long you post for; longer costs a bigger deposit. */
  postHours: z.union([z.literal(12), z.literal(24), z.literal(48)]).default(24),
  /** How many times a posting runs out before it sells. The deposit comes back only when it sells. */
  failedPosts: z.number().int().min(0).max(20).default(1),
});
export type Settings = z.infer<typeof settingsSchema>;

export function getSettings(): Settings {
  const rows = getDb().all<{ key: string; value: string }>("SELECT key, value FROM settings");
  const known = Object.fromEntries(rows.filter((r) => r.key in settingsSchema.shape).map((r) => [r.key, JSON.parse(r.value)]));
  const parsed = settingsSchema.safeParse(known);
  return parsed.success ? parsed.data : settingsSchema.parse({});
}

export function setValue(key: string, value: unknown) {
  getDb().run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value));
}
export function getValue<T>(key: string): T | undefined {
  const row = getDb().get<{ value: string }>("SELECT value FROM settings WHERE key = ?", key);
  return row && (JSON.parse(row.value) as T);
}

/** Deposits as a share of what a vendor pays, for 12, 24 and 48 hours. The game's usual rates, until the addon has measured the real ones. */
export const USUAL_DEPOSITS: [number, number, number] = [0.15, 0.3, 0.6];
export const depositRates = () => {
  const measured = getValue<[number, number, number]>("measuredDeposits");
  return { rates: measured ?? USUAL_DEPOSITS, measured: !!measured };
};

/** What selling costs on this auction house. */
export function feesFor(faction: string): Fees {
  const s = getSettings();
  const rate = depositRates().rates[{ 12: 0, 24: 1, 48: 2 }[s.postHours]];
  return { cut: faction === "Neutral" ? NEUTRAL_CUT : AH_CUT, deposit: rate * s.failedPosts };
}
