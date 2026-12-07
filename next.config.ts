import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone",
  // Uploaded to tracking-log and deleted in the image build, so they are never served (Dockerfile).
  productionBrowserSourceMaps: true,
  cacheComponents: true,
  // /ingest proxies PostHog paths that end in a slash (/e/); a redirect would break them.
  skipTrailingSlashRedirect: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
