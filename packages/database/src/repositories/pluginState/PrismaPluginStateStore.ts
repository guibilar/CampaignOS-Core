import { ValidationError } from "@campaignos/domain";
import type { PluginStateStore } from "@campaignos/plugin-sdk";

import { prisma } from "../../client";

/**
 * Defense-in-depth cap on the serialized size of a single plugin-state slot.
 *
 * Each plugin's own handler is expected to validate the shape and bounds of
 * what it writes (see the lantern-plugin combat handler's per-field caps), but
 * this store persists whatever string it is handed for any plugin. Capping the
 * stored size here bounds the worst case even for a plugin that skipped its own
 * checks, so a semi-trusted writer can't park a multi-megabyte blob in the
 * PluginState row (storage DoS) that then fans out over pluginStateChanged.
 *
 * 256KB comfortably fits any legitimate state — a full combat encounter
 * serializes to a few KB — while still being an order of magnitude tighter
 * than anything abusive. Mirrors EntityService.MAX_EXTENSION_VALUES_BYTES
 * (64KB) for entity extension values, kept larger here since a whole
 * plugin-state document can be richer than one entity's extension fields.
 */
export const MAX_PLUGIN_STATE_BYTES = 256 * 1024;

/**
 * The host's implementation of @campaignos/plugin-sdk's PluginStateStore,
 * backed by the core-owned `PluginState` table.
 *
 * `pluginId` is bound here rather than passed per call, so a handler built
 * from this store can only ever read and write its own plugin's slots — it
 * never gets to name another plugin's namespace.
 *
 * `state` is stored and returned verbatim: this layer does not parse, reshape
 * or validate it. Only the plugin that wrote a slot knows what is in it.
 */
function assertWithinSizeCap(state: string): void {
  // `state` is the already-serialized slot; its UTF-8 byte length is what
  // actually lands in the column, so measure that rather than re-stringify.
  const size = Buffer.byteLength(state, "utf8");
  if (size > MAX_PLUGIN_STATE_BYTES) {
    // A DomainError so the client is told why (BAD_USER_INPUT) rather
    // than receiving graphql/errors.ts's masked "Unexpected error."
    throw new ValidationError(
      `Plugin state is too large (${size} bytes; the maximum is ${MAX_PLUGIN_STATE_BYTES}).`,
    );
  }
}

export function createPluginStateStore(pluginId: string): PluginStateStore {
  return {
    async load(campaignId: string, key: string): Promise<string | null> {
      const record = await prisma.pluginState.findUnique({
        where: {
          campaignId_pluginId_key: { campaignId, pluginId, key },
        },
      });

      return record?.state ?? null;
    },

    async save(campaignId: string, key: string, state: string): Promise<void> {
      assertWithinSizeCap(state);

      // Under the slot's lock like modify and clear: a bare upsert could land
      // inside a modify, which would then overwrite it with a state computed
      // from the one before.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtext(${`plugin-state:${campaignId}:${pluginId}:${key}`}))
        `;
        await tx.pluginState.upsert({
          where: {
            campaignId_pluginId_key: { campaignId, pluginId, key },
          },
          create: { campaignId, pluginId, key, state },
          update: { state },
        });
      });
    },

    async modify(
      campaignId: string,
      key: string,
      mutate: (current: string | null) => string | undefined,
    ): Promise<string | null> {
      return prisma.$transaction(async (tx) => {
        // An advisory lock rather than FOR UPDATE, because the slot may not
        // exist yet and there is no row to lock. Transaction-scoped and keyed
        // on the full slot, so it never blocks another campaign, plugin or
        // key, and is released at commit/rollback.
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtext(${`plugin-state:${campaignId}:${pluginId}:${key}`}))
        `;
        const record = await tx.pluginState.findUnique({
          where: {
            campaignId_pluginId_key: { campaignId, pluginId, key },
          },
        });
        const current = record?.state ?? null;
        const next = mutate(current);

        if (next === undefined) {
          return current;
        }

        assertWithinSizeCap(next);
        await tx.pluginState.upsert({
          where: {
            campaignId_pluginId_key: { campaignId, pluginId, key },
          },
          create: { campaignId, pluginId, key, state: next },
          update: { state: next },
        });

        return next;
      });
    },

    async clear(campaignId: string, key: string): Promise<void> {
      // Under the same advisory lock as modify: a bare delete could commit
      // while a modify held the slot, and that modify's upsert would then
      // re-insert the state it read — ending a fight brought it back.
      // deleteMany, not delete: clearing a slot that was never written is a
      // no-op, not an error (ending a combat that never started, say).
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtext(${`plugin-state:${campaignId}:${pluginId}:${key}`}))
        `;
        await tx.pluginState.deleteMany({
          where: { campaignId, pluginId, key },
        });
      });
    },
  };
}
