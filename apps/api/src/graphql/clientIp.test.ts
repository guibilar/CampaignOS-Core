import { describe, expect, it } from "vitest";
import type { IncomingMessage } from "node:http";

import {
  clientIpFrom,
  parseTrustedProxyIps,
  rateLimitKeyForAddress,
} from "./clientIp";

function makeRequest(
  headers: Record<string, string | string[]>,
  remoteAddress?: string,
): IncomingMessage {
  return { headers, socket: { remoteAddress } } as unknown as IncomingMessage;
}

// The address docker-compose pins the web/nginx service to and hands the api
// as TRUSTED_PROXY_IPS. Passed explicitly here so the tests do not depend on
// the process env the module happened to load with.
const PROXY = "203.0.113.7";

describe("clientIpFrom", () => {
  it("falls back to the socket address with no proxy header", () => {
    expect(clientIpFrom(makeRequest({}, "10.0.0.5"), true, [PROXY])).toBe(
      "10.0.0.5",
    );
  });

  it("uses the forwarded address when the peer is the configured proxy", () => {
    const req = makeRequest({ "x-forwarded-for": "198.51.100.23" }, PROXY);

    expect(clientIpFrom(req, true, [PROXY])).toBe("198.51.100.23");
  });

  // The peer must actually be the configured proxy, not merely a request that
  // arrived while TRUST_PROXY happens to be on. An attacker reaching the
  // published API port directly is the socket peer themselves, so their forged
  // X-Forwarded-For is ignored and we key on that peer address.
  it("ignores a forged forwarded header from an untrusted peer", () => {
    const req = makeRequest(
      { "x-forwarded-for": "198.51.100.23" },
      "198.51.100.9",
    );

    expect(clientIpFrom(req, true, [PROXY])).toBe("198.51.100.9");
  });

  it("cannot be walked past by rotating a forged header from an untrusted peer", () => {
    const first = makeRequest({ "x-forwarded-for": "1.1.1.1" }, "198.51.100.9");
    const second = makeRequest(
      { "x-forwarded-for": "2.2.2.2" },
      "198.51.100.9",
    );

    expect(clientIpFrom(first, true, [PROXY])).toBe(
      clientIpFrom(second, true, [PROXY]),
    );
    expect(clientIpFrom(first, true, [PROXY])).toBe("198.51.100.9");
  });

  // nginx uses $proxy_add_x_forwarded_for, which appends the real peer to
  // whatever the client sent. Trusting the leftmost entry would let a
  // caller dodge the limit by forging a header per request.
  it("takes the last entry, not the client-supplied prefix", () => {
    const req = makeRequest(
      { "x-forwarded-for": "1.2.3.4, 5.6.7.8, 198.51.100.23" },
      PROXY,
    );

    expect(clientIpFrom(req, true, [PROXY])).toBe("198.51.100.23");
  });

  it("handles a repeated header arriving as an array", () => {
    const req = makeRequest(
      { "x-forwarded-for": ["1.2.3.4", "198.51.100.23"] },
      PROXY,
    );

    expect(clientIpFrom(req, true, [PROXY])).toBe("198.51.100.23");
  });

  it("matches an IPv4-mapped IPv6 peer against a plain-IPv4 config entry", () => {
    const req = makeRequest(
      { "x-forwarded-for": "198.51.100.23" },
      `::ffff:${PROXY}`,
    );

    expect(clientIpFrom(req, true, [PROXY])).toBe("198.51.100.23");
  });

  it("ignores a blank header", () => {
    const req = makeRequest({ "x-forwarded-for": "  ,  " }, PROXY);

    expect(clientIpFrom(req, true, [PROXY])).toBe(PROXY);
  });

  it("returns a stable placeholder when nothing identifies the caller", () => {
    expect(clientIpFrom(makeRequest({}), true, [PROXY])).toBe("unknown");
  });

  // Default-deny: with no TRUSTED_PROXY_IPS configured, a private-range peer is
  // not evidence of the proxy. A co-located container/pod sharing the docker or
  // k8s network could otherwise forge X-Forwarded-For and rotate its
  // rate-limit key, so its header is ignored and we key on the peer address.
  describe("with TRUSTED_PROXY_IPS unset (default-deny)", () => {
    it("ignores a forged forwarded header from a private-range peer", () => {
      const req = makeRequest(
        { "x-forwarded-for": "198.51.100.23" },
        "10.0.0.5",
      );

      expect(clientIpFrom(req, true, [])).toBe("10.0.0.5");
    });

    it("ignores a forged forwarded header from a loopback peer", () => {
      const req = makeRequest(
        { "x-forwarded-for": "198.51.100.23" },
        "127.0.0.1",
      );

      expect(clientIpFrom(req, true, [])).toBe("127.0.0.1");
    });

    it("cannot be made to key on a spoofed chain from a private peer", () => {
      const first = makeRequest(
        { "x-forwarded-for": "1.1.1.1, 2.2.2.2" },
        "10.0.0.5",
      );
      const second = makeRequest(
        { "x-forwarded-for": "3.3.3.3, 4.4.4.4" },
        "10.0.0.5",
      );

      expect(clientIpFrom(first, true, [])).toBe(
        clientIpFrom(second, true, []),
      );
      expect(clientIpFrom(first, true, [])).toBe("10.0.0.5");
    });
  });

  // "Last entry" is only trustworthy because nginx appended it. A request that
  // reached the API without a trusted proxy in front carries whatever the
  // client typed, so believing any of it would let a caller mint a fresh
  // rate-limit bucket per request.
  describe("with TRUST_PROXY off", () => {
    it("ignores the forwarded header entirely", () => {
      const req = makeRequest({ "x-forwarded-for": "198.51.100.23" }, PROXY);

      expect(clientIpFrom(req, false, [PROXY])).toBe(PROXY);
    });

    it("cannot be made to key on a spoofed chain", () => {
      const first = makeRequest(
        { "x-forwarded-for": "1.1.1.1, 2.2.2.2" },
        PROXY,
      );
      const second = makeRequest(
        { "x-forwarded-for": "3.3.3.3, 4.4.4.4" },
        PROXY,
      );

      expect(clientIpFrom(first, false, [PROXY])).toBe(
        clientIpFrom(second, false, [PROXY]),
      );
    });
  });

  // The documented deployment: a host TLS terminator → nginx (the web
  // container) → api. The terminator connects to nginx's loopback-published
  // port, so nginx's $remote_addr is the docker bridge gateway, and nginx
  // appends that. Taking the last entry keyed every user on the gateway.
  describe("behind the host TLS terminator and nginx", () => {
    const NGINX = "172.28.0.10";
    const GATEWAY = "172.28.0.1";
    const trusted = [NGINX, GATEWAY];

    it("keys on the client the terminator saw, not on the gateway", () => {
      const req = makeRequest(
        { "x-forwarded-for": `198.51.100.23, ${GATEWAY}` },
        NGINX,
      );

      expect(clientIpFrom(req, true, trusted)).toBe("198.51.100.23");
    });

    it("gives two clients two keys", () => {
      const a = makeRequest(
        { "x-forwarded-for": `198.51.100.23, ${GATEWAY}` },
        NGINX,
      );
      const b = makeRequest(
        { "x-forwarded-for": `203.0.113.99, ${GATEWAY}` },
        NGINX,
      );

      expect(clientIpFrom(a, true, trusted)).not.toBe(
        clientIpFrom(b, true, trusted),
      );
    });

    it("still ignores what the client forged to the left of the terminator", () => {
      const req = makeRequest(
        { "x-forwarded-for": `1.1.1.1, 198.51.100.23, ${GATEWAY}` },
        NGINX,
      );

      expect(clientIpFrom(req, true, trusted)).toBe("198.51.100.23");
    });

    it("accepts the trusted hops as a CIDR range", () => {
      const req = makeRequest(
        { "x-forwarded-for": `198.51.100.23, ${GATEWAY}` },
        NGINX,
      );

      expect(clientIpFrom(req, true, ["172.28.0.0/24"])).toBe("198.51.100.23");
    });

    it("does not trust a peer outside the CIDR range", () => {
      const req = makeRequest(
        { "x-forwarded-for": "198.51.100.23" },
        "172.28.1.5",
      );

      expect(clientIpFrom(req, true, ["172.28.0.0/24"])).toBe("172.28.1.5");
    });
  });

  describe("IPv6 keys", () => {
    it("keys every address in one /64 together", () => {
      const a = makeRequest({}, "2001:db8:1:2:aaaa::1");
      const b = makeRequest({}, "2001:db8:1:2:ffff:ffff:ffff:ffff");

      expect(clientIpFrom(a, false, [])).toBe("2001:db8:1:2::/64");
      expect(clientIpFrom(b, false, [])).toBe(clientIpFrom(a, false, []));
    });

    it("keeps different /64s apart", () => {
      expect(rateLimitKeyForAddress("2001:db8:1:2::1")).not.toBe(
        rateLimitKeyForAddress("2001:db8:1:3::1"),
      );
    });

    it("leaves IPv4 and IPv4-mapped peers as plain IPv4", () => {
      expect(rateLimitKeyForAddress("::ffff:10.0.0.5")).toBe("10.0.0.5");
      expect(rateLimitKeyForAddress("10.0.0.5")).toBe("10.0.0.5");
    });

    it("matches an IPv6 proxy by CIDR", () => {
      const req = makeRequest(
        { "x-forwarded-for": "198.51.100.23" },
        "fd00::10",
      );

      expect(clientIpFrom(req, true, ["fd00::/8"])).toBe("198.51.100.23");
    });
  });
});

describe("parseTrustedProxyIps", () => {
  it("accepts addresses and CIDR ranges", () => {
    expect(
      parseTrustedProxyIps(" 172.28.0.10, 172.28.0.0/24 ,fd00::/8,::1"),
    ).toEqual(["172.28.0.10", "172.28.0.0/24", "fd00::/8", "::1"]);
  });

  it("refuses an entry that is neither", () => {
    for (const bad of ["web", "172.28.0.300", "10.0.0.0/33", "10.0.0.1/x"]) {
      expect(() => parseTrustedProxyIps(bad)).toThrow(/TRUSTED_PROXY_IPS/);
    }
  });
});
