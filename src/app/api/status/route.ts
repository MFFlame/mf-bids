import { route } from "@/lib/api";

/** The desktop app waits for this before it shows the window. */
export const GET = route(async () => ({ app: "mf-bids" }));
