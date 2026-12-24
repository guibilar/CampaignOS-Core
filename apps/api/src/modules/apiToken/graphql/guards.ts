/**
 * The guard that keeps a token from minting another token lives with the
 * other session-kind checks in modules/auth, because requireSysAdmin needs
 * exactly the same rule and the two must not drift apart.
 */
export { requirePasswordSession } from "../../auth/graphql/guards";
