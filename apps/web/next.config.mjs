/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: [
    "@assay/core",
    "@assay/bloxchain-guard",
    "@assay/ens-fleet",
    "@assay/hedera-agent",
  ],
  serverExternalPackages: ["@hashgraph/sdk", "@x402/hedera", "@x402/core", "@x402/fetch"],
};

export default nextConfig;
