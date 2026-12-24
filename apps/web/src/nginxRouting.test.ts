import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Reads nginx.conf and asserts the handful of directives whose absence has
 * actually broken production.
 *
 * Be clear about what this is not: nginx never parses this file here, so this
 * cannot catch a syntax error, and it cannot prove precedence resolves the way
 * the directives say it should. `nginx -t` and a request against a running
 * container are still the real check. What it does catch is the specific thing
 * that keeps happening — a routing property being quietly dropped by an edit
 * that looked local — for four rules that each cost a production incident or
 * would have.
 */
const CONF = readFileSync(
  join(import.meta.dirname, "..", "nginx.conf"),
  "utf8",
);

describe("nginx.conf routing invariants", () => {
  it("emits relative redirects", () => {
    // nginx generates its own 301 for a prefix location ending in `/` that is
    // handled by proxy_pass, when the request omits the trailing slash. It
    // builds that URL from $host and the listen port — 8080, behind a TLS
    // terminator — so an absolute Location names an origin no external client
    // can reach. `/oauth` redirected to a dead internal URL in production
    // until this was set.
    expect(CONF).toMatch(/^\s*absolute_redirect\s+off;/m);
  });

  it("keeps ACME ahead of the /.well-known/ proxy", () => {
    // `^~` outranks a plain prefix, so the challenge path is served locally
    // rather than proxied. Proxying it breaks certificate renewal, which fails
    // slowly and silently — a cert simply stops renewing.
    expect(CONF).toMatch(/location\s+\^~\s+\/\.well-known\/acme-challenge\//);
  });

  it("keeps the consent page ahead of the /oauth/ proxy", () => {
    // An exact `=` match outranks any prefix. /oauth/consent is a React route
    // and the one step of this flow a human sees; proxying it to the API sends
    // the user to something that has never heard of it.
    expect(CONF).toMatch(/location\s+=\s+\/oauth\/consent\s*\{/);
  });

  it("proxies both namespaces wholesale rather than listing paths", () => {
    // The inversion that ended four production failures. Listing exact paths
    // meant an unanticipated spelling fell to `location /` and was answered
    // with index.html and a 200 — indistinguishable from success, so nothing
    // retried or alerted. Prefixes send it to the API, which 404s honestly.
    expect(CONF).toMatch(/location\s+\/\.well-known\/\s*\{/);
    expect(CONF).toMatch(/location\s+\/oauth\/\s*\{/);
  });
});
