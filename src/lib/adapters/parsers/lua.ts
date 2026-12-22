/** Reads the data-only Lua that addons save (SavedVariables). It never runs code. */
export type LuaValue = string | number | boolean | null | LuaTable;
export type LuaTable = Map<string | number, LuaValue>;

const MAX_DEPTH = 60;
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r" };

class LuaReader {
  private i = 0;
  constructor(private text: string) {}

  private fail(what: string): never {
    const line = this.text.slice(0, this.i).split("\n").length;
    throw new Error(`This Lua file could not be read (line ${line}: ${what}).`);
  }

  private skipTo(end: string) {
    const at = this.text.indexOf(end, this.i);
    this.i = at < 0 ? this.text.length : at + end.length;
  }

  private space() {
    for (;;) {
      while (this.i < this.text.length && /\s/.test(this.text[this.i])) this.i++;
      if (!this.text.startsWith("--", this.i)) return;
      this.skipTo(this.text.startsWith("--[[", this.i) ? "]]" : "\n");
    }
  }

  private take(re: RegExp): string | undefined {
    re.lastIndex = this.i;
    const m = re.exec(this.text);
    if (m) this.i = re.lastIndex;
    return m?.[0];
  }

  private expect(c: string) {
    this.space();
    if (this.text[this.i] !== c) this.fail(`expected ${c}`);
    this.i++;
  }

  private string(): string {
    const quote = this.text[this.i++];
    let out = "";
    while (this.i < this.text.length && this.text[this.i] !== quote) {
      const c = this.text[this.i++];
      if (c !== "\\") {
        out += c;
        continue;
      }
      const code = this.take(/\d{1,3}/y);
      if (code) out += String.fromCharCode(Number(code));
      else {
        const e = this.text[this.i++] ?? "";
        out += ESCAPES[e] ?? e;
      }
    }
    if (this.i >= this.text.length) this.fail("a text value never ends");
    this.i++;
    return out;
  }

  private value(depth: number): LuaValue {
    this.space();
    const c = this.text[this.i];
    if (c === '"' || c === "'") return this.string();
    if (c === "{") return this.table(depth + 1);
    const num = this.take(/-?(?:0x[\da-f]+|\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)/iy);
    if (num) return Number(num);
    const name = this.take(/[A-Za-z_]\w*/y);
    if (name === "true") return true;
    if (name === "false") return false;
    if (name === "nil") return null;
    return this.fail("expected a value");
  }

  private table(depth: number): LuaTable {
    if (depth > MAX_DEPTH) this.fail("nested too deeply");
    const out: LuaTable = new Map();
    let next = 1;
    this.i++;
    for (;;) {
      this.space();
      if (this.i >= this.text.length) this.fail("a table never ends");
      if (this.text[this.i] === "}") {
        this.i++;
        return out;
      }
      let key: string | number | undefined;
      if (this.text[this.i] === "[") {
        this.i++;
        const k = this.value(depth);
        this.expect("]");
        if (typeof k !== "string" && typeof k !== "number") this.fail("unsupported key");
        key = k;
        this.expect("=");
      } else {
        const named = this.take(/[A-Za-z_]\w*(?=\s*=)/y);
        if (named) {
          key = named;
          this.expect("=");
        }
      }
      out.set(key ?? next++, this.value(depth));
      this.space();
      const c = this.text[this.i];
      if (c === "," || c === ";") this.i++;
      else if (c !== "}") this.fail("expected , or }");
    }
  }

  file(): Record<string, LuaValue> {
    const out: Record<string, LuaValue> = Object.create(null);
    for (;;) {
      this.space();
      if (this.i >= this.text.length) return out;
      this.take(/local\s+/y);
      const name = this.take(/[A-Za-z_]\w*/y) ?? this.fail("expected a name");
      this.expect("=");
      out[name] = this.value(0);
    }
  }
}

export const parseLua = (text: string) => new LuaReader(text).file();

const utf8 = new TextDecoder("utf-8", { fatal: true });
/** Addon files are read one character per byte; this turns names like "Nethril\u00eb" back into text. */
function readable(s: string): string {
  if (!/[\x80-\xff]/.test(s) || /[^\x00-\xff]/.test(s)) return s;
  try {
    return utf8.decode(Buffer.from(s, "latin1"));
  } catch {
    return s;
  }
}

/** Tables with keys 1..n become arrays, the rest become objects. */
export function luaToJson(v: LuaValue): unknown {
  if (typeof v === "string") return readable(v);
  if (!(v instanceof Map)) return v;
  if (v.size && [...v.keys()].every((k, n) => k === n + 1)) return [...v.values()].map(luaToJson);
  return Object.fromEntries([...v].map(([k, x]) => [k, luaToJson(x)]));
}
