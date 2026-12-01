import type { NextConfig } from "next";

// Extra hosts allowed to reach the dev server, e.g. a phone on the LAN testing the till.
// Comma-separated, set in .env.local: ALLOWED_DEV_ORIGINS=192.168.0.104
const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  allowedDevOrigins,
};

export default nextConfig;
