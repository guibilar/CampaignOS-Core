/**
 * The kinds of content campaign-wide search can return.
 *
 * Deliberately not every table with text in it. A campaign's searchable
 * surface is what a Storyteller mid-session would try to recall by phrase —
 * "what was that innkeeper called", "when did the party first hear about the
 * cult" — which is entities, notes, timeline events, session summaries and
 * what was actually said at the table. Dice rolls, counters and soundscape
 * cues carry no prose worth matching, and adding them would only dilute the
 * ranking.
 */
export enum SearchResultType {
  ENTITY = "ENTITY",
  NOTE = "NOTE",
  EVENT = "EVENT",
  SESSION = "SESSION",
  CHAT_MESSAGE = "CHAT_MESSAGE",
}

export const SEARCH_RESULT_TYPES: SearchResultType[] = [
  SearchResultType.ENTITY,
  SearchResultType.NOTE,
  SearchResultType.EVENT,
  SearchResultType.SESSION,
  SearchResultType.CHAT_MESSAGE,
];
