import { describe, expect, it } from "vitest";

import { schema } from "./schema";

/**
 * Every subscription drops events it must not deliver by returning null from
 * `resolve` — a subscriber whose membership was revoked, or whose visibility
 * no longer covers the payload, is skipped rather than disconnected.
 *
 * That only works if the field is nullable. Declared non-null, graphql-js
 * cannot deliver the drop: it raises "Cannot return null for non-nullable
 * field" into the SSE stream instead, which turns a silent skip into a
 * per-publish notification that *something happened* — an activity oracle on
 * a campaign the subscriber was just removed from.
 *
 * Asserted over the whole Subscription type rather than per channel so a new
 * one cannot ship with the wrong nullability.
 */
describe("Subscription field nullability", () => {
  it("declares every subscription field nullable", () => {
    const subscription = schema.getSubscriptionType();

    expect(subscription).toBeDefined();

    // Compared as printed types rather than with `instanceof GraphQLNonNull`
    // or `isNonNullType`: pnpm resolves more than one copy of `graphql` in
    // this workspace, so a class-identity check silently returns false for a
    // type built by the other copy — which made an earlier version of this
    // test pass against a deliberately non-nullable field.
    const nonNullable = Object.values(subscription!.getFields())
      .filter((field) => String(field.type).endsWith("!"))
      .map((field) => `${field.name}: ${field.type}`);

    expect(nonNullable).toEqual([]);
  });

  it("covers every channel the app actually defines", () => {
    // Guards the assertion above against silently passing on an empty or
    // partially-assembled schema.
    const fields = Object.keys(schema.getSubscriptionType()!.getFields());

    expect(fields).toEqual(
      expect.arrayContaining([
        "campaignChatMessage",
        "campaignDiceRolled",
        "campaignTimerChanged",
        "entityWindowForceOpened",
        "eventWindowForceOpened",
        "forceSyncViewport",
        "imageWindowForceOpened",
        "pluginStateChanged",
        "soundscapeChanged",
      ]),
    );
  });
});
