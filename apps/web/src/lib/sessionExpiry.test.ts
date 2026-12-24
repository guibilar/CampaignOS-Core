import { GraphQLError } from "graphql";
import { CombinedError, makeOperation, type Operation } from "urql";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  handleSessionExpiry,
  isPublicPath,
  isSessionExpiredError,
  redirectToSignIn,
  resetSessionExpiryForTests,
  sessionExpiryExchange,
} from "./sessionExpiry";

function operation(kind: Operation["kind"]): Operation {
  return makeOperation(
    kind,
    {
      key: 1,
      query: { kind: "Document", definitions: [] } as never,
      variables: {},
    },
    { url: "/graphql", requestPolicy: "network-only" } as never,
  );
}

function unauthenticated(): CombinedError {
  return new CombinedError({
    graphQLErrors: [
      new GraphQLError("Not authenticated", {
        extensions: { code: "UNAUTHENTICATED" },
      }),
    ],
  });
}

describe("isPublicPath", () => {
  it.each([
    "/",
    "/login",
    "/register/tok",
    "/invites",
    "/reset-password",
    "/confirm-email/x",
  ])("treats %s as public", (path) => {
    expect(isPublicPath(path)).toBe(true);
  });

  it.each([
    "/dashboard",
    "/campaigns/1",
    "/account",
    "/oauth/consent",
    "/loginx",
  ])("treats %s as protected", (path) => {
    expect(isPublicPath(path)).toBe(false);
  });
});

describe("isSessionExpiredError", () => {
  it("is true for an UNAUTHENTICATED query", () => {
    expect(isSessionExpiredError(unauthenticated(), operation("query"))).toBe(
      true,
    );
  });

  it("ignores mutations, which answer UNAUTHENTICATED for a wrong password", () => {
    expect(
      isSessionExpiredError(unauthenticated(), operation("mutation")),
    ).toBe(false);
  });

  it("ignores other errors", () => {
    const error = new CombinedError({
      graphQLErrors: [
        new GraphQLError("Nope", { extensions: { code: "FORBIDDEN" } }),
      ],
    });
    expect(isSessionExpiredError(error, operation("query"))).toBe(false);
  });
});

describe("handleSessionExpiry", () => {
  beforeEach(() => {
    resetSessionExpiryForTests();
  });

  it("sends a protected page to sign in, keeping where the reader was", () => {
    const navigate = vi.fn();

    handleSessionExpiry(
      unauthenticated(),
      operation("query"),
      { pathname: "/campaigns/1", search: "?w=maps" },
      navigate,
    );

    expect(navigate).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent("/campaigns/1?w=maps")}`,
    );
  });

  it("redirects only once per page load", () => {
    const navigate = vi.fn();
    const location = { pathname: "/dashboard", search: "" };

    handleSessionExpiry(
      unauthenticated(),
      operation("query"),
      location,
      navigate,
    );
    handleSessionExpiry(
      unauthenticated(),
      operation("query"),
      location,
      navigate,
    );

    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("leaves public pages alone, so /login cannot loop", () => {
    const navigate = vi.fn();

    handleSessionExpiry(
      unauthenticated(),
      operation("query"),
      { pathname: "/login", search: "" },
      navigate,
    );

    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not sign anyone out for a mutation's UNAUTHENTICATED", () => {
    const navigate = vi.fn();

    handleSessionExpiry(
      unauthenticated(),
      operation("mutation"),
      { pathname: "/account", search: "" },
      navigate,
    );

    expect(navigate).not.toHaveBeenCalled();
  });

  it("is wired as an exchange", () => {
    expect(typeof sessionExpiryExchange()).toBe("function");
  });

  it("counts a subscription's UNAUTHENTICATED: the live channels after a revoked session", () => {
    const navigate = vi.fn();

    handleSessionExpiry(
      unauthenticated(),
      operation("subscription"),
      { pathname: "/campaigns/c1", search: "" },
      navigate,
    );

    expect(navigate).toHaveBeenCalledWith("/login?next=%2Fcampaigns%2Fc1");
  });
});

describe("redirectToSignIn", () => {
  beforeEach(() => {
    resetSessionExpiryForTests();
  });

  it("redirects once per page load, and never from a public page", () => {
    const navigate = vi.fn();

    expect(redirectToSignIn({ pathname: "/login", search: "" }, navigate)).toBe(
      false,
    );
    expect(
      redirectToSignIn({ pathname: "/campaigns/c1", search: "?x=1" }, navigate),
    ).toBe(true);
    expect(
      redirectToSignIn({ pathname: "/campaigns/c1", search: "" }, navigate),
    ).toBe(false);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(
      "/login?next=%2Fcampaigns%2Fc1%3Fx%3D1",
    );
  });
});
