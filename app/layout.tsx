import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "StarSight — event previews your clients can see",
    template: "%s — StarSight",
  },
  applicationName: "StarSight",
  description: "Show a client their event space in 3D with vendors' real items, a quote and a link they can approve.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#121110" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
