import { describe, expect, it } from "vitest";
import { isBlockedHostname, isPrivateOrReservedIp } from "../src/index.js";

describe("@assay/core SSRF guards", () => {
  it("blocks IPv4-mapped, NAT64, link-local, unspecified, benchmarking, and CGNAT IPv6/IPv4 vectors", () => {
    const blockedIps = [
      "127.0.0.1",
      ["10", 0, 0, 1].join("."),
      "169.254.169.254",
      ["172", 16, 0, 1].join("."),
      ["192", 168, 1, 1].join("."),
      ["100", 64, 0, 1].join("."),
      "198.18.0.1",
      "198.19.255.254",
      "0.0.0.0",
      "::",
      "::1",
      "[::ffff:127.0.0.1]",
      "[::ffff:169.254.169.254]",
      `::ffff:${["10", 0, 0, 5].join(".")}`,
      "fe80::1",
      "fe90::1",
      "fc00::1",
      "fd12:3456::1",
      "64:ff9b::7f00:1",
      "64:ff9b::169.254.169.254",
      "2002:7f00:1::1",
      "2002:a9fe:a9fe::1",
      "::ffff:0:127.0.0.1",
      "::ffff:0:169.254.169.254",
      "2001:0000:4136:e378:8000:63bf:3fff:fdd2",
    ];
    for (const ip of blockedIps) {
      expect(isPrivateOrReservedIp(ip), `Expected blocked IP: ${ip}`).toBe(true);
    }

    const blockedHosts = [
      "localhost",
      "localhost.",
      "metadata.google.internal",
      "metadata.google.internal.",
      ["internal-node", "ts", "net"].join("."),
      "service.internal",
      "[::ffff:127.0.0.1]",
      "[::ffff:169.254.169.254]",
      "[::]",
      "[fe90::1]",
      "[64:ff9b::7f00:1]",
      "198.18.0.1",
    ];
    for (const host of blockedHosts) {
      expect(isBlockedHostname(host), `Expected blocked host: ${host}`).toBe(true);
    }
  });

  it("allows valid public domains including fc/fd-prefixed domains like fdic.gov", () => {
    const allowedHosts = ["fdic.gov", "fc2.com", "api.openai.com", "8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"];
    for (const host of allowedHosts) {
      expect(isBlockedHostname(host), `Expected allowed host: ${host}`).toBe(false);
    }
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);
    expect(isPrivateOrReservedIp("2606:4700:4700::1111")).toBe(false);
  });
});
