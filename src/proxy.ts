import { NextResponse, type NextRequest } from "next/server";

/**
 * MF Bids has no login: it answers only this PC. These checks stop other websites open in the
 * same browser from reading or changing it. Set MF_BIDS_HOSTS to allow more names (comma separated).
 */
const allowed = new Set(["127.0.0.1", "localhost", ...(process.env.MF_BIDS_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)]);

export function proxy(req: NextRequest) {
  const host = req.headers.get("host") ?? "";
  const name = host.replace(/:\d+$/, "").toLowerCase();
  if (!allowed.has(name)) return NextResponse.json({ error: "This address is not allowed." }, { status: 403 });
  if (req.method !== "GET" && req.method !== "HEAD") {
    const origin = req.headers.get("origin");
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== host)) return NextResponse.json({ error: "Requests from other websites are not allowed." }, { status: 403 });
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
