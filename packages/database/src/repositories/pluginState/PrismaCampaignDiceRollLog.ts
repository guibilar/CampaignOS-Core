import {
  MAX_PLUGIN_DICE_ROLL_QUERY_LIMIT,
  type CampaignDiceRollLog,
  type PluginDiceRollGroup,
  type PluginDiceRollQuery,
  type PluginDiceRollRecord,
} from "@campaignos/plugin-sdk";

import { prisma } from "../../client";

// Roll ids are uuids; anything much longer is not one, and is refused before
// it reaches a query.
const MAX_ROLL_ID_LENGTH = 64;

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

// `groups` is a Json column the domain's DiceRoll validated on the way in, but
// what comes back out is only typed as JsonValue. A row this cannot read as
// the shape it was written in is answered as "no such roll" — a plugin
// verifying a roll must fail closed, never be handed a guess.
function parseGroups(raw: unknown): PluginDiceRollGroup[] | null {
  if (!Array.isArray(raw)) return null;
  const groups: PluginDiceRollGroup[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) return null;
    const group = entry as Record<string, unknown>;
    if (
      !isInteger(group.sides) ||
      !isInteger(group.count) ||
      !Array.isArray(group.results) ||
      !group.results.every(isInteger)
    ) {
      return null;
    }
    groups.push({
      sides: group.sides,
      count: group.count,
      sign: group.sign === -1 ? -1 : 1,
      results: [...(group.results as number[])],
    });
  }
  return groups;
}

const ROLL_SELECT = {
  id: true,
  rollerUserId: true,
  entityId: true,
  kind: true,
  metadataJson: true,
  groups: true,
  modifier: true,
  total: true,
  createdAt: true,
} as const;

interface RollRow {
  id: string;
  rollerUserId: string;
  entityId: string | null;
  kind: string | null;
  metadataJson: string | null;
  groups: unknown;
  modifier: number;
  total: number;
  createdAt: Date;
}

function toRecord(row: RollRow): PluginDiceRollRecord | null {
  const groups = parseGroups(row.groups);
  if (!groups) return null;
  return {
    id: row.id,
    rollerUserId: row.rollerUserId,
    entityId: row.entityId,
    kind: row.kind,
    metadataJson: row.metadataJson,
    groups,
    modifier: row.modifier,
    total: row.total,
    createdAt: row.createdAt,
  };
}

/**
 * The host's implementation of @campaignos/plugin-sdk's CampaignDiceRollLog.
 *
 * One roll by id, or one roller's own rolls of one kind for one character
 * since an instant — and only within the campaign the plugin is acting on: a
 * roll from another campaign reads exactly like one that does not exist.
 */
export const campaignDiceRollLog: CampaignDiceRollLog = {
  async findRoll(
    campaignId: string,
    rollId: string,
  ): Promise<PluginDiceRollRecord | null> {
    if (rollId === "" || rollId.length > MAX_ROLL_ID_LENGTH) {
      return null;
    }

    const row = await prisma.diceRoll.findFirst({
      where: { id: rollId, campaignId },
      select: ROLL_SELECT,
    });
    return row ? toRecord(row) : null;
  },

  async rollsSince(
    campaignId: string,
    query: PluginDiceRollQuery,
  ): Promise<PluginDiceRollRecord[]> {
    const limit = Math.min(
      MAX_PLUGIN_DICE_ROLL_QUERY_LIMIT,
      Math.max(0, Math.trunc(query.limit) || 0),
    );
    if (
      limit === 0 ||
      query.rollerUserId === "" ||
      query.kind === "" ||
      !(query.since instanceof Date) ||
      Number.isNaN(query.since.getTime())
    ) {
      return [];
    }

    const rows = await prisma.diceRoll.findMany({
      where: {
        campaignId,
        rollerUserId: query.rollerUserId,
        // null matches only unattributed rolls — Prisma reads `entityId: null`
        // as IS NULL, never as "any".
        entityId: query.entityId,
        kind: query.kind,
        createdAt: { gte: query.since },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
      select: ROLL_SELECT,
    });
    // An unreadable row is skipped rather than failing the whole answer: the
    // caller asks "which came first", and a row it could not have submitted
    // anyway (findRoll answers null for it) cannot be the first.
    return rows.flatMap((row) => {
      const record = toRecord(row);
      return record ? [record] : [];
    });
  },
};
