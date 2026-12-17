import type { NextConfig } from "next";

const apiUrl = process.env.NEXT_PUBLIC_API_URL || "";
let apiConnectSrc = "";
if (apiUrl.startsWith("http://") || apiUrl.startsWith("https://")) {
  try {
    apiConnectSrc = new URL(apiUrl).origin;
  } catch {
    apiConnectSrc = "";
  }
}

const proxyTarget = (process.env.API_PROXY_TARGET || process.env.BACKEND_INTERNAL_URL || "").replace(/\/$/, "");
const isProd = process.env.NODE_ENV === "production";

const cspHeader = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"} https://cdn.jsdelivr.net`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https:${apiConnectSrc ? ` ${apiConnectSrc}` : ""}`,
  `connect-src 'self'${apiConnectSrc ? ` ${apiConnectSrc}` : " http://localhost:8000 http://127.0.0.1:8000"} https://cdn.jsdelivr.net https://storage.googleapis.com`,
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: {
    unoptimized: true,
  },
  async rewrites() {
    if (!proxyTarget) return [];
    return [
      {
        source: "/api/v1/:path*",
        destination: `${proxyTarget}/api/v1/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: cspHeader },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
