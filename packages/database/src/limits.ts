/**
 * Safety cap for campaign-content list reads: a hard upper bound so a single
 * cheap query can't materialize an entire campaign's dataset (authenticated
 * DoS). This is a backstop, not user-facing pagination.
 *
 * One exported constant rather than the seven identical private copies this
 * replaces. The copies were not merely duplication — the value is load-bearing
 * for the query-cost model (graphql/queryCost.ts tunes NESTED_LIST_FAN_OUT
 * against it), so raising it in one repository silently invalidated that
 * reasoning everywhere else. It was also missing entirely from seventeen list
 * reads, tracking exactly which modules happened to be open when the cap was
 * introduced.
 *
 * A finder that deliberately reads an unbounded set (PrismaEventRepository's
 * findOrdering, which needs every row to renumber them) should say so in place
 * rather than quietly omitting the take.
 */
export const MAX_LIST_RESULTS = 500;
