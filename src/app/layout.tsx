import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { Shell } from "@/components/shell";
import "./globals.css";

export const metadata: Metadata = { title: "MF Bids", description: "Auction house prices, sources and crafting profit for WoW Forever" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Suspense fallback={<p className="p-6 text-soft">Loading...</p>}>
          <Shell>{children}</Shell>
        </Suspense>
      </body>
    </html>
  );
}
