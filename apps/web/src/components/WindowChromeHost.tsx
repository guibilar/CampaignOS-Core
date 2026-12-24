import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import {
  Button,
  ErrorBoundary,
  FormActions,
  Modal,
  Window,
} from "@campaignos/ui";

import { ShellErrorFallback } from "./ShellErrorFallback";
import { useChromeApiState } from "../hooks/useChromeApiState";
import { WindowChromeContext } from "../lib/WindowChromeContext";

export interface WindowChromeHostProps {
  title: string;
  style?: CSSProperties;
  className?: string;
  onClose: () => void;
  onPointerDownCapture?: (event: PointerEvent<HTMLDivElement>) => void;
  onTitleBarPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  onResizeHandlePointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  onMinimize?: () => void;
  onMaximize?: () => void;
  onTitleBarDoubleClick?: () => void;
  isMaximized?: boolean;
  autoFocus?: boolean;
  // Minimized but kept mounted: the board keeps a window that reported
  // unsaved changes alive while it is rolled down to the taskbar, because
  // unmounting it (what minimizing does to every other window) throws the
  // draft away with no prompt. Hidden and inert, so it neither shows nor
  // takes focus or keys.
  hidden?: boolean;
  // Lets the board know which windows hold unsaved work, so it can decide
  // which minimized ones must stay mounted.
  onUnsavedChangesChange?: (hasUnsavedChanges: boolean) => void;
  // Hands this window's guarded close request to the board, so a close that
  // starts outside the chrome (the keyboard shortcut) still asks first.
  // Returns the unregister.
  onRegisterCloseRequest?: (requestClose: () => void) => () => void;
  // The layout id, stamped on the wrapper so the shell can find this
  // window's element to move focus into it (focusWindow).
  windowId?: string;
  children: ReactNode;
}

// Owns the isLoading/onRefresh/hasUnsavedChanges state for one window's
// <Window> chrome, fed by whatever content is mounted inside it via
// WindowChromeContext — see that file for why this indirection exists
// (KAN-110).
export function WindowChromeHost({
  children,
  onClose,
  hidden = false,
  onUnsavedChangesChange,
  onRegisterCloseRequest,
  windowId,
  ...windowProps
}: WindowChromeHostProps) {
  const { chromeApi, isLoading, onRefresh, titleBarAction, hasUnsavedChanges } =
    useChromeApiState();
  const onUnsavedChangesChangeRef = useRef(onUnsavedChangesChange);
  useEffect(() => {
    onUnsavedChangesChangeRef.current = onUnsavedChangesChange;
  });
  useEffect(() => {
    onUnsavedChangesChangeRef.current?.(hasUnsavedChanges);
  }, [hasUnsavedChanges]);
  useEffect(() => () => onUnsavedChangesChangeRef.current?.(false), []);
  // Distinct from `onClose` itself being called — this only gates whether
  // closing needs a confirmation prompt first, never blocks the actual
  // close once confirmed.
  const [confirmingClose, setConfirmingClose] = useState(false);

  // The X button and Escape (packages/ui's Window/focusTrap) are the ONLY
  // two ways a window closes — both route through this one onClose prop
  // (see WindowChromeHostProps), so intercepting it here is the single
  // choke point that covers both. Content reports hasUnsavedChanges via
  // useWindowUnsavedChanges; when true, closing needs a confirm step first
  // instead of silently discarding whatever's pending (e.g. an unsaved
  // Character Sheet edit).
  function handleCloseRequest() {
    if (hasUnsavedChanges) {
      setConfirmingClose(true);
    } else {
      onClose();
    }
  }

  const handleCloseRequestRef = useRef(handleCloseRequest);
  useEffect(() => {
    handleCloseRequestRef.current = handleCloseRequest;
  });
  useEffect(
    () => onRegisterCloseRequest?.(() => handleCloseRequestRef.current()),
    [onRegisterCloseRequest],
  );

  // A kept-mounted window being minimized becomes hidden and inert while it
  // still holds focus, which then fell to <body>. Hand it to the window's
  // own taskbar button instead — where minimize sent the window — so the
  // keyboard user can bring it straight back. (No taskbar, as on mobile:
  // leave it.)
  const wrapperRef = useRef<HTMLDivElement>(null);
  const wasHiddenRef = useRef(hidden);
  useLayoutEffect(() => {
    const becameHidden = hidden && !wasHiddenRef.current;
    wasHiddenRef.current = hidden;
    if (!becameHidden || !windowId) {
      return;
    }
    const active = document.activeElement;
    const focusWasHere =
      active === null ||
      active === document.body ||
      Boolean(wrapperRef.current?.contains(active));
    if (!focusWasHere) {
      return;
    }
    const taskButton = Array.from(
      document.querySelectorAll<HTMLElement>("[data-task-window-id]"),
    ).find((button) => button.dataset.taskWindowId === windowId);
    taskButton?.focus();
  }, [hidden, windowId]);

  return (
    // One stable wrapper either way, so minimizing a kept window hides it
    // rather than remounting it (which is exactly what it exists to avoid).
    // `display: contents` keeps it out of the board's layout while shown;
    // `hidden` falls back to the UA's display:none.
    <div
      ref={wrapperRef}
      data-window-id={windowId}
      hidden={hidden}
      inert={hidden}
      style={hidden ? undefined : { display: "contents" }}
    >
      <Window
        {...windowProps}
        onClose={handleCloseRequest}
        isLoading={isLoading}
        onRefresh={onRefresh}
        titleBarActions={titleBarAction}
      >
        {/* Scoped per window: the desktop shell renders arbitrary content
            here — plugin-contributed sheets, a Leaflet map, a graph — and
            without a boundary one of them throwing during render unmounts
            the entire React tree, blanking every other open window along
            with it. Keyed on the title so reopening a window that broke
            starts clean rather than showing the previous error. */}
        <ErrorBoundary
          resetKey={windowProps.title}
          fallback={(error, reset) => (
            <ShellErrorFallback noun="window" error={error} onRetry={reset} />
          )}
        >
          <WindowChromeContext.Provider value={chromeApi}>
            {children}
          </WindowChromeContext.Provider>
        </ErrorBoundary>
      </Window>
      {/* Mounted only while it's actually being asked. Rendered
          unconditionally, every open window carried a closed <dialog> and its
          contents — heading, copy, two buttons — in the DOM and re-rendered
          them along with the window's chrome, for a prompt that appears at
          most one at a time. */}
      {confirmingClose ? (
        <Modal open onClose={() => setConfirmingClose(false)}>
          <h2>Unsaved changes</h2>
          <p>
            This window has unsaved changes. Close it anyway and discard them?
          </p>
          <FormActions>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setConfirmingClose(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmingClose(false);
                onClose();
              }}
            >
              Discard & close
            </Button>
          </FormActions>
        </Modal>
      ) : null}
    </div>
  );
}
