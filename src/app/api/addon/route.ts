import { writeAddonPrices } from "@/lib/addon-prices";
import { route } from "@/lib/api";
import { installAddon } from "@/lib/wow-folder";

/** Copy the addon into the game folder, with the prices the app has now. */
export const POST = route(async () => {
  const status = installAddon();
  writeAddonPrices();
  return status;
});
