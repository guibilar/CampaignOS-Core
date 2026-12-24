import { ValidationError } from "./errors";

/**
 * The one shape an uploaded file reference is allowed to take: a same-origin
 * root-relative uploads path, exactly what LocalImageStore.save and
 * LocalAudioStore.save produce.
 *
 * The prefix requirement is what does the work: an absolute
 * `https://attacker.tld/px.gif?c=<campaignId>` never starts with `/uploads/`,
 * and the charset admits no `:` for a scheme or leading `//` for a
 * protocol-relative host. Without it, any campaign writer could turn every
 * viewer of the explorer, the relationship graph or the timeline into a beacon
 * back to a host they control, leaking IP, User-Agent and who-is-online-when.
 * (nginx's production CSP `img-src` blocks the request; dev and any non-nginx
 * deployment do not, and a CSP is not where a data rule belongs anyway.)
 *
 * Shared by Entity, User (avatars), Event and AudioTrack rather than copied
 * per aggregate: all four are attacker-controlled strings the client fetches
 * from this origin on behalf of every other member of a campaign, so they have
 * one threat model and must not be able to drift apart.
 *
 * The rule was always about the *path*, never the format — an `<audio src>`
 * points off-origin exactly as readily as an `<img src>`. Hence the neutral
 * name: nothing here ever inspected the bytes or the extension.
 */
const UPLOADED_FILE_URL_PATTERN = /^\/uploads\/[A-Za-z0-9_\-/.]+$/;

/**
 * A `..` path segment anywhere in the value — leading, trailing, or between
 * slashes. The charset above permits dots, so `/uploads/../../x` still passes
 * it; matching on segment boundaries rejects that while leaving a legitimate
 * name that merely contains two dots (`/uploads/id/my..portrait.png`) alone.
 */
const PATH_TRAVERSAL_SEGMENT = /(?:^|\/)\.\.(?:\/|$)/;

const MAX_LENGTH = 2048;

/**
 * Whether a value is a path the API will actually serve.
 *
 * The non-throwing half, for rehydration: a row can hold a value written
 * before a rule tightened, or one the campaign-clone path carried across
 * verbatim, and refusing to load the record at all would be worse than
 * dropping the image.
 */
export function isServableUploadedFileUrl(value: unknown): boolean {
  // `unknown` rather than `string | null` on purpose: the caller is a
  // rehydrate path reading a database row, and a column that turned up
  // undefined (or any other shape) must answer "not servable" rather than
  // throw and take the whole record's load down with it.
  return (
    typeof value === "string" &&
    value.length <= MAX_LENGTH &&
    UPLOADED_FILE_URL_PATTERN.test(value) &&
    !PATH_TRAVERSAL_SEGMENT.test(value)
  );
}

/**
 * Whether an uploads path is one the record named by `ownerId` produced.
 *
 * The shape rules above say "this is a path this API will serve"; they say
 * nothing about *whose* file it is, because LocalImageStore and
 * LocalAudioStore both namespace every upload under the id of the record it
 * hangs off — `/uploads/<ownerId>/<file>`
 * — and nothing in the shape distinguishes one owner's directory from
 * another's. For a field that is only ever *displayed* that gap costs nothing:
 * serving the file still goes through the /uploads/ route's own membership
 * check, so pointing at someone else's path shows you nothing you could not
 * already see.
 *
 * It stops being free the moment a stored path drives a filesystem write. A
 * field whose value the client chooses, and whose *previous* value gets
 * `unlink`ed when it changes, is an arbitrary-delete primitive over the whole
 * uploads volume unless something pins it to the owner's own directory —
 * campaign co-members can read entity portrait, attachment and avatar paths
 * out of ordinary queries, so "a path you can name" is not a meaningful
 * barrier. This is that pin, and any field with a delete-the-old-file path
 * behind it wants it.
 */
export function isUploadOwnedBy(value: unknown, ownerId: string): boolean {
  return (
    isServableUploadedFileUrl(value) &&
    // `ownerId` is always a server-side record id (the session's user id, an
    // entity id), never caller input, so it needs no escaping of its own.
    (value as string).startsWith(`/uploads/${ownerId}/`)
  );
}

/**
 * Throws unless `value` is a servable uploads path. `label` names the field in
 * the message ("Entity image", "Event image", "Audio track"), and `noun` the
 * kind of thing it must be, so each aggregate's errors read the way they
 * always have.
 */
export function assertUploadedFileUrl(
  value: string | null,
  label: string,
  noun = "image",
): void {
  if (value === null) {
    return;
  }

  if (value.length > MAX_LENGTH) {
    throw new ValidationError(`${label} URL is too long.`);
  }

  if (!UPLOADED_FILE_URL_PATTERN.test(value)) {
    throw new ValidationError(`${label} must be an uploaded ${noun} path.`);
  }

  if (PATH_TRAVERSAL_SEGMENT.test(value)) {
    throw new ValidationError(`${label} URL must not contain '..'.`);
  }
}
