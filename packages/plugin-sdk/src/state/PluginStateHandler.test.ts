import { describe, expect, it } from "vitest";
import {
  validatePluginStateHandlerRegistration,
  type PluginStateHandlerRegistration,
} from "./PluginStateHandler";

function registration(
  overrides: Partial<PluginStateHandlerRegistration> = {},
): PluginStateHandlerRegistration {
  return {
    key: "combatEncounter",
    create: () => ({
      load: async () => null,
      invoke: async () => null,
      redactForViewer: (state) => state,
    }),
    ...overrides,
  };
}

describe("validatePluginStateHandlerRegistration", () => {
  it("accepts a registration with no member methods", () => {
    expect(() =>
      validatePluginStateHandlerRegistration(registration()),
    ).not.toThrow();
  });

  it("accepts camelCase member method names", () => {
    expect(() =>
      validatePluginStateHandlerRegistration(
        registration({ memberMethods: ["answerReaction", "endTurn"] }),
      ),
    ).not.toThrow();
  });

  it("rejects a member method name that isn't a camelCase identifier", () => {
    expect(() =>
      validatePluginStateHandlerRegistration(
        registration({ memberMethods: ["answer reaction"] }),
      ),
    ).toThrow("invalid member method name");
    expect(() =>
      validatePluginStateHandlerRegistration(
        registration({ memberMethods: [""] }),
      ),
    ).toThrow("invalid member method name");
  });

  it("rejects a member method listed twice", () => {
    expect(() =>
      validatePluginStateHandlerRegistration(
        registration({ memberMethods: ["answerReaction", "answerReaction"] }),
      ),
    ).toThrow("twice");
  });

  it("rejects memberMethods that isn't an array", () => {
    expect(() =>
      validatePluginStateHandlerRegistration(
        registration({
          memberMethods: "answerReaction" as unknown as string[],
        }),
      ),
    ).toThrow("must be an array");
  });
});
