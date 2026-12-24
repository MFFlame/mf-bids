"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TooltipLine } from "@/db";
import { api } from "./ui";

const QUALITY = ["POOR", "COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY"];

/** An item's text, line by line as in the game. */
export function GameText({ lines }: { lines: TooltipLine[] }) {
  const piece = ([t, s]: [string, string], n: number) => {
    if (["g", "s", "c"].includes(s)) return <span key={n}>{t}<i aria-label={{ g: "gold", s: "silver", c: "copper" }[s]} className={`coin ${s}`} /></span>;
    const quality = /^q\d$/.test(s) && QUALITY[Number(s[1])];
    return <span key={n} className={s === "q" ? "text-gold" : quality ? `q-${quality} q-name` : ""}>{t}</span>;
  };
  return lines.map((l, i) => <p key={i} className={`flex justify-between gap-6 ${i ? "" : "text-[17px] font-semibold"}`}><span>{l.l.map(piece)}</span>{!!l.r.length && <span>{l.r.map(piece)}</span>}</p>);
}

const known = new Map<string, Promise<TooltipLine[] | null>>();
function load(id: string) {
  let p = known.get(id);
  if (!p) {
    p = api<{ lines: TooltipLine[] | null }>(`/api/items/${id}/tooltip`).then((r) => r.lines, () => (known.delete(id), null));
    known.set(id, p);
  }
  return p;
}

/** Shows the item's text next to the mouse, for anything on the page marked with data-tip. */
export function Tooltips() {
  const box = useRef<HTMLDivElement>(null);
  const mouse = useRef({ x: 0, y: 0 });
  const [lines, setLines] = useState<TooltipLine[] | null>(null);
  const place = () => {
    const b = box.current;
    if (!b) return;
    const { x, y } = mouse.current;
    b.style.left = `${Math.max(8, Math.min(x + 18, window.innerWidth - b.offsetWidth - 8))}px`;
    b.style.top = `${Math.max(8, Math.min(y + 18, window.innerHeight - b.offsetHeight - 8))}px`;
  };
  useEffect(() => {
    let at: string | undefined;
    const show = (id: string | undefined) => {
      if (id === at) return;
      at = id;
      setLines(null);
      if (id) void load(id).then((l) => at === id && setLines(l));
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      mouse.current = { x: e.clientX, y: e.clientY };
      show((e.target as Element).closest?.<HTMLElement>("[data-tip]")?.dataset.tip);
      place();
    };
    const hide = () => show(undefined);
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerdown", hide);
    document.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerdown", hide);
      document.removeEventListener("scroll", hide, true);
    };
  }, []);
  // A popover, so it also shows above an open item window.
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    b.showPopover();
    place();
  }, [lines]);
  return lines && <div ref={box} popover="manual" className="blue pointer-events-none fixed inset-auto m-0 max-w-80 px-3 py-2.5 text-sm text-white">{<GameText lines={lines} />}</div>;
}
