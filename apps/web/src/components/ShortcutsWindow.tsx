import { Fragment } from "react";

import { SHORTCUT_GROUPS, SHORTCUTS, shortcutKeys } from "../lib/shortcuts";
import styles from "./ShortcutsWindow.module.css";

// The shell's keyboard shortcuts, rendered straight from the table the
// handler matches against (lib/shortcuts.ts) so this can't list a binding
// that doesn't fire or miss one that does.
export function ShortcutsWindow() {
  return (
    <div className={styles.root}>
      {SHORTCUT_GROUPS.map((group) => {
        const rows = SHORTCUTS.filter((shortcut) => shortcut.group === group);
        if (rows.length === 0) {
          return null;
        }

        return (
          <section key={group} className={styles.group}>
            <h3 className={styles.groupLabel}>{group}</h3>
            <ul className={styles.list}>
              {rows.map((shortcut) => (
                <li key={shortcut.id} className={styles.row}>
                  <span>{shortcut.label}</span>
                  {/* aria-label carries the readable form because a screen
                      reader announcing the <kbd> runs would otherwise read
                      "Alt Left arrow" as two unrelated words. */}
                  <span
                    className={styles.keys}
                    aria-label={shortcutKeys(shortcut).join(" plus ")}
                  >
                    {shortcutKeys(shortcut).map((key, index) => (
                      <Fragment key={key}>
                        {index > 0 ? (
                          <span className={styles.plus} aria-hidden="true">
                            +
                          </span>
                        ) : null}
                        <kbd className={styles.key} aria-hidden="true">
                          {key}
                        </kbd>
                      </Fragment>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <p className={styles.note}>
        Window shortcuts act on the window in front. They stand down while
        you’re typing in a field.
      </p>
    </div>
  );
}
