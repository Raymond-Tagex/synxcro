import { readFileSync } from "node:fs";

// The version shown under the logo: package.json "version" (raise it with every release), the commit Vercel built,
// and the build date (SAST). Fixed at build time.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const sha = (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7) || "local";
const built = new Date().toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", year: "numeric" });

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  env: { NEXT_PUBLIC_APP_VERSION: pkg.version, NEXT_PUBLIC_APP_COMMIT: sha, NEXT_PUBLIC_APP_BUILT: built },
  // Stock list CSV uploads go through a server action; the default 1 MB limit is too small for a full list.
  experimental: { serverActions: { bodySizeLimit: "10mb" } },
};
export default nextConfig;
