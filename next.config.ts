import type { NextConfig } from "next";
import { parseClientEnv, parseServerEnv } from "./src/env/schema";

if (process.env.SKIP_ENV_VALIDATION !== "1") {
  parseClientEnv(process.env);
  parseServerEnv(process.env);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
};

export default nextConfig;
