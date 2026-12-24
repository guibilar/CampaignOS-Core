// The neutral fallback colour used wherever an entity has no (valid) colour.
export const UNLINKED_COLOR = "#3388ff";

// The one strict shape a colour is allowed to take before it's interpolated
// into a `divIcon` html string (which Leaflet assigns via innerHTML). Mirrors
// the `/^#[0-9a-fA-F]{6}$/` the domain enforces on Entity.color at write time
// — repeated here so the client sink doesn't rely solely on that remote guard.
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

// Defence-in-depth for the pinIcon innerHTML sink: only a validated `#rrggbb`
// is ever interpolated into the SVG markup. Anything else (a malformed value
// that somehow got past the write-time check, or a future caller passing an
// arbitrary string) falls back to the neutral default rather than being
// written into the DOM unescaped.
//
// Lives in its own module rather than in MapCanvas.tsx so the component file
// exports only components (react-refresh/only-export-components).
export function safeHexColor(color: string | null | undefined): string {
  return color && HEX_COLOR.test(color) ? color : UNLINKED_COLOR;
}
