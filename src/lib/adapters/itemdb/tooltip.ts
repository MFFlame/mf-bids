import type { TooltipLine } from "@/db";

const BREAKS = new Set(["br", "table", "tr", "div", "p"]);
const VOID = new Set(["br", "img", "input", "hr"]);
const COINS: Record<string, string> = { moneygold: "g", moneysilver: "s", moneycopper: "c" };
const COIN_VALUE: Record<string, number> = { g: 10000, s: 100, c: 1 };
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(text: string) {
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const n = hex ? parseInt(hex, 16) : Number(dec);
    return n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

/** Some effects hold a level formula such as "[(60 < 24 ? 6 : 34)]": show its result. */
function solve(text: string) {
  const step = /\((\d+) < (\d+) \? (\d+) : (\d+)\)/;
  while (step.test(text)) text = text.replace(step, (_, a, b, yes, no) => (Number(a) < Number(b) ? yes : no));
  return text.replace(/\[(\d+)\]/g, "$1");
}

/** Tooltip HTML to plain coloured pieces of text. The HTML itself is never shown, so nothing in it can run. */
export function tooltipLines(html: string): TooltipLine[] {
  const lines: TooltipLine[] = [];
  const stack: { tag: string; style: string; extra: boolean }[] = [];
  let line: TooltipLine = { l: [], r: [] };
  const flush = () => {
    for (const side of [line.l, line.r]) {
      if (!side.length) continue;
      side[0][0] = side[0][0].trimStart();
      side[side.length - 1][0] = side[side.length - 1][0].trimEnd();
    }
    if ([...line.l, ...line.r].some(([t]) => t)) lines.push(line);
    line = { l: [], r: [] };
  };
  for (const m of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<(\/?)([a-z][\w-]*)([^>]*)>|([^<]+)/gi)) {
    if (m[4] !== undefined) {
      const text = decode(m[4]).replace(/\s+/g, " ");
      if (!text || stack.some((s) => s.extra)) continue;
      const side = stack.some((s) => s.tag === "th") ? line.r : line.l;
      if (text === " " && !side.length) continue;
      const style = stack.findLast((s) => s.style)?.style ?? "";
      const last = side.at(-1);
      if (last && last[1] === style && !(style in COIN_VALUE)) last[0] += text;
      else side.push([text, style]);
      continue;
    }
    const tag = m[2].toLowerCase();
    if (BREAKS.has(tag)) flush();
    if (m[1]) {
      const at = stack.findLastIndex((s) => s.tag === tag);
      if (at >= 0) stack.length = at;
    } else if (!VOID.has(tag)) {
      const classes = (/class\s*=\s*["']([^"']*)/i.exec(m[3])?.[1] ?? "").split(/\s+/);
      const style = classes.find((c) => /^q\d?$/.test(c) || c in COINS) ?? "";
      // Wowhead adds its own notes; only the sell price belongs to the game's tooltip.
      stack.push({ tag, style: COINS[style] ?? style, extra: classes.some((c) => c.startsWith("whtt-") && c !== "whtt-sellprice") });
    }
  }
  flush();
  for (const x of lines) for (const piece of x.l) piece[0] = solve(piece[0]);
  return lines;
}

export const lineText = (line: TooltipLine) => line.l.map(([t]) => t).join("");

/** The game's slot words, and what this app calls them. */
const SLOTS: Record<string, string> = {
  Head: "Head", Neck: "Neck", Shoulder: "Shoulders", Back: "Back", Chest: "Chest", Wrist: "Wrists", Hands: "Hands", Waist: "Waist", Legs: "Legs", Feet: "Feet", Finger: "Ring",
  Trinket: "Trinket", "Off Hand": "Off hand", "Held In Off-hand": "Off hand", "One-Hand": "Weapon", "Two-Hand": "Weapon", "Main Hand": "Weapon", Ranged: "Ranged", Thrown: "Ranged",
};

/** What kind of gear a tooltip describes, e.g. {category: "Weapon", slot: "Weapon", type: "Mace"}; undefined when it is not gear. */
export function gearKind(lines: TooltipLine[]): { category: string; slot: string; type: string | null } | undefined {
  for (const l of lines) {
    const slot = SLOTS[lineText(l)];
    if (slot) return { category: slot === "Weapon" || slot === "Ranged" ? "Weapon" : "Armor", slot, type: l.r[0]?.[0] || null };
  }
}

export function sellPrice(lines: TooltipLine[]): number | undefined {
  const line = lines.find((l) => lineText(l).startsWith("Sell Price"));
  return line?.l.reduce((n, [t, s]) => n + (COIN_VALUE[s] ?? 0) * Number(t.replace(/\D/g, "") || 0), 0) || undefined;
}
