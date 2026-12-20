import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  outputFileTracingExcludes: { "/*": ["./.env*", "./.data/**/*", "./.openai/local/**/*"] },
  images: { unoptimized: true },
};

export default nextConfig;
