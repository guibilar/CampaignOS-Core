import { vi } from "vitest";
import { CombinedError, useQuery } from "urql";

/**
 * Test helper: makes one document of an already mocked `useQuery` fail on the
 * network, keeping whatever `data` it is given (undefined for a first load).
 * Returns the re-execute spy, so a test can assert the retry.
 */
export function failQuery(document: unknown, data?: unknown) {
  const answer = vi.mocked(useQuery).getMockImplementation()!;
  const reexecute = vi.fn();
  const failed = {
    data,
    fetching: false,
    stale: false,
    error: new CombinedError({ networkError: new Error("offline") }),
  };
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) =>
    args.query === document
      ? [failed, reexecute]
      : answer(args as never)) as never);
  return reexecute;
}

/**
 * As `failQuery`, for a refresh rather than a first load: the document keeps
 * the data the mock was already answering with (what lastGoodDataExchange does
 * for a transient failure).
 */
export function failRefresh(document: unknown) {
  const answer = vi.mocked(useQuery).getMockImplementation()! as unknown as (
    args: unknown,
  ) => [{ data: unknown }];
  return failQuery(document, answer({ query: document })[0].data);
}
