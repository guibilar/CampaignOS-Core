# CampaignOS — Feature Checklist

Status snapshot generated from repo inspection. Update as work lands — this file
tracks what's actually built, not just planned.

## Foundation

- [x] pnpm workspace + Turborepo
- [x] TypeScript, ESLint, Prettier
- [x] React + Vite frontend scaffold, routing (`react-router-dom`),
      GraphQL client (`urql`), `ProtectedRoute`
- [x] `packages/ui` (KAN-75, KAN-80) — shared component package: `Badge`
      (role/status/tag pill, `sm`/`md` sizes, an optional uppercase `caps`
      styling and 5 semantic variants — replaces what had drifted into
      several differently-sized copies across the app), `Button`,
      `Checkbox` (plus a borderless `variant="row"` for dense filter lists,
      e.g. the relationship graph's type/group panels), `CommandPalette`,
      `EmptyState` (the shared inline-message/centred-panel empty-or-loading
      state, replacing ~52 hand-written copies across 20 files),
      `ErrorBoundary` (class-based, catches a render throw from arbitrary
      child content — a custom `fallback(error, reset)` render prop, default
      fallback otherwise), `FilePickerButton` (a `Button`-triggered hidden
      `<input type="file">`, built on the `useFilePicker` hook below) and the
      framework-free `useFilePicker` hook it shares with the two call sites
      whose trigger isn't a button, `Form`/`FormField`/`FormActions`/`Label`/
      `FormError`, `Icon` (wraps `lucide-react`), `IconButton` (square
      icon-only button for dense list rows), `Input`, `Link`, `Modal`,
      `OverflowMenu` (anchored, portaled "more actions" dropdown for a
      window's action bar — render-prop items so each row decides whether
      picking it closes the menu) and `OverflowMenuItem` (a menu row with
      real `menuitem`/`menuitemradio` semantics — `selected` toggles the
      radio variant, replacing rows that only marked the active choice with
      a data-attribute), `RowButton` (the full-width transparent list row),
      `SearchInput` (the icon-inset search/filter field backing every
      search box in the app), `Select`, `Tabs`, `Textarea`, `Window`
      (incl. a loading overlay, refresh button, maximize/minimize, a
      content-supplied `titleBarActions` slot, and Tab-cycling focus trap);
      CSS Modules on a
      theme-ready token system (`[data-theme]` light/dark palettes plus a
      `[data-preset]` curated-color-preset layer, KAN-142 — see Theme
      support below). Thin scope —
      exactly what each landed ticket needed, not a full design system yet
      (no tables). No build step (source consumed directly by Vite).
      Consumers: every page and campaign-desktop component in `apps/web`.
- [x] Fastify / graphql-yoga backend boots
- [x] GraphQL setup (schema merge, context, error mapping; date args
      validated via `parseRequiredDate`/`parseOptionalDate` — `null`/garbage
      strings are `BAD_USER_INPUT`, never a silent 1970 epoch or a masked
      internal error)
- [x] Per-request entity/membership cache (KAN-222) — `RequestCache`
      (`apps/api/src/graphql/requestCache.ts`), a plain `Map`-based
      memoizer for the lookups field resolvers issue once per parent object
      rather than once per request: `Marker.entity`/`Territory.entity` (a
      map with N pins used to cost O(N) entity queries), the visibility
      roster every non-Storyteller `relationships` query rebuilds, and
      `requireCampaignMember`'s membership check. Constructed fresh per
      request in `createContext` and handed to `context.requestCache` —
      never shared across requests or users, so it can't leak one viewer's
      reads into another's.
- [x] Frontend error boundaries — `@campaignos/ui`'s `ErrorBoundary` (a
      caller-supplied `fallback(error, reset)` render prop, default fallback
      otherwise) wraps every window's content inside `WindowChromeHost`, so
      a broken window (a bad plugin sheet, a malformed live subscription
      payload) degrades in place instead of a render throw blanking the
      whole desktop; a second, outermost instance in `main.tsx` catches
      anything that throws outside a window (a page, the shell itself).
- [x] Cookie-based auth transport — `login`/`registerUser` set an HttpOnly
      `token` cookie (SameSite=Strict — the only CSRF barrier on `/graphql`,
      which accepts multipart uploads and so is reachable by a cross-site
      form; Secure in production, 8h Max-Age matching the JWT), `logout`
      mutation clears it and revokes the session server-side by bumping
      `sessionsValidFrom`; `Authorization: Bearer` still
      wins when both are present. Static `/uploads/*` handler serves entity
      images/attachments (path-traversal-safe, tolerates malformed
      percent-encoding and query strings)
- [x] Docker — root `docker-compose.yml` (Postgres, one-off migrate service,
      API, web-behind-nginx) + `apps/api/Dockerfile`/`apps/web/Dockerfile`;
      see README "Docker"
- [x] Storybook for `packages/ui` (`pnpm --filter @campaignos/ui storybook`,
      per-component `*.stories.tsx`; not in CI)
- [x] CI pipeline (`.github/workflows/ci.yml` — lint, build, test on push/PR
      to main; runs a `postgres:16` service container + `prisma migrate deploy`
      so Prisma repository integration tests run for real, not mocked)
- [x] Husky hooks — pre-commit runs `pnpm test:unit` then `pnpm lint-staged`
      (KAN-24; no Postgres needed to commit)
- [x] Test suite — Vitest in every package: unit tests with mocked
      repositories, and Prisma repository integration tests against a real
      Postgres (`pnpm test:integration`). See the
      AGENTS.md "Testing" section for layout and gotchas.

## Authentication & Campaigns

- [x] `User` domain entity + Prisma model
- [x] `Campaign` domain entity + Prisma model
- [x] `CampaignMember` model (KAN-27) — value object on `Campaign`, join table w/ role enum
- [x] AuthenticationService (register/login, bcrypt hashing, JWT) (KAN-28)
      — `register` validates the raw password (`User.validatePlainPassword`)
      before hashing; previously the rules ran against the bcrypt hash, so
      empty/short passwords were accepted
- [x] CampaignService (create/update/archive) (KAN-29) — `archiveCampaign`'s
      owner-check now resolves correctly: `CampaignMapper.toDomain` hydrates
      `campaignMembers` via an `include: { members: true }` query (KAN-79).
      Archived campaigns are excluded from the `campaigns` list (the archive
      confirm dialog promises they disappear from the dashboard) but stay
      reachable via `campaign(id)`. Campaign names are globally unique
      across all users — a known single-tenant assumption, revisit before
      multi-tenant use
- [x] GraphQL: `login`, `registerUser`, `logout` (mutations also set/clear
      the HttpOnly auth cookie)
- [x] GraphQL: `campaigns`, `campaign(id)`, `createCampaign`, `updateCampaign`, `archiveCampaign`
      — all five are guarded (KAN-83); `updateCampaign`/`archiveCampaign`
      require `MANAGE_CAMPAIGN_SETTINGS` (Owner only, KAN-62); `campaigns` is
      scoped to the caller's own `CampaignMember` rows (KAN-78) and excludes
      archived campaigns. `createCampaign` persists the requesting user as an
      `OWNER` `CampaignMember` row, so newly created campaigns always have an
      owner.
- [x] GraphQL: `me` (returns `context.currentUser`, no guard — resolves to `null` when
      logged out rather than throwing)
- [x] CampaignMember GraphQL surface (KAN-77) — `CampaignMemberService`,
      `PrismaCampaignMemberRepository`, `CampaignMemberMapper` under
      `apps/api/src/modules/campaignMembers/`; `CampaignMember` now carries its
      own `campaignId` (previously only `userId`/`role`) so it has an
      independent repository, mirroring how `Relationship`/`Tag` are
      persisted outside the `Campaign` aggregate rather than through
      `Campaign.addMember`/`removeMember` (`CampaignMapper.toDomain` now
      hydrates `members` for reads — KAN-79 — but `toPersistence` still
      only serializes `id`/`name`/`description`, so writes still go
      through the dedicated `CampaignMember` repository, not
      `CampaignRepository.update`). `Campaign.members`
      field resolver lists a campaign's members; `addCampaignMember`,
      `removeCampaignMember`, `updateCampaignMemberRole` mutations, all
      gated by `requireCampaignRole(..., "MANAGE_MEMBERS")` (Owner only,
      KAN-62) mapped to a `ForbiddenError`/`FORBIDDEN` GraphQL error code.
      Single-owner invariant enforced in both directions: adding/promoting
      a second OWNER is rejected, and removing/demoting the existing OWNER
      is rejected (a campaign can never be orphaned; ownership transfer is
      a future feature needing an atomic swap).
- [x] Frontend: protected routes (`ProtectedRoute` via `me` query), login +
      register pages wired to their mutations, dashboard (campaign list,
      create-campaign dialog, "Enter campaign" navigation to
      `/campaigns/:id`), all built on `packages/ui`
- [x] Frontend: Campaign Desktop shell (KAN-80) — draggable/resizable
      (KAN-88)/closable/reopenable windows on a per-campaign board
      (`DesktopBoard`), layout (position/size/open-state) persisted to
      `localStorage` per campaign, an Android-style launcher below the
      mobile breakpoint (`MobileDesktop`, see the mobile bullet below)
      driven by the same window state. Window content is data-driven
      (`WINDOW_CATALOG`, incl. per-role visibility via `visibleToRoles`) so
      each window can plug in without touching the shell — all six catalog
      entries (Members, Sessions, Timeline, Notes, Relationship Graph, Maps)
      are real, role-aware content; no placeholder windows remain. The
      earlier dock (row of toggle buttons to reopen closed windows) was
      removed — the shell's start menu, desktop icons and taskbar do that
      job for every window.
      `Window` itself (KAN-106/110/111) additionally supports a blocking
      loading overlay + refresh button in its title bar and a Tab-cycling
      focus trap with Esc-to-close and focus restore on close.
- [x] Android-style mobile launcher — below the mobile breakpoint,
      `MobileDesktop` no longer reuses `Taskbar`/`StartMenu` (the earlier
      "single-panel fallback"); it's its own shell of five components:
      `MobileStatusBar` (role/theme/preset/media/clock, doubles as the
      dice-roll notification surface and the drawer's drag handle, see
      below), `MobileHome` (an app-grid "home screen" built from
      `useStartMenuContent` — the same hook `StartMenu` uses, so it has
      full feature parity by construction, not a parallel reimplementation),
      `MobileAppScreen` (the full-screen foreground "app" — renders the
      exact same window content desktop shows, just without draggable
      chrome), `MobileRecents` (an Android-style task switcher built from
      the same `buildTaskbarItems` desktop's `Taskbar` uses — tap to
      resume, "×" to actually close, the only place mobile closes rather
      than backgrounds a window), and `MobileNavBar` (Back/Home/Recents).
      Which screen shows is _derived_, not owned — `MobileDesktop` reads
      the same shared `useDesktopWindows()` layout `DesktopBoard` does, so
      there's no separate mobile window model to keep in sync; "leaving" an
      app minimizes rather than closes it, Android-style. A new
      `visibleWindowCatalog(role, disabledWindows, isMobile)` third param
      lets a catalog entry opt out via `mobileHidden`.
- [x] Mobile dice-roll drawer + status-bar notification — tapping the status
      bar (excluding its own controls, so the theme/preset/media buttons
      still work; a hold-350ms-then-swipe-down gesture did this originally
      and was removed for being indistinguishable from the browser's
      pull-to-refresh, which reloaded the app and lost session state)
      opens `MobileDiceDrawer`, an Android notification-shade-style,
      **read-only** live log of the campaign's dice rolls (same
      `campaignDiceRolls` query + roll subscription `DiceRollsWindow` uses
      on desktop) — rolling dice still requires opening the Dice Rolls app
      itself. Independently, `MobileStatusBar` shows every incoming roll
      (via the same subscription) as a 4-second heads-up banner
      (`<name> rolled <title> (<notation>)` + total), titled and colored
      through a generically plugin-extensible mechanism. Originally
      `EntityExtension.classifyDiceRollOutcome`, keyed by the rolling
      entity's type; now `Plugin.rollKinds` (`packages/plugin-sdk`), keyed
      by the roll's own kind — see "Roll kinds" below. Either way it yields
      a `critical`/`success`/`failure`/`fumble` tier the banner (and the
      drawer's own rows) key their color off of, or none for a roll with no
      pass/fail notion (damage, a random table).
- [x] Mobile platform pass — the shell fitted to real phone hardware and
      browsers rather than just to a narrow viewport: - **Installable.** `manifest.webmanifest` + maskable/apple-touch icons
      (generated by `apps/web/scripts/generateAppIcons.mjs`) and the
      standalone meta tags, so the launcher runs from the home screen with
      no browser chrome instead of only ever being a tab. - **Safe areas.** `viewport-fit=cover` plus `--safe-top`/`-bottom`/
      `-left`/`-right` (`index.css`), consumed by `MobileStatusBar`,
      `MobileNavBar`, `MobileDiceDrawer` and the screen container — the
      nav bar no longer sits under the home indicator, and the status bar
      clears the notch in both orientations. - **Touch targets.** `IconButton`, `OverflowMenu` (trigger + rows),
      `RowButton`'s comfortable density, the status-bar tray and
      `MobileHome`'s own controls all reach ~44px under
      `(pointer: coarse)`. - **No more iOS focus zoom.** Every field component in
      `packages/ui` meets the 16px floor on touch pointers, guarded by
      `fieldFontSize.test.ts` — below it, Safari zoomed the `position:
fixed` shell with no way to zoom back out. - **Pointer-aware breakpoint.** `MOBILE_MEDIA_QUERY` now also matches
      `(pointer: coarse) and (max-width: 1024px)`, so a tablet gets the
      mobile shell instead of a mouse-sized window manager. - **Landscape.** A `(max-height: 480px)` pass compacts the bars and
      the home screen, which were spending ~90px of a ~390px viewport on
      fixed chrome. - **Refresh, loading and errors on mobile.** `MobileAppScreen` is now
      a `WindowChromeContext` host, so each app's refresh control, loading
      indicator and title-bar action — desktop-only until now, silently
      dropped into `NOOP_CHROME` on a phone — appear in its app bar, and
      content that throws is caught by the same `ErrorBoundary` desktop
      windows get instead of blanking the shell. - **Gestures and feedback.** Edge-swipe-back (`useEdgeSwipeBack` —
      horizontal, so unlike the removed hold-swipe-down drawer gesture it
      can't collide with pull-to-refresh) and dice-roll haptics
      (`diceRollHaptics.ts`, keyed to the same `describeRoll` tier the
      banner uses; the old `DiceRollSoundListener` is now
      `DiceRollFeedbackListener`).
- [x] Dynamic per-id windows (KAN-95) — `useDesktopWindows().openWindow`/
      `closeWindow` support windows outside the static `WINDOW_CATALOG`,
      keyed by id (e.g. `entity:<id>` for an entity detail window,
      `marker-form:<id>` for a marker edit form) — the mechanism every
      entity/note/session/event/marker/territory/relationship create-or-edit
      window and detail window uses.
- [x] Desktop shell: taskbar, start menu, desktop icons, context menu —
      the campaign workspace is full-viewport, with a `Taskbar` (one button
      per open window, plus a tray with role, theme control, color-preset
      picker, clock and show-desktop), a `StartMenu` owning navigation
      (windows, this campaign's entities grouped and collapsible by `type`,
      recents, create actions, saved layouts, and a footer with a dashboard
      button and a log-out button — `logout` mutation then redirect to
      `/login`), `DesktopIcons`, and a right-click `DesktopContextMenu`
      (create, tile, cascade, show desktop, reset layout). Replaces the
      earlier `EntitySidebar`, which held the entity tree and World nav.
      `StartMenu` traps Tab inside its own panel while open and restores
      focus to whatever opened it on close, matching `Window`'s existing
      focus-trap behavior.
- [x] Window states — minimize/restore (to and from the taskbar), maximize
      with restore geometry, drag-to-edge snapping (top = full,
      left/right = half, with a preview ghost), and tile/cascade
      arrangement. All of it persists with the rest of the layout, per
      campaign, and syncs to the server like any other layout change.
- [x] Desktop shell render/gesture performance — dragging a window moves it
      with a `transform` rather than writing `left`/`top` (the real
      coordinates commit once, on pointerup), and the drag loop no longer
      reads `offsetWidth`/`offsetHeight` back off the element mid-gesture,
      which had forced a synchronous layout on every `pointermove` over a
      subtree that can be a whole Leaflet map. Each window's chrome
      (`WindowChromeHost`) is memoised on its own geometry so raising or
      moving one window no longer re-renders every other open window's
      title bar and icons, a dynamic window's content is built once when
      it's opened rather than rebuilt whenever the set of open windows
      changes, and the unsaved-changes confirm dialog mounts only while
      it's actually being asked instead of a closed `<dialog>` per open
      window. Also fixes a stuck `pointercancel` (an edge swipe or palm
      rejection revoking a drag mid-gesture) leaving the drag/resize
      listeners attached for the rest of the session.
- [x] Theme control — tri-state auto/light/dark in the taskbar tray,
      writing `[data-theme]` (which `tokens.css` already honoured) and
      remembered in `localStorage`; the map's tile source follows via
      `useColorScheme`. The earlier animated-starfield `DesktopWallpaper`
      canvas backdrop has been removed outright (it was a chrome-flicker
      source even after being frame-rate-capped) — the desktop board is now
      a plain themed background, optionally a campaign image (see below).
- [x] Campaign theme / color presets (KAN-142) — `CampaignTheme` domain
      aggregate + Prisma model (one row per campaign, `@@unique([campaignId])`,
      "replace in place" like `MapImage`): a curated `presetKey`
      (`default`/`midnight`/`forest`/`crimson`, `packages/domain`'s
      `THEME_PRESET_KEYS` — a plain string list, not a Prisma enum, so a
      plugin-registered preset needs no migration) plus an optional desktop
      background image (reuses the entity-image upload pipeline, 5MB/
      JPEG-PNG-GIF-WEBP limit). GraphQL `campaignTheme(campaignId)`,
      `setCampaignThemePreset`, `uploadCampaignBackgroundImage`,
      `deleteCampaignBackgroundImage`, all guarded by
      `MANAGE_CAMPAIGN_SETTINGS` (Owner only). Frontend: owner-only
      `ThemeSettingsWindow` (catalog id `theme`, not one of the toggleable
      windows — see granular campaign settings below) sets the campaign-wide
      default; any member can instead pick a personal override from a
      `Palette`-icon `OverflowMenu` in the taskbar tray (`useCampaignTheme`
      resolves override-over-campaign-default and writes `[data-preset]` +
      a `--desktop-bg-image` CSS var), persisted as a `theme` field
      alongside layout/recentIds in the existing per-user workspace-state
      sync (KAN-103/104) — no new persistence mechanism.
- [x] Entity detail window (KAN-96/97) — `EntityWindow`, opened from the
      start menu, the relationship graph, the command palette, or a
      Storyteller's force-open broadcast, all via the shared
      `useOpenEntityWindow` hook. Overview (name/type/description/
      visibility, portrait upload — click the portrait to open it full-size
      in its own `image:entity-<id>` window via `useOpenImageWindow`,
      a quick peek not worth persisting in the saved layout — and, for
      `LOCATION`/`ORGANIZATION` entities, the map-color override, see World
      Building below), a writer-only Settings tab (hidden entirely for
      `CHARACTER` entities, which have nothing to put there — currently just
      the hide-from-graph checkbox, see World Building below), Relationships
      (this entity's `Relationship` rows; clicking a counterpart opens its
      window, KAN-98), and Notes (still a "coming soon" stub — no per-entity
      notes view exists yet). The Storyteller-only "open for player(s)"
      broadcast trigger (KAN-132/133) lives in the window's titlebar
      (`Window`'s `titleBarActions` slot, registered via
      `useWindowTitleBarAction`) rather than inside a tab, so it stays
      visible across tab switches.
- [x] Global command palette (KAN-99/100, KAN-281) — `AppCommandPalette`
      (⌘K/Ctrl+K). Empty, it is a browser: client-side fuzzy-scored
      (`src/lib/commandScore.ts`) entities/notes/sessions plus quick-create
      actions. Typed into, those three are replaced by server-side
      `searchCampaign` results (debounced, five per type), which reach note
      bodies, timeline events and chat, with a "See all results" row that
      hands the query to Explorer's toolbar search. Recently-opened entities
      (`useRecentEntities`, `localStorage`-backed, capped at 10) surface as
      their own section. Each section now shows a per-kind `lucide` icon
      next to its results, the active row auto-scrolls into view, and a
      footer spells out the Navigate/Select/Close key hints.
- [x] Named layout presets (KAN-101) — save/apply a named snapshot of the
      desktop board's current window layout, stored alongside the layout
      itself.
- [x] Server-persisted per-user workspace state (KAN-103/104) — a
      campaign's desktop layout + recently-opened-entities list, debounce-
      synced to the server per `(campaignId, userId)` on top of the existing
      `localStorage` persistence (which still works standalone if the
      server round-trip fails or hasn't landed). The same row also carries
      the personal theme override, the named layout presets and a
      surface-namespaced `preferences` blob (Explorer's view mode, sort and
      open folder). Layout is sent as a patch; the other three are replaced
      whole.
- [x] Shared add/edit form-window pattern (KAN-107/108/109) — every
      create/edit flow (entities, notes, sessions, events, markers,
      territories, relationships) opens as a desktop `Window` via
      `useAddEditWindow` rather than a `Modal`; the earlier quick-create
      modals and the Sessions/Timeline `Modal`-based forms were migrated
      onto this shared pattern.
- [x] Frontend: Members window (KAN-81) — `MembersWindow` in the Campaign
      Desktop's `members` catalog slot (hidden from Players/Observers via
      `visibleToRoles`): lists members with role; Owner additionally gets
      add-by-email (role select), per-row role change, and remove. Mutation
      failures (e.g. trying to demote/remove the owner) surface in a
      `FormError` banner instead of being silently swallowed.
- [x] Frontend: Sessions and Timeline windows (KAN-47/48/49/84/109) —
      `SessionsWindow`/`TimelineWindow`, full create/edit/delete for
      `Session`/`Event` (writer-gated), with Timeline additionally offering
      chronological ordering, free-text search, and a participant filter.
- [x] Frontend: notes surface (KAN-43/63/85/89/90) — full create/edit/delete
      for `Note`, reachable by every role (the API's visibility filter, not
      window-level hiding, decides what each role can read); Players can
      author and manage their own notes. The standalone `NotesWindow` that
      first carried this is **retired**: Explorer's notes branch already
      rendered the full `parentNoteId` hierarchy that window never could,
      and its toolbar search reaches note bodies server-side, so the flat
      roots-only list it offered was strictly less. Browsing and creating
      now live in `ExplorerWindow`, reading and editing in `NoteViewWindow`,
      and **deleting** moved to that window's titlebar — the slot
      `EntityWindow` and `EventWindow` already keep their window-level
      actions in — behind a confirm dialog that says the delete cascades to
      sub-notes, which the old two-click row strip never did. `notes`
      remains an owner-toggleable campaign feature without a window of its
      own: `CAMPAIGN_FEATURE_TOGGLES` in `lib/windowCatalog.ts` is what the
      settings dialogs render and rebuild `disabledWindows` from.
- [x] Frontend: Explorer window — `ExplorerWindow`, a file-browser over the
      whole campaign: a folder tree on the left, an icon-grid/list content
      pane (four view densities) on the right, and a fuzzy search that
      spans the campaign rather than the selected folder. The tree has two
      roots. **Entities** groups category → type from
      `lib/entityExplorerSource.ts` (which reuses `entityGroups.ts`, so
      empty categories still show and the order never reshuffles).
      **Notes** renders the campaign's real `Note.parentNoteId` hierarchy
      from `lib/noteExplorerSource.ts` — the first surface to expose it;
      the retired `NotesWindow` only ever listed roots. A note is a tree
      folder when it
      has children and an item everywhere else, so one click browses into it
      and a double-click opens the note. A child whose parent the viewer
      can't read is promoted to a root rather than dropped, and the builder
      guards cycles. The Notes root disappears when the Owner disables the
      Notes feature (`Campaign.disabledWindows`). Creating in place is
      writer-gated for entities (`New entity here`, seeding category/type)
      and open to Players for notes (`New note here`, seeding
      `parentNoteId` via the same shape `NoteViewWindow`'s sub-note flow
      uses). The chrome is generic — `components/explorer/ExplorerShell`
      plus a recursive `ExplorerTree` — and knows nothing about either kind;
      each source only supplies `ExplorerNode`/`ExplorerItem` values.
- [x] Explorer remembers how you left it — the view mode, the sort order and
      the folder you were browsing are persisted per user and campaign
      (`useExplorerPreferences`, `localStorage`-backed and folded into the
      same debounced workspace-state save as the layout and the personal
      theme, under a new `WorkspaceState.preferences` column). The view mode
      is remembered **per pointer class**: touch opens in list view and a
      mouse in medium icons, and a pick on one never reformats the other —
      at 375px the icon grid is two columns of truncated labels. The folder
      matters most on a phone, where the shell renders one app at a time and
      the window's own state died every time you looked at something else;
      a remembered folder that has since been deleted, renamed or hidden
      falls back to Characters rather than showing an empty pane, and
      clearing the search box now returns to the folder you were in instead
      of that same default. The content pane sorts by name (both
      directions), type, creation date (both directions) or last update
      (`lib/explorerSort.ts`); the folder tree keeps its own fixed order,
      and search results keep the server's ranking — both the view and sort
      controls are hidden while the box has something in it.
- [x] Manage-campaign modal (KAN-82) — "Manage" button on owner-owned
      dashboard cards opens `ManageCampaignModal` (name field, description
      textarea, wired to `updateCampaign`); Archive is a destructive text
      action separate from Cancel/Save, gated behind an inline confirm step
      (no undo — `archiveCampaign` has no unarchive mutation). Both actions
      close the modal and refetch the dashboard's campaign list.
- [x] Dashboard: richer campaign cards, search & sort (KAN-144/145/146/147)
      — `campaigns` now also fetches `theme { presetKey backgroundImage {
url } }` and `lastSessionAt` (new `Campaign.theme`/
      `Campaign.lastSessionAt` field resolvers, the same per-campaign-call
      shape as the existing `Campaign.members` resolver; `lastSessionAt` is
      backed by a new `SessionRepository.findLatestSessionDate` — a single
      indexed query, not a full session fetch, and it reads `Session.date`
      rather than `Campaign.updatedAt`, since only the former reflects
      actual play activity). Cards show the campaign's real background
      image/accent color (a plain card when neither is set) instead of
      being visually identical, an accent-colored role badge, and
      "Last played `<date>`" / "No sessions yet" instead of just the member
      count. A search box (reusing `commandScore.ts`'s existing fuzzy
      scorer — the same one `StartMenu` already uses) filters by name, and
      a sort `Select` reorders by Name/Last played/Members, both
      client-side. Known gap: a search that matches zero campaigns falls
      through to an empty list with no message — the "No campaigns yet"
      empty state only checks the _unfiltered_ count, so it correctly stays
      hidden, but nothing replaces it for a no-results search.
- [x] Granular per-campaign window toggles — `Campaign.disabledWindows`
      (string list, validated against a fixed `TOGGLEABLE_WINDOW_IDS` set —
      Sessions/Timeline/Notes/Relationships/Maps; Members and Theme are
      exempt since neither is a "feature a campaign might not need").
      `ManageCampaignModal` renders one checkbox per toggleable window
      ("Features (uncheck what this campaign doesn't need)"), submitted with
      the same `updateCampaign` call as name/description.
      `visibleWindowCatalog(role, disabledWindows)` filters both the
      role-visibility rule and this list, so a disabled window disappears
      from the start menu/desktop icons/board for every member, not just a
      per-viewer preference.

## Accounts, Invites & Admin

- [x] SysAdmin role + ban — `User` carries a `role` (`USER`/`SYSADMIN`;
      `demoteFromSysAdmin` refuses to demote the last remaining SysAdmin,
      counting and writing in one transaction so two concurrent demotes
      can't leave zero. Self-demotion is allowed — stepping down is how a
      handoff ends — and takes effect on the demoted admin's very next
      request, since role isn't carried in the JWT) and a nullable `bannedAt`
      (`ban()`/`unban()`) alongside the existing email/password fields.
      `AuthenticationService.login` rejects a banned user, and
      `apps/api/src/graphql/context.ts` re-checks on every request (a live
      JWT for a user banned, or whose password changed, after the token was
      issued is rejected) — this is orthogonal to the per-campaign
      `CampaignRole`/`PermissionAction` system, gated instead by a dedicated
      `requireSysAdmin` guard. `AdminUserService`: `listUsers` (cursor-paginated
      `adminUsers(before, limit)` query), `banUser`/`unbanUser` (self-ban
      blocked), `promoteToSysAdmin` mutations, all SysAdmin-only. Frontend:
      `AdminUsersPage` (`/admin/users`, gated by a dedicated `AdminRoute`
      alongside the existing `ProtectedRoute`).
- [x] Invite-only account creation — there is no open self-registration.
      `AdminInvite` (`packages/domain/src/adminInvite/`) is a
      `PENDING`/`ACCEPTED`/`REVOKED` aggregate a SysAdmin creates for a
      target email (`createAdminInvite`, SysAdmin-only); the invite stores
      only a SHA-256 hash of a random 32-byte token (the raw token never
      touches the database) with a 7-day expiry, and is emailed via
      [Resend](https://resend.com/) as an accept link
      (`{WEB_ORIGIN}/register/{token}`). `registerUser` requires a valid,
      matching-email `inviteToken`; redemption
      (`PrismaAdminInviteRepository.acceptAndCreateUser`) transactionally
      flips the invite to `ACCEPTED` and inserts the `User` row in one
      transaction, closing the accept-twice race. `revokeAdminInvite`
      (SysAdmin-only) and a public, guard-free `adminInviteByToken(token)`
      preview query (returns just the target email, so `RegisterPage` can
      show "you're accepting an invite for X" before login) round it out.
      A newly registered user is a plain `USER`, never a `SYSADMIN` —
      promotion is a separate, later `promoteToSysAdmin` call.
- [x] CampaignOS numbers — every `User` carries a `campaignOsNumber`
      (`packages/domain/src/user/User.ts`): a random, non-sequential 9-digit
      string generated at registration (`User.generateCampaignOsNumber`,
      drawn via rejection sampling over the Web Crypto API so this stays
      import-safe in a browser bundle) and checked for collisions
      (`existsByCampaignOsNumber`) before assignment — sequential IDs were
      rejected specifically because they'd let anyone enumerate every
      account. Unlike email, it's public: exposed on `User.campaignOsNumber`
      at the same always-visible tier as `displayName`, so it can be shared
      as a non-sensitive handle for adding someone to a campaign without
      knowing or exposing their address. Frontend: the Profile card on
      `AccountPage` is where you read your own — it's the only surface that
      shows it, sits under the signed-in address it exists to replace, and
      carries a Copy button, since the number's whole job is being handed to
      whoever is about to invite you. Never reassigned, including on
      account deletion — `PrismaUserRepository.findByCampaignOsNumber`
      deliberately isn't filtered by `deletedAt`, so a deleted account's
      number stays reserved rather than freed for reuse.
- [x] Per-campaign invites by CampaignOS number — `CampaignInvite`
      (`packages/domain/src/campaignInvite/`) mirrors `AdminInvite`'s
      shape (token/hash/7-day-expiry/status) but is scoped to one campaign,
      pre-assigns a `CampaignRole`, and targets an existing account via a
      real `invitedUserId` foreign key rather than a caller-supplied email —
      a deliberate narrowing from the original email-addressed design (see
      migrations `20260808030000_add_campaign_invite_invited_user` and
      `20260808040000_campaign_invite_by_user`): a `CampaignInvite` can only
      ever reach someone who already has an account. `createCampaignInvite`
      (`MANAGE_MEMBERS`, i.e. Owner) resolves the target via
      `userByCampaignOsNumber` (also exposed as its own query so the
      frontend can confirm who it's about to invite before submitting),
      rejects inviting as `OWNER` (ownership transfer is a separate
      concern) and rejects a target who's already a member; the invitee is
      emailed via Resend at their own registered address
      (`{WEB_ORIGIN}/invites/{token}`) — the campaign manager never sees or
      types it. Unlike `AdminInvite`, redemption lives in the same module:
      `acceptCampaignInvite(token)` — any authenticated user may call it,
      but the service enforces that the caller's own account is the
      invite's target (blocks accepting someone else's invite from a
      different account) — transactionally marks the invite `ACCEPTED` and
      inserts the pre-assigned-role `CampaignMember` row.
      `revokeCampaignInvite` (`MANAGE_MEMBERS`), `campaignInvites(campaignId)`
      (`MANAGE_MEMBERS`), and a public `campaignInviteByToken(token)` preview
      (campaign name, invited user's id/displayName/avatarUrl, role — never
      email) round it out. Frontend: `AcceptInvitePage`
      (`/invites/:token`, outside `ProtectedRoute` so a logged-out visitor can
      preview it, matching by account id rather than email), an "Invite
      member" flow in `MembersWindow` that looks up and confirms the target
      by CampaignOS number before sending.
      `AdminInvite` is explicitly untouched by this change — inviting
      someone with no account yet to register is a different, still
      email-addressed flow.
- [x] Admin audit log — `AdminAuditLog` records every ban, unban, promote,
      demote, user/account deletion and admin-invite create/revoke, with the
      actor, the target, and when. **Append-only**: the repository interface
      exposes `record`, `recordWithUserUpdate` and `listPaginated` and
      nothing else, because the role this table audits is the same role that
      would be able to edit it. The user write and its audit row go in one
      transaction (`recordWithUserUpdate`) — recording afterwards leaves a
      window where the process can die in between, producing exactly the
      untraceable change the log exists to prevent. `actorUserId` is
      nullable (bootstrap/system actions) and `ON DELETE SET NULL`, so
      deleting an actor never erases what they did. `adminAuditLog(before,
limit)` is SysAdmin-only and cursor-paginated like `adminUsers`;
      surfaced as a collapsible section on `AdminUsersPage` that only
      fetches once opened. Explicit non-goals: not a domain event bus, not a
      per-campaign activity feed.
- [x] Email change with confirmation — `requestEmailChange(newEmail,
currentPassword)` does **not** move the address: it mails a 1-hour
      confirmation link to the _new_ one and a heads-up notice to the _old_.
      The round trip is required rather than decorative — email is both the
      login identifier and the password-reset destination, so applying an
      unverified address (a typo, or an attacker holding a stolen cookie)
      would lock the real owner out permanently and hand account recovery to
      whoever owns it. `confirmEmailChange(token)` is **intentionally
      unguarded** (the token is the credential, exactly like
      `resetPassword`) and delegates to a repository method that flips the
      used-flag and moves the address in one transaction, mapping P2002 to
      "That email is already in use." for the case where someone claimed it
      in between. `EmailChangeRequest` mirrors `PasswordResetToken`,
      including the partial unique index on `(userId) WHERE usedAt IS NULL`
      so re-requesting reissues onto the live row rather than leaving
      several links pointing at different addresses. `User.changeEmail` now
      bumps `sessionsValidFrom` too. Frontend: request form on
      `AccountPage`, `ConfirmEmailPage` (`/confirm-email/:token`, outside
      `ProtectedRoute`).
- [x] Email encryption at rest — `User.email`, `AdminInvite.email`, and
      `EmailChangeRequest.newEmail` store AES-256-GCM ciphertext, not
      plaintext (`packages/database/src/crypto/emailCrypto.ts`). Login and
      uniqueness checks run against a separate deterministic
      `emailHash` column (a keyed HMAC-SHA256 of the normalized address,
      never a plain hash — email is low-entropy enough that a plain hash
      would be reversible by a dictionary run against a leaked DB) —
      GCM's random-per-call nonce means the ciphertext itself can never
      back an equality lookup or a `UNIQUE` constraint. Two separate
      secrets (`EMAIL_ENCRYPTION_KEY`, `EMAIL_HASH_KEY`), same trust tier as
      `JWT_SECRET`; no KMS or rotation tooling, a deliberately
      not-over-engineered choice for this app's scale. Rolled out
      expand/backfill/contract across two migrations each (add nullable
      hash column → `backfill:email-encryption` script re-encrypts existing
      rows → `SET NOT NULL` + move the unique constraint onto the hash
      column), since only application code can compute the keyed hash — see
      `docker-compose.yml`'s `migrate` service for the operational sequence
      an upgrade with existing data has to follow. `CampaignInvite.email`
      was deliberately left untouched by this pass, since it was removed
      entirely by the CampaignOS-number invite change instead.
- [x] Avatars — `uploadAvatar(file: Upload!)` / `removeAvatar` on the account
      module, reusing `LocalImageStore` (`context.imageStorage`) for mime,
      5MB and filename validation exactly as note attachments do, namespaced
      by user id. The previous file is deleted **after** the row commits the
      new URL — deleting first would leave a broken avatar if the write then
      failed. Rendered by a shared `UserAvatar` (picture, or the display
      name's initial) in the member list, the desktop start menu and the
      mobile home screen. No image processing or resizing in this pass.
- [x] Account deletion — `deleteMyAccount(currentPassword): Boolean!` (self)
      and `deleteUser(userId): Boolean!` (SysAdmin). A **soft delete that
      anonymizes**: `deletedAt` is set, the email is rewritten to
      `deleted-{id}@deleted.invalid`, the display name becomes "Deleted
      user", the avatar is dropped, and the password is blanked to a value
      bcrypt can never match. A hard delete was not an option — every
      back-reference on `User` is `onDelete: Cascade`, so it would erase the
      departing user's notes, dice rolls, entities and session attendance,
      which is shared campaign history rather than theirs alone.
      Anonymizing instead removes the PII _and_ frees the real address for
      re-registration through the existing unique constraint, so no partial
      index is needed. `markDeleted` also bumps `sessionsValidFrom`, and
      `resolveSessionUser` rejects deleted users outright, so a live JWT
      dies on its next request. Refused while the caller is the sole OWNER
      of any campaign (transfer first) — the same invariant `removeMember`
      and `leaveCampaign` enforce. Peers see a "Deleted user" tombstone;
      `findByEmail` excludes deleted rows while `findById` does not, since
      `CampaignMember.user` must still resolve one to render it.
- [x] Self-serve leave campaign — `leaveCampaign(campaignId): Boolean!`
      guarded by `requireCampaignMember`, **not** `MANAGE_MEMBERS`: removal
      otherwise goes through `removeCampaignMember`, which only an OWNER can
      call, so a player who wanted out had to ask and was stuck for good if
      the owner had gone quiet. Takes no user argument — the account removed
      is always the authenticated caller, derived from the membership the
      guard already resolved, so it can't be repurposed into an unguarded
      `removeCampaignMember`. The OWNER is refused, the same invariant
      `removeMember` enforces (transfer ownership first). Frontend: a
      confirm step in `MembersWindow`, hidden for the owner.
- [x] Brute-force defense — two layers. `login`, `registerUser` and
      `requestPasswordReset` are rate limited per client IP _and_ per
      submitted email/token (`auth/graphql/rateLimitGuard.ts`, in-process
      `InMemoryRateLimiter` behind a swappable interface; the client IP is
      the **last** `X-Forwarded-For` entry, since nginx appends the real
      peer to whatever the client sent). That absorbs bursts but resets on
      restart, so the durable half lives on the `User` row:
      `failedLoginAttempts`/`lockedUntil` lock an account for 15 minutes
      after 10 failures, and `lastLoginAt` is surfaced on the admin page.
      A locked account fails with the **same** "Invalid email or password."
      as a wrong one — a distinct message would confirm the address exists
      and undo login's constant-time dummy-hash defense. The lockout window
      is short on purpose: a per-account lock is also a denial-of-service
      lever for anyone who knows the address, so the IP limit is the
      primary control and this is defense in depth.
- [x] Profile identity — `User.displayName` (NOT NULL, non-unique, ≤60 chars)
      and `User.avatarUrl` (nullable). NOT NULL is deliberate: a nullable
      column would mean a `?? email` fallback in every component that renders
      a user, which is the exposure the display name exists to remove.
      Existing rows are backfilled in-migration from the email's local part,
      matching `User.displayNameFromEmail` so pre- and post-migration
      accounts read identically; `RegisterUserInput.displayName` is optional
      and falls back to the same default. Non-unique because a display name
      is a label and `id` is the identifier. `updateProfile(input): User!`
      is a partial update — an omitted key leaves that field alone, so the
      profile form and the avatar uploader can share it.
- [x] Self-service account page — `changePassword(input): AuthPayload!`
      (`apps/api/src/modules/account/`) requires the current password on top
      of a valid session, rejects reusing the existing password, and bumps
      `sessionsValidFrom`. Since that invalidates the caller's own token,
      the resolver re-issues one and sets it as the auth cookie, so the
      change signs out every _other_ device without signing out this one.
      Frontend: `AccountPage` (`/account`, behind `ProtectedRoute`), reached
      from the dashboard header, the desktop start menu, and the mobile home
      screen.
- [x] Password reset — `PasswordResetToken`
      (`packages/domain/src/passwordReset/`), same token/hash/single-use
      shape, 1-hour expiry. `requestPasswordReset(email)` always resolves
      `true` regardless of whether the account exists (same
      email-enumeration defense as login's constant-time dummy-hash
      comparison) and, when it does, emails a reset link via Resend
      (`{WEB_ORIGIN}/reset-password/{token}`); `resetPassword(token,
newPassword)` validates the new plaintext password, then
      transactionally marks the token used and updates `User.Password` —
      which also bumps `sessionsValidFrom`, invalidating any already-issued
      JWT for that account per the context re-check above. Frontend: `ForgotPasswordPage`
      (`/forgot-password`), `ResetPasswordPage` (`/reset-password/:token`,
      outside `ProtectedRoute`).
- [x] Resend email integration — `ResendEmailService`
      (`apps/api/src/modules/campaignInvite/infrastructure/`, shared by all
      three flows above) is a real API-calling implementation, not a
      log/stub — `RESEND_API_KEY` is a fail-fast-required env var
      (`apps/api/src/config/env.ts`), so the API refuses to boot without it.
      `RESEND_FROM_EMAIL` is optional (defaults to `no-reply@example.com`).
- [x] First-SysAdmin bootstrap — since registration always requires an
      `AdminInvite` and only a SysAdmin can create one, the very first
      SysAdmin can't come from the invite flow at all. `packages/database`'s
      `bootstrap:admin` script (`scripts/bootstrapSysAdmin.ts`) creates or
      promotes the user identified by `ADMIN_EMAIL`/`ADMIN_PASSWORD` to
      `SYSADMIN`, and is a no-op the moment any SysAdmin already exists (so
      it's safe to leave those env vars set on every redeploy — it won't
      silently reset a live admin's password); `BOOTSTRAP_ADMIN_FORCE=true`
      bypasses that skip for a deliberate rotate/un-ban. Wired as a one-off
      `bootstrap` Docker Compose service that runs after `migrate` and
      before `api` starts (see README "Docker").

## World Building

- [x] Entity CRUD backend (SF-001): service, repository, GraphQL resolvers
      — `entity(id)`, `entities`, `createEntity`, `updateEntity`, `deleteEntity`
      (KAN-83). Reads (`entity`/`entities`) require `VIEW_ENTITY` (any role);
      writes (`createEntity`/`updateEntity`/`deleteEntity`/
      `uploadEntityImage`) require `requireCampaignWriter` (`EDIT_ENTITY` —
      Owner/Storyteller/Co-Storyteller, KAN-62). `entities`/`createEntity`
      check membership on the given `campaignId` directly; the rest load the
      entity first to get its `campaignId` since only `id` is given. Player
      and Observer reads are filtered to `Visibility: PUBLIC` via the domain
      `canViewVisibility`/`filterByVisibility` helpers (`entities` drops
      non-public results; `entity(id)` throws `FORBIDDEN` for a non-public
      entity).
- [x] Entity soft delete
- [x] Duplicate-name validation per campaign
- [x] Generic `type` field (free subtype label, no type-specific schema)
- [x] `EntityCategory` closed core enum (KAN-118) — `CHARACTER`/`LOCATION`/
      `ORGANIZATION`/`ITEM`/`OTHER`, required alongside `type`; enforced via
      `Entity.validateCategory`, filterable via `EntityFilter.category`.
      Existing rows backfilled by migration
      `20260719024607_add_entity_category` (best-effort match against the
      pre-existing free-string `type`, falling back to `OTHER`).
- [x] Player Character / NPC split (KAN-119) — `isPlayerCharacter: boolean`
      on `Entity` (default `false`), settable only when `category ===
CHARACTER` (enforced in both directions: `changeCategory` and
      `changeIsPlayerCharacter` cross-validate). `EntityFormWindow` shows
      the toggle only when `CHARACTER` is selected.
- [x] Player Character owner link (KAN-120) — `Entity.ownerUserId` (nullable,
      `onDelete: SetNull`), settable only on an `isPlayerCharacter` entity;
      `Entity.linkOwner`/`changeIsPlayerCharacter` cross-validate the same
      way `category`/`isPlayerCharacter` do (turning `isPlayerCharacter`
      off auto-clears the owner rather than blocking the change).
      References a `User`, not a synthetic `CampaignMember` id — a
      `CampaignMember` is identified by `(campaignId, userId)` everywhere
      in this codebase (see `CampaignMemberMapper`'s `id` synthesis).
      `EntityService` validates the owner is an actual member of the
      entity's campaign via `CampaignMemberRepository.findByCampaignAndUser`.
      GraphQL: `Entity.ownerUserId`/`Entity.ownerMember` (resolved via
      `campaignMemberService.getMembership`), `ownerUserId` on
      `CreateEntityInput`/`UpdateEntityInput`. Was data model only until the
      sheet-ownership work below made it grant real access.
- [x] Player sheet ownership — `Entity.ownerUserId` now grants access, in
      three pieces: - **Owner always sees their PC**: new domain helpers `canViewEntity`/
      `filterEntitiesByAccess` (`packages/domain/src/permission/
EntityAccess.ts`) extend the role-only visibility rule with "or the
      viewer owns it", swapped in at every entity read across the API
      (entities, map markers/territories, note links, event participants,
      plugin-state viewers, dice-roll gates, relationship endpoint rules).
      `canViewVisibility` keeps its signature — its
      `canViewVisibility(PRIVATE, role)` tier-check idiom is untouched. - **Owner edits their PC**: `updateEntity` branches per actor
      (`resolveEntityActor`) — writers keep the full path; the owning
      player of a PC gets `EntityService.updateEntityAsOwner`, whose DTO
      carries only `description`/`extensionValues` (the resolver rejects
      any other key on the raw input via `OWNER_EDITABLE_ENTITY_FIELDS`),
      and `uploadEntityImage` accepts the owner too. Name, visibility,
      category/type, ownership stay writer-only. MCP inherits all of it —
      enforcement is at the service/resolver layer. - **Sheet Save affordance for owners**: `EntityTitleBarAction` gained
      an `isWriter` prop — a player-owner gets the titlebar Save (and the
      sheet's `isWriter` slot prop is now "may edit this sheet": writers
      or the owning player), never force-open/delete.
- [x] Sheet stats visibility (`canViewEntitySheet`) — `extensionValues` is
      redacted per viewer in the Entity field resolver (`{}` + a computed
      `canViewSheet: Boolean!` so an empty sheet and a hidden one are told
      apart without a nullability ripple). Two regimes: CHARACTER sheets
      (PCs, NPCs, monsters) are readable ONLY by writer roles and the owning
      player — a hard rule, not a setting; every other category follows a
      new per-entity `Entity.sheetPublic` flag (writer-set via the entity
      Settings tab, default **false** — existing campaigns' item stats go
      hidden for players until a writer flips it, the chosen safe default).
      Applies on every path that yields an Entity, including
      `forceOpenEntityWindow` (the entity-level reveal stays intentional;
      the stats stay redacted — comment updated at the bypass site).
      Frontend: OverviewTab hides the sheet section when `canViewSheet` is
      false, and CombatWindow falls back to the name-only combatant row for
      sheets the viewer can't read (a player sees exactly one card with
      numbers in combat: their own PC's).
- [x] Sheet change approval (`SheetChangeRequest`) — owner-managed campaign
      setting `requireSheetApproval` (default off, next to `combatMode` in
      Manage Campaign; hidden for scenarios). While on, a player-owner's
      sheet save is refused server-side (`updateEntityAsOwner` throws,
      pointing at the queue — a stale client or MCP caller can't write
      around it; description/portrait edits stay direct, approval is about
      stats) and the sheet UI submits a `SheetChangeRequest` instead: full
      proposed `extensionValues` blob (sheets post their whole field map),
      PENDING/APPROVED/REJECTED, one live PENDING per entity via a partial
      unique index (migration `20260807011000_add_sheet_change_request`,
      same pattern as `campaign_invite_pending_unique`) with resubmission
      superseding the proposal in place. `submitSheetChangeRequest` (owner
      only, validated against the current plugin schema at submit time so
      the player hears about a bad value immediately) /
      `approveSheetChangeRequest` / `rejectSheetChangeRequest` (writer
      roles; approve applies through `EntityService.updateEntity`, i.e.
      full re-validation against the entity as it is NOW — if that throws,
      the request stays PENDING and reject is the way out), plus
      `sheetChangeRequests(campaignId, status)` (writers) and
      `mySheetChangeRequest(entityId)` (requester only — anyone else gets
      null, not a hint). New module
      `apps/api/src/modules/sheetChangeRequests/` + domain aggregate
      `packages/domain/src/sheetChangeRequest/`. Frontend: the sheet shows
      an "awaiting approval" banner while a submission is pending, and a
      writer-only **Sheet Approvals** window (`SheetApprovalsWindow`, window
      id `sheetApprovals`) lists the queue with a schema-labeled
      changed-keys diff against the entity's current values, a staleness
      hint when the sheet moved after submission (approving replaces it
      wholesale — the accepted race), and Approve/Reject. Known trade-off:
      approval mode also queues in-combat sheet self-edits — inherent to
      the setting; the Storyteller applies mid-session changes.
- [x] Portrait / image upload — `uploadEntityImage` mutation (GraphQL multipart
      request spec), `LocalImageStore` (validates JPEG/PNG/GIF/WEBP, 5MB limit,
      writes to `UPLOADS_DIR/<entityId>/<uuid>.<ext>`), guarded via
      `requireCampaignWriter` (loads the entity first, same as above); frontend
      upload control and rendering live in `EntityWindow`'s Overview tab
      (KAN-124, KAN-125)
- [x] Entity map colour override — nullable `Entity.color` (6-digit hex,
      validated by `Entity.changeColor`), settable via `createEntity`/
      `updateEntity`. `EntityFormWindow` shows a colour picker at create time
      and `EntityWindow`'s Overview tab a "Set/Change Map Color"/"Reset"
      control at edit time, both gated to `LOCATION`/`ORGANIZATION` categories
      (the only ones Markers/Territories can link to, KAN-121/122). `MapCanvas`
      prefers `entity.color` over its existing type-derived hash colour
      (`resolveFeatureColor`), so a specific location/faction can be made to
      stand out on the map; unset falls back to the pre-existing hash.
      Fixed alongside it: `markers.graphql`/`territories.graphql` previously
      under-selected their linked `entity` (missing `category`/`image`/
      `color`), so opening an entity from a map marker/territory popup always
      showed the placeholder portrait even when the entity had one — widened
      both queries and `MapCanvas`'s `MapLinkedEntity` type to carry the same
      fields `EntityWindow` needs.
- [x] Hide entity from relationship graph — boolean
      `Entity.hiddenFromGraph` (`Entity.changeHiddenFromGraph`), defaulting
      to hidden for everything except `CHARACTER` so a new campaign's graph
      starts decluttered of items/locations/etc. rather than showing every
      entity; `CHARACTER` entities can never be hidden (enforced both by
      `validateHiddenFromGraph` and by auto-clearing the flag whenever
      `changeCategory` promotes an entity into `CHARACTER`). Editable via
      `EntityWindow`'s Settings tab (see Authentication & Campaigns above);
      `RelationshipGraphWindow` excludes flagged entities the same way it
      already excluded a personally-hidden category, except this is the
      Owner/Storyteller's persisted call on the entity, not a per-viewer
      toggle, so there's no corresponding graph-window checkbox for it.
- [x] Tags (KAN-37) — campaign-scoped `Tag`/`EntityTag` join model (reusable
      across entities in a campaign, name normalized trim+lowercase);
      `addTagToEntity`/`removeTagFromEntity` GraphQL mutations (find-or-create
      by name, idempotent attach/detach), `campaignTags` query, `Entity.tags`
      field. Both mutations require `requireCampaignWriter` (tags mutate
      shared world data, same rule as entity writes, KAN-62); `campaignTags`
      requires `requireCampaignMember` (any role) and lists, below the
      Storyteller tier, only tags worn by an entity the caller can see. The mutations resolve the
      entity first (`entityService.getEntity`) to derive its `campaignId`
      before checking the role, since neither mutation takes `campaignId`
      directly.
- [x] Search / filtering — `entities(campaignId, filter: EntityFilter)`
      GraphQL query; `EntityFilter { type, nameContains, tagIds }`, AND-combined
      (`type` exact match, `nameContains` case-insensitive, `tagIds` any-match
      via `EntityTag` join), all fields optional. Campaign-wide full text across
      entities/notes/events/sessions/chat is a separate query — see
      "Campaign-wide search" below
- [x] Frontend: dedicated NPCs window (KAN-39, `NpcsWindow`/`npcs` catalog
      slot) removed — NPCs are entities like any other, reached through
      the start menu's Entities list. The generic entity path covers
      create + view, plus targeted post-creation edits via dedicated
      single-purpose mutations rather than one general edit form: portrait
      upload (KAN-124/125), map-color override (see below), and inline
      name/description editing (a `Pencil` `IconButton` next to each on
      `EntityWindow`'s Overview tab swaps it for an inline `Input`/
      `Textarea` with Save/Cancel, calling `updateEntity`; a failed save
      stays in edit mode with the draft intact rather than discarding it).
      `type`/`category` still have no edit path — `EntityFormWindow` sets
      them only at creation — and delete has no generic replacement for the
      old NPC-specific flow yet.

## Relationships

- [x] Relationship domain model (KAN-40) — `Relationship` domain entity +
      `RelationshipRepository` interface (`packages/domain/src/relationship/`),
      `Relationship` Prisma model (directed edge, `sourceEntityId`/`targetEntityId`
      FKs to `Entity`, `onDelete: Cascade`); soft delete like `Entity`; blocks
      self-relationships and duplicate `(campaignId, source, target, type)` edges
      via a unique constraint.
- [x] Relationship types (MemberOf, Owns, Enemy, Ally, Parent, Child) (KAN-41)
      — `RelationshipService`, `PrismaRelationshipRepository`,
      `RelationshipMapper` under `apps/api/src/modules/relationships/`; GraphQL
      `relationship(id)`, `relationships(campaignId, entityId)` queries,
      `createRelationship`/`updateRelationship`/`deleteRelationship` mutations
      (queries guarded via `requireCampaignMember`; the three mutations
      require `requireCampaignWriter`, KAN-62 — `relationship`/
      `updateRelationship`/`deleteRelationship` load the relationship first
      to get its `campaignId` since only `id` is given). Directional-only for v1 —
      Ally/Enemy do not auto-create an inverse edge (deferred, not needed yet).
      No nested `sourceEntity`/`targetEntity` field resolvers — GraphQL type
      exposes raw IDs only. `type` is a validated free string (like
      `Entity.type`), not a closed enum — KAN-41 originally made it a TS/Prisma
      enum, reverted so future plugins (e.g. Lanternfall's KEEPS_LAMP_FOR
      relationship types) can define their own values without a core migration.
- [x] Graph visualization (React Flow) (KAN-42) — `RelationshipGraphWindow` in
      the Campaign Desktop's `relationships` catalog slot, built on
      `@xyflow/react` (the current maintained package — `reactflow` was
      renamed upstream). Fetches `entities(campaignId)` and
      `relationships(campaignId)`, colors nodes by `Entity.type` and edges by
      `Relationship.type` from a fixed validated 8-hue categorical palette
      (assigned in first-seen order since both `type` fields are open-ended
      free strings, not enums) — the type name is always shown as a text
      label too so color is never the only cue. Pan/zoom via React Flow
      defaults; clicking a node opens that entity's window. Visible to every
      campaign role (no `visibleToRoles` restriction).
- [x] Graph layouts and grouping — a toolbar over the graph offers 4 layout
      kinds (`src/lib/graphLayout.ts`'s `layoutGraph`): `force` (default,
      a synchronous Fruchterman-Reingold force-directed layout, 400
      iterations, seeded jitter for determinism across re-renders), `type`
      (nodes clustered onto sub-circles by group), `circle` (the original
      deterministic layout), and `grid`; `parallelEdgeOffsets` bows apart
      multiple edges between the same two entities. Independently, a group
      mode (`src/lib/graphGroups.ts`'s `deriveGroups`) buckets nodes by
      `none`/`type`/`category`/`tag`, or `faction` (CHARACTER entities
      clustered under an ORGANIZATION entity they hold a
      relationship-type-filtered "affiliation" link to — filterable via
      checkboxes since `Relationship.type` is free text, not an enum) — all
      derived from existing data, no new model. Groups render as a
      convex-hull backdrop per cluster (`src/lib/graphHull.ts`'s
      Andrew's-monotone-chain hull + smoothed SVG path, `GraphClusterLayer`
      rendered inside React Flow's `ViewportPortal` so it pans/zooms with
      the graph).
- [x] Relationship visibility and endpoint concealment (KAN-134) —
      `RelationshipVisibility` (`PUBLIC`/`STORYTELLER`/`TARGETED`, mirroring
      `NoteVisibility`) plus an independent `concealedEndpoint`
      (`SOURCE`/`TARGET`/`null`) that redacts one side's entity id from
      non-Storyteller viewers while keeping the edge itself visible — the
      redaction happens in the `sourceEntityId`/`targetEntityId` field
      resolvers (`apps/api/.../relationships/graphql/resolvers/Relationship.ts`),
      never in the domain object, which always carries both real ids.
      `RelationshipRecipient` join table (mirrors `NoteRecipient`) backs
      `TARGETED`; `canViewRelationshipVisibility`/`canSeeRelationshipEndpoint`/
      `canAuthorRelationshipVisibility`
      (`packages/domain/src/permission/RelationshipAccess.ts`) implement the
      rule as **two ANDed halves**: the relationship's own visibility level,
      and — separately, in the API layer since it needs the entity roster —
      an endpoint-visibility check (seeing an edge requires seeing both
      entities it connects, unless that side is the concealed one). A
      relationship can therefore point at a still-secret, `STORYTELLER`-only
      NPC and stay visible with that one side blanked out, instead of
      vanishing entirely. `RelationshipFormWindow` (writer-only) edits
      visibility/recipients/concealed-endpoint the same way
      `NoteFormWindow` edits note visibility, only sending changed fields on
      update.
- [x] Relationship create/edit/delete UI (KAN-123) — `RelationshipFormWindow`
      (`useAddEditWindow`, same shape as `MarkerFormWindow`/
      `TerritoryFormWindow`), opened from `RelationshipGraphWindow`'s
      "Add Relationship" button (writers only — Owner/Storyteller/
      Co-Storyteller, checked client-side the same way `MapsWindow` derives
      `isWriter`) or by clicking an edge to edit/delete it. Source/target
      entity pickers (`EntitySelectField`, extended with `required` and
      `onChange` props for this) are unrestricted by category — a
      Relationship connects any two entities, unlike Marker/Territory
      (KAN-121/122). The type input suggests values via a `<datalist>`
      (`src/lib/relationshipTypeSuggestions.ts`, pure/unit-tested) but the
      field stays free text end to end — `Relationship.type` is unchanged
      from KAN-41's decision to keep it an unvalidated string so future
      plugins can define their own values with no core migration.
- [x] Editable endpoints — `UpdateRelationshipInput` gained
      `sourceEntityId`/`targetEntityId` (both optional; omitted means
      unchanged), reversing KAN-41's create-only rule. Repointing a
      mis-picked endpoint by delete + recreate discarded the description,
      visibility, recipients and concealment authored alongside it.
      `Relationship.repoint()` moves both ends in one call so the
      self-relationship guard is checked against the pair the caller intends
      (setting them one at a time would reject a legal swap halfway through);
      `RelationshipService.updateRelationship` resolves the effective
      `(source, target, type)` triple first, validates only the endpoints
      that actually moved, and duplicate-checks the whole triple via
      `existsByEdge`'s new `excludeId` — the row being edited must not count
      as its own duplicate. `PrismaRelationshipRepository.update` now maps
      Prisma `P2002` to a `ValidationError` the way `create` always has (a
      pre-existing gap: renaming a type onto a colliding edge used to escape
      as an unmapped Prisma error). `RelationshipFormWindow` renders both
      pickers and the swap button in edit mode, sending only the endpoints
      that changed.
- [x] Direction-aware relationship rows — an entity's Relationships tab lists
      edges pointing both ways but rendered the bare `type` for both, so a
      `Parent` edge read "Parent" on the parent's page _and_ on the child's;
      every asymmetric type was ambiguous. `src/lib/relationshipDirection.ts`
      (pure/unit-tested) holds a normalized core inverse table
      (Parent↔Child, Owns↔OwnedBy, MemberOf↔HasMember, LocatedAt↔Contains,
      … plus symmetric types like Ally/Enemy mapped to themselves) and
      `buildInverseLookup` merges in plugin-declared
      `RelationshipTypeDefinition.inverseOf` — which had existed in
      `plugin-sdk` since the beginning with **no reader at all**. Outgoing
      rows keep the authored type; incoming rows show the inverse. An
      incoming type with no known inverse is never reworded (a wrong phrasing
      is worse than a plain arrow) — it keeps the authored value and gains an
      "inbound" marker. The fuzzy filter scores against the displayed wording
      too, so filtering a child's page for "Child" finds the `Parent` rows
      showing that word. `packages/lantern-plugin` now declares the twelve
      relationship types its seed authors (`relationshipTypes.ts`), which is
      what makes the SDK contract live.
- [x] Type suggestions from the campaign's own vocabulary —
      `suggestRelationshipTypes` now merges category-pair matches (first),
      types already used in the campaign, and plugin-declared types, deduped
      case- and separator-insensitively so `Ally`/`ally`/`Allies` stop
      accumulating as three types the graph colours and the faction filter
      lists separately. On submit `canonicalizeRelationshipType` folds a typed
      value onto the campaign's existing spelling — deliberately **only** the
      campaign's own vocabulary, never a plugin's, or saving a description
      edit on a `MemberOf` edge would silently rename it to Lanternfall's
      `MEMBER_OF`.
- [x] Drag-to-connect on the graph — `RelationshipGraphWindow` had
      `nodesConnectable={false}`, so "+ Add Relationship" opened the form with
      _both_ endpoints blank even though both entities were already on screen.
      A writer-only "Connect" toolbar toggle now turns `EntityGraphNode`'s
      four routing handles (previously 1px, `pointer-events: none`) into
      grabbable connection points; dragging one portrait onto another opens
      the form with only Type left to fill in. Off by default — reading and
      panning is the dominant interaction. `src/lib/graphConnect.ts`
      (pure/unit-tested) holds the rules: cluster anchors and concealed
      placeholders (KAN-134 — no id to send) are never valid endpoints, and
      each drag gets its own window key so a second drag doesn't land on the
      first's half-filled form. Both the connect flag and hover state are
      folded into the nodes by their own effects rather than the node
      builder, so toggling neither rebuilds the graph nor discards where the
      user dragged things.
- [x] Confirm before deleting from the relationship form — the form's Trash
      button deleted on the first click while the same action from the
      entity's Relationships tab has always asked first. Now a two-step
      inline confirm following `MapFormWindow`'s precedent (a `Modal` nested
      inside a `Window` is the shape to avoid).
- [x] Nested `sourceEntity`/`targetEntity` on the `Relationship` GraphQL type
      (KAN-223) — mirrors `Marker.entity`/`Territory.entity`, going through
      the same `visibleEndpointId` concealment check (KAN-134) the raw
      `sourceEntityId`/`targetEntityId` fields already use, so a concealed
      endpoint never leaks its entity via the nested field either. Both
      lookups ride the KAN-222 per-request cache, so resolving the nested
      entity alongside the raw id adds no new N+1. `RelationshipsTab` now
      selects the nested entities directly instead of fetching the
      campaign's whole entity roster just to map two ids to two names.
- [x] Stable graph layout across filter toggles (KAN-224) —
      `RelationshipGraphWindow` used to feed every filter (an unticked
      entity-type category, a hidden cluster, the inter/intra-group edge
      switches, which relationship types count as affiliation) into the
      force-directed layout's own inputs, so toggling any one of them
      re-ran the 400-iteration layout and reset every node's position —
      discarding wherever a Storyteller had dragged things. The whole graph
      (every entity and concealed placeholder, not just the visible subset)
      is laid out once; filtering is now a pure display concern
      (`renderedNodes` filters the React Flow `nodes` prop by id without
      touching node state), so a node that stays visible across a filter
      change is always the same object at the same position. Cluster hull
      outlines still react to filters immediately, since they're a separate
      SVG overlay rather than node state.
- [x] Honest hidden-from-graph counts in the Entity Types panel (KAN-226) —
      `hiddenFromGraph` defaults `true` for every non-`CHARACTER` category,
      so the panel used to tick e.g. "LOCATION 12" with every location
      hidden and nothing drawn. The count now reflects only what the graph
      can actually render, showing "0 of 12" (fully hidden), "M of N"
      (partially hidden, with a `title` explaining the mechanism and
      pointing at each entity's own Settings tab), or the plain count when
      nothing in that category is hidden. Deliberately read-only, per the
      ticket's own scope — no new way to reveal a hidden entity from the
      graph itself.

## Notes & Assets

- [x] Rich text / markdown notes (KAN-43) — `Note` domain entity + `Note`
      Prisma model (`campaignId`/`authorId` FKs, `Cascade`, `content` stored
      as `Text`, soft delete like `Entity`); `NoteService`,
      `PrismaNoteRepository`, `NoteMapper` under `apps/api/src/modules/notes/`;
      GraphQL `note(id)`, `notes(campaignId)`, `createNote`, `updateNote`,
      `deleteNote`, all guarded via `requireCampaignMember`
      (`campaignMembers/graphql/guards.ts`, any role). Unlike world data
      (entities/tags/relationships/sessions/events, which writer-gate their
      mutations per KAN-62), note writes deliberately stay member-level —
      notes are the collaborative surface where Players journal
      (`createNote` takes `authorId` from the resolved membership); this
      held even after shared/private/targeted note visibility landed
      (KAN-63/89/90, see Collaboration) — visibility gates _reads_, not who
      may write a note.
      `createNote`/`notes` check membership on the input `campaignId`;
      `note`/`updateNote`/`deleteNote` first load the note to get its
      `campaignId`, then check membership on that. `createNote` takes
      `authorId` from the resolved membership, not client input. Markdown
      stored as raw source only (client renders) — no stored-HTML sanitization
      surface.
- [x] Attachments, images (KAN-44) — `Attachment` domain entity + `Attachment`
      Prisma model (`noteId` FK, `Cascade`, no soft delete — hard delete like
      `CampaignMember`/`Tag`); `AttachmentService`, `PrismaAttachmentRepository`,
      `AttachmentMapper` under `apps/api/src/modules/attachments/`. Files are
      stored on local disk via the existing `LocalImageStore`
      (`apps/api/src/modules/entities/infrastructure/LocalImageStore.ts`,
      already used for `Entity.image`) rather than a new object-storage
      client — no S3/MinIO configured anywhere in the repo, so this reuses
      the mechanism already wired to `UPLOADS_DIR` and the `/uploads/*`
      static handler. GraphQL `uploadNoteAttachment(noteId, file: Upload!)`,
      `deleteAttachment(id)`, and a `Note.attachments` field resolver, all
      guarded via `requireCampaignMember` (load the parent `Note` first to
      get its `campaignId`, same pattern as `updateNote`/`deleteNote`).
      Images only for v1, enforced by a mime-type allowlist (jpeg/png/gif/webp)
      in both `LocalImageStore` and the `Attachment` domain entity.
- [x] Internal links between notes/entities (KAN-45) — wiki-style syntax,
      decided over markdown-native links since it needs no renderer decision
      up front: `[[Label]]` resolves by exact-name match against an `Entity`
      in the same campaign, falling back to a `Note` title match if exactly
      one note has that title (no match, or an ambiguous title shared by 2+
      notes, silently drops the link rather than guessing);
      `[[Label|entity:<id>]]` / `[[Label|note:<id>]]` disambiguate explicitly,
      scoped to the same campaign. `NoteLink` join-table Prisma model
      (`noteId`, `targetEntityId?`, `targetNoteId?`) populated by
      `NoteLinkParser`/`NoteLinkResolver` (`apps/api/src/modules/notes/application/`)
      and persisted transactionally by `NoteService` on every
      `createNote`/`updateNote` (stale links removed on edit, not just
      appended). GraphQL: `Note.linkedEntities`, `Note.linkedNotes`,
      `Note.backlinks`, `Entity.backlinks`, all resolved via
      `apps/api/src/modules/noteLinks/` (Prisma repo/mapper + resolvers
      extending the `Note`/`Entity` types, mirroring how `attachments` extends
      `Note` from outside the `notes` module). `NoteFormWindow` edits/renders
      note content as markdown (`@uiw/react-md-editor`), and `[[Label]]` /
      `[[Label|entity:<id>]]` / `[[Label|note:<id>]]` wiki-link syntax is now
      rendered as clickable links client-side too: `src/lib/noteLinks.ts`'s
      `toMarkdownWithWikiLinks` rewrites `[[...]]` into ordinary markdown
      links pointing at `#sf-link:entity:<id>` / `#sf-link:note:<id>` /
      `#sf-link:unresolved` fragment hrefs (an ordinary-link rewrite rather
      than a custom URL scheme, since markdown sanitizers strip unknown
      schemes) using the same resolution order as the server-side
      `NoteLinkResolver` (explicit `|kind:<id>` wins, then a same-named
      entity, then a matching note title); unresolved links still render,
      dimmed, rather than disappearing. `NoteContent.tsx` is the shared
      renderer (`NoteViewWindow` and `NoteFormWindow`'s own preview pane
      both use it, so the editor preview matches the saved view).
      Known, accepted leak: a name-only `[[Label]]` is pinned to
      `[[Label|entity:<id>]]` on save, resolved as the _author_ sees the
      campaign. A Player reading a Storyteller's shared note sees every
      unresolvable link dimmed alike, but the raw content (also what the MCP
      `get_note` tool returns) shows which labels were pinned to a real,
      hidden entity and which name nothing — so a Storyteller writing for
      players should not link to secrets by name.
      Rendering after the sanitizer (`lib/noteMarkdownPlugin.ts`): absolute
      links open in a new tab with `rel="noopener noreferrer nofollow"`;
      images are limited to this deployment's `/uploads/` and
      `/shared-images/` (resolved against the API origin), so a shared note
      can't carry a third-party tracking pixel; in-page heading and footnote
      links are matched to the sanitizer's `user-content-` id prefix.
- [x] Nested notes (KAN-46) — self-referential `Note.parentNoteId`
      (`schema.prisma`, `onDelete: Cascade`); domain `Note.ParentNoteId` +
      `moveTo(parentId)` (rejects a note becoming its own direct parent — the
      only check pure domain logic can make without a repository).
      `NoteService.resolveParent` walks the ancestor chain to reject: a
      missing parent, a parent in a different campaign, cycles (moving a
      note under its own descendant), and nesting past a 5-level depth cap
      (all three: product decisions, not guessed). `createNote` accepts an
      optional `parentNoteId`; new `moveNote(id, parentNoteId)` mutation
      moves an existing note (`parentNoteId: null` detaches to root).
      GraphQL: `Note.parent`, `Note.children`, `Note.parentNoteId`,
      `noteRoots(campaignId)` query. Note: `deleteNote` is a soft delete
      (`deletedAt`, never a real `DELETE FROM`), so the Postgres
      `ON DELETE CASCADE` on `parentNoteId` never fires on its own —
      `NoteService.deleteWithDescendants` cascades the soft-delete down the
      subtree explicitly at the application layer instead.
- [x] Zoom and pan in the image window — every picture in the app opens
      through the one `ImageWindow` (an entity portrait, a timeline event's
      illustration, an image a Storyteller pushed), and a handout scan or a
      map fragment is unreadable at the size a 460x460 window fits it into.
      `useImageZoom` (`apps/web/src/hooks/`) drives it from 1x (fit) to 8x:
      wheel or trackpad pinch, two-finger pinch on touch, drag to pan,
      double-click to toggle fit/2x, `+`/`-`/`0` and the arrow keys, plus a
      zoom-out/level/zoom-in chip floating over the picture whose level
      readout doubles as "back to fit". Zoom anchors on the pointer (the
      pixel under the cursor stays put) and the pan is clamped to the
      picture's own edges, so it can never be dragged out of the window.
      Purely client-side: nothing is persisted and no window state changes,
      so a recipient of a shared image gets the same controls as its owner.

## Sessions & Timeline

- [x] Session model (number, date, summary) (KAN-47) — `Session` domain
      entity + Prisma model (`campaignId` FK, `Cascade`; `sessionNumber`
      server-assigned, auto-incremented per campaign via
      `findMaxSessionNumber`, never client-supplied; `date`, `summary`
      nullable `Text`); `SessionService`, `PrismaSessionRepository`,
      `SessionMapper` under `apps/api/src/modules/sessions/`. GraphQL
      `session(id)`, `sessions(campaignId)` guarded via
      `requireCampaignMember`; `createSession`, `updateSession`,
      `deleteSession` require `requireCampaignWriter` (KAN-62 — Players/
      Observers are read-only for session records). `date` input is
      validated (`null`/unparseable → `BAD_USER_INPUT`). Hard delete (no
      `deletedAt`) — no restore requirement, no dangling references
      possible for a leaf model.
- [x] Event model (timeline, participants, related entities) (KAN-48) —
      `Event` domain entity + Prisma model (`campaignId` FK `Cascade`;
      `sessionId` **nullable** FK to `Session`, `onDelete: SetNull` — an
      Event can exist with no Session, e.g. backstory/pre-campaign events,
      and deleting a Session unlinks rather than destroys its Events;
      `title`, `description`, `occurredAt` — the in-fiction date, distinct
      from `Session.date`). Participants are many-to-many via an
      `EventParticipant` join table (`eventId`, `entityId`, optional
      `role`), mirroring the `Entity`↔`Tag` join pattern: persistence-only
      (no domain aggregate for the join row), idempotent attach/detach.
      `EventService` (`apps/api/src/modules/events/`) takes `EventRepository`,
      `EntityRepository`, and `SessionRepository` — validates a provided
      `sessionId` exists and belongs to the same campaign, and an
      `entityId` exists before attaching it as a participant. GraphQL
      `event(id)`, `events(campaignId)`, `eventsBySession(sessionId)`
      guarded via `requireCampaignMember`; `createEvent`, `updateEvent`,
      `deleteEvent`, `attachParticipant`, `detachParticipant` require
      `requireCampaignWriter` (KAN-62). `occurredAt` input is validated
      (`null`/unparseable → `BAD_USER_INPUT`). `Event.session` and
      `Event.participants` are field resolvers (mirroring `Note.parent`'s
      lazy service-call pattern), not Prisma includes. Hard delete, same
      rationale as Session.
- [x] Timeline UI (ordering, filters, search) — `TimelineWindow` renders the
      server's order verbatim, plus free-text search and a participant
      filter, both client-side over the already-fetched list.
- [x] Manual event ordering + drag to reorder (KAN-49) — `Event` gains
      `sortOrder`, the timeline's only sort key. `occurredAt` stays as a
      free-text in-fiction label that nothing sorts by; it used to be
      string-compared, which put `"Day 2"` after `"Day 10"` and was
      unfixable from the UI. A new event is appended (`findMaxSortOrder + 1`,
      mirroring `Session.sessionNumber`); position changes only through
      `moveEvent(eventId, afterEventId)` — a single-item, id-anchored move
      rather than the whole-array permutation `reorderParticipants` uses,
      because the timeline read caps at 500 rows and a client past that
      could never send an exact permutation. The rule is pure domain code
      (`EventOrdering`), applied in one transaction over just the rows whose
      number changed. Writer-gated; a writer is Storyteller-tier and so sees
      every event, which is why moving cannot be used to probe for hidden
      ones. In the UI: a drag handle per row (`hooks/useListReorder.ts`,
      hand-rolled pointer gesture — no dnd library in this repo — with
      keyboard arrows, auto-scroll and an optimistic reorder), disabled with
      a stated reason while a filter narrows the list. Existing rows backfill
      to their current visible order so nobody's timeline shuffles on deploy.
- [x] Event details window + illustration (KAN-49) — a restorable
      `event:{id}` window (`EventWindow`) showing the full description,
      participants, session and visibility, opened by a title click from both
      `TimelineWindow` and the entity `TimelineTab`, for every role; the
      view/edit split `note:{id}` established, so a writer's Edit button
      opens the shared `event-form:{id}` window. `Event.image` is a single
      nullable uploads path mirroring `Entity.image` (not the note-only
      `Attachment` model), 16:9 by default, guarded by the extracted
      `shared/uploadedImageUrl` and served through
      `PrismaUploadOwnerLookup`'s event lookup. Clicking the illustration
      opens it full size in the shared `image:event-<id>` window, the same
      affordance an entity portrait has — and the window where a Storyteller
      finds "Show to players".
- [x] Event visibility (KAN-49) — `Event` gains `visibility`
      (`PUBLIC`/`STORYTELLER`, its own two-value `EventVisibility` enum:
      unlike `Entity` there is no owner column for a third `PRIVATE` level
      to scope to, so it would only duplicate `STORYTELLER`). Filtered
      server-side in `EventAccess` on `event` (`FORBIDDEN`), `events` and
      `eventsBySession` — the last so a hidden event stays hidden even
      inside a session the Player may otherwise read. Set from the event
      form; `TimelineWindow` and the entity window's `TimelineTab` badge a
      hidden event "Storyteller only". Campaign cloning carries the level
      across rather than re-defaulting it. Existing rows backfill to
      `PUBLIC`, matching the pre-KAN-49 behaviour exactly.
- [x] Session lifecycle: status & visibility (KAN-136/137/138/139) —
      `Session` gains `status` (`NEW → IN_PROGRESS ⇄ PAUSED → FINALIZED`,
      `packages/domain/src/session/SessionStatus.ts`; `FINALIZED` is
      terminal, no reopening) and `visibility` (`PUBLIC`/`PRIVATE`, a
      dedicated `SessionVisibility` enum rather than the tri-level
      `Visibility` reused elsewhere — Storyteller-tier bypass already lives
      in the access-check below, so a third value would be redundant).
      `startSession`/`pauseSession`/`finalizeSession`/
      `setSessionVisibility` mutations reuse the existing
      `requireCampaignWriter` guard (Owner/Storyteller/Co-Storyteller, no
      new `PermissionAction`); visibility stays editable at any status,
      including after finalization (explicitly requested: a finalized
      private session can be made public later). `SessionAccess
.canViewSession` (`packages/domain/src/permission/SessionAccess.ts`,
      mirrors `NoteAccess.canViewNote`) gates a `PRIVATE` session to its
      attendees plus Storyteller-tier roles; the `sessions` list query
      filters accordingly, so a Player who isn't attending a private
      session doesn't see it at all. `SessionsWindow` shows a status badge
      (NEW/LIVE/PAUSED/FINALIZED) and a writer-only Play/Pause/Finalize
      icon-button row (finalize behind the same confirm-before-destructive
      step already used for delete) plus a Lock/Globe visibility toggle;
      three short sound effects (`apps/web/src/lib/sessionControlSound.ts`,
      mirroring `diceRollSound.ts`'s unlock-on-gesture/play pattern) play on
      start/pause/finalize.
- [x] Dice rolling (KAN-134/138/142) — system-agnostic multi-group signed
      roll expressions (e.g. `3d10+1-2+7-2d6`), persisted to a
      campaign-wide aggregated feed. `packages/domain/src/diceRoll/
DiceRoll.ts`: each `NdM` term is a group (`sides`/`count`/`sign`/
      `results`, max 10 groups, max 100 dice total across all of them); every
      flat (non-dice) term collapses into one signed `modifier` rather than
      preserving its position, since addition is commutative.
      `apps/web/src/lib/rollCommand.ts` parses the free-text notation into
      groups/modifier/label; spaces around a sign are allowed ("1d20 + 5"),
      a dash or a
      true minus reads as "-", a missing count is one die ("d20+3"), and
      arithmetic it can't do ("2d6 * 2") is refused rather than logged as a
      label. Every surface that rolls goes through one
      `useDiceRoller` hook (`apps/web/src/hooks/`), which owns the active
      session, the gesture-time audio unlock and the error wording — the
      four call sites used to build the mutation by hand and had drifted, so
      character-sheet and combat rolls were persisted session-less and the
      Combat window never unlocked the roll sound. A roll's `sessionId` is
      optional — `DiceRoll`'s
      Prisma model FK is nullable with `onDelete: SetNull` (deleting a
      session detaches its rolls into session-less history rather than
      erasing them, same rationale as `entityId`). `DiceRollsWindow` has no
      manual session picker: it auto-targets whichever session is currently
      `IN_PROGRESS` (newest-numbered one wins if somehow more than one is),
      falling back to a session-less roll with an inline "won't be attached
      to a session" hint rather than blocking it, and renders one
      cursor-paginated, newest-first feed (`campaignDiceRolls(campaignId,
before, limit)`) spanning every session plus session-less rolls, each
      row tagged "Session #N" / "No session". `rollDice` requires the
      target session (when one is given) to be `IN_PROGRESS`
      (`requireRollableSession`) and visible to the caller
      (`SessionAccess.canViewSession` — a `PRIVATE` session's rolls are
      attendee/Storyteller-tier only); reading
      (`campaignDiceRolls`/`campaignDiceRolled`) applies the same
      visibility check per roll but never the status gate, so a paused or
      finalized session's past rolls stay visible to whoever could already
      see them.

- [x] Campaign counters / clocks — a generic, system-agnostic tracker that
      fills up step by step (a doom clock, an investigation's progress, an
      artifact's remaining charges). `Counter` domain aggregate
      (`packages/domain/src/counter/`) holding `CounterStep` value objects:
      a name, an optional description, 1–24 steps each carrying its own
      optional consequence text, and a `filled` count the aggregate keeps
      inside `[0, stepCount]`. `advance`/`regress` clamp at the ends rather
      than throwing (they back the +/− buttons); `setProgress` validates an
      explicit value; `resizeSteps` keeps each surviving step's consequence
      by index and clamps `filled` down when the counter shrinks. `Counter` + `CounterStep` Prisma models (both `Cascade`, steps replaced
      wholesale on save inside one transaction), `CounterService`,
      `PrismaCounterRepository`, `CounterMapper` under
      `apps/api/src/modules/counters/`.
      **Storyteller-side by default, revealable per counter** (KAN-278).
      `Counter.visibleToPlayers` defaults false — every counter ever written
      was written on the understanding nobody else would see it, so defaulting
      the other way would publish each campaign's secrets on deploy (note the
      deliberate disagreement with `CampaignTimer`, which defaults to true
      because a timer is furniture the table is meant to watch). Reads are
      member-gated and filtered through `canViewCounter`
      (`packages/domain/src/permission/CounterAccess.ts`): a writer sees every
      counter, a Player or Observer only the revealed ones. Mutations stay
      writer-only — showing a clock to the table lets them watch it, never wind
      it. A hidden counter asked for by id answers `NOT_FOUND` rather than
      `FORBIDDEN`, since "forbidden" would confirm the clock exists.
      **The consequences never travel**: `description`, `steps.description` and
      `currentStepDescription` are redacted to null below the writer tier on
      every counter, revealed or not, in the `Counter` field resolvers — the
      same shape and the same fail-closed behaviour as `Entity.extensionValues`'
      sheet gate. A player watching a revealed clock reach four of six sees the
      fourth segment light and reads nothing, which is the entire point: the
      dread is in not knowing what the sixth does. Redacted to null rather than
      an empty string, so a withheld consequence and a step nobody wrote
      anything on are indistinguishable.
      **No channel of its own, deliberately.** Timers and the soundscape carry
      their own rows because their state is continuous; a counter changes a
      handful of times a session at moments the Storyteller is narrating anyway,
      so it rides the shared `campaignDataChanged` ping and re-reads, rather
      than paying for a `counterChanged` channel, codec and per-subscriber
      filter. (The original reasoning also counted "one more of the browser's
      six connections" — true of the SSE transport this predates, and no longer
      a cost now that every channel shares one WebSocket. The conclusion still
      holds on the other grounds.) `CountersWindow` keeps a focus/visibility
      refetch as a floor under the stream.
      Id-addressed operations load the counter first and
      guard on its own `campaignId`. Frontend: `CountersWindow` (a clickable
      segmented track per counter — clicking a segment jumps progress there,
      clicking the last-filled one un-ticks it — plus the current/next
      consequence lines and dot markers on the steps that carry one; every
      write control gated on `isWriter` inside, the `TimersWindow` pattern) and
      `CounterFormWindow` (`useAddEditWindow`, carrying the reveal toggle with
      its caveat inside the checkbox's own label), registered in
      `WINDOW_CATALOG` as an owner-toggleable window visible to every role.
      Counters carry over through the scenario clone with their steps, with
      progress reset to zero.

## Maps

- [x] Leaflet integration (KAN-50) — `MapCanvas` (`react-leaflet`), pan/zoom,
      a dark/light tile layer following the app's theme.
- [x] Markers, territories, regions, districts (KAN-51) — `Marker`/
      `Territory` domain aggregates + Prisma models, GraphQL CRUD, a
      draw-mode toolbar (KAN-113/114/115) to place a marker or draw a
      territory polygon directly on the map, each linked to a world-data
      `Entity` (see the entity-link restriction bullets below). While
      drawing a territory, clicking any placed vertex other than the first
      removes just that point (the first still closes the ring) and a live
      status hint shows the point count plus the full key legend
      (click/click-a-point/finish/Backspace/Esc). `MapCanvas`'s pin icons
      are cached per color and the component itself is `memo()`'d — an
      unmemoized icon/component was rebuilding every marker's DOM node on
      every unrelated re-render, which silently swallowed marker clicks
      before they ever opened a popup.
- [x] Custom overlays / images as maps (KAN-52) — per-campaign map image
      upload, rendered via Leaflet's `CRS.Simple` (plain pixel space)
      instead of the geographic tile layer when set.
- [x] Marker entity links restricted to LOCATION-category entities
      (KAN-121) — `MarkerService.requireEntityInCampaign` rejects a
      non-`LOCATION` `entityId` with `ValidationError`; `EntitySelectField`
      (`categories` prop) filters the picker client-side to match, so
      `MarkerFormWindow` only ever offers `LOCATION` entities.
- [x] Territory entity links restricted to ORGANIZATION/LOCATION-category
      entities (KAN-122) — same shape as KAN-121, but a two-value allowlist:
      `Territory.type` already free-strings "territory"/"region"/"district"
      (see `Territory.ts`), and a district is more location-like than
      org-like, so `LOCATION` is included alongside `ORGANIZATION` rather
      than restricting to factions/orgs alone. `TerritoryFormWindow` passes
      both categories to `EntitySelectField`.
- [x] Marker/territory colour from the linked entity — `MapCanvas` colours
      pins and territory outlines by the linked entity's own `color` when
      set, falling back to its existing hash-of-`type` colour when not (see
      the entity map colour override bullet under World Building).
- [x] Storyteller live-viewport force-sync (KAN-129/130/131) — a
      Storyteller's `MapsWindow` can push its current center/zoom to one
      player, several, or everyone via a real-time subscription
      (`forceSyncViewport`); the target's map snaps to it once as a
      one-shot jump, not a continuous lock. See Collaboration below for the
      shared real-time transport this is built on.
- [x] Geo map data export/import (KAN-136) — `MapExportImportModal`, opened
      via a single `IconButton` in `MapsWindow`'s actions bar, shown only
      when the campaign has no custom map image (`!mapImage`) since a
      custom image's markers/territories use pixel coordinates specific to
      that image and wouldn't carry meaning elsewhere. Exports the
      campaign's markers and territories (never the map image itself) as a
      JSON file (`{format: "campaignos.geo-map-export", version: 1,
exportedAt, campaignName, markers, territories}`), downloaded as
      `<campaign-name>-map.json`. Import is additive-only (existing items
      are never changed or removed), tolerant of malformed entries (drops
      bad rows individually rather than rejecting the whole file), and
      replays them through the existing `createMarker`/`createTerritory`
      mutations sequentially — no new GraphQL surface was added for this.
      Entity links travel as `entityId` and are restored when the entity is
      in the importing campaign; the summary counts the ones that were not.
      `MapsWindow`'s once-crowded action bar now tucks map-image
      upload/replace/remove and the viewport-sync target/trigger into a
      single "More map actions" `OverflowMenu` (opens upward — the bar sits
      at the bottom of the window's scrolling body, and a downward panel
      would render past the visible area); the export/import icon button
      and any post-action success/error text stay outside the menu so
      feedback from a click made inside it is still visible after it closes.
- [x] Multiple maps per campaign — a campaign can now have any number of
      maps (0..N, was 0..1) instead of a single implicit map. `GameMap`
      domain aggregate (`packages/domain/src/map/GameMap.ts`, GraphQL type
      `Map`) replaces the old `MapImage` aggregate: id/campaignId/name plus
      six nullable `image*` fields (all-or-nothing, same idiom as before) —
      no image renders the geographic tile layer, an image renders
      `CRS.Simple` as before. `Marker`/`Territory` gained a required
      `mapId` alongside `campaignId` (a pixel-space position on one map is
      meaningless on another), enforced at creation by
      `MarkerService`/`TerritoryService.requireMapInCampaign`.
      `createMap`/`renameMap`/`deleteMap` mutations (`deleteMap` cascades
      its markers/territories and deletes its image file);
      `uploadMapImage`/`removeMapImage` now take `mapId` instead of
      `campaignId` and always target one specific map. `markers`/
      `territories` queries gained a required `mapId` arg. A hand-written
      migration (`20260731163000_add_multiple_maps`) backfills every
      existing campaign with one auto-created "Main Map" carrying its old
      `MapImage` (if any) and re-points its existing markers/territories at
      it — no data loss, campaigns can add more maps afterward.
      `MapsWindow` gained a map-switcher tab row (`Button` `variant="tab"`)
      above the canvas, a "+" to create a map and a settings icon to
      rename/delete the selected one (`MapFormWindow`, delete requires an
      explicit confirm step since it cascades); an empty state ("no maps
      yet") when a campaign has none. `useMapViewport`'s remembered
      camera position is now keyed by `(campaignId, mapId)` instead of just
      `campaignId`. `forceSyncViewport` (KAN-129) carries `mapId` so a
      synced player's client switches to the broadcaster's map before
      applying the viewport, rather than misapplying coordinates on
      whatever map it already had open. `MapExportImportModal` (KAN-136)
      is now scoped to the selected map.
- [x] Markers/territories reads scoped to the requesting campaign — a
      security fix: `Query.markers`/`Query.territories` authorized the
      caller against the given `campaignId` but read by the given `mapId`
      with no cross-check between the two, so any campaign member could
      read another campaign's markers/territories (names, descriptions,
      coordinates, linked entity ids) by pairing their own `campaignId`
      with a foreign `mapId`. `MarkerService.listMarkers`/
      `TerritoryService.listTerritories` now take the campaign alongside
      the map and validate the pairing via a new
      `requireMapReadableInCampaign` before touching the repository —
      deliberately not the existing `requireMapInCampaign` used by the
      write path, which distinguishes "no such map" from "wrong campaign"
      (fine for a writer acting in their own campaign, but on a read that
      would confirm a map's existence to someone with no right to know);
      both cases collapse to the same `NotFoundError` here.
- [x] Territory label culling and caching (KAN-225) — `fitTerritoryLabel`
      re-ran its full anchor/angle search (several thousand point-in-polygon
      tests) for every territory on every zoom or resize, with no cache and
      no viewport awareness. `fitTerritoryLabelCached` (`mapLabels.ts`)
      caches a fit by `(territoryId, zoom, geometryVersion)` — re-entering a
      previously-fitted zoom level is a cache hit — and skips the
      computation outright for a territory whose bounds don't intersect the
      current viewport (without caching that skip, so a territory that
      later pans into view still gets its chance to fit). `MapCanvas` now
      tracks the viewport's pixel bounds and threads them through.
- [x] "Show me on the map" actually centres the pin (KAN-227) — an entity's
      Map Appearances tab could previously only raise the Maps window, since
      the map canvas had no way to be told which feature to focus. A new
      `MapFocusContext` (owned by `CampaignDesktopPage`, shared between the
      tab and `MapsWindow` as siblings) carries a `{mapId, kind, featureId,
position}` focus request; clicking an appearance now switches to its
      map, centres the camera on its position, and pulses the pin or
      territory outline. A same-browser, same-user channel — distinct from
      `forceSyncViewport`, which pushes across users over the real-time
      transport.
- [x] Map visibility — maps, markers and territories each carry a
      `MapVisibility` (`PUBLIC`/`STORYTELLER`, default `PUBLIC`; existing
      rows migrated as `PUBLIC`). Players and Observers see a pin or
      territory only when both it and its map are `PUBLIC`
      (`permission/MapAccess.ts`), so hiding a map hides everything drawn on
      it. The cut is made in the query (lists, Map Appearances, cursors), and
      a direct read of a hidden map/marker/territory answers `NOT_FOUND`, the
      same as one that never existed. `setMapVisibility` and the `visibility`
      input on the marker/territory mutations are writer-only. A
      `campaignDataChanged` ping withholds a map's id from players when the
      map is hidden, and a marker/territory change withholds it when either
      the feature or its map is.
      `forceSyncViewport` refuses a Storyteller-only map ("Make this map
      visible to players before syncing it"). The map, marker and territory
      forms carry a visibility picker; a new pin or territory defaults to
      Storyteller only when linked to a non-`PUBLIC` entity (which also lets
      it borrow that entity's name) and `PUBLIC` otherwise — on a hidden map
      the map already hides it, and a `PUBLIC` default is what makes
      revealing the map reveal what was drawn on it. Revealing a map warns
      when some of its pins or territories will stay Storyteller only.
      Writers see hidden maps badged "Storyteller only" and hidden features
      drawn faded and dashed. Campaign clones and the JSON export/import
      carry the field (an older export file imports `PUBLIC`). A hidden map's
      image file is refused on `/uploads` to anyone below Storyteller tier,
      since players may still hold its URL from before it was hidden; a
      Storyteller who wants to show it shares it through `/shared-images`.

## Plugin Runtime

- [x] `packages/plugin-sdk` (KAN-53) — framework-free contract a plugin
      implements: `Plugin`/`PluginManifest`; `EntityExtension`/
      `EntityFieldSchema`/`EntityFieldValue`/`validateEntityFieldValue`
      (schema-driven entity fields per `entityType`, validated against the
      plugin's own schema, rather than typed fields added to core
      `Entity` — a system's skill list can vary per
      character); `RelationshipTypeDefinition`;
      `EventTypeDefinition`. Optional React-free
      `@campaignos/plugin-sdk/ui` subpath: `PluginUISlot`,
      `PluginUIRegistration`, plus the concrete prop contract for each
      slot a plugin can fill — `CharacterSheetSlotProps` (KAN-193, now
      also carrying `campaignId`/`onRollDice`, KAN-194 — any plugin
      mechanic that rolls dice must go through it, never `Math.random()`
      locally, so the roll lands in the campaign's shared dice-roll log)
      and `DiceLogEntrySlotProps` (KAN-195).
- [x] Create-only entity fields — `EntityFieldSchema.createOnly`, for a
      field whose answer decides which half of a schema an entity's sheet
      is even about. Core
      enforces it without knowing what any of it means: `apps/web`'s
      `EntityFormWindow` renders whatever create-only fields the typed
      `type`'s extension declares (via `findEntityExtension`, reusing
      `EntityFieldSchemaForm`'s wrapper over `@campaignos/ui`'s `SchemaField`) and submits them as the new
      entity's `extensionValues`, and `EntityService.updateEntity` runs
      `validateImmutableFieldValues` before accepting a change. Re-sending
      an unchanged value is fine (a sheet posts its whole field map on every
      save); a value still unset can be answered once, which is the
      migration path for entities that predate the field, and a type change
      releases the lock along with the key itself (`reconcileExtensionValues`
      already dropped it).
- [x] Plugin loader + registry (KAN-54) — `packages/plugin-runtime`'s
      in-memory `PluginRegistry` (`register`/`get`/`getOrThrow`/`has`/
      `list`), validated against `plugin-sdk`'s `validatePlugin` at
      registration and rejecting duplicate plugin ids, plus a
      cross-plugin `entityType` collision guard (KAN-193 — a second
      plugin declaring an already-registered `entityType` throws instead
      of silently shadowing the first). `KNOWN_PLUGINS` is a static
      import list (currently `@campaignos/lantern-plugin`'s `lanternPlugin`);
      dynamic plugin loading stays out of scope until the compiler
      exists. `createDefaultRegistry()` is what `apps/api` boots with.
      `Campaign`'s active-plugin selection is deliberately not built —
      Lanternfall's character sheet activates per-entity via `entity.type`
      matching a registered `EntityExtension`, no campaign-level toggle
      needed yet; `Campaign.disabledWindows` is the precedent to follow
      when one is.
- [ ] Compile-time plugin compiler (`packages/compiler`, not started;
      KAN-55 — deliberately skipped so far, plugins register via the
      static `KNOWN_PLUGINS` list instead)

## Lanternfall Plugin

The reference plugin (`packages/lantern-plugin`), an original game. Its
`README.md` has the rules.

- [x] Wayfarer, NPC, and relic sheets, drawn from the declared fields
- [x] Skill check roll kind: 2d10 plus an attribute, with write-time checks of
      the payload, the dice, and the rating on the sheet
- [x] Light: spend a point before a roll to add 3
- [x] Combat: turn order, vigor, harm, and hidden or masked combatants that
      the server redacts for each viewer
- [x] Three themes and a timer-sound pack
- [x] Relationship types and a showcase campaign for `pnpm seed`
- [ ] Reactions during another combatant's turn
- [ ] Conditions

## Theming (plugin-contributed)

- [x] Plugin theme SDK (`packages/plugin-sdk`) — a plugin can now ship a
      full alternate look, not just entity/relationship/event extensions.
      `Plugin.themes?: PluginTheme[]` (eager metadata: `key`/`label`/
      `swatch`/`supportsColorScheme`, validated kebab-case) is safe to
      import anywhere; the heavier `PluginThemeAssets` (a lazy
      `stylesheet()` loader, optional `fonts`, and `icons` —
      `ChromeIconName` → lazy icon-component pairs) lives in a separate
      `theme-assets` subpath so nothing pulls CSS/React into a server-side
      import. `packages/plugin-runtime`'s `listAllThemes`/
      `isKnownThemeKey` aggregate themes across every registered plugin.
      `CampaignTheme.presetKey` validation moved from a closed
      `THEME_PRESET_KEYS` list to a purely structural kebab-case check in
      `packages/domain` (which can't know about plugin-contributed keys —
      zero runtime deps by design); "is this key actually known right now"
      moved up to `apps/api`'s `CampaignThemeService`, which OR's the
      built-in list against the injected `PluginRegistry`. This is what
      fulfills the "a plugin-registered preset needs no core migration"
      promise from the Foundation section above — adding a new plugin
      theme is a `Plugin.themes` entry, no schema/migration change.
- [x] Theme-overridable chrome tokens + `ChromeIcon` (`packages/ui`) — new,
      purely additive CSS custom properties (`--title-bar-height`,
      `--title-bar-pattern`, `--corner-treatment`, `--button-border-style`,
      etc., each with a literal fallback so an unmodified preset renders
      identically) let a theme restyle `Window`'s chrome beyond the
      existing color tokens. `ChromeIcon` replaces `Window`'s five
      hardcoded lucide glyphs (close/minimize/maximize/restore/refresh)
      with a registry-backed lookup (`chromeIconRegistry.ts`, a
      module-scoped map + `useSyncExternalStore`, not React context — only
      one theme is ever active) that falls back to the original lucide icon
      when no override is registered.
- [x] Three Lanternfall themes (`packages/lantern-plugin/src/presentation/themes/`)
      — `lantern-dusk`, `lantern-field`, and `lantern-night`, each a
      `[data-preset]` CSS block with a light and a dark palette, plus a
      close-button icon. A contrast test holds them to WCAG AA. A plugin theme
      key is just another `presetKey`; `applyPluginTheme()` also loads the
      stylesheet and the icon.

## Campaign-wide search

- [x] `searchCampaign` query (KAN-280) — one GraphQL query returning ranked
      hits across entities, notes, timeline events, session summaries and
      chat messages, grouped by type. Postgres full text over STORED
      generated `tsvector` columns with a GIN index per table (migration
      `20260815000000_add_search_vectors`), `'simple'` config with the last
      query token prefix-matched so as-you-type works. Words joined by `/`,
      `-` or `+` are found on their own as well as joined ("human" finds
      "Elf/Human", "5" finds "Room-5"; migration
      `20261225100000_search_split_compounds`).
- [x] Visibility filtering reuses the domain predicates (KAN-280) —
      `canViewEntity` (PC ownership included), `canViewNote`,
      `canViewEventVisibility`, `canViewSession`, `canViewChatMessage`. A
      Player's results are exactly the subset of a Storyteller's they could
      have reached by opening each window directly.
- [x] Counts cannot be used to infer hidden rows (KAN-280) — a bounded
      refill loop fills each page _after_ filtering, and `hasMore` counts
      visible hits only, so a short page never advertises that something was
      withheld. Asserted in `SearchService.test.ts`.
- [x] Entity sheets excluded from the index (KAN-280) — `extensionValues` is
      never indexed, so a player cannot find an NPC by a stat block they
      cannot read, and a highlighted excerpt can never quote one.
- [x] Command palette results (KAN-281) — typing in ⌘K replaces the
      client-side entity/note/session lists with server results, reaching
      note bodies, timeline events and chat.
- [x] Explorer is the full search surface (KAN-281) — rather than a second
      window with a second search box, `ExplorerWindow`'s existing toolbar
      search stopped filtering its two client-side lists and now runs
      `searchCampaign`. Searching swaps the browse tree for a `Results` root
      with a child per matched type and its count, so selecting a type
      narrows the pane; the pane pins to list view and shows a matched
      excerpt per row. Rows open the window the content belongs to via
      `useOpenSearchHit`, shared with the palette.
- [x] MCP `search_campaign` tool (KAN-280) — closes the deferred
      `searchCampaign` item.
- [ ] Pagination — deliberately absent in v1: rank is not a stable sort key
      across requests, so a `(rank, id)` cursor would skip and repeat rows.
      Results are capped per type (default 10, max 50) and `hasMore` says so.
      Revisit only with a design that does not lose rows.

## Collaboration

- [x] Roles (Owner, Storyteller, Co-Storyteller, Player, Observer) —
      KAN-61 widened `CampaignRole` to the 5-role set end to end (domain
      union type, Prisma enum + migration, GraphQL enum, frontend role
      selects).
- [x] Permissions (KAN-62/128) — domain permission matrix
      (`packages/domain/src/permission`): role → action map
      (`VIEW_ENTITY`, `EDIT_ENTITY`, `CREATE_NOTE`, `CREATE_DICE_ROLL`,
      `SEND_CHAT_MESSAGE`, `MANAGE_MEMBERS`, `MANAGE_CAMPAIGN_SETTINGS`,
      `BROADCAST_TO_PLAYERS`, `MANAGE_TIMERS`)
      consumed by the API guards (`requireCampaignRole`/
      `requireCampaignWriter`/`requireCampaignBroadcaster`/
      `requireCampaignTimerManager`/`requireCampaignChatSender`);
      Player/Observer are read-only for world data (entities, tags,
      relationships, sessions, events) and see only `PUBLIC`-visibility
      entities. Sessions now have their own `PUBLIC`/`PRIVATE` visibility +
      attendee-gated access (`SessionAccess.canViewSession`, see Sessions &
      Timeline above), and Timeline events carry their own `PUBLIC`/
      `STORYTELLER` visibility (`EventAccess`, KAN-49) — filtered on
      `event`, `events` and `eventsBySession` alike, so a hidden event never
      reaches a Player through a session either. Known gaps: `Campaign.members` is readable by any member
      (the web app needs it to resolve the viewer's own role — wants a
      dedicated "my membership" query first). The members it returns no
      longer leak peer emails: `User.email`/`isBanned`/`bannedAt`/
      `createdAt`/`updatedAt` resolve to `null` for anyone who isn't that
      user or a SysAdmin (`auth/graphql/userFieldVisibility.ts`), leaving
      `displayName`/`avatarUrl` as the peer-visible identity.
- [x] Shared vs private notes, player handouts (KAN-63/89/90) — `Note`
      carries `SHARED` (everyone), `PRIVATE` (author only), or `TARGETED`
      (an explicit recipient list) visibility, enforced server-side on
      every read; Players can author and manage their own notes.
- [x] Real-time transport: GraphQL subscriptions over one multiplexed
      WebSocket (KAN-127) — a pub/sub (`apps/api/src/graphql/pubsub.ts`)
      exposed to GraphQL as `Subscription` fields and carried by `graphql-ws`
      on `ws` (`apps/api/src/graphql/websocket.ts`), mounted on the same port
      and `/graphql` path queries POST to.

      **This was SSE until the desktop grew its tenth channel.** One long-lived
                              POST per subscription is simpler and has a hard ceiling: browsers allow
                              six connections per origin on HTTP/1.1, so past six every *other* request
                              queued behind streams that never end — a window opened after the desktop
                              settled hung on "Loading…", and the re-read a `campaignDataChanged` ping
                              asked for never left the tab. HTTP/2 hides it, which is exactly why it
                              survived: invisible behind a TLS terminator, total in local dev. One
                              socket now carries every channel. The GraphQL half is unchanged — same
                              schema, resolvers, per-subscriber `resolve` checks and slot cap, executed
                              through yoga's own envelop instance.

                              **No replay, on either driver**, so a reconnecting client has to assume it
                              missed something. `apps/web/src/lib/connectionStatus.ts` is the only layer
                              that knows the socket dropped: it pings on a 10s keepAlive, closes a
                              socket that does not pong (graphql-ws does nothing on its own), and counts
                              reconnections. `LiveUpdatesContext` folds that count into the change
                              stream as a jump the bounded log cannot account for, so every
                              `useLiveRefresh` window re-reads; the row-carrying feeds use
                              `useReconnectRefetch`; chat keeps its own cursor catch-up as well. A tray
                              pill says so while it is happening, which is what keeps a manual refresh a
                              floor rather than the mechanism. Several
                              Storyteller-only _push_ features are built on it, all gated by
                              `BROADCAST_TO_PLAYERS` and targeting "all players" or an explicit
                              member list (resolved by the shared
                              `campaignMembers/application/BroadcastTargetResolver`, and triggered
                              through the shared `BroadcastAction` panel): force-syncing a player's
                              map viewport to the Storyteller's (KAN-129/130/131, see Maps above),
                              force-opening a specific entity's window on a targeted player's screen
                              (KAN-132/133) — a deliberate, documented bypass of the normal
                              `PUBLIC`-visibility read filter, since the Storyteller is explicitly
                              choosing to show that entity — the timeline twin of that for an event
                              (which publishes first rather than bypassing), the DM-controlled
                              YouTube player below, and showing an image on its own.

- [x] Show an image to players (`modules/sharedImages/`) — any image window
      (`ImageWindow`, reached by clicking an entity's portrait or a timeline
      event's illustration) offers a Storyteller "Show to players", which puts
      the picture on the targeted players' screens with **nothing that says
      where it came from**: no record, no name, no id, and an optional caption
      as the window's whole title.

      What is withheld is a URL rather than a read permission, which is the
                                          point. Players are campaign members and `/uploads` has never gated a
                                          file on the owning record's visibility, so the bytes were always
                                          fetchable by anyone holding the path — but that path's first segment is
                                          the id of the very NPC or event the Storyteller declined to name, and it
                                          would otherwise sit in the `src` attribute. So `forceOpenImageWindow`
                                          confirms the file belongs to the campaign, signs a `{path, campaignId}`
                                          grant (12h, typed so a session JWT cannot stand in for one) and
                                          broadcasts `/shared-images/<token>`; `sharedImageHandler` reads the path
                                          back out of the grant and still re-checks authentication and membership
                                          per request, so the token is never a capability and losing access
                                          revokes the image at once. Nothing is persisted and no visibility
                                          changes: a Storyteller-only NPC stays Storyteller-only after its
                                          portrait has been shown. Recipients get no share action — they hold a
                                          signed URL, not a path.

- [x] DM sound dashboard — a multi-channel soundscape that **replaced** the
      synced YouTube player (KAN-140/141/142/143, whose `mediaSync` module and
      `MediaPlayerWidget` are deleted). A campaign has an uploaded track
      library (`AudioTrack`) and a live mix of up to eight channels
      (`SoundscapeChannel`), of which at most one may be a YouTube video
      played as audio only — there is no video surface. Writes need the new
      `MANAGE_SOUNDSCAPE` permission; hearing the mix needs only membership.

      Unlike the player it replaces the mix is **persisted**, so a player who
                                                                                      reloads mid-scene rejoins the soundscape instead of dropping into
                                                                                      silence until the DM next touches a control. It borrows
                                                                                      `CampaignTimer`'s time model rather than `mediaSync`'s: a channel
                                                                                      persists `offsetSeconds` plus a `startedAt` that is non-null iff
                                                                                      playing, and every client derives the playhead from those against
                                                                                      `Soundscape.serverNow`. Nothing ticks server-side, so a playing channel
                                                                                      costs no traffic at all.

                                                                                      `soundscapeChanged` carries the whole mix per event rather than a
                                                                                      delta (a removal is a statement about the set, and it makes the
                                                                                      client's reconcile idempotent), and is not filtered to a target list —
                                                                                      the Storyteller hears what the table hears, which removes the
                                                                                      local-apply second code path the old widget needed. Each listener's
                                                                                      master volume and per-channel trim are local to their browser
                                                                                      (localStorage), so one player turning the rain down does not turn it
                                                                                      down for anyone else; that supersedes the old "Sync with Storyteller"
                                                                                      opt-out, which answered the same need less precisely and did not
                                                                                      survive a reload.

                                                                                      Two surfaces, split on a hard constraint: `SoundboardWidget` is mounted
                                                                                      unconditionally in `CampaignDesktopPage` and owns the audio, because
                                                                                      `DesktopBoard` unmounts a minimized window's content and that would cut
                                                                                      the sound; `SoundboardWindow` is an ordinary Storyteller-tier catalog
                                                                                      window holding the library and the faders, and owns no audio at all.
                                                                                      Browsers block autoplay until a gesture, so the widget surfaces an
                                                                                      explicit "Enable sound" control when playback is refused.

                                                                                      Serving audio needed real work on `/uploads/`: audio content types,
                                                                                      HTTP Range/206 (without which Safari will not play and no browser can
                                                                                      scrub), and `private, max-age` instead of `no-store` so a looping track
                                                                                      does not re-download every pass. Uploads are sniffed by magic bytes
                                                                                      (`image-size` throws on audio), capped at 15MB each, and bounded per
                                                                                      campaign by both a track count and a byte budget — the first storage
                                                                                      quota in the codebase.

- [x] Campaign timers — synced stopwatch, countdown and combat round clock
      (`apps/api/src/modules/timers/`, `packages/domain/src/campaignTimer/`).
      The fourth feature on the realtime transport (SSE at the time; one
      shared WebSocket now) and the first _persisted_ one,
      so unlike viewport/media sync a client that reloads or joins late sees
      the current state rather than nothing. Gated by the new
      `MANAGE_TIMERS` permission (Owner/Storyteller/Co-Storyteller) for
      every write; reads need only membership, filtered per role against
      each timer's `visibleToPlayers` — a Storyteller can run a countdown to
      something the table isn't meant to know about, and hiding one mid-run
      reaches those players as a delete rather than as silence, so it
      disappears instead of freezing on their screen.
      **Nothing ticks server-side**: a timer stores `elapsedSeconds` plus
      `startedAt` and every client derives the live reading, so a running
      timer emits no traffic between state changes and there is no job to
      write an "expired" flag. A `serverNow` field on every payload is what
      keeps two players with clocks minutes apart on the same number.
      Surfaces: a `timers` window (visible to every role, write controls
      gated inside) and an always-mounted taskbar/mobile pill showing the
      most urgent running timer — the latter not a catalog window, since
      `DesktopBoard` unmounts minimized content. `ROUND` mode adds a combat
      round counter and a per-turn countdown; at most one per campaign (a
      partial unique index), which is what lets the Combat window drive it
      on Next Turn / End Combat, mirroring the encounter's own round number
      so the two can't drift. Works with no plugin installed. The Owner sets
      the default turn length in Manage campaign, alongside the Features
      checkbox that turns the whole window off.
      **An expiry alarm already exists** — this line used to claim it did
      not. `TimerCompletionListener` fires `playTimerCompleteSound` on the
      false→true edge of `isExpired` per timer, mounted once per campaign in
      `CampaignDesktopPage` so a countdown rings with the Timers window closed,
      with plugin-contributed chimes in `packages/lantern-plugin/src/presentation/timerSounds`.
      A clock that already stands past zero does not ring (or move the turn)
      again when it is paused and resumed; only a reset or restart re-arms it.
      **Auto-advance at zero** (KAN-275) is the opt-in
      `CampaignTimer.autoAdvanceTurn`, ROUND mode only and false by default —
      an auto-advancing clock is a strong opinion about how a table plays, and
      retargeting a timer away from ROUND clears it so a stopwatch flipped back
      months later cannot silently start driving combat. `RoundClockAutoAdvance`
      is structured on `TimerCompletionListener` (same `undefined`-vs-`false`
      first-observation rule, same RUNNING guard) and mounted the same way, so
      the shot clock keeps working with the Combat window minimized.
      **Exactly one client may act**, which is the part this feature can most
      easily get wrong: every connected client derives the same expiry from the
      same `serverNow`, so an unguarded effect would have a table of five jump
      five participants at zero. Two guards, deliberately belt and braces —
      only a writer fires at all (reducing the usual table to one actor), and
      the advance is a compare-and-swap naming the turn it believes it is
      ending, which `CombatEncounterService.advanceTurn` no-ops if somebody
      already moved it (covering two Storytellers, or one Storyteller on a laptop
      and a phone). Nothing ticks server-side and that stays true: expiry
      remains derived, never stored.

- [x] Party chat — a per-campaign message feed
      (`apps/api/src/modules/chat/`, `packages/domain/src/chatMessage/`).
      The fifth feature on the realtime transport, and the first one where a
      dropped event is a _bug_ rather than a cosmetic gap: viewport sync,
      media sync and dice rolls all survive a missed push, a lost sentence
      does not. Two consequences shape the design.
      **The cursor is a `(createdAt, id)` tuple, not a timestamp** — every
      other paginated feed here (`campaignDiceRolls`) pages on `createdAt`
      alone, which silently drops every row sharing the boundary instant.
      Rolls are seconds apart so it never bites; chat messages burst, and
      `now()` is millisecond-resolution. `ChatMessageCursor` encodes both
      halves as `<iso>|<id>`, the repository compares them as a tuple, the
      index is `(campaignId, createdAt, id)`, and the client sorts on the
      encoded cursor string — which orders identically, so client and server
      cannot disagree about a tie.
      **Reconnects fetch the gap** — graphql-yoga's pub/sub has no replay, so
      a stream that drops and resubscribes misses everything published while
      it was away. `campaignChatMessagesSince(after:)` fills it, fired by
      `useCampaignChatFeed` when the subscription errors and recovers, when
      the tab becomes visible, or when the browser comes back online; a
      truncated catch-up (`hasMore`) means the gap outran a page, so the feed
      reloads from the top rather than stitching in a hole.
      The feed is owned by `CampaignDesktopPage` (`useChatFeedState` +
      `ChatFeedContext`), not by `ChatWindow` — `DesktopBoard` unmounts a
      minimized window's content, so a window-owned subscription went deaf the
      moment the chat was rolled down to the taskbar. Same placement and same
      reason as `SoundboardWidget`/`TimerTrayWidget`; it also keeps loaded
      history across a close and reopen.
      Writes are gated on the new `SEND_CHAT_MESSAGE` permission
      (Owner/Storyteller/Co-Storyteller/Player) and refused in a scenario
      workspace; reads need only membership, so an OBSERVER follows the table
      without a composer. Delivery is scoped per campaign but authorization is
      re-derived _per event per subscriber_ (`currentCampaignMembership`), so
      a member removed mid-session stops receiving immediately rather than at
      their next reconnect. Bodies are 1–2000 characters, stored verbatim and
      rendered as text — this is the first place a Player-typed string reaches
      every other member's screen in near-real-time. `sendChatMessage` carries
      its own user+IP rate limit (`CHAT_MESSAGE_RATE_LIMIT`, 30/min) for the
      same fan-out reason `rollDice` does.
      **Three levels**, and the two below PARTY are different mechanisms on
      purpose: STORYTELLER is a role check re-evaluated against the reader's
      current role (a demoted Co-Storyteller loses the history too), WHISPER a
      fixed recipient set resolved at write time (`ChatMessageRecipient`,
      modelled on `NoteRecipient`). One rule — `canViewChatMessage` — applied
      at three call sites: the paged query, the catch-up query and the
      subscription's `resolve`. Both queries walk the bounded refill loop
      lifted from `campaignDiceRolls`, because filtering a page after fetching
      it and reporting the unfiltered `hasMore` turns the pair into a counter
      for hidden messages. Players may whisper (unlike targeted notes, which
      are a Storyteller tool), and Storyteller roles get no override on a
      whisper between players. Everything still travels one channel, filtered
      per subscriber — a channel per level or per thread would collide with
      `MAX_SUBSCRIPTIONS_PER_USER` and the browser's per-origin connection
      limit.
      **Unread state** is a `ChatRead` cursor per (campaign, user) — one
      position, not a row per message, which is what the total ordering buys.
      `markChatRead` only ever advances it (the server takes the max as a
      tuple), so a slow request landing after a fast one cannot walk the badge
      backwards. `unreadChatCount` applies the same visibility filter as the
      feed, because a raw count would tell a Player how many Storyteller
      messages and whispers exist that they cannot read; capped at 99.
      `useWindowBadges` keys badges by window id, so the desktop icons,
      taskbar, Start menu and mobile launcher all render one generically.
      **Edit and delete** (KAN-276): an author may correct their own message,
      an author or a Storyteller-tier role may retract one — except a whisper,
      which the tier cannot read and so cannot moderate. A delete is a
      tombstone, keeping the row, its place in the `(createdAt, id)` order and
      its recipients while dropping the body, so a paginating client cannot
      mistake a retraction for a dropped event. Both travel on
      `campaignChatMessageChanged`, a second channel rather than more traffic
      on the first, because a client _replaces_ a row it holds rather than
      appending — filtered per subscriber by the same `canViewChatMessage`, or
      the delete event for a whisper would itself become the oracle the feed's
      refill loop exists to close. A reconnecting client catches up on
      revisions through `campaignChatRevisionsSince`, which walks an indexed
      `revisedAt` rather than creation time: the ordinary catch-up only returns
      messages that did not exist before, so without it a message retracted
      while a laptop slept would keep its original text on that screen for the
      rest of the session.
      **In-character / out-of-character** (KAN-277) is a second axis on a
      message, deliberately independent of `visibility`: nothing filters on
      it, `canViewChatMessage` never reads it, and there is no invariant tying
      it to a channel — an NPC can speak in character behind the Storyteller
      screen, and a character can whisper. It renders as italics plus a spelled
      -out tag (typography alone reaches no screen reader), and the composer
      remembers the last choice per campaign in localStorage, the same
      per-listener idiom the soundscape uses for volume. Defaults to
      out-of-character, which is the register with no distinct rendering, so
      every message written before the column existed looks exactly as it did.
      Known gap: the pub/sub is in-memory by
      default, which
      means
      chat is the first feature that would genuinely break across two API
      instances rather than merely degrade — see the `PUBSUB_DRIVER` entry
      below, which closes that.
- [x] Multi-instance pub/sub — `PUBSUB_DRIVER=memory|postgres`
      (`apps/api/src/graphql/pubsub/`). `memory` is graphql-yoga's in-process
      bus, correct for exactly one API instance. `postgres` routes every
      channel through `LISTEN`/`NOTIFY` on the database the stack already runs,
      so several instances share one bus — chosen over Redis because a second
      stateful service in docker-compose and the ops docs is a real cost
      against a human-paced, campaign-scoped workload. Nothing outside
      `graphql/pubsub.ts` names either implementation; every publisher and
      subscriber is typed against a narrow `PubSub` interface, which makes the
      swap configuration rather than a migration. Persisted payloads travel as
      ids and are re-loaded by the receiver (a domain aggregate does not
      survive `JSON.stringify` — `private` is compile-time only), which also
      keeps every envelope under `NOTIFY`'s 8000-byte limit; ephemeral
      payloads travel as themselves. Known consequences:
      `MAX_SUBSCRIPTIONS_PER_USER` becomes a per-instance cap (accepted — it
      is a self-DoS guard, not a security boundary), and there is still no
      replay, so a dropped listener misses whatever was published while it was
      down exactly as the in-memory one does.

## Automation

- [ ] Automatic reminders
- [ ] Relationship validation
- [ ] Timeline consistency checks
- [ ] Unused NPC / broken reference detection

## AI Assistant

- [ ] Semantic search
- [ ] Session summaries
- [ ] NPC dialogue generation
- [ ] Plot suggestions / chronicle Q&A

## Cross-cutting gaps (not tied to a single area)

- [x] Frontend unit/component tests — `apps/web` (1836 tests, all passing:
      Vitest + Testing Library, `router.test.tsx`, page tests, every real
      window/form component, the mobile launcher components) and
      `packages/ui` (237 tests: per-component, incl. `Window`, `IconButton`,
      `OverflowMenu`, `ChromeIcon`)
- [ ] Frontend end-to-end tests (real browser against a real backend) — see KAN-87
- [ ] `packages/core` — purpose undefined, decide before adding files
- [ ] `packages/shared` — empty, needed once a 2nd backend module or frontend utilities appear
- [x] `packages/ui` — thin scope built (KAN-75, KAN-80, and every ticket
      since that needed a new primitive): Badge, Button, Checkbox,
      ChromeIcon, CommandPalette, EmptyState, ErrorBoundary,
      FilePickerButton, Form/FormActions, Icon, IconButton, Input, Link,
      Modal, OverflowMenu, OverflowMenuItem, RowButton, SearchInput,
      Select, Tabs, Textarea, Window. Tables and
      general layout primitives still not started — pick up alongside the
      ticket that needs them
- [ ] Repository implementations currently live in `apps/api/src/modules/entities/infrastructure` instead of `packages/database` — documented deviation from target architecture in AGENTS.md
