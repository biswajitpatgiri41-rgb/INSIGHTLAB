import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keep dev and production artifacts separate so running a build does not corrupt next dev.
  distDir: process.env.NODE_ENV === "development" ? ".next-dev" : ".next",
  // Keep Next.js output tracing inside this monorepo, not its parent workspace.
  outputFileTracingRoot: path.resolve(__dirname, "../.."),
};

export default nextConfig;
