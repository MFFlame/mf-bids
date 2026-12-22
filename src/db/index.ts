import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { migrations } from "./migrations";

export type TooltipLine = { l: [string, string][]; r: [string, string][] };
export type Param = SQLInputValue | boolean | undefined;

/** The files that ship with the app: the item catalog, icons, sample prices and the addon. */
export const assets = (...name: string[]) => path.join(/* turbopackIgnore: true */ process.env.MF_BIDS_ASSETS ?? process.cwd(), ...name);

/** Where the database lives. The desktop app points this at %APPDATA%\MF Bids, which updates never touch. */
export const dataFolder = () => process.env.MF_BIDS_DATA ?? path.join(/* turbopackIgnore: true */ process.cwd(), "data", "local");

const plain = (list: Param[]) => list.map((v) => (v === undefined ? null : typeof v === "boolean" ? Number(v) : v));

/** A thin layer over Node's built-in SQLite. Every call finishes before the next starts, so a transaction cannot be interleaved. */
export class Db {
  private statements = new Map<string, StatementSync>();
  private depth = 0;
  constructor(readonly raw: DatabaseSync) {}

  prepare(sql: string): StatementSync {
    let s = this.statements.get(sql);
    if (!s) this.statements.set(sql, (s = this.raw.prepare(sql)));
    return s;
  }
  all<T>(sql: string, ...p: Param[]): T[] {
    return this.prepare(sql).all(...plain(p)) as T[];
  }
  get<T>(sql: string, ...p: Param[]): T | undefined {
    return this.prepare(sql).get(...plain(p)) as T | undefined;
  }
  run(sql: string, ...p: Param[]) {
    return this.prepare(sql).run(...plain(p));
  }
  /** All or nothing. `fn` must not be async. */
  tx<T>(fn: () => T): T {
    if (this.depth) return fn();
    this.raw.exec("BEGIN IMMEDIATE");
    this.depth++;
    try {
      const out = fn();
      this.raw.exec("COMMIT");
      return out;
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth--;
    }
  }
}

export function openDb(file: string): Db {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -32000;");
  const db = new Db(raw);
  const done = (raw.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (done > migrations.length) {
    raw.close();
    throw new Error("This database was made by a newer version of MF Bids. Update the app first.");
  }
  if (done > 0 && done < migrations.length && file !== ":memory:") {
    // Keep a copy before changing a database that is in use.
    const backup = file.replace(/\.db$/, "") + `.before-v${migrations.length}.db`;
    if (existsSync(backup)) rmSync(backup);
    raw.prepare("VACUUM INTO ?").run(backup);
  }
  for (let v = done; v < migrations.length; v++)
    db.tx(() => {
      raw.exec(migrations[v]);
      raw.exec(`PRAGMA user_version = ${v + 1}`);
    });
  return db;
}

// One connection per process, also across development reloads.
const store = globalThis as typeof globalThis & { __mfBidsSqlite?: Db };

export function getDb(file?: string): Db {
  return (store.__mfBidsSqlite ??= openDb(file ?? path.join(dataFolder(), "mf-bids.db")));
}

export function closeDb() {
  store.__mfBidsSqlite?.raw.close();
  store.__mfBidsSqlite = undefined;
}

export const json = <T>(v: string | null | undefined): T | null => (v == null ? null : (JSON.parse(v) as T));
