import { useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import {
  ArrowDownUp,
  Grid2x2,
  Grid3x3,
  LayoutGrid,
  List,
  PanelLeft,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  EmptyState,
  FormError,
  Icon,
  IconButton,
  OverflowMenu,
  OverflowMenuItem,
  SearchInput,
  SegmentedControl,
} from "@campaignos/ui";

import { useRovingTabIndex } from "../../hooks/useRovingTabIndex";
import { EXPLORER_SORTS } from "../../lib/explorerSort";
import type { ExplorerSort } from "../../lib/explorerSort";
import { useCoarsePointer } from "../../hooks/useCoarsePointer";
import { ExplorerRenameField } from "./ExplorerRenameField";
import { ExplorerRowMenu, ROW_MENU_TRIGGER_ATTR } from "./ExplorerRowMenu";
import { ExplorerThumb } from "./ExplorerThumb";
import { ExplorerTree } from "./ExplorerTree";
import type {
  ExplorerCrumb,
  ExplorerItem,
  ExplorerNode,
  ExplorerViewMode as ViewMode,
} from "./explorerTypes";
import styles from "../ExplorerWindow.module.css";

const VIEW_MODES: { mode: ViewMode; label: string; icon: LucideIcon }[] = [
  { mode: "list", label: "List", icon: List },
  { mode: "small", label: "Small icons", icon: Grid3x3 },
  { mode: "medium", label: "Medium icons", icon: Grid2x2 },
  { mode: "large", label: "Large icons", icon: LayoutGrid },
];

// The collapsed trigger wears the current mode's own icon rather than a
// generic ellipsis, so the toolbar still says which view you are in — the
// one thing the four side-by-side buttons communicated for free.
const CURRENT_VIEW_ICON: Record<ViewMode, LucideIcon> = {
  list: List,
  small: Grid3x3,
  medium: Grid2x2,
  large: LayoutGrid,
};

const TILE_ICON_SIZE: Record<ViewMode, number> = {
  list: 14,
  small: 16,
  medium: 26,
  large: 40,
};

// The thumbnail box each mode draws, matching --thumb-size in the stylesheet.
// Passed to the <img> so the browser reserves the space before the upload
// arrives rather than after.
const THUMB_SIZE: Record<ViewMode, number> = {
  list: 22,
  small: 30,
  medium: 48,
  large: 84,
};

export interface ExplorerShellProps {
  roots: ExplorerNode[];
  selectedId: string;
  onSelect: (nodeId: string) => void;
  onOpenNode?: (nodeId: string) => void;
  treeLabel: string;
  /** The folded branches. Persisted, so they outlive this component. */
  collapsed: ReadonlySet<string>;
  onCollapsedChange: (collapsed: Set<string>) => void;

  /**
   * The row currently being renamed in place, if any, and what to do about it.
   *
   * Renaming is an inline field rather than a dialog — the row is already the
   * name, and a modal to change one word is a modal too many. Controlled from
   * above for the same reason everything else here is: this component is
   * unmounted whenever its window leaves the foreground.
   */
  renamingId?: string | null;
  onRenameSubmit?: (itemId: string, name: string) => void;
  onRenameCancel?: () => void;

  /**
   * Dragging an item onto a folder in the tree, when that means anything.
   *
   * Passed from above rather than owned here because only the window knows
   * which drops are legal — and it stays optional so the shell keeps working
   * for a source with nowhere to drop things.
   */
  drag?: {
    itemProps: (id: string) => {
      onPointerDown: (event: ReactPointerEvent) => void;
    };
    draggingId: string | null;
    consumeSuppressedClick: () => boolean;
  };

  breadcrumbIcon?: LucideIcon;
  /**
   * The path down to the open folder, one entry per step.
   *
   * Every entry but the last is a way back to that folder — a four-deep note
   * chain had no route up short of finding the parent in the tree, which on
   * touch is a drawer that is closed. A single-entry path (all the search
   * views, and both roots) renders exactly as the plain heading it was.
   */
  breadcrumb: ExplorerCrumb[];
  headerActions?: ReactNode;

  items: ExplorerItem[];
  fetching: boolean;
  loadingMessage: string;
  emptyMessage: string;
  /**
   * Shown in place of the items when the query behind them failed.
   *
   * Separate from `emptyMessage` because the two say opposite things and the
   * pane used to say the wrong one: with no error path at all, a failed
   * search rendered "No matches for “x”." — the window stating as fact that
   * the campaign holds nothing, when the server had errored. An error belongs
   * in the pane rather than over the whole window for the same reason the
   * loading state does: the tree and the toolbar are still usable.
   */
  errorMessage?: string;
  /**
   * A failed write, said out loud above the pane.
   *
   * Separate from `errorMessage`, which replaces the items because the query
   * behind them failed. A rejected rename or drag leaves the list perfectly
   * good — it is the action that failed, and hiding the folder to say so
   * would be a worse answer than the silence it replaces.
   */
  notice?: string | null;

  /**
   * The pane's density, and the setter for it.
   *
   * Controlled rather than owned here: the pick is remembered per user, per
   * campaign and per pointer class (see useExplorerPreferences), and this
   * component is unmounted every time its window leaves the foreground.
   */
  viewMode: ViewMode;
  onViewModeChange: (viewMode: ViewMode) => void;

  /** The content pane's order. Persisted alongside the view mode. */
  sort: ExplorerSort;
  onSortChange: (sort: ExplorerSort) => void;

  query: string;
  onQueryChange: (query: string) => void;
  searchLabel: string;
  searchPlaceholder: string;
  /**
   * Pin the pane to list view and hide the view and sort controls.
   *
   * For search results, where the excerpt under each row is most of the
   * value and an icon grid has nowhere to put it — a chat message as a tile
   * is a name and a glyph, which is not a search result. The user's own
   * choice is remembered and comes back when this goes false, so this
   * overrides the control rather than resetting it.
   */
  forceListView?: boolean;
}

// The Explorer chrome — toolbar, folder tree, and the icon-grid/list content
// pane — with no idea what it is browsing. It owns nothing but which folder
// drawer is open on touch: view mode, sort, selection and search all stay
// above it, because all four outlive it (the window's content is unmounted
// whenever it isn't the foreground app) and the first two are persisted.
export function ExplorerShell({
  roots,
  selectedId,
  onSelect,
  onOpenNode,
  treeLabel,
  collapsed,
  onCollapsedChange,
  renamingId,
  onRenameSubmit,
  onRenameCancel,
  drag,
  breadcrumbIcon,
  breadcrumb,
  headerActions,
  items,
  fetching,
  loadingMessage,
  emptyMessage,
  errorMessage,
  notice,
  viewMode: chosenViewMode,
  onViewModeChange,
  sort,
  onSortChange,
  query,
  onQueryChange,
  searchLabel,
  searchPlaceholder,
  forceListView = false,
}: ExplorerShellProps) {
  const viewMode: ViewMode = forceListView ? "list" : chosenViewMode;
  // The folder tree is a two-pane desktop idea. At 375px it took 121px of a
  // 343px body — 35% — and left the grid 222px, which is two columns of
  // 74px-wide labels. On a phone you are looking at one folder at a time, so
  // on touch the tree becomes a drawer over the content instead of a column
  // beside it: closed by default, and it closes again on pick.
  const isCoarsePointer = useCoarsePointer();
  const [treeOpen, setTreeOpen] = useState(false);

  // One tab stop for the whole pane, the same treatment the tree beside it
  // and the desktop icons get. A folder of sixty entities was sixty stops,
  // and the arrow keys — the first thing anyone tries in an icon grid — did
  // nothing at all. "both" reads the grid as a flat run rather than as rows,
  // which is what DesktopIcons already does; giving the hook a column count
  // is a change to the hook, with its own test.
  // A drag that has just ended must not also open what it was dragging.
  function openItem(item: ExplorerItem) {
    if (drag?.consumeSuppressedClick()) {
      return;
    }
    item.onOpen();
  }

  // The open folder's own name — the last step of the path.
  const paneLabel = breadcrumb[breadcrumb.length - 1]?.label ?? "";

  /**
   * Opens a row's action menu from something other than its own trigger.
   *
   * The trigger is deliberately out of the tab order (see ExplorerRowMenu), so
   * a right-click and the context-menu key reach it the way useRovingTabIndex
   * reaches a row: find the element from the DOM and click it. Both callers
   * are inside the row, so the row is whatever `li` the event started in.
   */
  function openRowMenu(event: {
    preventDefault: () => void;
    target: EventTarget | null;
  }) {
    // The rename field lives in this same row host. Right-clicking a text
    // field wants cut/copy/paste, not the row's actions — taking that away
    // would leave no mouse path to paste a title.
    if ((event.target as HTMLElement)?.closest?.("input, textarea")) {
      return;
    }
    const trigger = (event.target as HTMLElement)
      ?.closest("li")
      ?.querySelector<HTMLElement>(`[${ROW_MENU_TRIGGER_ATTR}] button`);
    if (!trigger) {
      return;
    }
    // Only once there is a menu to open: without a row menu the browser's own
    // context menu is the better answer, not a suppressed one.
    event.preventDefault();
    trigger.click();
  }

  function handlePaneKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    // Shift+F10 and the ContextMenu key are the keyboard's right-click, and
    // the only way to reach a row's actions without a pointer.
    if (
      event.key === "ContextMenu" ||
      (event.shiftKey && event.key === "F10")
    ) {
      openRowMenu(event);
      return;
    }
    roving.handleKeyDown(event);
  }

  const roving = useRovingTabIndex({
    ids: items.map((item) => item.id),
    orientation: viewMode === "list" ? "vertical" : "both",
  });

  function handleSelect(nodeId: string) {
    onSelect(nodeId);
    setTreeOpen(false);
  }

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        {isCoarsePointer ? (
          <IconButton
            icon={PanelLeft}
            label={treeOpen ? "Hide campaign folders" : "Show campaign folders"}
            aria-expanded={treeOpen}
            onClick={() => setTreeOpen((open) => !open)}
          />
        ) : null}
        <SearchInput
          className={styles.searchWrap}
          placeholder={searchPlaceholder}
          aria-label={searchLabel}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        {/* Four side-by-side view buttons are a fine desktop density control
            and a poor use of a phone toolbar: at 44px each they take 176px
            of a 343px row, which left the search field 89px — narrower than
            its own placeholder. Behind one trigger they take 44px, and the
            search field ends up wider than it was before any of this. The
            set is mutually exclusive, so the rows carry `selected` and get
            menuitemradio semantics rather than plain menu items. */}
        {forceListView ? null : isCoarsePointer ? (
          <OverflowMenu label="View" icon={CURRENT_VIEW_ICON[viewMode]}>
            {(close) => (
              <>
                {VIEW_MODES.map(({ mode, label, icon }) => (
                  <OverflowMenuItem
                    key={mode}
                    icon={icon}
                    selected={viewMode === mode}
                    onClick={() => {
                      close();
                      onViewModeChange(mode);
                    }}
                  >
                    {label}
                  </OverflowMenuItem>
                ))}
              </>
            )}
          </OverflowMenu>
        ) : (
          <SegmentedControl
            aria-label="View"
            size="sm"
            value={viewMode}
            onChange={(mode) => onViewModeChange(mode as ViewMode)}
            options={VIEW_MODES.map(({ mode, label, icon }) => ({
              value: mode,
              title: label,
              label: <Icon icon={icon} size={15} aria-hidden="true" />,
            }))}
          />
        )}
        {/* One trigger on both pointer classes, unlike the view control: six
            options is a menu everywhere, and a second segmented control
            beside the first would take the width back off the search field
            that collapsing the view buttons just gave it. */}
        {forceListView ? null : (
          <OverflowMenu label="Sort" icon={ArrowDownUp}>
            {(close) => (
              <>
                {EXPLORER_SORTS.map(({ value, label, icon }) => (
                  <OverflowMenuItem
                    key={value}
                    icon={icon}
                    selected={sort === value}
                    onClick={() => {
                      close();
                      onSortChange(value);
                    }}
                  >
                    {label}
                  </OverflowMenuItem>
                ))}
              </>
            )}
          </OverflowMenu>
        )}
      </div>

      <div className={styles.body} data-tree-open={treeOpen}>
        <ExplorerTree
          roots={roots}
          selectedId={selectedId}
          onSelect={handleSelect}
          onOpen={onOpenNode}
          label={treeLabel}
          collapsed={collapsed}
          onCollapsedChange={onCollapsedChange}
        />

        {/* Only while the drawer is over the content: tapping the content is
            the gesture people expect to dismiss it, and it keeps the grid
            from being operated blind through a half-covering overlay. Inert
            on a desktop, where the tree is a column and nothing overlaps. */}
        {isCoarsePointer && treeOpen ? (
          <button
            type="button"
            className={styles.treeScrim}
            // Pointer affordance only. The toolbar toggle above is the
            // keyboard and screen-reader path to the same action, and two
            // buttons with one name is how a scrim becomes a second, silent
            // copy of a control that already exists.
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => setTreeOpen(false)}
          />
        ) : null}

        <div className={styles.content}>
          <div className={styles.contentHeader}>
            {/* aria-live: the result count lives here and nowhere else, so
                without it a screen-reader user typing in the search box gets
                no feedback that anything happened at all. */}
            <nav
              className={styles.breadcrumb}
              aria-label="Folder path"
              aria-live="polite"
            >
              {breadcrumbIcon ? (
                <Icon icon={breadcrumbIcon} size={14} aria-hidden="true" />
              ) : null}
              {breadcrumb.map((crumb, index) =>
                index === breadcrumb.length - 1 ? (
                  <span key={crumb.id} className={styles.breadcrumbText}>
                    {crumb.label}
                  </span>
                ) : (
                  <span key={crumb.id} className={styles.crumbStep}>
                    <button
                      type="button"
                      className={styles.crumbLink}
                      onClick={() => onSelect(crumb.id)}
                    >
                      {crumb.label}
                    </button>
                    <span className={styles.crumbSeparator} aria-hidden="true">
                      /
                    </span>
                  </span>
                ),
              )}
            </nav>
            {headerActions}
          </div>

          {notice ? (
            <div className={styles.notice}>
              <FormError>{notice}</FormError>
            </div>
          ) : null}

          {/* role=status so the first load is announced at all — the pane is
              otherwise silent, and this is the same treatment
              windowQueryGate gives the whole-window version. */}
          {fetching ? (
            <EmptyState role="status" aria-live="polite">
              {loadingMessage}
            </EmptyState>
          ) : null}

          {!fetching && errorMessage ? (
            <EmptyState role="alert">{errorMessage}</EmptyState>
          ) : !fetching && items.length === 0 ? (
            <EmptyState>{emptyMessage}</EmptyState>
          ) : viewMode === "list" ? (
            <ul
              className={styles.listRows}
              role="toolbar"
              aria-label={paneLabel}
              onKeyDown={handlePaneKeyDown}
            >
              {items.map((item) => (
                // The menu is a sibling of the row button, not a child: a
                // button cannot contain a button, and a click inside the row
                // would otherwise also open the item.
                <li
                  key={item.id}
                  role="none"
                  className={styles.rowHost}
                  data-row-actions-host
                  onContextMenu={openRowMenu}
                >
                  {renamingId === item.id ? (
                    // The field replaces the row rather than sitting inside
                    // it: an <input> cannot live in a <button>, and a row
                    // being renamed is not a row you want to open by
                    // accident.
                    <span className={styles.listRow}>
                      <ExplorerThumb
                        image={item.image}
                        icon={item.icon}
                        iconSize={TILE_ICON_SIZE.list}
                        size={THUMB_SIZE.list}
                        className={styles.listThumb}
                      />
                      <ExplorerRenameField
                        name={item.name}
                        onSubmit={(name) => onRenameSubmit?.(item.id, name)}
                        onCancel={() => onRenameCancel?.()}
                      />
                    </span>
                  ) : (
                    <button
                      type="button"
                      // The name ellipsises at the column width.
                      title={item.name}
                      {...roving.itemProps(item.id)}
                      className={styles.listRow}
                      {...drag?.itemProps(item.id)}
                      // A native button already opens on Enter and on Space,
                      // and a double click is two clicks — the onKeyDown and
                      // onDoubleClick this used to also carry meant Enter
                      // opened the same thing twice.
                      onClick={() => openItem(item)}
                    >
                      <ExplorerThumb
                        image={item.image}
                        icon={item.icon}
                        iconSize={TILE_ICON_SIZE.list}
                        size={THUMB_SIZE.list}
                        className={styles.listThumb}
                      />
                      <span className={styles.listText}>
                        <span className={styles.listName}>{item.name}</span>
                        {item.snippet?.length ? (
                          <span className={styles.listSnippet}>
                            {item.snippet.map((segment, index) =>
                              segment.matched ? (
                                // Index keys: segments have no identity of
                                // their own and the list is rebuilt whole on
                                // every query.
                                <mark key={index} className={styles.listMatch}>
                                  {segment.text}
                                </mark>
                              ) : (
                                <span key={index}>{segment.text}</span>
                              ),
                            )}
                          </span>
                        ) : null}
                      </span>
                      <span className={styles.listMeta}>{item.meta}</span>
                    </button>
                  )}
                  <ExplorerRowMenu item={item} />
                </li>
              ))}
            </ul>
          ) : (
            <ul
              className={styles.grid}
              data-size={viewMode}
              role="toolbar"
              aria-label={paneLabel}
              onKeyDown={handlePaneKeyDown}
            >
              {items.map((item) => (
                <li
                  key={item.id}
                  role="none"
                  className={styles.rowHost}
                  data-row-actions-host
                  onContextMenu={openRowMenu}
                >
                  {renamingId === item.id ? (
                    <span className={styles.tile}>
                      <ExplorerThumb
                        image={item.image}
                        icon={item.icon}
                        iconSize={TILE_ICON_SIZE[viewMode]}
                        size={THUMB_SIZE[viewMode]}
                        className={styles.thumb}
                      />
                      <ExplorerRenameField
                        name={item.name}
                        onSubmit={(name) => onRenameSubmit?.(item.id, name)}
                        onCancel={() => onRenameCancel?.()}
                      />
                    </span>
                  ) : (
                    <button
                      type="button"
                      // The label clamps to two lines and then ellipsises, and
                      // an entity's name is routinely longer than that.
                      title={item.name}
                      {...roving.itemProps(item.id)}
                      className={styles.tile}
                      {...drag?.itemProps(item.id)}
                      // A native button already opens on Enter and on Space,
                      // and a double click is two clicks — the onKeyDown and
                      // onDoubleClick this used to also carry meant Enter
                      // opened the same thing twice.
                      onClick={() => openItem(item)}
                    >
                      <ExplorerThumb
                        image={item.image}
                        icon={item.icon}
                        iconSize={TILE_ICON_SIZE[viewMode]}
                        size={THUMB_SIZE[viewMode]}
                        className={styles.thumb}
                      />
                      <span className={styles.tileLabel}>{item.name}</span>
                      {item.badge ? (
                        <span className={styles.tileBadge}>{item.badge}</span>
                      ) : null}
                    </button>
                  )}
                  <ExplorerRowMenu item={item} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
