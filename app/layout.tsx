import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Setpiece — wedding layouts your clients can see",
  description: "Turn a couple's brief into a 3D venue layout, a concept and a budget they can approve.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#121110" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
