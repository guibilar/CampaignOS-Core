import { useEffect, useId, useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cx } from "../../lib/cx";
import { Icon } from "../Icon/Icon";
import { useTabOverflow } from "./useTabOverflow";
import styles from "./Tabs.module.css";

export interface TabItem {
  id: string;
  label: ReactNode;
}

export interface TabsProps {
  items: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  children: ReactNode;
  className?: string;
}

// Item ids are caller data and can hold spaces or other characters that
// aren't valid in an id reference list (aria-controls/aria-labelledby are
// space-separated), so each is escaped into a token-safe form.
function idPart(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, (char) => `_${char.charCodeAt(0)}_`);
}

export function Tabs({
  items,
  activeId,
  onChange,
  children,
  className,
}: TabsProps) {
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const {
    ref: tablistRef,
    canScrollLeft,
    canScrollRight,
    overflowing,
    scrollBy,
    scrollHorizontally,
    onScroll,
  } = useTabOverflow([items.length]);

  // Roving tabindex: the selected tab is the one tab stop. If activeId matches
  // nothing, fall back to the first tab so the tablist stays keyboard-reachable.
  const focusableId = items.some((item) => item.id === activeId)
    ? activeId
    : items[0]?.id;

  // A vertical wheel does nothing to a horizontally scrolling strip, which is
  // how a mouse user ends up unable to reach an off-screen tab at all. Only
  // claimed while there is somewhere to scroll, so a strip that fits leaves
  // the page's own scrolling alone. Native and non-passive: React attaches
  // wheel listeners passively, so the window body scrolled along with the
  // strip because preventDefault from an onWheel prop is ignored.
  const wheelStateRef = useRef({ overflowing, scrollHorizontally });
  useEffect(() => {
    wheelStateRef.current = { overflowing, scrollHorizontally };
  });
  useEffect(() => {
    const el = tablistRef.current;
    if (!el) {
      return;
    }
    function handleWheel(event: globalThis.WheelEvent) {
      const state = wheelStateRef.current;
      if (!state.overflowing || event.deltaY === 0 || event.deltaX !== 0) {
        return;
      }
      event.preventDefault();
      state.scrollHorizontally(event.deltaY);
    }
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [tablistRef]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (items.length === 0) {
      return;
    }

    const currentIndex = items.findIndex((item) => item.id === activeId);
    let nextIndex: number;

    switch (event.key) {
      case "ArrowRight":
        nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % items.length;
        break;
      case "ArrowLeft":
        nextIndex =
          currentIndex === -1
            ? 0
            : (currentIndex - 1 + items.length) % items.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = items.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    const nextItem = items[nextIndex];
    tabRefs.current[nextIndex]?.focus();
    onChange(nextItem.id);
  }

  // Pointer-only affordances, deliberately kept out of the accessibility
  // tree: the tablist already implements the roving-tabindex + arrow-key
  // model, so a keyboard or screen-reader user reaches every tab regardless
  // of what is scrolled into view — and Left/Right there already means
  // "previous/next tab". Exposing these as two more focusable buttons would
  // add tab stops that duplicate a working interaction and, worse, give
  // Left/Right two different meanings inside one widget.
  function scrollButton(direction: -1 | 1, enabled: boolean) {
    if (!overflowing) {
      return null;
    }

    return (
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        disabled={!enabled}
        className={cx(
          styles.scrollButton,
          direction === -1 ? styles.scrollLeft : styles.scrollRight,
        )}
        onClick={() => scrollBy(direction)}
      >
        <Icon icon={direction === -1 ? ChevronLeft : ChevronRight} size={16} />
      </button>
    );
  }

  return (
    <div className={className}>
      <div className={styles.tablistRow}>
        {scrollButton(-1, canScrollLeft)}
        {/* Per the ARIA tabs pattern the tablist container itself never
            takes focus — the tab buttons inside are the tab stops, and the
            keydown here is arrow-key delegation bubbling up from them. */}
        {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
        <div
          ref={tablistRef}
          role="tablist"
          className={styles.tablist}
          data-overflowing={overflowing}
          onKeyDown={handleKeyDown}
          onScroll={onScroll}
        >
          {items.map((item, index) => {
            const selected = item.id === activeId;

            return (
              <button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${idPart(item.id)}`}
                aria-selected={selected}
                // Only the active panel is rendered, so only its tab can
                // point at it; a reference to a missing id is announced as
                // nothing at best.
                aria-controls={
                  selected ? `${baseId}-tabpanel-${idPart(item.id)}` : undefined
                }
                tabIndex={item.id === focusableId ? 0 : -1}
                className={cx(styles.tab, selected && styles.active)}
                onClick={() => onChange(item.id)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        {scrollButton(1, canScrollRight)}
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-tabpanel-${idPart(activeId)}`}
        aria-labelledby={`${baseId}-tab-${idPart(activeId)}`}
        className={styles.panel}
      >
        {children}
      </div>
    </div>
  );
}
