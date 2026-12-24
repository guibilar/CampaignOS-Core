import { z } from "zod";

import {
  CREATE_ENTITY,
  CREATE_RELATIONSHIP,
  UPDATE_ENTITY,
} from "../client/operations";
import { IDEMPOTENT_WRITE, WRITES, writeTool } from "./factories";
import type { ToolDefinition } from "./types";

/**
 * The entity visibility levels, described for a model rather than for a
 * schema reader.
 *
 * Two things here were previously stated wrongly, and both mattered. PRIVATE
 * was described as "narrower still" than STORYTELLER; it is not — packages/
 * domain's canViewVisibility gives Players and Observers PUBLIC and nothing
 * else, and grants every other role everything, so the two levels are
 * indistinguishable in effect. And the default being PUBLIC was mentioned
 * without saying what rides on it: the description and the whole plugin sheet
 * go public with the entity.
 */
export const visibility = z
  .enum(["PUBLIC", "STORYTELLER", "PRIVATE"])
  .optional()
  .describe(
    "Who can see this entity — and with it the description and the image. Sheet values (extensionValues) follow a narrower rule of their own: a character's sheet is shown only to the Owner/Storyteller/Co-Storyteller and to the Player who owns that character, and any other entity's sheet only once a Storyteller makes it public, which is off by default.\n\nPUBLIC (the default) means every member of the campaign, Players and Observers included. STORYTELLER hides it from Players and Observers. PRIVATE behaves identically to STORYTELLER today — neither is narrower than the other, so pick STORYTELLER for anything the table simply has not met yet.\n\nBecause the default is PUBLIC, an entity description is player-facing text unless you deliberately say otherwise. Keep twists, secret motives, true identities and anything the party has not learned out of it.",
  );

const extensionValues = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
  .optional()
  .describe(
    "Plugin sheet fields, keyed exactly as get_system_schema reports. Call get_system_schema first — the server validates these and rejects unknown or out-of-range values. A key set to null clears that field.",
  );

const category = z.enum([
  "CHARACTER",
  "LOCATION",
  "ORGANIZATION",
  "ITEM",
  "OTHER",
]);

export const createEntity: ToolDefinition = writeTool({
  name: "create_entity",
  title: "Create an entity",
  description:
    "Add a character, location, organization, item or other entity to a campaign. For a campaign with an RPG system, call get_system_schema first so `type` names a real entity type and extensionValues uses the keys that type defines.\n\nEntities default to PUBLIC, meaning every Player and Observer can read the name and description you write here. The sheet (extensionValues) is narrower: a character's sheet is shown only to the Storyteller tier and the Player who owns that character, and any other entity's sheet only once a Storyteller makes it public. Write the description as the party would know it, and put what they have not learned somewhere Storyteller-side — a PRIVATE note, or this entity with visibility STORYTELLER. When a character is partly known and partly secret, do both: the public face here, the truth in a PRIVATE note naming it.\n\nThe name is also this entity's handle for linking: a note that writes [[Marla Kesk]] in its body links to it by that exact name, so give it the name people will actually type rather than a disambiguated one.",
  inputSchema: {
    campaignId: z.string(),
    name: z.string(),
    type: z
      .string()
      .describe(
        "The plugin entity type, e.g. 'Lantern Wayfarer' — exactly as get_system_schema lists it. Use a plain descriptive word for a campaign with no system.",
      ),
    category,
    description: z.string().optional(),
    isPlayerCharacter: z.boolean().optional(),
    visibility,
    extensionValues,
  },
  annotations: WRITES,
  document: CREATE_ENTITY,
  responseField: "createEntity",
});

export const updateEntity: ToolDefinition = writeTool({
  name: "update_entity",
  title: "Update an entity",
  description:
    "Change fields on an existing entity. Only the fields you pass are touched.\n\nTo change sheet values, prefer extensionValuesPatch: it sends only the keys you name and merges them over the sheet as stored when the write lands, so an edit someone made meanwhile — damage the Storyteller just applied, say — survives. extensionValues instead replaces the whole sheet with what you send, so a stale read written back silently undoes everything changed since; use it only when you mean to replace the sheet, and read the entity immediately before. Owner/Storyteller/Co-Storyteller tokens may patch any entity; a Player may patch the character they own, unless the campaign requires sheet approval — then sheet writes go through a change request instead. The two cannot be combined, nor can the patch be sent alongside a type change.\n\nPass an empty string for `description` to clear it; omitting the field leaves it alone.\n\nCheck backlinks before renaming. When a note is saved, a bare [[Name]] that resolved is rewritten in its body to [[Name|entity:<id>]] — which keeps pointing at this entity whatever it is later called — but only in PRIVATE notes, or when this entity is PUBLIC. A bare link to a STORYTELLER or PRIVATE entity from a SHARED or TARGETED note stays bare, as does any note last saved before pinning existed, and those links go dead after a rename. get_entity's backlinks lists the notes linking here; check any that still carry a bare [[Old Name]].",
  inputSchema: {
    id: z.string(),
    name: z.string().min(1).optional().describe("Cannot be emptied."),
    type: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Changing this switches which plugin sheet backs the entity. Values the new type does not define are DROPPED.",
      ),
    category: category.optional(),
    description: z
      .string()
      .optional()
      .describe("Replaces the description. Pass an empty string to clear it."),
    isPlayerCharacter: z.boolean().optional(),
    visibility,
    extensionValues: extensionValues.describe(
      "Replaces the WHOLE sheet with these values. Prefer extensionValuesPatch. Keys as get_system_schema reports; a key set to null clears that field.",
    ),
    extensionValuesPatch: z
      .record(
        z.string(),
        z.union([z.string(), z.number(), z.boolean(), z.null()]),
      )
      .optional()
      .describe(
        "Only these sheet keys, merged over the stored sheet when the write lands; every other key is left as it is. Owner/Storyteller/Co-Storyteller, or a Player on the character they own. A key set to null clears that field. Cannot be combined with extensionValues or with a type change.",
      ),
  },
  annotations: IDEMPOTENT_WRITE,
  document: UPDATE_ENTITY,
  responseField: "updateEntity",
  requirement: "entityEditor",
  // EntityService gates on `!== undefined`, so an empty string genuinely blanks
  // the description. Without this it was stripped before the request left and
  // "clear the description" reported success while changing nothing.
  clearable: ["description"],
});

export const linkEntities: ToolDefinition = writeTool({
  name: "link_entities",
  title: "Link two entities",
  description:
    "Create a relationship between two entities. The edge is directional: source is the subject, target the object.\n\nThis is the structured entity-to-entity link — what the relationship graph draws and the faction filter groups by. It is not the only kind of link in a campaign: to connect an entity to a piece of prose, write a [[wiki link]] in a note's body instead (see create_note). Use this one when the connection itself is the fact, and a note link when the connection is something you are describing.\n\nPick `type` from an existing vocabulary rather than inventing one. get_system_schema lists the types the campaign's RPG system declares (with their inverses), and list_relationships reports the ones the campaign already uses. The server accepts any string, which is exactly why this matters: 'Ally', 'ally' and 'Allies' become three unrelated types that colour separately in the relationship graph and list separately in the faction filter.",
  inputSchema: {
    campaignId: z.string(),
    sourceEntityId: z.string(),
    targetEntityId: z.string(),
    type: z
      .string()
      .describe(
        "The relationship, matching an existing spelling where one fits — e.g. 'LEADS' if the system declares it, or whatever casing the campaign already uses. Only coin a new type when nothing existing means this.",
      ),
    description: z.string().optional(),
    visibility: z
      .enum(["PUBLIC", "STORYTELLER", "TARGETED"])
      .optional()
      .describe(
        "PUBLIC means every member can see the edge, including whatever you write in its `description`. STORYTELLER keeps it hidden from Players and Observers — use it for connections the table has not discovered. TARGETED limits it to the users named in recipientIds.\n\nThis is only half the rule: an edge is also hidden from anyone who cannot see both entities it connects, so a PUBLIC edge pointing at a STORYTELLER entity stays hidden rather than leaking it. What that does not protect is the edge's own description, which is player-facing whenever the edge is — so name the connection there, not the secret behind it.",
      ),
    recipientIds: z
      .array(z.string())
      .optional()
      .describe(
        "User ids, required for a TARGETED edge — the server refuses one with no recipients. See get_campaign_overview.",
      ),
  },
  annotations: WRITES,
  document: CREATE_RELATIONSHIP,
  responseField: "createRelationship",
});
