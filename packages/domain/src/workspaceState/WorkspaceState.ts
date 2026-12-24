import { ValidationError } from "../shared";
import { WorkspaceStateId } from "./WorkspaceStateId";

// Bounds are defensive, not functional — the frontend already caps
// recentIds at 10 (KAN-100) and a saved layout at a handful of windows.
// These just stop a malformed/abusive client from writing an unbounded
// blob, since this is server-persisted state now (unlike its
// localStorage-only precedent).
const MAX_RECENT_ENTITY_IDS = 50;
const MAX_LAYOUT_JSON_LENGTH = 50_000;
// Each preset is a whole LayoutMap, so the ceiling is a multiple of the
// layout one rather than the same number, and the count is capped too — the
// start menu lists presets by name and a hundred of them is a broken UI
// long before it's a storage problem.
const MAX_PRESETS = 20;
const MAX_PRESETS_JSON_LENGTH = 200_000;
// UI preferences are a handful of scalars per surface (which view mode, which
// sort, which folder was last open), so this ceiling is two orders of
// magnitude below the layout one — generous for what it holds, and still a
// cap rather than an open door.
const MAX_PREFERENCES_JSON_LENGTH = 10_000;
// The personal theme override is one preset key. Unbounded, it was the one
// blob here any member could fill to the request-size limit.
const MAX_THEME_JSON_LENGTH = 1_000;
// Ids are uuids; the count cap alone let fifty multi-megabyte strings through.
const MAX_RECENT_ENTITY_ID_LENGTH = 100;

export interface CreateWorkspaceStateProps {
  userId: string;
  campaignId: string;
  layout: Record<string, unknown>;
  recentEntityIds: string[];
  theme?: Record<string, unknown> | null;
  presets?: Record<string, unknown> | null;
  preferences?: Record<string, unknown> | null;
}

export interface RehydrateWorkspaceStateProps {
  id: WorkspaceStateId;
  userId: string;
  campaignId: string;
  layout: Record<string, unknown>;
  recentEntityIds: string[];
  theme: Record<string, unknown> | null;
  presets: Record<string, unknown> | null;
  preferences: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

// No soft-delete: unlike a Relationship or Note, this is a per-user UI-state
// cache the client fully overwrites on every save, not a record a user
// would ever want to "restore" after deleting — see KAN-103.
export class WorkspaceState {
  private constructor(
    private readonly idValue: WorkspaceStateId,
    private readonly userIdValue: string,
    private readonly campaignIdValue: string,
    private layoutValue: Record<string, unknown>,
    private recentEntityIdsValue: string[],
    private themeValue: Record<string, unknown> | null,
    private presetsValue: Record<string, unknown> | null,
    private preferencesValue: Record<string, unknown> | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    this.validateLayout(layoutValue);
    this.validateRecentEntityIds(recentEntityIdsValue);
    this.validatePresets(presetsValue);
    this.validatePreferences(preferencesValue);
    this.validateTheme(themeValue);
  }

  static create(props: CreateWorkspaceStateProps): WorkspaceState {
    return new WorkspaceState(
      WorkspaceStateId.create(),
      props.userId,
      props.campaignId,
      props.layout,
      props.recentEntityIds,
      props.theme ?? null,
      props.presets ?? null,
      props.preferences ?? null,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(props: RehydrateWorkspaceStateProps): WorkspaceState {
    return new WorkspaceState(
      props.id,
      props.userId,
      props.campaignId,
      props.layout,
      props.recentEntityIds,
      props.theme,
      props.presets ?? null,
      props.preferences ?? null,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): WorkspaceStateId {
    return this.idValue;
  }

  get UserId(): string {
    return this.userIdValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  // Copied on read, like every other collection getter in the package.
  // Handing out the live reference let a caller mutate the aggregate from
  // outside — bypassing the size validation below, which is the whole
  // reason it exists.
  get Layout(): Record<string, unknown> {
    return { ...this.layoutValue };
  }

  get RecentEntityIds(): string[] {
    return [...this.recentEntityIdsValue];
  }

  get Theme(): Record<string, unknown> | null {
    return this.themeValue ? { ...this.themeValue } : null;
  }

  // Named layout snapshots, { [name]: LayoutMap }. Null means none saved —
  // including on a row written before presets synced at all.
  get Presets(): Record<string, unknown> | null {
    return this.presetsValue ? { ...this.presetsValue } : null;
  }

  // Per-user UI preferences, namespaced by surface — { explorer: {...} }.
  // Null means nothing has been chosen yet, including on a row written before
  // preferences synced at all.
  get Preferences(): Record<string, unknown> | null {
    return this.preferencesValue ? { ...this.preferencesValue } : null;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  // The client sends only the layout entries that changed since its last
  // successful save (KAN-183) — resending every open window's full geometry
  // on every debounced save scales with total window count regardless of
  // whether anything about a given window changed, which is wasted
  // bandwidth on exactly the connections (mobile) that can least afford it.
  // This merges that patch into whatever layout is already stored instead
  // of replacing it wholesale. A merge can't represent deleting a key, so a
  // window closed entirely (not just hidden) is named explicitly in
  // removedWindowIds instead of being inferred from its absence in the
  // patch. recentEntityIds/theme are small and don't scale with window
  // count, so those two still replace outright.
  //
  // Each whole-blob field (recentEntityIds, theme, presets, preferences) is
  // `undefined` to keep what is stored and `null` to clear it. A client sends
  // only the blobs it changed: replacing all of them on every save let a tab
  // or device that never touched the presets overwrite them with its own
  // stale copy whenever it merely dragged a window.
  applyLayoutPatch(
    layoutPatch: Record<string, unknown>,
    removedWindowIds: string[],
    recentEntityIds: string[] | undefined,
    theme: Record<string, unknown> | null | undefined,
    presets: Record<string, unknown> | null | undefined,
    preferences: Record<string, unknown> | null | undefined,
  ): void {
    const nextLayout = { ...this.layoutValue, ...layoutPatch };
    for (const id of removedWindowIds) {
      delete nextLayout[id];
    }

    this.validateLayout(nextLayout);
    if (recentEntityIds !== undefined) {
      this.validateRecentEntityIds(recentEntityIds);
    }
    if (presets !== undefined) {
      this.validatePresets(presets);
    }
    if (preferences !== undefined) {
      this.validatePreferences(preferences);
    }
    if (theme !== undefined) {
      this.validateTheme(theme);
    }

    this.layoutValue = nextLayout;
    if (recentEntityIds !== undefined) {
      this.recentEntityIdsValue = recentEntityIds;
    }
    if (theme !== undefined) {
      this.themeValue = theme;
    }
    if (presets !== undefined) {
      this.presetsValue = presets;
    }
    if (preferences !== undefined) {
      this.preferencesValue = preferences;
    }
    this.updatedAtValue = new Date();
  }

  private validateLayout(layout: Record<string, unknown>): void {
    if (JSON.stringify(layout).length > MAX_LAYOUT_JSON_LENGTH) {
      throw new ValidationError("Layout is too large to save.");
    }
  }

  private validateRecentEntityIds(recentEntityIds: string[]): void {
    if (recentEntityIds.length > MAX_RECENT_ENTITY_IDS) {
      throw new ValidationError("Too many recent entities to save.");
    }
    if (recentEntityIds.some((id) => id.length > MAX_RECENT_ENTITY_ID_LENGTH)) {
      throw new ValidationError("A recent entity id is too long to save.");
    }
  }

  private validateTheme(theme: Record<string, unknown> | null): void {
    // Loose null check, as validatePresets: older rows read back undefined.
    if (theme == null) {
      return;
    }
    if (JSON.stringify(theme).length > MAX_THEME_JSON_LENGTH) {
      throw new ValidationError("Theme is too large to save.");
    }
  }

  private validatePresets(presets: Record<string, unknown> | null): void {
    // Loose null check on purpose: a row written before the presets column
    // existed reads back as undefined rather than null, and that means the
    // same thing — nothing saved.
    if (presets == null) {
      return;
    }
    if (Object.keys(presets).length > MAX_PRESETS) {
      throw new ValidationError("Too many saved layouts.");
    }
    if (JSON.stringify(presets).length > MAX_PRESETS_JSON_LENGTH) {
      throw new ValidationError("Saved layouts are too large to save.");
    }
  }

  private validatePreferences(
    preferences: Record<string, unknown> | null,
  ): void {
    // Loose null check for the same reason validatePresets uses one: a row
    // written before this column existed reads back as undefined.
    if (preferences == null) {
      return;
    }
    if (JSON.stringify(preferences).length > MAX_PREFERENCES_JSON_LENGTH) {
      throw new ValidationError("Preferences are too large to save.");
    }
  }
}
