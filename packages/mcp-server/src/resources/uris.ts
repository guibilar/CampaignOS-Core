/**
 * The `campaign://` URI space.
 *
 * Every record this server can hand back has a stable name here, which is
 * what lets a tool result point at something without carrying it: a list of
 * forty entities costs forty URIs instead of forty entity sheets, and the
 * host — or the model — resolves the two it actually cares about.
 *
 * The shape is hierarchical rather than flat (`.../campaign/{id}/entity/{id}`
 * rather than `entity://{id}`) because a campaign is the unit of
 * authorization in this system. Reading a URI tells you which campaign the
 * answer will be charged against, which matters for a campaign-restricted
 * token.
 *
 * Ids are percent-encoded to match what the SDK's UriTemplate.expand()
 * produces, so a URI built here and a URI the host built from the template
 * are the same string.
 */

export const CAMPAIGN_TEMPLATE = "campaign://campaign/{campaignId}";
export const ENTITY_TEMPLATE =
  "campaign://campaign/{campaignId}/entity/{entityId}";
export const NOTE_TEMPLATE = "campaign://campaign/{campaignId}/note/{noteId}";
export const SESSION_TEMPLATE =
  "campaign://campaign/{campaignId}/session/{sessionId}";
export const EVENT_TEMPLATE =
  "campaign://campaign/{campaignId}/event/{eventId}";

export function campaignUri(campaignId: string): string {
  return `campaign://campaign/${encodeURIComponent(campaignId)}`;
}

export function entityUri(campaignId: string, entityId: string): string {
  return `${campaignUri(campaignId)}/entity/${encodeURIComponent(entityId)}`;
}

export function noteUri(campaignId: string, noteId: string): string {
  return `${campaignUri(campaignId)}/note/${encodeURIComponent(noteId)}`;
}

export function sessionUri(campaignId: string, sessionId: string): string {
  return `${campaignUri(campaignId)}/session/${encodeURIComponent(sessionId)}`;
}

/**
 * Timeline events, added late and for the reason the others exist: an event is
 * referenced by four tools (`create_event`, `update_event`, `move_event`,
 * `upload_event_image`) and re-read constantly during a recap, and it was the
 * only record in that position with no name a host could attach or a model
 * could point at.
 */
export function eventUri(campaignId: string, eventId: string): string {
  return `${campaignUri(campaignId)}/event/${encodeURIComponent(eventId)}`;
}

/**
 * Stamps each record with the `campaign://` URI it can be re-read from.
 *
 * A handful of tokens per record, and it buys two things: a host can offer the
 * record as an attachment, and the model can name it later without
 * reconstructing a URI from an id.
 *
 * Lives here rather than beside the read tools that first needed it, because
 * the resources and the prompts want the same thing and were each writing the
 * `.map(record => ({ ...record, uri }))` out longhand — five copies of one
 * line, which is five places for the URI shape to drift from this file.
 */
export function withUris<T extends { id: string }>(
  items: T[],
  uriFor: (id: string) => string,
): Array<T & { uri: string }> {
  return items.map((item) => ({ ...item, uri: uriFor(item.id) }));
}

/**
 * A URI template variable, narrowed to the single value we accept.
 *
 * The SDK hands back `string | string[]` because RFC 6570 allows exploded
 * variables. None of our templates use one, so an array here means the URI
 * did not come from a template we published — refused rather than coerced by
 * taking [0], which would quietly accept a URI we never meant to serve.
 */
export function requireSingle(
  variables: Record<string, string | string[]>,
  name: string,
): string {
  const value = variables[name];

  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`This URI is missing a usable ${name}.`);
  }

  return value;
}
