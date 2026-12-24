import type { CampaignRole } from "../gql/graphql";

export const ROLES: CampaignRole[] = [
  "OWNER",
  "STORYTELLER",
  "CO_STORYTELLER",
  "PLAYER",
  "OBSERVER",
];

// The raw enum ("CO_STORYTELLER") was shouting in every row and every
// option; the wire value is unchanged, only what's rendered.
export const ROLE_LABELS: Record<CampaignRole, string> = {
  OWNER: "Owner",
  STORYTELLER: "Storyteller",
  CO_STORYTELLER: "Co-Storyteller",
  PLAYER: "Player",
  OBSERVER: "Observer",
};
