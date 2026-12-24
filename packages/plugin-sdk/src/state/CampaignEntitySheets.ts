import type { EntityFieldValue } from "../entity/EntityFieldSchema";

// The read PORT a plugin's server-side state handler uses to read the sheet
// values (`Entity.extensionValues`) of one of its OWN entities.
//
// A member method lets a non-writer write a consequence into shared plugin
// state ("my check succeeded"). The roll behind it is checked through
// CampaignDiceRollLog, but a skill check's roll only carries the skill value
// the roller *claimed* — so the handler needs the sheet that value should
// have come from to compare against.
//
// Narrow on purpose, in two ways. One entity by id, within one campaign: no
// listing. And the host scopes each plugin's instance to the entity types
// that plugin itself declares (its EntityExtension.entityType values), so a
// plugin reads only the sheet data its own schema defines — never another
// system's, and never an entity of a core type. Names, descriptions and
// visibility are not part of the answer at all.
export interface CampaignEntitySheets {
  /**
   * `entityId`'s sheet values when it is a live entity in `campaignId` of one
   * of this plugin's own entity types; null otherwise (unknown, deleted,
   * another campaign's, or another type — indistinguishable on purpose).
   * Only scalar values are returned; anything else stored is dropped.
   */
  sheetValues(
    campaignId: string,
    entityId: string,
  ): Promise<Record<string, EntityFieldValue> | null>;
}

// What the host passes registerPluginStateHandlers: builds one plugin's
// sheet port from the entity types that plugin declares.
export type CampaignEntitySheetsFactory = (
  entityTypes: readonly string[],
) => CampaignEntitySheets;
