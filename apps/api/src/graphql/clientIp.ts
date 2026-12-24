import type { IncomingMessage } from "node:http";

import { TRUST_PROXY } from "../config/env";

/**
 * The proxies that are allowed to *append* to X-Forwarded-For, read from
 * TRUSTED_PROXY_IPS (comma-separated). Each entry is a single address or a
 * CIDR range ("172.28.0.10", "172.28.0.0/24", "fd00::/8").
 *
 * The policy is default-deny: when TRUSTED_PROXY_IPS is not set we trust *no*
 * peer's X-Forwarded-For and key on the socket address instead. An earlier
 * revision fell back to "any loopback / RFC1918 / ULA / link-local peer" here,
 * but that is precisely the shape of a co-located container or pod: anything
 * sharing the docker/k8s network could then forge X-Forwarded-For and mint a
 * fresh IP-keyed rate-limit bucket per request. The real proxy addresses are
 * knowable at deploy time (docker-compose pins the web/nginx service to a
 * static address and names it, plus the bridge gateway the host's TLS
 * terminator arrives through), so requiring them to be named explicitly costs
 * one env var and closes the bypass.
 */
export function parseTrustedProxyIps(raw: string | undefined): string[] {
  const entries = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  // Refused at boot rather than skipped. A typo'd entry used to match
  // nothing, which silently keys every request that came through the proxy
  // on the proxy's own address — the whole deployment in one rate-limit
  // bucket, and the first person to hit the login limit locks everyone out.
  for (const entry of entries) {
    if (!isValidTrustedEntry(entry)) {
      throw new Error(
        `TRUSTED_PROXY_IPS entry is not an IP address or CIDR range: ${entry}`,
      );
    }
  }

  return entries;
}

const TRUSTED_PROXY_IPS = parseTrustedProxyIps(process.env.TRUSTED_PROXY_IPS);

/**
 * Normalise an address for comparison. Node reports IPv4 peers that arrived
 * over a dual-stack socket as IPv4-mapped IPv6 ("::ffff:10.0.0.5"); strip that
 * prefix so comparisons see the plain IPv4 address.
 */
function normaliseAddress(address: string): string {
  const lower = address.trim().toLowerCase();
  return lower.startsWith("::ffff:") && lower.includes(".")
    ? lower.slice("::ffff:".length)
    : lower;
}

type ParsedAddress = { family: 4 | 6; value: bigint };

function parseIpv4(address: string): bigint | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

function parseIpv6(address: string): bigint | null {
  // Zone ids ("fe80::1%eth0") name an interface, not a different host.
  const bare = address.split("%")[0]!;
  const halves = bare.split("::");
  if (halves.length > 2) return null;
  const toGroups = (part: string) => (part === "" ? [] : part.split(":"));
  const head = toGroups(halves[0]!);
  const tail = halves.length === 2 ? toGroups(halves[1]!) : [];
  // An embedded IPv4 tail ("::ffff:1.2.3.4", "64:ff9b::1.2.3.4") is two groups.
  const last = tail.length > 0 ? tail : head;
  if (last.length > 0 && last[last.length - 1]!.includes(".")) {
    const v4 = parseIpv4(last.pop()!);
    if (v4 === null) return null;
    last.push(
      ((v4 >> 16n) & 0xffffn).toString(16),
      (v4 & 0xffffn).toString(16),
    );
  }
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [
    ...head,
    ...Array<string>(halves.length === 2 ? missing : 0).fill("0"),
    ...tail,
  ];
  let value = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }
  return value;
}

function parseAddress(raw: string): ParsedAddress | null {
  const address = normaliseAddress(raw);
  const v4 = parseIpv4(address);
  if (v4 !== null) return { family: 4, value: v4 };
  const v6 = address.includes(":") ? parseIpv6(address) : null;
  return v6 === null ? null : { family: 6, value: v6 };
}

function isValidTrustedEntry(entry: string): boolean {
  const parts = entry.split("/");
  if (parts.length > 2) return false;
  const parsed = parseAddress(parts[0]!);
  if (!parsed) return false;
  if (parts.length === 1) return true;
  const width = parsed.family === 4 ? 32 : 128;
  if (!/^\d{1,3}$/.test(parts[1]!)) return false;
  const prefix = Number(parts[1]);
  return prefix >= 0 && prefix <= width;
}

/**
 * Whether `address` is covered by one TRUSTED_PROXY_IPS entry — an exact
 * address, or a CIDR range. Unparseable entries or addresses fall back to an
 * exact (normalised) string comparison rather than matching anything.
 */
function matchesTrustedEntry(address: string, entry: string): boolean {
  const [base, prefixText] = entry.split("/");
  const parsedEntry = parseAddress(base!);
  const parsedAddress = parseAddress(address);
  if (!parsedEntry || !parsedAddress) {
    return (
      prefixText === undefined &&
      normaliseAddress(base!) === normaliseAddress(address)
    );
  }
  if (parsedEntry.family !== parsedAddress.family) return false;
  const width = parsedEntry.family === 4 ? 32 : 128;
  const prefix = prefixText === undefined ? width : Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > width) return false;
  const shift = BigInt(width - prefix);
  return parsedEntry.value >> shift === parsedAddress.value >> shift;
}

function isTrusted(
  address: string | undefined,
  trustedProxyIps: readonly string[],
): boolean {
  if (!address || trustedProxyIps.length === 0) {
    return false;
  }

  return trustedProxyIps.some((entry) => matchesTrustedEntry(address, entry));
}

/**
 * The rate-limit key for an address. IPv4 is used as-is. IPv6 is truncated to
 * its /64: a single subscriber is routinely handed a whole /64, so keying on
 * the full address would let one caller rotate through 2^64 fresh buckets.
 */
export function rateLimitKeyForAddress(address: string): string {
  const parsed = parseAddress(address);
  if (!parsed) return normaliseAddress(address);
  if (parsed.family === 4) return normaliseAddress(address);
  const prefix = parsed.value >> 64n;
  const groups: string[] = [];
  for (let i = 3; i >= 0; i -= 1) {
    groups.push(((prefix >> BigInt(i * 16)) & 0xffffn).toString(16));
  }
  return `${groups.join(":")}::/64`;
}

/**
 * The caller's IP — as a rate-limit key (see rateLimitKeyForAddress), which is
 * the only thing it is used for.
 *
 * The X-Forwarded-For header is only read at all when TRUST_PROXY says a proxy
 * is meant to be in front AND the immediate socket peer is one of the
 * explicitly configured TRUSTED_PROXY_IPS. Neither the boolean flag nor "peer
 * is in a private range" is enough — docker-compose publishes the API's own
 * port and co-locates other containers on the same network. A request that
 * reached the API from anywhere but a named proxy is keyed on its socket
 * address, so its X-Forwarded-For is ignored.
 *
 * When it is read, it is walked **from the right**, skipping every entry that
 * is itself a trusted proxy, and the first untrusted entry is the client. Each
 * proxy appends the address it received the request from
 * (`$proxy_add_x_forwarded_for` in apps/web/nginx.conf), so everything to the
 * right of the first untrusted hop was written by infrastructure we named, and
 * everything to its left is client-controlled. Taking just the last entry
 * (an earlier revision) is right only with exactly one proxy: behind the
 * documented host TLS terminator → nginx → api chain the last entry is the
 * terminator's own (docker bridge) address, so every user shared one bucket.
 *
 * Falls back to the socket address, which is also what dev sees when Vite
 * talks to the API directly with no proxy in between.
 */
export function clientIpFrom(
  req: IncomingMessage,
  trustProxy: boolean = TRUST_PROXY,
  trustedProxyIps: readonly string[] = TRUSTED_PROXY_IPS,
): string {
  const peer = req.socket?.remoteAddress;
  const trusted = trustProxy && isTrusted(peer, trustedProxyIps);
  const header = trusted ? req.headers["x-forwarded-for"] : undefined;
  const raw = Array.isArray(header) ? header.join(",") : header;

  if (raw) {
    const entries = raw
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);

    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (i === 0 || !isTrusted(entries[i], trustedProxyIps)) {
        return rateLimitKeyForAddress(entries[i]!);
      }
    }
  }

  return peer ? rateLimitKeyForAddress(peer) : "unknown";
}
