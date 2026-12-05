function parseIpv4Octets(ip: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return octets;
}

export function isBlockedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return false;
  const [a, b, c] = octets;
  if (a === 0) return true; // unspecified 0/8
  if (a === 10) return true; // RFC 1918 Class A
  if (a === 100 && b >= 64 && b <= 127) return true; // RFC 6598 CGNAT
  if (a === 127) return true; // loopback 127/8
  if (a === 169 && b === 254) return true; // link-local / IMDS 169.254/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918 Class B
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments 192.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // RFC 1918 Class C
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  return false;
}

function expandIpv6Hextets(raw: string): number[] | null {
  const withoutZone = raw.split("%")[0].toLowerCase();
  if (!withoutZone.includes(":")) return null;

  const halves = withoutZone.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(":");
    const out: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) return null;
      if (part.includes(".")) {
        // Dotted IPv4 tail allowed only as last segment
        if (i !== parts.length - 1) return null;
        const v4 = parseIpv4Octets(part);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
        out.push(parseInt(part, 16));
      }
    }
    return out;
  };

  const left = parseSide(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSide(halves[1]);
  if (!right) return null;
  const fill = 8 - (left.length + right.length);
  if (fill < 1) return null;
  return [...left, ...new Array<number>(fill).fill(0), ...right];
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/**
 * Returns true if `ip` is private, loopback, link-local, CGNAT, benchmarking,
 * multicast, reserved, unspecified, NAT64, or IPv4-mapped to any blocked IPv4 range.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!cleaned) return true;

  if (parseIpv4Octets(cleaned)) {
    return isBlockedIpv4(cleaned);
  }

  const hextets = expandIpv6Hextets(cleaned);
  if (!hextets) {
    return false;
  }

  // :: (unspecified) or ::1 (loopback)
  if (hextets.slice(0, 7).every((h) => h === 0) && (hextets[7] === 0 || hextets[7] === 1)) {
    return true;
  }
  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0xffff
  ) {
    return isBlockedIpv4(hextetsToIpv4(hextets[6], hextets[7]));
  }
  // ::/96 IPv4-compatible IPv6 (deprecated)
  if (hextets.slice(0, 6).every((h) => h === 0)) {
    return isBlockedIpv4(hextetsToIpv4(hextets[6], hextets[7]));
  }
  // 64:ff9b::/96 NAT64 well-known prefix
  if (
    hextets[0] === 0x0064 &&
    hextets[1] === 0xff9b &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0
  ) {
    return isBlockedIpv4(hextetsToIpv4(hextets[6], hextets[7]));
  }
  // 64:ff9b:1::/48 NAT64 local-use
  if (hextets[0] === 0x0064 && hextets[1] === 0xff9b && hextets[2] === 1) {
    return true;
  }
  // fe80::/10 link-local (covers fe80..febf, including fe90::1)
  if ((hextets[0] & 0xffc0) === 0xfe80) {
    return true;
  }
  // fc00::/7 unique local addresses (ULA)
  if ((hextets[0] & 0xfe00) === 0xfc00) {
    return true;
  }
  // ff00::/8 multicast
  if ((hextets[0] & 0xff00) === 0xff00) {
    return true;
  }
  // 100::/64 discard prefix
  if (
    hextets[0] === 0x0100 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0
  ) {
    return true;
  }
  // 2001::/32 Teredo tunneling
  if (hextets[0] === 0x2001 && hextets[1] === 0x0000) {
    return true;
  }
  // 2001:db8::/32 documentation
  if (hextets[0] === 0x2001 && hextets[1] === 0x0db8) {
    return true;
  }
  // 2002::/16 6to4 IPv4-in-IPv6 tunnel
  if (hextets[0] === 0x2002) {
    return true;
  }
  // ::ffff:0:0:0/96 SIIT IPv4-translated addresses
  if (
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0xffff &&
    hextets[5] === 0
  ) {
    return true;
  }

  return false;
}

/**
 * Check whether a hostname is a literal non-public IP or a reserved local/internal hostname.
 * Properly avoids false positives on domains starting with `fc`/`fd` (e.g. `fdic.gov`).
 */
export function isBlockedHostname(rawHost: string): boolean {
  const normalized = rawHost
    .trim()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "")
    .toLowerCase();

  if (!normalized) return true;

  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    normalized.endsWith(".ts.net") ||
    normalized.endsWith(".arpa") ||
    normalized === "metadata.google.internal"
  ) {
    return true;
  }

  if (parseIpv4Octets(normalized) || normalized.includes(":")) {
    return isPrivateOrReservedIp(normalized);
  }

  return false;
}
