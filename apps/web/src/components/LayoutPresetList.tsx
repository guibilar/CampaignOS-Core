import { LayoutGrid, Save } from "lucide-react";
import { Icon } from "@campaignos/ui";

import { SectionLabel } from "./SectionLabel";
import styles from "./LayoutPresetList.module.css";

export interface LayoutPresetListProps {
  presetNames: string[];
  onApply: (name: string) => void;
  onSave: () => void;
  // Same density convention as QuickCreateActions/EntityBrowserSections:
  // MobileHome asks for "comfortable", the desktop start menu for the
  // default "compact".
  density?: "compact" | "comfortable";
}

// The "Layouts" section StartMenu and MobileHome both close with: one row
// per saved preset plus the save action. LayoutPresetsWindow is deliberately
// NOT this list — it manages presets (rename/delete/overwrite confirm), a
// superset with its own row shape.
export function LayoutPresetList({
  presetNames,
  onApply,
  onSave,
  density = "compact",
}: LayoutPresetListProps) {
  return (
    <>
      <SectionLabel>Layouts</SectionLabel>
      <ul className={styles.rows} data-density={density}>
        {presetNames.map((name) => (
          <li key={name}>
            <button
              type="button"
              className={styles.row}
              onClick={() => onApply(name)}
            >
              <Icon icon={LayoutGrid} size={14} aria-hidden="true" />
              {name}
            </button>
          </li>
        ))}
        <li>
          <button type="button" className={styles.row} onClick={onSave}>
            <Icon icon={Save} size={14} aria-hidden="true" />
            Save current layout…
          </button>
        </li>
      </ul>
    </>
  );
}
