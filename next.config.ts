import type { NextConfig } from "next";

const config: NextConfig = {
  // A small server folder with only the code it needs; scripts/prepare-desktop.mjs packs it into the desktop app.
  output: "standalone",
  outputFileTracingExcludes: { "/*": ["./data/**", "./.tools/**", "./release/**", "./build/**", "./.env*", "./addon/**"] },
  poweredByHeader: false,
};
export default config;
