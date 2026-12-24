import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreVertical } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { cx } from "../../lib/cx";
import { getFocusableElements } from "../../lib/focusTrap";
import {
  anchoredPanelProps,
  isInsideAnchoredPanel,
  useAnchoredPanel,
} from "../../lib/useAnchoredPanel";
import { ChromeIcon } from "../ChromeIcon/ChromeIcon";
import { Icon } from "../Icon/Icon";
import styles from "./OverflowMenu.module.css";

export interface OverflowMenuProps {
  // Doubles as the trigger's aria-label and its instant hover tooltip (e.g.
  // "More map actions").
  label: string;
  // "up" for a trigger that usually sits near the bottom of a window — a
  // hint for the common case, not a guarantee. The panel is measured once
  // open and flipped to whichever side actually has room, so a trigger
  // dragged (e.g. inside a moved Window) somewhere the hinted side no
  // longer fits still opens fully on screen.
  placement?: "up" | "down";
  // Defaults to the generic "more actions" ellipsis — override for a trigger
  // that represents one specific, nameable action (e.g. a titlebar's "open
  // for player(s)" control) rather than a catch-all overflow menu.
  icon?: LucideIcon;
  // Same opt-in ChromeIcon theme-override lookup IconButton exposes — see
  // its own chromeIconName doc.
  chromeIconName?: string;
  // "accent" (default) stands out as a catch-all pulled out of a crowded
  // action row. "plain" matches a Window titlebar's own controls (close,
  // minimize, refresh) for a trigger that sits directly among them.
  variant?: "accent" | "plain";
  /**
   * Takes the trigger out of the tab order, for a menu that sits inside a
   * composite widget owning its own.
   *
   * A roving-tabindex list is one tab stop for the whole list; a per-row menu
   * whose trigger is focusable in its own right would make it one stop per
   * row plus one per menu — Explorer's content pane is sixty rows in a large
   * campaign. Such a caller reaches the menu another way (a context-menu key,
   * a right-click) and passes -1 here.
   */
  triggerTabIndex?: number;
  // Render prop rather than a plain node: an action row calls `close()`
  // itself before running its handler (same shape as DesktopContextMenu's
  // `run()`), while a non-button row (e.g. a Select) can ignore it — a
  // blanket "close on any click inside the panel" would also fire when the
  // user is just operating a select.
  children: (close: () => void) => ReactNode;
}

// Anchored dropdown for secondary actions that would otherwise crowd a
// window's action row. The panel is portaled to document.body and
// positioned in the viewport from the trigger's own bounding rect, rather
// than relying on being an absolutely-positioned descendant — a Window's
// body scrolls (`overflow: auto`), and a merely-absolute panel opening
// toward the near edge gets clipped by that scroll container instead of
// showing up.
//
// The placing itself is `useAnchoredPanel`'s. This component worked the same
// problem out first and then kept its own copy of the answer, which is worth
// spelling out because the copy was *correct*: the same flip rule, the same
// clamp, the same 4px margin, arrived at independently by the Combobox that
// needed them next. Two implementations that agree are the ones that go wrong
// quietly — a fix goes into one of them and the other keeps the bug.
export function OverflowMenu({
  label,
  placement = "down",
  icon = MoreVertical,
  chromeIconName,
  variant = "accent",
  triggerTabIndex,
  children,
}: OverflowMenuProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  // Anchored to the trigger, not to `rootRef`: the wrapper is an inline-flex
  // box around the button and would measure the same today, but it is the
  // *button* the panel is meant to hang off, and it is the wrapper — trigger
  // plus tooltip — that the outside-click test below needs.
  //
  // Windows can be dragged and resized anywhere on the desktop, so the
  // trigger may sit close to any edge of the viewport; `placement` is only a
  // starting preference, which the hook corrects against the panel's real
  // measured size. `matchAnchorWidth` is deliberately off — this panel is
  // anchored to a 28px icon button, not to a field it should look part of.
  const {
    anchorRef: triggerRef,
    panelRef,
    style: panelStyle,
  } = useAnchoredPanel<HTMLButtonElement, HTMLDivElement>({
    open,
    placement,
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    const close = (event: PointerEvent) => {
      // A pointerdown on the trigger or the portaled panel is the user
      // opening it or picking an item; closing here would unmount the
      // button before its own click ever landed.
      const target = event.target as Node;
      // A panel this menu contains logically but not in the DOM counts as
      // inside. BroadcastTargetPicker puts a Combobox in here, and its
      // listbox is portaled to document.body to escape the Window that
      // clips it — so without this, picking a player closed the menu the
      // picker lives in.
      if (
        rootRef.current?.contains(target) ||
        panelRef.current?.contains(target) ||
        isInsideAnchoredPanel(target)
      ) {
        return;
      }
      setOpen(false);
    };
    // For an Escape that starts outside the menu. One from inside it is
    // handled by onMenuKeyDown below, which has to run before the enclosing
    // Window's own Escape handler — this native listener runs after it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        setOpen(false);
      }
    };
    // Capture, so a click landing elsewhere — whose own handlers may stop
    // propagation — still dismisses the menu. Dragging the window this
    // trigger lives in starts with a pointerdown on the title bar, which
    // counts as "elsewhere" and closes the menu before the drag begins, so
    // the panel's position never has to track a moving window.
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", onKeyDown);
    };
    // `panelRef` is the hook's own stable ref object, listed only because it
    // is not declared in this component — it never changes identity.
  }, [open, panelRef]);

  // Opening moves focus into the panel. It is portaled to the end of
  // <body>, so Tab from the trigger walked the enclosing Window's own
  // controls and the window's focus trap wrapped before ever reaching it —
  // inside a window, the items could not be reached by keyboard at all.
  // Waits for the measured position: a visibility:hidden panel can't take
  // focus.
  const measured = panelStyle !== null;
  useEffect(() => {
    if (!open || !measured) {
      return;
    }
    const panel = panelRef.current;
    if (!panel || panel.contains(document.activeElement)) {
      return;
    }
    (getFocusableElements(panel)[0] ?? panel).focus();
  }, [open, measured, panelRef]);

  function closeAndRefocusTrigger() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  // The `close` an item calls. The panel is portaled, so when it unmounts
  // with focus on the chosen item, focus fell to <body> — outside the
  // window's trap, stranding a keyboard user who picked with Enter. The
  // effect below sends it back to the trigger once the panel is gone, unless
  // the item already moved it somewhere else (opened a dialog or a window
  // that took focus). State rather than a ref: this runs during render as
  // the argument to `children`.
  const [closedByItem, setClosedByItem] = useState(false);
  function closeFromItem() {
    setClosedByItem(true);
    setOpen(false);
  }

  useEffect(() => {
    if (open || !closedByItem) {
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setClosedByItem(false);
    const active = document.activeElement;
    if (active === null || active === document.body) {
      triggerRef.current?.focus();
    }
  }, [open, closedByItem, triggerRef]);

  // Arrow/Home/End rove between the menu items, as role="menu" promises.
  // Tab moves through the panel's controls (some menus hold a Select) and
  // leaves the menu, back on its trigger, past either end. Both are stopped
  // here: the panel is a React child of the window even though it is not a
  // DOM one, so its keydown otherwise bubbles to the window's focus trap,
  // which doesn't find the focused item in its own list and yanks focus
  // back to the window's first control.
  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    onMenuKeyDown(event);
    if (event.defaultPrevented) {
      return;
    }
    const panel = panelRef.current;
    if (!panel) {
      return;
    }
    const focusable = getFocusableElements(panel);
    const index = focusable.indexOf(document.activeElement as HTMLElement);

    if (event.key === "Tab") {
      event.stopPropagation();
      const leavesPanel = event.shiftKey
        ? index <= 0
        : index === focusable.length - 1 || index === -1;
      if (leavesPanel) {
        event.preventDefault();
        closeAndRefocusTrigger();
      }
      return;
    }

    const target = event.target as HTMLElement;
    if (!target.matches('[role^="menuitem"]')) {
      // A Select or field inside the panel owns its own arrow keys.
      return;
    }
    const items = focusable.filter((element) =>
      element.matches('[role^="menuitem"]'),
    );
    const at = items.indexOf(target);
    let next: HTMLElement | undefined;
    if (event.key === "ArrowDown") {
      next = items[(at + 1) % items.length];
    } else if (event.key === "ArrowUp") {
      next = items[(at - 1 + items.length) % items.length];
    } else if (event.key === "Home") {
      next = items[0];
    } else if (event.key === "End") {
      next = items[items.length - 1];
    }
    if (next) {
      event.preventDefault();
      event.stopPropagation();
      next.focus();
    }
  };

  // Escape from the trigger or a menu item closes the menu and only the
  // menu: preventDefault is what tells the Window's focus trap the key was
  // spent. A nested Combobox that already used this Escape to close its own
  // list leaves the menu open.
  const onMenuKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key !== "Escape" || !open || event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div className={styles.root} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={cx(styles.trigger, variant === "plain" && styles.plain)}
        aria-label={label}
        aria-expanded={open}
        // Announces that this button opens a menu, and — only while it is
        // rendered — which element that menu is. The panel is portaled to the
        // end of <body>, so aria-controls is the only link between the two.
        aria-haspopup="menu"
        aria-controls={open ? panelId : undefined}
        tabIndex={triggerTabIndex}
        // A titlebar's own drag gesture starts from a pointerdown anywhere in
        // its title bar (Window.tsx's onTitleBarPointerDown) — this trigger
        // lives inside that same title bar as a `titleBarActions` node, so
        // without stopping propagation here, opening the menu also kicks off
        // a window drag with nothing to end it (the click that would end a
        // normal drag fires on this button, never reaching the title bar).
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={onMenuKeyDown}
      >
        {chromeIconName ? (
          <ChromeIcon
            name={chromeIconName}
            fallback={icon}
            size={15}
            aria-hidden="true"
          />
        ) : (
          <Icon icon={icon} size={15} aria-hidden="true" />
        )}
        {!open ? <span className={styles.tooltip}>{label}</span> : null}
      </button>
      {/* Portaled to document.body. Not usable inside a Modal: showModal()
          puts the dialog in the top layer and makes everything outside it
          inert, so the panel would render behind the dialog and take no
          clicks. Nothing nests one today; portal into the closest open
          <dialog> instead before anything does. */}
      {open
        ? createPortal(
            <div
              className={styles.panel}
              role="menu"
              id={panelId}
              // A role="menu" needs an accessible name; the trigger's label is
              // what the reader just activated to open it.
              aria-label={label}
              ref={panelRef}
              // Focusable as a container, as role="menu" requires; its
              // keydown is how an item's keys reach onPanelKeyDown.
              tabIndex={-1}
              onKeyDown={onPanelKeyDown}
              // Marked for the same reason a Combobox listbox is: this panel
              // is portaled, so another anchored panel's outside-click test
              // cannot recognise it by DOM containment. The cost is that one
              // anchored panel no longer dismisses another — see
              // `isInsideAnchoredPanel`, which is blunt on purpose — and that
              // is the right answer for panels that nest.
              {...anchoredPanelProps}
              // Mounted as soon as `open` so the hook's layout effect can
              // measure its real size on the very first pass; until that
              // measurement lands (`panelStyle` still null), keep it
              // off-screen and invisible rather than flashing it at an
              // unmeasured, possibly-clipped spot.
              style={
                panelStyle ?? {
                  position: "fixed",
                  top: -9999,
                  left: -9999,
                  visibility: "hidden",
                }
              }
            >
              {children(closeFromItem)}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
