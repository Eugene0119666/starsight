import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Let phones / other laptops on the same Wi-Fi or hotspot open `npm run dev`
  // via the Mac's IP (e.g. http://172.20.10.12:3000). Without this, Next.js
  // blocks the dev scripts and pages stay on "Loading…".
  allowedDevOrigins: ["172.20.10.*", "192.168.*.*", "10.*.*.*", "*.local"],
};

export default nextConfig;
