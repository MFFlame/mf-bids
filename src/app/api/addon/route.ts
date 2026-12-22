import { route } from "@/lib/api";
import { installAddon } from "@/lib/wow-folder";

/** Copy the ForeverScanner addon into the game folder. */
export const POST = route(async () => installAddon());
