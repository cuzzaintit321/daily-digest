import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./lib/security-headers";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    const appHeaders = Object.entries(
      buildSecurityHeaders({ pathname: "/", isHttps: true }),
    ).map(([key, value]) => ({ key, value }));

    const apiHeaders = Object.entries(
      buildSecurityHeaders({ pathname: "/api/", isHttps: true }),
    ).map(([key, value]) => ({ key, value }));

    return [
      {
        source: "/api/:path*",
        headers: apiHeaders,
      },
      {
        source: "/:path*",
        headers: appHeaders,
      },
    ];
  },
};

export default nextConfig;
