/** @type {import('next').NextConfig} */
const nextConfig = {
  // il driver mssql (tedious) resta un pacchetto Node "normale", non va impacchettato
  serverExternalPackages: ["mssql", "tedious"],
  reactStrictMode: true,
  poweredByHeader: false,
  allowedDevOrigins: ['192.168.1.78'],
};
export default nextConfig;
