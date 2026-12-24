import type { EntityCategory, EntityVisibility } from "../../gql/graphql";

// The tabs an entity window can show. Settings is writer-only; the rest are
// visible to every role (the API decides what each one may read).
export type TabId =
  | "overview"
  | "settings"
  | "relationships"
  | "notes"
  | "timeline"
  | "rolls"
  | "maps";

export interface EntitySummary {
  id: string;
  name: string;
  type: string;
  category: EntityCategory;
  description?: string | null;
  image?: string | null;
  color?: string | null;
  visibility: EntityVisibility;
  hiddenFromGraph: boolean;
  // Optional (not every construction site — e.g. MapsWindow's
  // MapLinkedEntity — has these to hand) since they only matter for
  // CHARACTER entities, where the Settings tab reads them to show the
  // Player Character / owning-player controls.
  isPlayerCharacter?: boolean;
  ownerUserId?: string | null;
  // ISO timestamps, optional for the same reason: only the callers that sort
  // by them (Explorer) select them, and the ~10 sites that build a summary by
  // hand have nothing to put here.
  createdAt?: string;
  updatedAt?: string;
}
