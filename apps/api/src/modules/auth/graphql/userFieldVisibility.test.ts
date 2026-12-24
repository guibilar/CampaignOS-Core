import { describe, expect, it } from "vitest";
import { User, UserRole } from "@campaignos/domain";

import type { GraphQLContext } from "../../../graphql/context";
import { canViewUserPrivateFields } from "./userFieldVisibility";

function makeUser(role: UserRole = UserRole.USER): User {
  return User.create({
    email: "user@example.com",
    password: "secret1-long-enough",
    role,
  });
}

function contextFor(
  currentUser: User | null,
  tokenKind: GraphQLContext["tokenKind"] = currentUser ? "JWT" : null,
): GraphQLContext {
  return { currentUser, tokenKind } as GraphQLContext;
}

describe("canViewUserPrivateFields", () => {
  it("allows a user to see their own private fields", () => {
    const user = makeUser();

    expect(canViewUserPrivateFields(contextFor(user), user)).toBe(true);
  });

  it("allows a SysAdmin to see anyone's private fields", () => {
    const admin = makeUser(UserRole.SYSADMIN);
    const other = makeUser();

    expect(canViewUserPrivateFields(contextFor(admin), other)).toBe(true);
  });

  // The leak this exists to close: any authenticated member resolving
  // CampaignMember.user could read every peer's address and ban state.
  it("denies an ordinary user another user's private fields", () => {
    const viewer = makeUser();
    const other = makeUser();

    expect(canViewUserPrivateFields(contextFor(viewer), other)).toBe(false);
  });

  it("denies a SysAdmin's API token another user's private fields", () => {
    const admin = makeUser(UserRole.SYSADMIN);
    const other = makeUser();

    expect(
      canViewUserPrivateFields(contextFor(admin, "API_TOKEN"), other),
    ).toBe(false);
  });

  it("still lets an API token see its owner's own private fields", () => {
    const admin = makeUser(UserRole.SYSADMIN);

    expect(
      canViewUserPrivateFields(contextFor(admin, "API_TOKEN"), admin),
    ).toBe(true);
  });

  it("denies an unauthenticated caller", () => {
    expect(canViewUserPrivateFields(contextFor(null), makeUser())).toBe(false);
  });
});
