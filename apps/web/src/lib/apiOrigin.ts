import { API_URL } from "./urqlClient";

// apps/api serves uploaded files (e.g. a campaign's map image) at
// server-relative paths like "/uploads/<id>/<uuid>.png" — resolved against
// window.location by a plain <img src>. In dev, apps/web and apps/api run on
// different ports (5173 vs 4000), so a raw relative path would resolve
// against the web app's own origin instead — Vite's SPA fallback then
// serves index.html for it with a 200, rendering as a broken image instead
// of erroring loudly. Prefixing with the API's own origin fixes this in
// both dev and single-origin production deployments alike.
export const API_ORIGIN = new URL(API_URL, window.location.origin).origin;

// Anything that isn't a root-relative path resolves to "" rather than being
// passed through. The only URLs this function is ever given are ones the API
// minted (LocalImageStore always produces "/uploads/<id>/<uuid>.<ext>"), so a
// value of any other shape is a stored URL pointing somewhere we did not put
// it — an absolute "https://attacker.tld/px.gif?c=…" set on an entity image or
// a campaign map, which would silently beacon the IP, User-Agent and viewing
// time of every campaign member who opened the window. The domain rejects such
// values at write time now (Entity.validateImage, User.normalizeAvatarUrl);
// this is the read-side half, covering rows written before that and any field
// that later grows a URL without its own guard.
//
// "" rather than throwing or dropping the element: an <img src=""> makes no
// request and renders as the browser's broken-image state, which is what a
// nonsense stored URL should look like — and every call site already handles
// an image that fails to load.
export function resolveUploadUrl(url: string): string {
  return url.startsWith("/") ? `${API_ORIGIN}${url}` : "";
}

// The avatar-shaped wrapper around resolveUploadUrl, for the one image sink
// that takes a nullable URL: UserAvatar draws the person's initial when it is
// given nothing.
//
// Null rather than resolveUploadUrl's "" for a URL we refuse to load, because
// UserAvatar's fallback is a better rendering of "no usable picture" than the
// broken-image box an <img src=""> would paint where a letter belongs. Same
// read-side reasoning as resolveUploadUrl otherwise — User.normalizeAvatarUrl
// pins avatarUrl to "/uploads/…" at write time, and this is the half that
// covers rows written before it.
export function resolveAvatarUrl(
  url: string | null | undefined,
): string | null {
  return url ? resolveUploadUrl(url) || null : null;
}
