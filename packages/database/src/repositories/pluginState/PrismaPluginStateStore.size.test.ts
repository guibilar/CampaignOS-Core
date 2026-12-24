import { ValidationError } from "@campaignos/domain";
import { describe, expect, it } from "vitest";
import {
  MAX_PLUGIN_STATE_BYTES,
  createPluginStateStore,
} from "./PrismaPluginStateStore";

// Unit test (no Postgres): the size cap is enforced before any Prisma call, so
// an oversize blob is rejected without touching the database. The happy path
// and persistence semantics are covered by the integration test alongside.
describe("createPluginStateStore.save size cap", () => {
  const store = createPluginStateStore("lanternfall");

  it("rejects a state blob larger than the cap before any DB call", async () => {
    const oversize = "x".repeat(MAX_PLUGIN_STATE_BYTES + 1);

    // The size guard runs before prisma.upsert, so this rejects on size
    // regardless of database availability.
    await expect(store.save("campaign-1", "combat", oversize)).rejects.toThrow(
      /too large/,
    );
    await expect(
      store.save("campaign-1", "combat", oversize),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("reports the offending size and the limit in the error", async () => {
    const oversize = "x".repeat(MAX_PLUGIN_STATE_BYTES + 10);

    await expect(store.save("campaign-1", "combat", oversize)).rejects.toThrow(
      String(MAX_PLUGIN_STATE_BYTES),
    );
  });
});
