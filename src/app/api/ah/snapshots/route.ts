import { z } from "zod";
import { parseAuctionFile, toDate } from "@/lib/adapters/parsers";
import { readAddonFile, type AddonScan } from "@/lib/adapters/addons";
import { body, query, route } from "@/lib/api";
import { ingest, UserError } from "@/lib/ingest";
import { houseOr, listSessions } from "@/lib/queries";

const MAX_BYTES = 60 * 1024 * 1024;

export const GET = route(async (req: Request) => {
  const q = query(req, z.object({ house: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).optional() }));
  const house = await houseOr(q.house);
  return { house, snapshots: await listSessions(house, q.limit) };
});

const options = z.object({
  house: z.string().min(1),
  format: z.enum(["csv", "json", "lua"]).optional(),
  takenAt: z.union([z.string(), z.number()]).optional(),
  /** True for a full scan: items it does not list count as not for sale. */
  complete: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]).default(false),
});

/** Add a scan. Send a form with `file`, or JSON with `data` holding the file's text. */
export const POST = route(async (req: Request) => {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) throw new UserError("The file is too big (60 MB at most).", 413);
  let text: string;
  let fileName: string | undefined;
  let o: z.infer<typeof options>;
  if (req.headers.get("content-type")?.startsWith("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new UserError("Choose a file first.");
    if (file.size > MAX_BYTES) throw new UserError("The file is too big (60 MB at most).", 413);
    // Addon files can hold packed data, so they are read one character per byte.
    text = /\.lua$/i.test(file.name) ? Buffer.from(await file.arrayBuffer()).toString("latin1") : await file.text();
    fileName = file.name;
    o = options.parse(Object.fromEntries([...form].filter(([k, v]) => k !== "file" && v !== "")));
  } else {
    const { data, ...rest } = await body(req, options.extend({ data: z.union([z.string(), z.array(z.unknown()), z.record(z.string(), z.unknown())]) }));
    text = typeof data === "string" ? data : JSON.stringify(data);
    o = rest;
  }
  const house = await houseOr(o.house);
  if (/^\s*(MFBidsDB|ForeverScannerDB|AUCTIONATOR_|TradeSkillMasterDB)/m.test(text.slice(0, 5000)) || /(MFBids|ForeverScanner|Auctionator|TradeSkillMaster)\.lua$/i.test(fileName ?? "")) {
    let scans: AddonScan[];
    try {
      scans = readAddonFile(fileName ?? "The file", text, toDate(o.takenAt) ?? new Date());
    } catch (e) {
      throw new UserError((e as Error).message);
    }
    const newest = scans.sort((a, b) => b.takenAt.getTime() - a.takenAt.getTime())[0];
    if (!newest) throw new UserError("There is no auction house scan in this file.");
    return { house, format: "lua", ...(await ingest(house, newest.data, { source: newest.source, complete: newest.complete, takenAt: newest.takenAt })) };
  }
  let parsed: ReturnType<typeof parseAuctionFile>;
  try {
    parsed = parseAuctionFile(text, { format: o.format, fileName });
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  const takenAt = toDate(o.takenAt);
  if (o.takenAt && !takenAt) throw new UserError("The scan time is not valid.");
  return { house, format: parsed.format, ...(await ingest(house, parsed, { source: `upload-${parsed.format}`, complete: o.complete, takenAt })) };
});
