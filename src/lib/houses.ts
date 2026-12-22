import { getDb } from "@/db";

export const houseId = (region: string, realm: string, faction: string) =>
  [region, realm, faction].join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The auction house an addon scan belongs to. One we have not seen yet is added, filled by scans only. */
export function findOrAddHouse(region: string, realm: string, faction: string): string {
  const db = getDb();
  const known = db.get<{ id: string }>("SELECT id FROM auction_houses WHERE NOT is_sample AND region = ? AND lower(realm) = lower(?) AND faction = ?", region, realm, faction);
  if (known) return known.id;
  const id = houseId(region, realm, faction);
  db.run("INSERT INTO auction_houses (id, region, realm, faction) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", id, region, realm, faction);
  return id;
}
