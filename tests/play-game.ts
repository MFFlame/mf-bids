import { readFileSync } from "node:fs";
import path from "node:path";
// @ts-expect-error fengari has no types
import fengari from "fengari";

const ADDON = path.join("addon", "MFBids");
/** The addon's files in the order the game loads them. */
const files = () => readFileSync(path.join(ADDON, "MFBids.toc"), "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));

/** Loads the addon in a simulated game and runs `script`. `result` is what the script returns, as text. */
export function playGame(o: { script: string; now: number; rows?: string; zone?: string; appData?: string; saved?: string }): { saved: string; said: string; result: string } {
  const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const load = (name: string, source: string, args: () => number) => {
    if (lauxlib.luaL_loadbuffer(L, to_luastring(source), null, to_luastring(`@${name}`)) || lua.lua_pcall(L, args(), 1, 0)) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
  };
  const text = () => {
    const s = lua.lua_tostring(L, -1);
    lua.lua_pop(L, 1);
    return s ? to_jsstring(s) : "";
  };
  const none = () => 0;
  load("setup", `NOW, ZONE, rows = ${o.now}, "${o.zone ?? "Orgrimmar"}", ${o.rows ?? "{}"}; ns = {}`, none);
  load("game.lua", readFileSync(path.join("tests", "game.lua"), "utf8"), none);
  for (const f of files()) {
    const source = f === "AppData.lua" && o.appData ? o.appData : readFileSync(path.join(ADDON, f), "utf8");
    load(f, source, () => {
      lua.lua_pushstring(L, to_luastring("MFBids"));
      lua.lua_getglobal(L, to_luastring("ns"));
      return 2;
    });
  }
  load("saved", o.saved ?? "", none);
  load("start", 'fire("ADDON_LOADED", "MFBids")', none);
  lua.lua_settop(L, 0);
  load("script", o.script, none);
  const result = text();
  load("save", 'return saveFile("MFBidsDB")', none);
  const saved = text();
  load("said", 'return table.concat(said, "\\n")', none);
  return { saved, said: text(), result };
}
