/**
 * Whether the process runs with production hardening: no GraphiQL, no
 * introspection, no field suggestions, and the Secure `__Host-` cookie.
 *
 * Opt-out rather than opt-in. Keying it on `NODE_ENV === "production"` meant
 * an API started anywhere but the Dockerfile — a process manager, a bare
 * `node` on a VM — ran fully open the moment someone forgot the variable, and
 * nothing said so. Now only an explicit `development` or `test` turns the
 * hardening off; `pnpm dev` sets the former and Vitest the latter.
 *
 * Its own module, free of env.ts's required-secret checks, because cookies.ts
 * reads it per call and must stay importable without a full environment.
 */
export function isProductionMode(
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  return nodeEnv !== "development" && nodeEnv !== "test";
}
