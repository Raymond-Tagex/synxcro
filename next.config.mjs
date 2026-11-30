/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Stock list CSV uploads go through a server action; the default 1 MB limit is too small for a full list.
  experimental: { serverActions: { bodySizeLimit: "10mb" } },
};
export default nextConfig;
