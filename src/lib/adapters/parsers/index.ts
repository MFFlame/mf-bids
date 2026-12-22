import { parseMoney } from "../../money";
import type { AuctionData, AuctionParser } from "../types";
import { luaToJson, parseLua } from "./lua";

const firstLine = (text: string) => text.slice(0, text.search(/\r?\n|$/));

/** CSV with quotes, and comma, semicolon or tab between columns. */
export function csvRows(text: string): string[][] {
  const head = firstLine(text);
  const sep = [",", ";", "\t"].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    row.push(cell.trim());
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) out.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === sep) endCell();
    else if (c === "\n") endRow();
    else cell += c;
  }
  endRow();
  return out;
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const FIELDS = {
  id: ["itemid", "item", "id"], // Blizzard rows have both: "id" is the auction's own number there
  name: ["name", "itemname", "item"],
  unit: ["unitprice", "price", "priceperunit", "unitbuyout", "buyoutperitem", "itembuyout"],
  total: ["buyout", "totalbuyout", "stackbuyout"],
  market: ["market", "marketvalue", "marketprice", "dbmarket"],
  min: ["minbuyout", "minprice", "mr", "dbminbuyout"],
  median: ["median", "medianprice"],
  quantity: ["quantity", "qty", "count", "stacksize", "available", "numauctions", "totalquantity"],
  listings: ["listings", "auctions", "listingcount"],
  time: ["scannedat", "takenat", "timestamp", "scantime", "time", "date"],
};
const PRICE_FIELDS = [...FIELDS.unit, ...FIELDS.min, ...FIELDS.market, ...FIELDS.total];
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);

/** Item numbers appear as 2589, "2589", "i:2589", "item:2589:0:0" or {id: 2589}. */
export function itemNumber(v: unknown): number | null {
  if (isRow(v)) return itemNumber(v.id);
  const m = /^(?:i:|item:)?(\d{1,9})(?=$|:)/.exec(String(v ?? "").trim());
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

export function toDate(v: unknown): Date | undefined {
  if (v == null || v === "" || typeof v === "object") return undefined;
  const n = Number(v);
  const d = Number.isFinite(n) ? new Date(n > 1e11 ? n : n * 1000) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function firstOf<T>(row: Row, names: string[], read: (v: unknown) => T | null | undefined): T | null {
  for (const n of names) {
    const v = row[n] == null ? null : read(row[n]);
    if (v != null) return v;
  }
  return null;
}

function collect(raw: Row[], takenAt?: Date): AuctionData {
  const out: AuctionData = { listings: [], summaries: [], named: [], skipped: 0, takenAt };
  for (const r of raw) {
    const row: Row = Object.fromEntries(Object.entries(r).map(([k, v]) => [plain(k), v]));
    const money = (f: string[]) => firstOf(row, f, parseMoney) || null;
    const id = firstOf(row, FIELDS.id, itemNumber);
    const name = firstOf(row, FIELDS.name, (v) => (typeof v === "string" && v.trim() ? v.trim() : null));
    const quantity = Math.floor(firstOf(row, FIELDS.quantity, (v) => (v === "" ? null : Number(v))) ?? 1);
    const total = money(FIELDS.total);
    const unit = money(FIELDS.unit) ?? (total && quantity > 0 ? total / quantity : null);
    const market = money(FIELDS.market);
    const min = money(FIELDS.min);
    out.takenAt ??= firstOf(row, FIELDS.time, toDate) ?? undefined;
    if (!(quantity > 0)) out.skipped++;
    else if (id && unit) out.listings.push({ itemId: id, unitPrice: unit, quantity });
    else if (id && (market || min)) {
      const listings = firstOf(row, FIELDS.listings, Number) || null;
      out.summaries.push({ itemId: id, market: (market || min)!, minBuyout: (min || market)!, median: money(FIELDS.median), quantity, listings });
    } else if (name && (unit || min || market)) out.named.push({ name, unitPrice: (unit || min || market)!, quantity });
    else out.skipped++;
  }
  return out;
}

const LISTS = ["auctions", "listings", "items", "prices", "data"];
const has = (rows: Row[], fields: string[]) => rows.slice(0, 200).some((r) => Object.keys(r).some((k) => fields.includes(plain(k))));

/** Finds the prices in decoded JSON or Lua: the longest list of rows, or table of item number -> price or row. */
function fromObject(value: unknown): AuctionData {
  let best: Row[] = [];
  let when: Date | undefined;
  const consider = (rows: Row[]) => {
    if (rows.length > best.length && has(rows, PRICE_FIELDS) && has(rows, [...FIELDS.id, ...FIELDS.name])) best = rows;
  };
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      const rows = v.filter(isRow);
      consider(rows);
      if (best !== rows) rows.slice(0, 50).forEach((x) => walk(x, depth + 1));
      return;
    }
    const entries = Object.entries(v as Row);
    for (const [k, x] of entries) if (FIELDS.time.includes(plain(k))) when ??= toDate(x);
    const pairs = entries.filter(([k, x]) => itemNumber(k) && (typeof x === "number" || isRow(x)));
    if (pairs.length > entries.length / 2) consider(pairs.map(([k, x]) => (isRow(x) ? { ...x, itemId: k } : { itemId: k, minBuyout: x })));
    const known = entries.filter(([k]) => LISTS.includes(k.toLowerCase()));
    for (const [, x] of known.length ? known : entries) walk(x, depth + 1);
  };
  walk(value, 0);
  return collect(best, when);
}

const csv: AuctionParser = {
  id: "csv",
  matches: (text) => /[,;\t]/.test(firstLine(text)),
  parse(text) {
    const [head, ...body] = csvRows(text);
    if (!head) throw new Error("The file is empty.");
    const cols = head.map(plain);
    if (!cols.some((c) => PRICE_FIELDS.includes(c))) throw new Error("The first line must name the columns, for example: item_id,unit_price,quantity");
    return collect(body.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] || null]))));
  },
};

const json: AuctionParser = {
  id: "json",
  matches: (text) => /^\s*[[{]/.test(text),
  parse(text) {
    let v: unknown;
    try {
      v = JSON.parse(text);
    } catch {
      throw new Error("This is not a valid JSON file.");
    }
    return fromObject(v);
  },
};

const lua: AuctionParser = {
  id: "lua",
  matches: (text) => /^\s*(--.*\n\s*)*(local\s+)?[A-Za-z_]\w*\s*=\s*[{"'\d]/.test(text),
  parse: (text) => fromObject(Object.fromEntries(Object.entries(parseLua(text)).map(([k, v]) => [k, luaToJson(v)]))),
};

const parsers = [lua, json, csv];

export function parseAuctionFile(input: string, opts: { format?: string; fileName?: string } = {}): AuctionData & { format: string } {
  const text = input.replace(/^\uFEFF/, "");
  const wanted = opts.format ?? opts.fileName?.toLowerCase().split(".").pop();
  const p = parsers.find((x) => x.id === wanted) ?? parsers.find((x) => x.matches(text));
  if (!p) throw new Error("Unknown file type. Use CSV, JSON or an addon's .lua file.");
  const data = p.parse(text);
  if (!data.listings.length && !data.summaries.length && !data.named.length)
    throw new Error("No prices found in this file. Each row needs an item number or name, and a price.");
  return { ...data, format: p.id };
}
