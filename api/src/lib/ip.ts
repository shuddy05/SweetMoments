import net from "node:net";
import type { Request } from "express";

function expandIpv6ToGroups(ipv6: string): string[] | null {
  let addr = ipv6.toLowerCase();

  // Convert trailing embedded IPv4 (e.g. ::ffff:192.0.2.128) into two hex groups
  const lastColon = addr.lastIndexOf(":");
  const tail = addr.slice(lastColon + 1);
  if (tail.includes(".") && net.isIPv4(tail)) {
    const octets = tail.split(".").map((n) => Number.parseInt(n, 10));
    if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return null;
    }
    const g1 = (((octets[0] ?? 0) << 8) | (octets[1] ?? 0)).toString(16);
    const g2 = (((octets[2] ?? 0) << 8) | (octets[3] ?? 0)).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${g1}:${g2}`;
  }

  const halves = addr.split("::");
  if (halves.length > 2) {
    return null;
  }

  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right =
    halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];

  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) {
    return null;
  }

  const groups = [
    ...left,
    ...Array.from({ length: missing }, () => "0"),
    ...right,
  ];

  if (groups.length !== 8) {
    return null;
  }

  return groups.map((g) => g.padStart(4, "0"));
}

export function normalizeIp(rawIp: string): string {
  let candidate = rawIp.trim();
  if (!candidate) {
    return "unknown";
  }

  // Strip IPv6 zone identifier (e.g. fe80::1%lo0)
  const zoneIdx = candidate.indexOf("%");
  if (zoneIdx !== -1) {
    candidate = candidate.slice(0, zoneIdx);
  }

  // Handle bracketed IPv6 with optional port: [2001:db8::1]:443
  if (candidate.startsWith("[")) {
    const endBracket = candidate.indexOf("]");
    if (endBracket !== -1) {
      candidate = candidate.slice(1, endBracket);
    }
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(candidate)) {
    // IPv4 with port: 203.0.113.10:54321
    candidate = candidate.slice(0, candidate.lastIndexOf(":"));
  }

  if (net.isIPv4(candidate)) {
    return candidate;
  }

  if (net.isIPv6(candidate)) {
    const groups = expandIpv6ToGroups(candidate);
    if (!groups) {
      return candidate.toLowerCase();
    }

    // Unwrap IPv4-mapped IPv6 addresses (::ffff:a.b.c.d)
    const isIpv4Mapped =
      groups[0] === "0000" &&
      groups[1] === "0000" &&
      groups[2] === "0000" &&
      groups[3] === "0000" &&
      groups[4] === "0000" &&
      groups[5] === "ffff";

    if (isIpv4Mapped) {
      const high = Number.parseInt(groups[6] ?? "0", 16);
      const low = Number.parseInt(groups[7] ?? "0", 16);
      return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
    }

    // Collapse IPv6 to its /64 subnet prefix so one household/host maps to one key
    return `${groups[0]}:${groups[1]}:${groups[2]}:${groups[3]}::/64`;
  }

  return "unknown";
}

export function getClientIp(req: Request): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim().length > 0) {
    const first = xff.split(",")[0];
    if (first) {
      return normalizeIp(first);
    }
  } else if (Array.isArray(xff) && xff.length > 0) {
    const first = xff[0]?.split(",")[0];
    if (first) {
      return normalizeIp(first);
    }
  }

  const xRealIp = req.headers["x-real-ip"];
  if (typeof xRealIp === "string" && xRealIp.trim().length > 0) {
    return normalizeIp(xRealIp);
  }

  if (typeof req.ip === "string" && req.ip.length > 0) {
    return normalizeIp(req.ip);
  }

  if (req.socket?.remoteAddress) {
    return normalizeIp(req.socket.remoteAddress);
  }

  return "unknown";
}
