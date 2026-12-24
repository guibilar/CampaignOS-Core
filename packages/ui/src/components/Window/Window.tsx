import { useId, useRef } from "react";
import type {
  CSSProperties,
  FormEvent,
  KeyboardEvent,
  PointerEvent,
  ReactNode,
} from "react";
import { Copy, Maximize2, Minus, RefreshCw, X } from "lucide-react";

import { cx } from "../../lib/cx";
import { useFocusTrap } from "../../lib/focusTrap";
import { isInsideAnchoredPanel } from "../../lib/useAnchoredPanel";
import { ChromeIcon } from "../ChromeIcon/ChromeIcon";
import styles from "./Window.module.css";

export interface WindowProps {
  title: string;
  style?: CSSProperties;
  onClose: () => void;
  onTitleBarPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  onResizeHandlePointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerDownCapture?: (event: PointerEvent<HTMLDivElement>) => void;
  // Content-specific controls (e.g. a Storyteller-only "open for players"
  // trigger) rendered between the title and the system controls — content
  // supplies whatever's relevant to it rather than Window knowing about
  // per-window-type actions.
  titleBarActions?: ReactNode;
  // Shows a refresh button in the title bar (before the close button) when
  // set; omit to leave the title bar as close-only.
  onRefresh?: () => void;
  // Minimize/maximize controls appear only when their handler is passed, so
  // a window used outside a window manager (a story, a one-off panel) keeps
  // the close-only title bar it has always had.
  onMinimize?: () => void;
  onMaximize?: () => void;
  // Drives the maximize button's icon and label — restore rather than
  // maximize once the window already fills the board.
  isMaximized?: boolean;
  // Fires on a title-bar double-click, the usual shortcut for maximize.
  onTitleBarDoubleClick?: () => void;
  // Covers the window in a blocking overlay — the overlay sits above the
  // title bar, body, and resize handle in paint order, so it intercepts
  // pointer events for all of them without each needing its own disabled
  // state.
  isLoading?: boolean;
  // Whether opening this window should move keyboard focus into it and
  // restore focus to whatever had it when the window closes — the
  // Modal-parity behavior KAN-111 adds. Defaults to true (matches a
  // just-opened dialog); pass false for a window that's simply present
  // as part of the initial layout rather than one a user action opened,
  // so loading the page doesn't yank focus into an arbitrary window.
  autoFocus?: boolean;
  className?: string;
  children: ReactNode;
}

export function Window({
  title,
  style,
  onClose,
  onTitleBarPointerDown,
  onResizeHandlePointerDown,
  onPointerDownCapture,
  titleBarActions,
  onRefresh,
  onMinimize,
  onMaximize,
  onTitleBarDoubleClick,
  isMaximized = false,
  isLoading = false,
  autoFocus = true,
  className,
  children,
}: WindowProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const handleKeyDown = useFocusTrap(rootRef, onClose, autoFocus);
  const titleId = useId();

  // The overlay blocks the pointer; this blocks the keyboard's equivalent.
  // It is raised on every refetch (a live update, a reconnect), so it can't
  // make the body inert — that would blur a field someone is typing in and
  // drop their keystrokes. Instead the keys that *activate* something are
  // swallowed while loading: Enter/Space on a button or link, and any form
  // submit. Keys inside a field, Tab and Escape still work, and neither guard
  // touches a nested surface (a dialog, a portaled menu) — see
  // `belongsToNestedSurface`.
  const handleKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isLoading || !activatesWhileLoading(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const handleSubmitCapture = (event: FormEvent<HTMLDivElement>) => {
    if (
      isLoading &&
      !belongsToNestedSurface(event.target as Element, event.currentTarget)
    ) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    // The dialog role is "non-interactive" to the rule, but a dialog
    // container handling Escape/Tab (the focus trap) and noting which
    // window was pointed at is exactly the dialog pattern; the container is
    // focusable via tabIndex={-1} for the trap's initial focus.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      ref={rootRef}
      className={cx(styles.window, className)}
      style={style}
      tabIndex={-1}
      // Without these a screen reader reaches an unlabeled generic container:
      // the title is right there in the title bar, but nothing connects it to
      // the window it names. aria-modal is explicitly false rather than
      // omitted — these are non-modal by design (several are open at once and
      // pointer interaction with the others is untouched, see useFocusTrap),
      // and saying so keeps the rest of the page from being announced as
      // inert.
      role="dialog"
      aria-modal={false}
      aria-labelledby={titleId}
      // Marks the window subtree for the desktop shell, which needs to tell
      // "right-clicked the desk" from "right-clicked inside a window".
      data-window
      onPointerDownCapture={onPointerDownCapture}
      onKeyDownCapture={handleKeyDownCapture}
      onSubmitCapture={handleSubmitCapture}
      onKeyDown={handleKeyDown}
      aria-busy={isLoading || undefined}
    >
      <div
        className={styles.titleBar}
        onPointerDown={onTitleBarPointerDown}
        onDoubleClick={onTitleBarDoubleClick}
      >
        <span className={styles.title} id={titleId}>
          {title}
        </span>
        {titleBarActions}
        {onRefresh ? (
          <button
            type="button"
            className={styles.refresh}
            data-window-chrome
            aria-label={`Refresh ${title}`}
            // aria-disabled, not disabled: disabling the focused button
            // drops keyboard focus to <body>, outside this window's trap, so
            // a keyboard user who pressed Refresh lost the window entirely.
            aria-disabled={isLoading || undefined}
            onClick={isLoading ? undefined : onRefresh}
          >
            <ChromeIcon
              name="windowRefresh"
              fallback={RefreshCw}
              size={14}
              aria-hidden="true"
            />
          </button>
        ) : null}
        {onMinimize ? (
          <button
            type="button"
            className={styles.control}
            data-window-chrome
            aria-label={`Minimize ${title}`}
            onClick={onMinimize}
          >
            <ChromeIcon
              name="windowMinimize"
              fallback={Minus}
              size={14}
              aria-hidden="true"
            />
          </button>
        ) : null}
        {onMaximize ? (
          <button
            type="button"
            className={styles.control}
            data-window-chrome
            aria-label={`${isMaximized ? "Restore" : "Maximize"} ${title}`}
            onClick={onMaximize}
          >
            <ChromeIcon
              name={isMaximized ? "windowCopy" : "windowMaximize"}
              fallback={isMaximized ? Copy : Maximize2}
              size={13}
              aria-hidden="true"
            />
          </button>
        ) : null}
        <button
          type="button"
          className={styles.close}
          data-window-chrome
          aria-label={`Close ${title}`}
          onClick={onClose}
        >
          <ChromeIcon
            name="windowClose"
            fallback={X}
            size={15}
            aria-hidden="true"
          />
        </button>
      </div>
      <div className={styles.body} data-window-body>
        {children}
      </div>
      {/* Pointer-only by nature: a div with no role and no tabIndex can't be
          reached or operated from the keyboard, so the aria-label it used to
          carry was inert and announced a control that doesn't exist. The
          keyboard path to sizing is the shell's Alt+Arrow bindings (see
          useWindowShortcuts), not this handle. */}
      <div
        className={styles.resizeHandle}
        aria-hidden="true"
        // Not exposed to the accessibility tree, so tests reach it by this
        // attribute rather than by a label that would lie about it.
        data-resize-handle
        onPointerDown={onResizeHandlePointerDown}
      />
      {isLoading ? (
        <div className={styles.loadingOverlay} role="status" aria-live="polite">
          <span className={styles.spinner} aria-hidden="true" />
          <span className={styles.srOnly}>Loading {title}…</span>
        </div>
      ) : null}
    </div>
  );
}

const ACTIVATABLE_SELECTOR =
  "button, a[href], summary, [role='button'], [role='menuitem'], [role='menuitemradio'], [role='option'], [role='tab'], input[type='checkbox'], input[type='radio'], input[type='submit'], input[type='button'], input[type='reset']";

// Where a key belongs to editing, not activation: Space types a space, Enter
// picks a <select> option or a combobox suggestion, and a field's own keys are
// its business. The submit those may end in is still caught by the window's
// submit guard.
const FIELD_SELECTOR =
  "textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='combobox'], [role='searchbox']";

const NON_FIELD_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "submit",
  "button",
  "reset",
  "image",
  "file",
  "color",
  "range",
]);

function isField(target: HTMLElement): boolean {
  if (target instanceof HTMLInputElement) {
    return !NON_FIELD_INPUT_TYPES.has(target.type);
  }
  return target.closest(FIELD_SELECTOR) !== null;
}

/**
 * Whether an event's target lives on a surface the window's loading state
 * says nothing about, so neither loading guard may swallow it:
 *
 * - a dialog nested in the window (a confirm, a cropper, an invite form in a
 *   Modal) — the refetch behind it is not its business, and swallowing its
 *   keys or its submit stranded the reader in it with no way to confirm;
 * - a portaled anchored panel (an OverflowMenu, a Combobox listbox). It is a
 *   React child of the window, so its events reach these capture handlers,
 *   but it is not inside the window's overlay — a mouse click on an item
 *   worked while loading, and the keyboard has to match it.
 *
 * One helper for both guards, so the keyboard and the submit path cannot
 * disagree about what counts as nested.
 */
function belongsToNestedSurface(target: Element, windowRoot: Element): boolean {
  if (isInsideAnchoredPanel(target)) {
    return true;
  }
  const dialog = target.closest(
    "dialog, [role='dialog'], [role='alertdialog']",
  );
  return dialog !== null && dialog !== windowRoot;
}

/**
 * Whether a key press would activate a button or link in this window's own
 * content. The window's chrome (the title bar's Close, Minimize, …) stays
 * usable, as does Refresh's own aria-disabled guard. Nothing inside a field
 * is touched — Enter in a single-line field reaches its form, whose submit is
 * the part that's swallowed — and neither is anything on a nested surface
 * (see `belongsToNestedSurface`).
 */
function activatesWhileLoading(event: KeyboardEvent<HTMLDivElement>): boolean {
  if (event.key !== "Enter" && event.key !== " ") {
    return false;
  }
  const target = event.target as HTMLElement;
  if (target.closest("[data-window-chrome]")) {
    return false;
  }
  if (belongsToNestedSurface(target, event.currentTarget)) {
    return false;
  }
  if (isField(target)) {
    return false;
  }
  return target.closest(ACTIVATABLE_SELECTOR) !== null;
}
