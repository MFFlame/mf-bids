/** Reads CBOR (RFC 8949), the format Auctionator packs its prices in. Text comes in as one character per byte. */
export function decodeCbor(bytes: string): unknown {
  const buf = Buffer.from(bytes, "latin1");
  let i = 0;
  const need = (n: number) => {
    if (i + n > buf.length) throw new Error("The packed price data is cut off.");
    const at = i;
    i += n;
    return at;
  };
  const BREAK = Symbol();
  const size = (info: number): number => {
    if (info < 24) return info;
    if (info === 24) return buf.readUInt8(need(1));
    if (info === 25) return buf.readUInt16BE(need(2));
    if (info === 26) return buf.readUInt32BE(need(4));
    if (info === 27) return Number(buf.readBigUInt64BE(need(8)));
    throw new Error("The packed price data is not valid.");
  };
  const half = (h: number) => {
    const [e, f] = [(h >> 10) & 31, h & 1023];
    const v = e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (1 + f / 1024) * 2 ** (e - 15);
    return h & 0x8000 ? -v : v;
  };
  const read = (depth: number): unknown => {
    if (depth > 60) throw new Error("The packed price data is nested too deeply.");
    const head = buf.readUInt8(need(1));
    const [type, info] = [head >> 5, head & 31];
    const open = info === 31;
    if (type === 0) return size(info);
    if (type === 1) return -1 - size(info);
    if (type === 2 || type === 3) {
      if (open) {
        let out = "";
        for (let v = read(depth + 1); v !== BREAK; v = read(depth + 1)) out += String(v);
        return out;
      }
      const n = size(info);
      const at = need(n);
      return buf.toString("latin1", at, at + n);
    }
    if (type === 4) {
      const out: unknown[] = [];
      for (let n = open ? Infinity : size(info); n > 0; n--) {
        const v = read(depth + 1);
        if (v === BREAK) break;
        out.push(v);
      }
      return out;
    }
    if (type === 5) {
      const out: Record<string, unknown> = Object.create(null);
      for (let n = open ? Infinity : size(info); n > 0; n--) {
        const k = read(depth + 1);
        if (k === BREAK) break;
        out[String(k)] = read(depth + 1);
      }
      return out;
    }
    if (type === 6) {
      size(info);
      return read(depth + 1); // a tag only describes the value after it
    }
    if (open) return BREAK;
    if (info === 25) return half(buf.readUInt16BE(need(2)));
    if (info === 26) return buf.readFloatBE(need(4));
    if (info === 27) return buf.readDoubleBE(need(8));
    if (info === 24) need(1);
    return info === 20 ? false : info === 21 ? true : null;
  };
  return read(0);
}
