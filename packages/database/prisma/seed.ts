import { randomInt, randomUUID } from "node:crypto";
import { genSaltSync, hashSync } from "bcrypt-ts";

import { KNOWN_PLUGINS } from "@campaignos/plugin-runtime";
import type {
  Plugin,
  PluginSeedContext,
  PluginSeedEntityInput,
  PluginSeedRelationshipInput,
} from "@campaignos/plugin-sdk";

import { prisma } from "../src/client";
import { encryptEmail, hashEmailForLookup } from "../src/crypto/emailCrypto";
import { createPluginStateStore } from "../src/repositories/pluginState/PrismaPluginStateStore";
import { EntityCategory } from "../src/generated/prisma/client";
import { deleteSeedCampaigns, deleteSeedUsers } from "./seedReset";

const CAMPAIGN_NAME = "The Saltmere Ledger (seed)";
const SEED_PASSWORD = "password123456";

const USERS = {
  gm: { email: "gm@campaignos.dev", role: "OWNER" as const },
  storyteller: {
    email: "storyteller@campaignos.dev",
    role: "STORYTELLER" as const,
  },
  player1: { email: "player1@campaignos.dev", role: "PLAYER" as const },
  player2: { email: "player2@campaignos.dev", role: "PLAYER" as const },
  observer: { email: "observer@campaignos.dev", role: "OBSERVER" as const },
};

function hashPassword(password: string): string {
  return hashSync(password, genSaltSync(10));
}

/**
 * Matches User.generateCampaignOsNumber's shape (9 zero-padded digits).
 * Doesn't bother re-checking uniqueness against the database the way
 * AuthenticationService.register does — reset() just deleted every prior
 * seed user, and this module never creates enough rows for a same-run
 * collision to be a realistic concern.
 */
function generateSeedCampaignOsNumber(): string {
  return randomInt(0, 1_000_000_000).toString().padStart(9, "0");
}

/**
 * Removes any previous run's data so `pnpm seed` is safe to re-run. Deletes
 * the campaign first (cascades entities/members/tags/relationships/notes/
 * sessions/events/markers/territories/mapImage/workspaceStates), then the
 * seed users themselves — in that order, since User has no cascade *from*
 * Campaign, only CampaignMember does.
 */
async function reset(): Promise<void> {
  await deleteSeedCampaigns(
    prisma,
    CAMPAIGN_NAME,
    Object.values(USERS).map((u) => hashEmailForLookup(u.email)),
  );
  // Matched on emailHash, not email: the latter holds AES-256-GCM
  // ciphertext (see UserMapper/emailCrypto.ts) and never repeats even for
  // the same address twice, so it can't back this lookup.
  await deleteSeedUsers(
    prisma,
    Object.values(USERS).map((u) => hashEmailForLookup(u.email)),
  );
}

interface EntityDef {
  key: string;
  type: string;
  category: EntityCategory;
  name: string;
  description: string;
  visibility: "PUBLIC" | "STORYTELLER";
}

// An original setting, with every entity category and both visibility levels.
const ENTITY_DEFS: EntityDef[] = [
  {
    key: "saltmere",
    type: "town",
    category: EntityCategory.LOCATION,
    name: "Saltmere",
    description:
      "A harbour town where every debt is written down, and the book is older than the pier.",
    visibility: "PUBLIC",
  },
  {
    key: "tallyHouse",
    type: "hall",
    category: EntityCategory.LOCATION,
    name: "The Tally House",
    description:
      "Neutral ground. Nobody settles a debt by force inside these walls.",
    visibility: "PUBLIC",
  },
  {
    key: "lowQuay",
    type: "district",
    category: EntityCategory.LOCATION,
    name: "The Low Quay",
    description:
      "Warehouses, net lofts, and boats that arrive without a light.",
    visibility: "PUBLIC",
  },
  {
    key: "driedCistern",
    type: "hideout",
    category: EntityCategory.LOCATION,
    name: "The Dry Cistern",
    description:
      "A brick cistern below the quay. It is on no plan of the town.",
    visibility: "STORYTELLER",
  },
  {
    key: "harbourBoard",
    type: "council",
    category: EntityCategory.ORGANIZATION,
    name: "The Harbour Board",
    description: "Seven chairs, one ledger, and a town that still mostly pays.",
    visibility: "PUBLIC",
  },
  {
    key: "freeOars",
    type: "crew",
    category: EntityCategory.ORGANIZATION,
    name: "The Free Oars",
    description:
      "Rowers who stopped paying the harbour toll, and then stopped apologising.",
    visibility: "PUBLIC",
  },
  {
    key: "oduyaPike",
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: "Oduya Pike",
    description:
      "Harbourmaster for thirty years. Has never raised her voice, or a toll, without a reason.",
    visibility: "PUBLIC",
  },
  {
    key: "lisbetCrane",
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: "Lisbet Crane",
    description:
      "Runs the Tally House, and decides who is worth an introduction.",
    visibility: "PUBLIC",
  },
  {
    key: "jonasWeir",
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: "Jonas Weir",
    description:
      "Speaks for the Free Oars. Keeps an office on a barge, so that it can leave.",
    visibility: "PUBLIC",
  },
  {
    key: "mirenHale",
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: "Miren Hale",
    description: "A pilot who reads fog the way other people read letters.",
    visibility: "PUBLIC",
  },
  {
    key: "tamsinRook",
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: "Tamsin Rook",
    description:
      "Captain of the watch. She rowed for Jonas before she took the badge.",
    visibility: "PUBLIC",
  },
  {
    key: "edricVail",
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: "Edric Vail",
    description: "A quiet clerk to the Board, who copies one page too many.",
    visibility: "STORYTELLER",
  },
  {
    key: "collector",
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: "The Collector",
    description: "Buys other people's debts, and has started to call them in.",
    visibility: "STORYTELLER",
  },
  {
    key: "firstLedger",
    type: "book",
    category: EntityCategory.ITEM,
    name: "The First Ledger",
    description: "The town's oldest debts, in a hand that nobody can match.",
    visibility: "PUBLIC",
  },
  {
    key: "reckoningDay",
    type: "custom",
    category: EntityCategory.OTHER,
    name: "Reckoning Day",
    description: "Once a year the Board reads one debt aloud and forgives it.",
    visibility: "PUBLIC",
  },
];

async function main(): Promise<void> {
  await reset();

  const hashedPassword = hashPassword(SEED_PASSWORD);
  const users = await Promise.all(
    Object.entries(USERS).map(async ([key, { email }]) => {
      const user = await prisma.user.create({
        data: {
          id: randomUUID(),
          email: encryptEmail(email),
          emailHash: hashEmailForLookup(email),
          password: hashedPassword,
          campaignOsNumber: generateSeedCampaignOsNumber(),
          // Matches User.displayNameFromEmail, the same default the
          // migration backfilled onto pre-existing accounts.
          displayName: email.split("@")[0],
        },
      });
      return [key, user] as const;
    }),
  ).then(Object.fromEntries);

  const campaign = await prisma.campaign.create({
    data: {
      id: randomUUID(),
      name: CAMPAIGN_NAME,
      description:
        "A harbour town, its ledger of old debts, and a stranger who is quietly buying them.",
    },
  });

  await prisma.campaignMember.createMany({
    data: Object.entries(USERS).map(([key, { role }]) => ({
      id: randomUUID(),
      campaignId: campaign.id,
      userId: users[key].id,
      role,
    })),
  });

  const createdEntities = await Promise.all(
    ENTITY_DEFS.map((def) =>
      prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId: campaign.id,
          type: def.type,
          category: def.category,
          name: def.name,
          description: def.description,
          visibility: def.visibility,
          // Mirrors packages/domain's Entity default: CHARACTER always
          // shows on the relationship graph, everything else starts hidden.
          hiddenFromGraph: def.category !== EntityCategory.CHARACTER,
        },
      }),
    ),
  );
  const entities = Object.fromEntries(
    ENTITY_DEFS.map((def, index) => [def.key, createdEntities[index]]),
  );

  const row = () => ({ id: randomUUID(), campaignId: campaign.id });

  const [boardTag, oarsTag, threatTag] = await Promise.all(
    ["harbour-board", "free-oars", "threat"].map((name) =>
      prisma.tag.create({ data: { ...row(), name } }),
    ),
  );
  await prisma.entityTag.createMany({
    data: [
      [entities.oduyaPike, boardTag],
      [entities.tamsinRook, boardTag],
      [entities.jonasWeir, oarsTag],
      [entities.freeOars, oarsTag],
      [entities.edricVail, threatTag],
      [entities.collector, threatTag],
    ].map(([entity, tag]) => ({
      id: randomUUID(),
      entityId: entity.id,
      tagId: tag.id,
    })),
  });

  // Pre-generated, because a recipient row points at it below.
  const confidesInId = randomUUID();

  await prisma.relationship.createMany({
    data: [
      {
        ...row(),
        sourceEntityId: entities.oduyaPike.id,
        targetEntityId: entities.harbourBoard.id,
        type: "LEADS",
        description: "Harbourmaster, by a vote that nobody remembers losing.",
      },
      {
        ...row(),
        sourceEntityId: entities.tamsinRook.id,
        targetEntityId: entities.harbourBoard.id,
        type: "MEMBER_OF",
        description: "Captain of the watch.",
      },
      {
        ...row(),
        sourceEntityId: entities.jonasWeir.id,
        targetEntityId: entities.freeOars.id,
        type: "LEADS",
        description: "Elected each spring, always unopposed.",
      },
      {
        ...row(),
        sourceEntityId: entities.mirenHale.id,
        targetEntityId: entities.freeOars.id,
        type: "ALLY_OF",
        description: "Pilots for them, but keeps her own boat.",
      },
      {
        ...row(),
        sourceEntityId: entities.harbourBoard.id,
        targetEntityId: entities.freeOars.id,
        type: "ENEMY_OF",
        description: "The toll strike is in its sixth year.",
      },
      {
        ...row(),
        sourceEntityId: entities.tallyHouse.id,
        targetEntityId: entities.saltmere.id,
        type: "LOCATED_AT",
      },
      {
        ...row(),
        sourceEntityId: entities.lowQuay.id,
        targetEntityId: entities.saltmere.id,
        type: "LOCATED_AT",
      },
      {
        ...row(),
        sourceEntityId: entities.lisbetCrane.id,
        targetEntityId: entities.tallyHouse.id,
        type: "OWNS",
        description: "Bought it with a debt that she has never described.",
      },
      {
        ...row(),
        sourceEntityId: entities.lisbetCrane.id,
        targetEntityId: entities.jonasWeir.id,
        type: "RIVAL_OF",
        description: "Every party that they both attend is a negotiation.",
      },
      {
        ...row(),
        sourceEntityId: entities.reckoningDay.id,
        targetEntityId: entities.tallyHouse.id,
        type: "LOCATED_AT",
      },
      {
        ...row(),
        sourceEntityId: entities.driedCistern.id,
        targetEntityId: entities.lowQuay.id,
        type: "LOCATED_AT",
        description: "Reached through a net loft.",
        visibility: "STORYTELLER",
      },
      {
        ...row(),
        sourceEntityId: entities.tamsinRook.id,
        targetEntityId: entities.jonasWeir.id,
        type: "RESENTS",
        description: "He taught her to row. She arrested his brother.",
        visibility: "STORYTELLER",
      },
      {
        ...row(),
        sourceEntityId: entities.edricVail.id,
        targetEntityId: entities.collector.id,
        type: "WORKS_FOR",
        description: "He sells one copied page a week.",
        visibility: "STORYTELLER",
      },

      // Two clues that a player can read without the entity behind them ever
      // appearing: the hidden end arrives concealed. Both directions are here,
      // and neither description names who it is about.
      {
        ...row(),
        sourceEntityId: entities.edricVail.id,
        targetEntityId: entities.oduyaPike.id,
        type: "INFORMS_ON",
        description: "Someone near the harbourmaster is copying her ledger.",
        concealedEndpoint: "SOURCE",
      },
      {
        ...row(),
        sourceEntityId: entities.tamsinRook.id,
        targetEntityId: entities.collector.id,
        type: "SUSPECTS",
        description: "The watch is looking for a buyer from out of town.",
        concealedEndpoint: "TARGET",
      },
      // Visible to player1 only (see relationshipRecipient below).
      {
        ...row(),
        id: confidesInId,
        sourceEntityId: entities.mirenHale.id,
        targetEntityId: entities.lisbetCrane.id,
        type: "CONFIDES_IN",
        description: "Miren tells Lisbet what she sees in the fog.",
        visibility: "TARGETED",
      },
      // Soft-deleted on purpose: lists and the graph must both leave it out.
      {
        ...row(),
        sourceEntityId: entities.harbourBoard.id,
        targetEntityId: entities.freeOars.id,
        type: "ALLY_OF",
        description: "The Toll Accord, before the strike.",
        deletedAt: new Date("2020-03-01T00:00:00Z"),
      },
    ],
  });

  await prisma.relationshipRecipient.create({
    data: {
      id: randomUUID(),
      relationshipId: confidesInId,
      userId: users.player1.id,
    },
  });

  const [session1, session2] = await Promise.all([
    prisma.session.create({
      data: {
        ...row(),
        sessionNumber: 1,
        date: new Date("2026-06-01T19:00:00Z"),
        summary:
          "The party arrives on Reckoning Day. The debt that the Board reads aloud belongs to one of them.",
      },
    }),
    prisma.session.create({
      data: {
        ...row(),
        sessionNumber: 2,
        date: new Date("2026-06-15T19:00:00Z"),
        summary:
          "Jonas offers a job that the Board would never approve. A page of the First Ledger turns up in the wrong pocket.",
      },
    }),
  ]);

  // The rosters differ on purpose: attendance belongs to a session.
  await prisma.sessionAttendee.createMany({
    data: [
      [session1, users.gm],
      [session1, users.player1],
      [session1, users.player2],
      [session2, users.gm],
      [session2, users.storyteller],
      [session2, users.player1],
    ].map(([session, user]) => ({
      id: randomUUID(),
      sessionId: session.id,
      userId: user.id,
    })),
  });

  // sortOrder, not occurredAt, orders the timeline: "Day 9" sorts after
  // "Day 12" as text. The first event has no session, because it is backstory.
  const eventData = [
    {
      title: "The Toll Accord ends",
      description:
        "The Free Oars stop paying, and the Board stops asking politely.",
      occurredAt: "6 years before present",
      participants: [entities.harbourBoard, entities.freeOars],
    },
    {
      title: "A debt read aloud",
      description:
        "The Board forgives a debt that the debtor had never heard of.",
      occurredAt: "Day 1",
      sessionId: session1.id,
      participants: [
        entities.oduyaPike,
        entities.lisbetCrane,
        entities.reckoningDay,
      ],
    },
    {
      title: "The offer on the barge",
      description: "Move one crate, ask no questions, owe nobody.",
      occurredAt: "Day 9",
      sessionId: session2.id,
      participants: [entities.jonasWeir, entities.lowQuay],
    },
    {
      title: "The missing page",
      description: "Fresh ink, old debts, and nobody's handwriting.",
      occurredAt: "Day 12",
      sessionId: session2.id,
      participants: [],
    },
  ];
  for (const [index, { participants, ...data }] of eventData.entries()) {
    const event = await prisma.event.create({
      data: { ...row(), ...data, sortOrder: index + 1 },
    });
    await prisma.eventParticipant.createMany({
      data: participants.map((entity) => ({
        id: randomUUID(),
        eventId: event.id,
        entityId: entity.id,
      })),
    });
  }

  const prepNote = await prisma.note.create({
    data: {
      ...row(),
      authorId: users.gm.id,
      title: "Session 1 prep",
      content:
        "Open in [[The Tally House]]. [[Oduya Pike]] reads the debt. Do not mention [[Edric Vail]] by name yet.",
      visibility: "PRIVATE",
    },
  });
  await prisma.note.create({
    data: {
      ...row(),
      authorId: users.player1.id,
      parentNoteId: prepNote.id,
      title: "What my character thinks",
      content: "Nobody forgives a debt in public without a reason.",
    },
  });
  await prisma.note.create({
    data: {
      ...row(),
      authorId: users.gm.id,
      title: "Table rules",
      content: "We start at 8pm. Everyone earns the same, present or not.",
      visibility: "SHARED",
    },
  });
  // For player1 and the storytellers. It names Edric, but his entity stays
  // hidden, so the link does not open until a Storyteller reveals him.
  const handoutNote = await prisma.note.create({
    data: {
      ...row(),
      authorId: users.gm.id,
      title: "Handout: the back of the page",
      content: 'Someone wrote a name in pencil, and then erased it: *"Vail."*',
      visibility: "TARGETED",
      recipients: {
        create: [{ id: randomUUID(), userId: users.player1.id }],
      },
    },
  });
  await prisma.noteLink.createMany({
    data: [
      { noteId: prepNote.id, targetEntityId: entities.tallyHouse.id },
      { noteId: prepNote.id, targetEntityId: entities.oduyaPike.id },
      { noteId: prepNote.id, targetEntityId: entities.edricVail.id },
      { noteId: handoutNote.id, targetEntityId: entities.edricVail.id },
      { noteId: handoutNote.id, targetNoteId: prepNote.id },
    ].map((link) => ({ id: randomUUID(), ...link })),
  });

  // No image is seeded: its url must point at a file that the API stored. The
  // coordinates are geographic, for the tile layer that shows without one.
  const mainMap = await prisma.map.create({
    data: { ...row(), name: "Saltmere" },
  });
  await prisma.marker.createMany({
    data: [
      {
        ...row(),
        mapId: mainMap.id,
        entityId: entities.tallyHouse.id,
        name: "The Tally House",
        lat: 18.4,
        lng: -6.2,
        description: "Neutral ground.",
      },
      // Linked to no entity on purpose: a marker can be a plain annotation.
      {
        ...row(),
        mapId: mainMap.id,
        name: "The old toll chain",
        lat: 15.4,
        lng: -4.4,
        description: "Cut in the first week of the strike.",
      },
    ],
  });
  await prisma.territory.create({
    data: {
      ...row(),
      mapId: mainMap.id,
      entityId: entities.lowQuay.id,
      name: "The Low Quay",
      type: "district",
      // GeoJSON rings are [lng, lat] and must close on their first position.
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-4.8, 17.6],
            [-2.6, 17.6],
            [-2.6, 15.0],
            [-4.8, 15.0],
            [-4.8, 17.6],
          ],
        ],
      },
      description: "The toll stops here.",
    },
  });

  // Server-persisted workspace state (KAN-103/104) for the GM only, so the
  // same seed still covers the localStorage-only path for every other login.
  // Keys must match DEFAULT_LAYOUT/window ids in apps/web's windowCatalog.ts,
  // plus `entity:<id>` for dynamic entity windows.
  await prisma.workspaceState.create({
    data: {
      id: randomUUID(),
      userId: users.gm.id,
      campaignId: campaign.id,
      layout: {
        members: { x: 356, y: 24, width: 380, height: 320, hidden: true, z: 1 },
        sessions: {
          x: 24,
          y: 24,
          width: 398,
          height: 340,
          hidden: false,
          z: 2,
        },
        timeline: {
          x: 440,
          y: 24,
          width: 480,
          height: 260,
          hidden: false,
          z: 3,
        },
        notes: { x: 526, y: 362, width: 360, height: 240, hidden: true, z: 1 },
        relationships: {
          x: 130,
          y: 60,
          width: 520,
          height: 420,
          hidden: true,
          z: 1,
        },
        maps: { x: 180, y: 300, width: 560, height: 440, hidden: false, z: 4 },
        [`entity:${entities.oduyaPike.id}`]: {
          x: 700,
          y: 300,
          width: 420,
          height: 360,
          hidden: false,
          z: 5,
        },
      },
      // The GM's own recents, including a STORYTELLER-visibility entity —
      // recentEntityIds is per-user prep history, not a player-facing list.
      recentEntityIds: [
        entities.edricVail.id,
        entities.lisbetCrane.id,
        entities.oduyaPike.id,
      ],
    },
  });

  console.log("Seeded campaign:", CAMPAIGN_NAME);
  console.log("Login with any of these (password: %s):", SEED_PASSWORD);
  for (const { email, role } of Object.values(USERS)) {
    console.log(`  ${role.padEnd(14)} ${email}`);
  }

  // Each registered plugin that ships a showcase seed gets its own
  // self-contained demo campaign (KAN: Lanternfall showcase seed). "If the plugin is
  // being used" resolves to "the plugin is registered in KNOWN_PLUGINS" —
  // the same static list the API and web app load extensions from.
  for (const plugin of KNOWN_PLUGINS) {
    await seedPlugin(plugin, hashedPassword);
  }
}

// The demo cast every plugin showcase campaign gets. Emails are namespaced by
// plugin id so two plugins' seeds never collide, and so reset() can find them.
const PLUGIN_SEED_ROLES = [
  { key: "gm", role: "OWNER" as const },
  { key: "storyteller", role: "STORYTELLER" as const },
  { key: "player1", role: "PLAYER" as const },
  { key: "player2", role: "PLAYER" as const },
  { key: "player3", role: "PLAYER" as const },
];

function pluginSeedEmail(pluginId: string, key: string): string {
  return `${pluginId}-${key}@campaignos.dev`;
}

// Materializes one plugin's PluginSeed into its own campaign. The plugin
// supplies only data + a run() callback (see @campaignos/plugin-sdk's
// PluginSeed); everything that touches Prisma lives here, so the plugin never
// depends on the database package.
async function seedPlugin(
  plugin: Plugin,
  hashedPassword: string,
): Promise<void> {
  const seed = plugin.seed;
  if (!seed) return;

  const pluginId = plugin.manifest.id;
  const emails = PLUGIN_SEED_ROLES.map((r) => pluginSeedEmail(pluginId, r.key));

  // Reset a prior run. A plugin's state slots live in the core PluginState
  // table, which cascades from Campaign — so deleting the campaign is the
  // whole reset, with no per-plugin table purge to keep in sync.
  await deleteSeedCampaigns(
    prisma,
    seed.campaign.name,
    emails.map(hashEmailForLookup),
  );
  await deleteSeedUsers(prisma, emails.map(hashEmailForLookup));

  const users: Record<string, { id: string }> = Object.fromEntries(
    await Promise.all(
      PLUGIN_SEED_ROLES.map(async (r) => {
        const email = pluginSeedEmail(pluginId, r.key);
        const user = await prisma.user.create({
          data: {
            id: randomUUID(),
            email: encryptEmail(email),
            emailHash: hashEmailForLookup(email),
            password: hashedPassword,
            campaignOsNumber: generateSeedCampaignOsNumber(),
            displayName: email.split("@")[0],
          },
        });
        return [r.key, user] as const;
      }),
    ),
  );

  const campaign = await prisma.campaign.create({
    data: {
      id: randomUUID(),
      name: seed.campaign.name,
      description: seed.campaign.description,
      combatMode: seed.campaign.combatMode ?? "AUTOMATED",
      // Every entity/relationship/state this seed writes below belongs to
      // this plugin — leaving systemId unset would violate the same
      // campaign-system invariant EntityService/pluginState now enforce for
      // real writers, on the app's own reference data.
      systemId: pluginId,
    },
  });

  await prisma.campaignMember.createMany({
    data: PLUGIN_SEED_ROLES.map((r) => ({
      id: randomUUID(),
      campaignId: campaign.id,
      userId: users[r.key].id,
      role: r.role,
    })),
  });

  const ctx: PluginSeedContext = {
    campaignId: campaign.id,
    playerUserIds: [users.player1.id, users.player2.id, users.player3.id],
    storytellerUserId: users.storyteller.id,
    async createEntity(input: PluginSeedEntityInput): Promise<string> {
      const id = randomUUID();
      await prisma.entity.create({
        data: {
          id,
          campaignId: campaign.id,
          // `entityType` wins when a plugin supplies one, because the host
          // resolves BOTH the character sheet (apps/web's
          // CHARACTER_SHEET_COMPONENTS) and the field schema
          // (EntityService.findExtension) by exact match on this one column.
          // Persisting the plugin's flavor `type` instead ("wayfarer",
          // "deep-one") left every seeded
          // entity with no sheet and unsavable fields.
          type: input.entityType ?? input.type,
          category: input.category as EntityCategory,
          name: input.name,
          description: input.description,
          isPlayerCharacter: input.isPlayerCharacter ?? false,
          hiddenFromGraph:
            input.hiddenFromGraph ??
            input.category !== EntityCategory.CHARACTER,
          icon: input.icon,
          color: input.color,
          ownerUserId: input.ownerUserId,
          extensionValues: (input.extensionValues ?? {}) as object,
          visibility: input.visibility ?? "PUBLIC",
        },
      });
      return id;
    },
    async createRelationship(
      input: PluginSeedRelationshipInput,
    ): Promise<void> {
      await prisma.relationship.create({
        data: {
          id: randomUUID(),
          campaignId: campaign.id,
          sourceEntityId: input.sourceEntityId,
          targetEntityId: input.targetEntityId,
          type: input.type,
          description: input.description,
          visibility: input.visibility ?? "PUBLIC",
        },
      });
    },
    async setPluginState(key: string, state: unknown): Promise<void> {
      await createPluginStateStore(pluginId).save(
        campaign.id,
        key,
        JSON.stringify(state),
      );
    },
  };

  await seed.run(ctx);

  console.log(
    "Seeded plugin campaign:",
    seed.campaign.name,
    `(plugin: ${pluginId})`,
  );
  for (const r of PLUGIN_SEED_ROLES) {
    console.log(`  ${r.role.padEnd(14)} ${pluginSeedEmail(pluginId, r.key)}`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
