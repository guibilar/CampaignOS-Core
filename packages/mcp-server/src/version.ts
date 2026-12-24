/**
 * The version this server reports to a connecting client.
 *
 * A literal rather than a `package.json` import, because reading the manifest
 * at runtime needs either a JSON import assertion or a filesystem read relative
 * to a path that differs between `src` and `dist` — both more machinery than a
 * one-line constant deserves. `version.test.ts` asserts the two agree, so the
 * literal cannot drift the way the hardcoded "1.0.0" in `server.ts` was about
 * to: it matched the manifest by coincidence and nothing would have noticed the
 * first bump.
 */
export const VERSION = "1.0.0";
