// Collects what goes into the desktop app in build/server, by name, so nothing private can slip in.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const from = path.join(root, ".next", "standalone");
const to = path.join(root, "build", "server");
if (!existsSync(path.join(from, "server.js"))) throw new Error("Run the build first: npm run build");
rmSync(to, { recursive: true, force: true });
mkdirSync(path.join(to, "assets", "data"), { recursive: true });
for (const f of ["server.js", "package.json", ".next", "node_modules"]) cpSync(path.join(from, f), path.join(to, f), { recursive: true, dereference: true });
cpSync(path.join(root, ".next", "static"), path.join(to, ".next", "static"), { recursive: true });
for (const f of ["catalog.json.gz", "icons.json.gz", "sample-prices.json"]) cpSync(path.join(root, "data", f), path.join(to, "assets", "data", f));
cpSync(path.join(root, "addon"), path.join(to, "assets", "addon"), { recursive: true });

// A second look: stop the build if a key, database or settings file got in anyway.
const files = readdirSync(to, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
const bad = files.filter((f) => /^\.env|\.db(-\w+)?$|^config\.json$|^blizzard-key\.json$|^PG_VERSION$/i.test(f.name) && !f.parentPath.includes("node_modules"));
if (bad.length) throw new Error(`Private files must not be packed: ${bad.map((f) => path.join(f.parentPath, f.name)).join(", ")}`);
const secrets = keysOnThisPc();
if (secrets.length)
  for (const f of files) {
    const bytes = readFileSync(path.join(f.parentPath, f.name));
    if (secrets.some((s) => bytes.includes(s))) throw new Error(`A Blizzard key is inside ${f.name}. The build was stopped.`);
  }
console.log(`Packed ${files.length} files into build/server. No private files found.`);

/** Every key this PC has. A key file that cannot be read stops the build, because then it cannot be checked. */
function keysOnThisPc() {
  const settings = path.join(root, ".env.local");
  const env = existsSync(settings) ? readFileSync(settings, "utf8") : "";
  const value = (k) => new RegExp(`^${k}=\\s*['"]?([^'"\\r\\n]+)`, "m").exec(env)?.[1];
  const found = [value("BLIZZARD_CLIENT_ID"), value("BLIZZARD_CLIENT_SECRET")];
  for (const file of [path.join(root, "data", "local", "blizzard-key.json"), value("BLIZZARD_KEY_FILE")]) {
    if (!file || !existsSync(file)) continue;
    const c = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    found.push(c.client_id, c.client_secret);
  }
  return found.filter((s) => s?.length >= 8);
}
