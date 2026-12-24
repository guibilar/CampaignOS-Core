// Single source of truth for the mobile breakpoint. CSS custom properties
// can't parameterize @media preludes, so DesktopIcons.module.css,
// ExplorerWindow.module.css and TimerTrayWidget.module.css each keep their
// own literal `768px` — breakpoints.test.ts asserts those stay in sync with
// this value so drift fails CI instead of silently diverging (KAN-184).
//
// StartMenu.module.css and Taskbar.module.css were named here too and no
// longer carry the literal, which is correct rather than an oversight:
// neither renders under the breakpoint at all. CampaignDesktopPage swaps the
// whole desktop shell — board, taskbar and start menu — for MobileDesktop
// once MOBILE_MEDIA_QUERY matches, so a width query inside either of them
// could never fire. The test's list is the accurate one; this comment had
// drifted from it.
export const MOBILE_BREAKPOINT_PX = 768;

// The upper bound for "a touch device gets the mobile shell". Only ever
// consulted together with `(pointer: coarse)` below, never on its own, so
// unlike MOBILE_BREAKPOINT_PX no CSS file carries this one as a literal.
export const TOUCH_SHELL_MAX_WIDTH_PX = 1024;

// Which shell CampaignDesktopPage renders. Width alone was the whole rule
// until the second clause: a 820x1180 tablet is wider than 768px, so it
// used to get DesktopBoard — a draggable, overlapping-window desktop whose
// chrome (title-bar minimise/maximise/close, resize handles) is sized for a
// mouse, driven by a finger. The window manager does function there, since
// the drag and resize gestures are pointer-event based, but the targets are
// mouse-sized, every hover affordance is dead, and a windowed desktop is
// not what someone holding a tablet is reaching for.
//
// `(pointer: coarse)` asks about the device's *primary* input, so a
// touchscreen laptop with a trackpad still reports `fine` and keeps the
// desktop — correct, it has a real pointer. Only a device whose main input
// is a finger, and which isn't big enough to make a windowed desktop
// comfortable anyway, moves to the mobile shell.
//
// Note this makes the query genuinely two-clause, so it can flip on an
// orientation change alone: a 1024x1366 tablet is desktop in landscape and
// mobile in portrait. useMediaQuery already re-evaluates on `change`, and
// the two shells read the same layout state (see MobileDesktop), so
// crossing that line mid-session keeps whatever was open.
export const MOBILE_MEDIA_QUERY =
  `(max-width: ${MOBILE_BREAKPOINT_PX}px), ` +
  `(pointer: coarse) and (max-width: ${TOUCH_SHELL_MAX_WIDTH_PX}px)`;

// The remaining named breakpoints exist only as CSS literals — same
// "custom properties can't parameterize @media preludes" constraint as
// MOBILE_BREAKPOINT_PX above. breakpoints.test.ts scans every stylesheet
// under apps/web/src and fails on any @media width literal that doesn't
// match one of the constants in this file, so a new breakpoint has to be
// named here (or reuse an existing one) before it can ship.

// index.css steps the root font-size down one notch at this width. It
// happens to equal TOUCH_SHELL_MAX_WIDTH_PX but is a separate knob: the
// font shrinks on any sub-laptop viewport, mouse or finger alike.
export const COMPACT_ROOT_FONT_MAX_WIDTH_PX = 1024;

// Where a settings-style page is wide enough to spread out: AccountPage's
// card grid goes two-column and AdminUsersPage's user list becomes a real
// table with fixed column tracks.
export const TWO_COLUMN_LAYOUT_MIN_WIDTH_PX = 900;

// Phone-narrow page content: header action groups and list rows wrap onto
// their own lines (DashboardPage, AdminUsersPage) instead of crowding one.
export const NARROW_PAGE_MAX_WIDTH_PX = 640;

// A portrait phone. Only consulted together with `(pointer: coarse)` and a
// min-height guard (TimelineWindow's filter stacking) — landscape phones
// are the same width-ish but trade vertical space differently.
export const PHONE_PORTRAIT_MAX_WIDTH_PX = 480;
