// Single source of truth for the name/description caps enforced on every
// campaign/scenario create and manage form — the dashboard cards' text
// truncation is bounded by these same limits, not a separate invented one.
export const MAX_NAME_LENGTH = 255;
export const MAX_DESCRIPTION_LENGTH = 1000;

// One chat message. Mirrors ChatMessage's own cap in packages/domain, so the
// composer's counter, its disabled Send button and what the server actually
// accepts can't drift apart.
export const MAX_CHAT_BODY_LENGTH = 2000;

// Entity.type only — a short classifier ("Wayfarer", "Dungeon"), not a
// name. Mirrors Entity.validateType in packages/domain, which rejects
// anything longer; without it the cap is only discoverable by submitting.
export const MAX_TYPE_LENGTH = 100;
