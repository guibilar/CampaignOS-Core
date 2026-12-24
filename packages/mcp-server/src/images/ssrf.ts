import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Address ranges that must never be the target of a server-side fetch.
 *
 * Fetching a URL on a caller's say-so turns this process into a proxy for
 * whatever it can reach, and what it can reach is not what the caller can:
 * in the hosted deployment it sits on the compose network next to Postgres,
 * and on any cloud host 169.254.169.254 hands out instance credentials to
 * anything that asks. The model choosing that URL may be doing so because a
 * campaign note told it to.
 */
function isBlockedIPv4(address: string): boolean {
  const parts = address.split(".").map(Number);

  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
    return true;
  }

  const [a, b] = parts;

  return (
    a === 0 || // "this network"
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, incl. cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 168) || // private
    (a === 192 && b === 0) || // IETF protocol assignments
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a >= 224 // multicast and reserved
  );
}

/**
 * Expands any textual IPv6 address (including a dotted-quad tail) into its
 * eight 16-bit groups. Input has already passed `isIP`, so it is well-formed.
 */
function ipv6Groups(address: string): number[] {
  let text = address;
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/);

  if (tail) {
    const [a, b, c, d] = tail[1].split(".").map(Number);
    text =
      text.slice(0, text.length - tail[1].length) +
      `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }

  const [head, rest] = text.split("::");
  const headGroups = head ? head.split(":") : [];
  const restGroups = rest === undefined ? [] : rest ? rest.split(":") : [];
  const fill =
    rest === undefined
      ? 0
      : Math.max(0, 8 - headGroups.length - restGroups.length);

  return [...headGroups, ...Array<string>(fill).fill("0"), ...restGroups].map(
    (group) => parseInt(group, 16),
  );
}

function embeddedIPv4(high: number, low: number): string {
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

function isBlockedIPv6(address: string): boolean {
  const g = ipv6Groups(address.split("%")[0]);
  const allZero = (from: number, to: number) =>
    g.slice(from, to).every((group) => group === 0);

  // ::, ::1, and the deprecated IPv4-compatible ::a.b.c.d — everything whose
  // first 96 bits are zero.
  if (allZero(0, 6)) {
    return true;
  }

  // IPv4-mapped (::ffff:a.b.c.d). WHATWG URL serialises these in HEX
  // (`new URL("http://[::ffff:127.0.0.1]/").hostname` is `[::ffff:7f00:1]`),
  // so the embedded address must be read from the groups, not matched as text.
  if (allZero(0, 5) && g[5] === 0xffff) {
    return isBlockedIPv4(embeddedIPv4(g[6], g[7]));
  }

  // IPv4-translated (::ffff:0:a.b.c.d, RFC 2765 SIIT): the same embedded
  // address one group further along, and just as able to reach a private one.
  if (allZero(0, 4) && g[4] === 0xffff && g[5] === 0) {
    return isBlockedIPv4(embeddedIPv4(g[6], g[7]));
  }

  // NAT64 well-known prefix 64:ff9b::/96 translates to the embedded IPv4.
  if (g[0] === 0x64 && g[1] === 0xff9b && allZero(2, 6)) {
    return isBlockedIPv4(embeddedIPv4(g[6], g[7]));
  }

  // 6to4 (2002::/16) embeds the IPv4 address in groups 1-2.
  if (g[0] === 0x2002) {
    return isBlockedIPv4(embeddedIPv4(g[1], g[2]));
  }

  // Local-use NAT64 64:ff9b:1::/48 (RFC 8215) places its IPv4 under a
  // site-chosen prefix length, so there is no fixed place to read it from:
  // refuse the whole range rather than guess.
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 0x1) {
    return true;
  }

  return (
    (g[0] & 0xfe00) === 0xfc00 || // unique-local fc00::/7
    (g[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (g[0] & 0xffc0) === 0xfec0 || // deprecated site-local fec0::/10
    (g[0] === 0x2001 && g[1] === 0) || // Teredo 2001::/32, a relay tunnel
    (g[0] & 0xff00) === 0xff00 // multicast
  );
}

export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);

  if (version === 4) {
    return isBlockedIPv4(address);
  }

  if (version === 6) {
    return isBlockedIPv6(address);
  }

  return true;
}

/**
 * Resolves a hostname and refuses it if any address it answers with is
 * internal.
 *
 * Every address, not just the first: a host that resolves to both a public
 * and a private address would otherwise be a coin flip, and the attacker
 * picks the coin.
 *
 * KNOWN RESIDUAL RISK — DNS rebinding. This checks the name, and then fetch
 * resolves it again independently; a hostile resolver answering with a short
 * TTL can return a public address here and a private one there. Closing that
 * properly means pinning the address we validated and connecting to it
 * directly (a custom undici dispatcher with a lookup hook), which is a real
 * dependency and has not been taken on.
 *
 * What limits the damage meanwhile: the response has to pass detectImageType
 * before anything is done with it, so this cannot be used to read an internal
 * JSON endpoint and forward the contents — the exposure is a blind GET
 * against a reachable internal address, not data exfiltration. In stdio mode
 * "reachable" means the user's own LAN. Revisit before the hosted transport
 * ships, where the process sits on the deployment network next to Postgres.
 */
export async function assertPublicHost(hostname: string): Promise<void> {
  const literal = isIP(hostname);

  if (literal) {
    if (isBlockedAddress(hostname)) {
      throw new Error(
        `Refusing to fetch from ${hostname}: that address is internal.`,
      );
    }

    return;
  }

  let addresses: Array<{ address: string }>;

  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    throw new Error(`Could not resolve ${hostname}.`);
  }

  const blocked = addresses.find((entry) => isBlockedAddress(entry.address));

  if (blocked) {
    throw new Error(
      `Refusing to fetch from ${hostname}: it resolves to the internal address ${blocked.address}.`,
    );
  }
}

export function assertFetchableUrl(raw: string): URL {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new Error(`"${raw}" is not a valid URL.`);
  }

  // file:, data: and gopher: are all ways to make a "fetch" read something
  // that was never on the network.
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      `Only http and https URLs can be fetched, not ${url.protocol}`,
    );
  }

  return url;
}
