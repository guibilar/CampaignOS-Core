import { useEffect, useRef } from "react";
import type { KeyboardEvent, RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  // A <details> disclosure's <summary> is focusable by default, and so are
  // these. Missing from the list, a focused one read as "outside the trap" and
  // Tab from it wrapped to the window's first control, so nothing after an
  // open disclosure (RelationshipFormWindow's visibility section, its Save
  // button) could be reached forwards.
  "summary",
  "[contenteditable]:not([contenteditable='false'])",
  "audio[controls]",
  "video[controls]",
  "iframe",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

// The selector alone over-matches: `button:not([disabled])` also takes a
// `tabIndex={-1}` button (Tabs' inactive tabs), and `input` takes the
// display:none file input a FilePickerButton renders. Either one at the end
// of the list means Tab from the real last control never sees `active ===
// last` and walks out of the window; at the start, initial focus lands on
// something that cannot hold it.
//
// Checking the element's own computed display wasn't enough either: a button
// inside a closed <dialog> (Modal keeps its dialog mounted while closed — the
// Members window's invite dialog sits at the end of its body), a collapsed
// <details>, or any display:none ancestor still computes as displayed itself,
// yet can't take focus. It became the trap's `last`, and Tab from the real
// last control walked out of the window.
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (element) => element.tabIndex >= 0 && isRendered(element, container),
  );
}

function isRendered(element: HTMLElement, container: HTMLElement): boolean {
  if (element.closest("[hidden], [inert]")) {
    return false;
  }
  const dialog = element.closest("dialog");
  if (dialog && !dialog.hasAttribute("open")) {
    return false;
  }
  const details = element.closest("details");
  if (details && !details.hasAttribute("open") && !element.closest("summary")) {
    return false;
  }
  // Real browsers answer the whole question in one call; jsdom (tests) has
  // no layout and no checkVisibility, so walk the ancestors' computed
  // display there instead.
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility();
  }
  for (
    let node: Element | null = element;
    node && node !== container.parentElement;
    node = node.parentElement
  ) {
    if (getComputedStyle(node).display === "none") {
      return false;
    }
  }
  return true;
}

function isInsideOpenDialog(
  target: EventTarget | null,
  container: HTMLElement | null,
): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  const dialog = target.closest("dialog");
  // Only a dialog nested in this trap's container: a trap whose own root is
  // (or sits inside) a dialog still governs its own keys.
  return (
    dialog !== null &&
    dialog.hasAttribute("open") &&
    container !== null &&
    container !== dialog &&
    container.contains(dialog)
  );
}

// Recovers the keyboard/focus behavior a native <dialog> (and therefore
// Modal) gets for free but a plain positioned div doesn't (KAN-111):
// - focus moves into the window on mount, preferring its body content over
//   title-bar chrome (Refresh/Close) so e.g. an add/edit window's first
//   field gets focus, not the Close button;
// - Tab/Shift+Tab cycles within the window instead of escaping to whatever
//   window happens to be behind it;
// - Escape closes it;
// - focus returns to whatever had it before the window opened, on close.
//
// Deliberately not a hard modal trap (pointer interaction with other
// windows is untouched) — desktop windows are non-modal by design, several
// can be open at once, so this only governs keyboard focus while this
// window has it.
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  onEscape: () => void,
  // Skips the steal-focus-on-mount / restore-on-unmount pair while still
  // keeping Escape/Tab-wrap live — for windows that are simply present as
  // part of the initial layout (nobody "opened" them, so nothing should
  // yank focus away from wherever the page naturally starts) as opposed to
  // ones a user action just opened. Callers decide which is which; see
  // DesktopBoard's autoFocus wiring.
  autoFocus = true,
) {
  const onEscapeRef = useRef(onEscape);
  useEffect(() => {
    onEscapeRef.current = onEscape;
  });

  useEffect(() => {
    if (!autoFocus) {
      return;
    }

    const container = containerRef.current;
    if (!container) {
      return;
    }

    const previouslyFocused = document.activeElement as HTMLElement | null;

    const body = container.querySelector<HTMLElement>("[data-window-body]");
    const bodyFocusable = body ? getFocusableElements(body) : [];
    const initialTarget =
      bodyFocusable[0] ?? getFocusableElements(container)[0] ?? container;
    initialTarget.focus();

    return () => {
      // Only hand focus back when it would otherwise be lost: still inside
      // this window, or already dropped to <body> because the window's DOM
      // went away. If the user has moved on to another window, closing this
      // one (a layout preset closing several at once) must not yank them
      // back. An opener that is itself gone (a start-menu row) can't take it.
      const active = document.activeElement;
      const focusLost =
        active === null ||
        active === document.body ||
        container.contains(active);
      if (focusLost && previouslyFocused?.isConnected) {
        previouslyFocused.focus?.();
      }
    };
    // Runs once on mount/unmount only — re-focusing on every re-render
    // would steal focus back from wherever the user just clicked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    // A key pressed inside an open <dialog> (a Modal rendered by this
    // window's content — a delete confirm, the image cropper) belongs to the
    // dialog. Its DOM still sits inside the window, so the event bubbles
    // here: Escape used to close the whole window along with the dialog, and
    // Tab from the dialog's last button was wrapped onto title-bar controls
    // the modal had made inert, stranding focus.
    if (isInsideOpenDialog(event.target, containerRef.current)) {
      return;
    }

    // A control inside the window that used Escape itself (a Combobox
    // closing its list, an OverflowMenu closing its panel) marks it
    // defaultPrevented; that Escape was not addressed to the window.
    if (event.key === "Escape") {
      // Escape that only cancels an IME composition belongs to the field.
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      if (event.defaultPrevented) {
        return;
      }
      event.stopPropagation();
      onEscapeRef.current();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const container = containerRef.current;
    if (!container) {
      return;
    }

    const focusable = getFocusableElements(container);
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;

    // Focus on something outside the list — the container itself, which a
    // click on the window's background focuses (it is tabIndex -1) — has no
    // neighbour inside the trap for the browser to move to, so Shift+Tab
    // left the window. Wrap it in explicitly.
    if (!focusable.includes(active as HTMLElement)) {
      event.preventDefault();
      neighbourOf(focusable, active, container, event.shiftKey).focus();
      return;
    }

    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };
}

/**
 * Where Tab should go from an element the list doesn't contain. The container
 * itself (focused by a click on the window's background) has no position, so
 * it wraps to the first or last control as before; anything else inside the
 * container moves to its neighbour in document order, so a focusable kind the
 * selector doesn't know about can't send focus back to the top.
 */
function neighbourOf(
  focusable: HTMLElement[],
  active: Element | null,
  container: HTMLElement,
  backwards: boolean,
): HTMLElement {
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!active || active === container || !container.contains(active)) {
    return backwards ? last : first;
  }
  if (backwards) {
    for (let index = focusable.length - 1; index >= 0; index -= 1) {
      if (
        focusable[index].compareDocumentPosition(active) &
        Node.DOCUMENT_POSITION_FOLLOWING
      ) {
        return focusable[index];
      }
    }
    return last;
  }
  for (const element of focusable) {
    if (
      element.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING
    ) {
      return element;
    }
  }
  return first;
}
