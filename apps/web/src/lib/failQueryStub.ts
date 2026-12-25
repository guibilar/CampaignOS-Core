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
