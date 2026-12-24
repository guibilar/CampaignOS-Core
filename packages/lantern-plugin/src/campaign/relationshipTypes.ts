import type { RelationshipTypeDefinition } from "@campaignos/plugin-sdk";

export const LANTERN_RELATIONSHIP_TYPES: RelationshipTypeDefinition[] = [
  { type: "KEEPS_LAMP_FOR", label: "Keeps a lamp for" },
  { type: "OWES_LIGHT_TO", label: "Owes light to" },
  { type: "TRAVELS_WITH", label: "Travels with" },
  { type: "LEADS", label: "Leads", inverseOf: "LED_BY" },
  { type: "LED_BY", label: "Led by", inverseOf: "LEADS" },
  { type: "MEMBER_OF", label: "Member of", inverseOf: "HAS_MEMBER" },
  { type: "HAS_MEMBER", label: "Has member", inverseOf: "MEMBER_OF" },
];
