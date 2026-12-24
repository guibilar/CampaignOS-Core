import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// The API routes that must answer on *this* origin, mirroring the matching
// blocks in nginx.conf.
//
// The SPA itself does not need a proxy — it calls the API at the absolute
// VITE_API_URL and yoga's CORS allows it. OAuth does, and for a reason that is
// not about convenience: `publicOrigin()` derives from WEB_ORIGIN, which in
// dev is this dev server, so the discovery documents advertise
// `http://localhost:5173/oauth/token`, and the resource identifier a token is
// bound to is `http://localhost:5173/mcp`. Those are the URLs a client
// actually calls. Without these entries Vite answers every one of them with
// its SPA fallback — `200 text/html` — and the client fails to parse a
// document that looked like it arrived fine. That is the same failure the
// `location` blocks in nginx.conf exist to prevent; dev had it too.
//
// Regex keys rather than prefixes, and `/oauth/consent` is deliberately absent:
// it is a React route and has to keep reaching the SPA. A `/oauth/` prefix here
// would proxy the one step of this flow a human sees to an API that has never
// heard of it. The trailing `(\?|$)` is because Vite matches these against
// `req.url`, which carries the query string.
const API_PROXY_PATHS = [
  // Prefixes with carve-outs, matching nginx.conf. Listing exact paths here
  // failed the same way it failed there — a spelling nobody anticipated is
  // answered by the SPA with a 200 and HTML, which no client can act on and
  // none of them retries. Everything api-shaped goes to the API, which 404s
  // what it does not serve.
  //
  // acme-challenge is excluded so a local ACME responder still works, and
  // /oauth/consent so the React route survives; the negative lookaheads are
  // this file's version of nginx's `^~` and `=` precedence rules.
  "^/\\.well-known/(?!acme-challenge/)",
  "^/oauth/(?!consent)",
  // The root aliases, for clients that assume the conventional endpoint names
  // at the issuer root rather than reading them out of the metadata document.
  // Exact, and deliberately excluding /register — that is the sign-up page.
  "^/authorize(\\?|$)",
  "^/token(\\?|$)",
  "^/mcp(\\?|$)",
  "^/uploads/",
  // Not needed by the SPA, which posts to the absolute VITE_API_URL — but
  // nginx serves /graphql on this origin in a deployment, and anything that
  // assumes a single origin (the OAuth consent mutations reached by a
  // verification script, a REST client pointed at the dev server) is right to.
  // Subscriptions are the one thing that still goes direct, so the SSE stream
  // does not depend on this hop.
  "^/graphql(\\?|$)",
];

const API_TARGET = process.env.VITE_DEV_API_TARGET ?? "http://localhost:4000";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: Object.fromEntries(
      API_PROXY_PATHS.map((path) => [path, { target: API_TARGET }]),
    ),
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/setupTests.ts"],
    globals: true,
    // Vitest 5's default, stated so the intent survives a default change:
    // call history is wiped before every test.
    clearMocks: true,
    // A couple of tests (e.g. EntityWindow's Lanternfall character-sheet tests)
    // render a ~50-row interactive skills table and drive it with
    // userEvent's realistic per-keystroke simulation — comfortably under
    // the 5s default on a quiet machine, but that default has proven too
    // tight under shared/busy CI-like load. Raised rather than shrinking
    // the rendered tree, since the per-row controls are the actual
    // feature (see the matching note in packages/lantern-plugin/vitest.config.ts).
    // Also covers EntityWindow's first Wayfarer-typed render, which pays
    // the one-time cold cost of the Lanternfall plugin's React.lazy CharacterSheet
    // import — 20s wasn't enough headroom for that on a busy runner (PR #82
    // CI); raised again to match lantern-plugin's own ceiling.
    testTimeout: 45000,
    // @uiw/react-md-editor 4.2 imports its stylesheet from its ESM entry.
    // Node cannot load a .css file, so Vitest must transform this package
    // (and the markdown preview it pulls in) instead of externalizing it.
    server: {
      deps: {
        inline: [/@uiw\/react-md-editor/, /@uiw\/react-markdown-preview/],
      },
    },
  },
});
