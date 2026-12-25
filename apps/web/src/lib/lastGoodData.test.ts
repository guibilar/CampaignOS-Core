import { describe, expect, it } from "vitest";
import {
  cacheExchange,
  CombinedError,
  createClient,
  fetchExchange,
  gql,
} from "urql";

import { isTransientError, lastGoodDataExchange } from "./lastGoodData";

const QUERY = gql`
  query Thing {
    thing
  }
`;

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function refusal(code: string): Response {
  return json({
    data: { thing: null },
    errors: [{ message: "no", extensions: { code } }],
  });
}

/**
 * A real client over scripted answers, with one reader held open the way a
 * mounted window holds it. `read` re-reads and resolves with the new result.
 */
function windowOver(answers: (Response | Error)[]) {
  const client = createClient({
    url: "http://localhost/graphql",
    preferGetMethod: false,
    fetch: async () => {
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return next;
    },
    exchanges: [lastGoodDataExchange(), cacheExchange, fetchExchange],
  });
  const query = () =>
    client.query(QUERY, {}, { requestPolicy: "network-only" });
  let reader: { unsubscribe: () => void } | undefined;

  return {
    async read() {
      const result = query().toPromise();
      reader ??= query().subscribe(() => {});
      return result;
    },
    close: () => reader?.unsubscribe(),
  };
}

describe("lastGoodDataExchange", () => {
  it.each([
    ["the network drops", () => new Error("Failed to fetch")],
    ["the server faults", () => refusal("INTERNAL_SERVER_ERROR")],
    ["the server is busy", () => refusal("TOO_MANY_REQUESTS")],
  ])("keeps the last answer, with the error, when %s", async (_n, failure) => {
    const open = windowOver([json({ data: { thing: "kept" } }), failure()]);
    await open.read();

    const failed = await open.read();
    expect(failed.data).toEqual({ thing: "kept" });
    expect(failed.error).toBeDefined();
    open.close();
  });

  // A refusal is an answer: what is on screen is no longer the viewer's.
  it.each(["FORBIDDEN", "NOT_FOUND", "UNAUTHENTICATED"])(
    "never serves old data over %s",
    async (code) => {
      const open = windowOver([
        json({ data: { thing: "secret" } }),
        refusal(code),
        new Error("Failed to fetch"),
      ]);
      await open.read();
      expect((await open.read()).data).toEqual({ thing: null });
      // Nor afterwards, once the network drops too.
      expect((await open.read()).data).toBeUndefined();
      open.close();
    },
  );

  it("forgets the answer once nothing is reading it", async () => {
    const open = windowOver([
      json({ data: { thing: "kept" } }),
      new Error("Failed to fetch"),
    ]);
    await open.read();
    open.close();
    await Promise.resolve();

    expect((await open.read()).data).toBeUndefined();
  });

  it("has nothing to offer when the first read fails", async () => {
    const open = windowOver([new Error("Failed to fetch")]);

    expect((await open.read()).data).toBeUndefined();
    open.close();
  });
});

describe("isTransientError", () => {
  it("treats an unknown code as a refusal", () => {
    expect(
      isTransientError(
        new CombinedError({
          graphQLErrors: [
            { message: "x", extensions: { code: "SOMETHING_NEW" } },
          ],
        }),
      ),
    ).toBe(false);
    expect(isTransientError(undefined)).toBe(false);
  });
});
