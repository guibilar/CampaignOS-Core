import { useState } from "react";
import type { FormEvent } from "react";
import { Check, Pencil, Trash2, X } from "lucide-react";
import {
  Button,
  EmptyState,
  Form,
  FormActions,
  FormField,
  IconButton,
  Input,
} from "@campaignos/ui";

import { MAX_LAYOUT_PRESETS } from "../hooks/useDesktopLayout";
import { useWorkspaceSaveRejection } from "../hooks/useWorkspaceStateSync";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import styles from "./LayoutPresetsWindow.module.css";

export interface LayoutPresetsWindowProps {
  onClose: () => void;
}

// Managing named layout snapshots. Replaces the window.prompt that used to be
// the whole feature: that couldn't validate a name, silently overwrote an
// existing preset, and offered no way to rename or delete one.
export function LayoutPresetsWindow({ onClose }: LayoutPresetsWindowProps) {
  const { presets, savePreset, applyPreset, renamePreset, deletePreset } =
    useDesktopWindows();
  const [name, setName] = useState("");
  // The name a save is waiting on confirmation for, when it would overwrite.
  const [overwriting, setOverwriting] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rejection = useWorkspaceSaveRejection();

  const names = Object.keys(presets);
  const atCap = names.length >= MAX_LAYOUT_PRESETS;
  const capMessage = `You can keep up to ${MAX_LAYOUT_PRESETS} saved layouts. Delete one, or save over an existing name.`;

  function commitSave(presetName: string) {
    savePreset(presetName);
    setName("");
    setOverwriting(null);
    setError(null);
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give the layout a name.");
      return;
    }
    // The old prompt-based save clobbered a same-named preset without a word.
    if (trimmed in presets) {
      setOverwriting(trimmed);
      setError(null);
      return;
    }
    // The server refuses a save past the cap — and with it everything else
    // that save carried — so a new name stops here, with a reason.
    if (atCap) {
      setError(capMessage);
      return;
    }
    commitSave(trimmed);
  }

  function startRename(presetName: string) {
    setRenaming(presetName);
    setRenameValue(presetName);
    setError(null);
  }

  function commitRename(from: string) {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setError("Give the layout a name.");
      return;
    }
    if (trimmed !== from && trimmed in presets) {
      setError(`There is already a layout called “${trimmed}”.`);
      return;
    }
    renamePreset(from, trimmed);
    setRenaming(null);
    setError(null);
  }

  return (
    <div className={styles.root}>
      <Form onSubmit={handleSave}>
        <div className={styles.saveRow}>
          <FormField
            label="Save the current layout as"
            htmlFor="layout-preset-name"
          >
            <Input
              id="layout-preset-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setOverwriting(null);
              }}
              placeholder="Combat night"
            />
          </FormField>
          <Button type="submit">Save</Button>
        </div>
        {error ? (
          <p className={styles.note} role="alert">
            {error}
          </p>
        ) : atCap ? (
          <p className={styles.note}>{capMessage}</p>
        ) : null}
        {rejection.notice ? (
          <div className={styles.confirm} role="alert">
            <p className={styles.note}>{rejection.notice}</p>
            <FormActions>
              <Button variant="secondary" onClick={rejection.dismiss}>
                Dismiss
              </Button>
            </FormActions>
          </div>
        ) : null}
      </Form>

      {overwriting ? (
        <div className={styles.confirm}>
          <p className={styles.note}>
            “{overwriting}” already exists. Replace it with the current window
            positions?
          </p>
          <FormActions>
            <Button variant="secondary" onClick={() => setOverwriting(null)}>
              Cancel
            </Button>
            <Button onClick={() => commitSave(overwriting)}>Replace</Button>
          </FormActions>
        </div>
      ) : null}

      {names.length === 0 ? (
        <EmptyState>No saved layouts yet.</EmptyState>
      ) : (
        <ul className={styles.list}>
          {names.map((presetName) => (
            <li key={presetName} className={styles.row}>
              {renaming === presetName ? (
                <>
                  <Input
                    className={styles.rename}
                    aria-label={`Rename ${presetName}`}
                    value={renameValue}
                    autoFocus
                    onChange={(event) => setRenameValue(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitRename(presetName);
                      }
                      if (event.key === "Escape") {
                        // Claimed, so the window does not close on it too.
                        event.preventDefault();
                        setRenaming(null);
                      }
                    }}
                  />
                  <div className={styles.actions}>
                    <IconButton
                      icon={Check}
                      label={`Save name for ${presetName}`}
                      onClick={() => commitRename(presetName)}
                    />
                    <IconButton
                      icon={X}
                      label="Cancel rename"
                      onClick={() => setRenaming(null)}
                    />
                  </div>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.apply}
                    onClick={() => {
                      applyPreset(presetName);
                      onClose();
                    }}
                  >
                    {presetName}
                  </button>
                  <div className={styles.actions}>
                    <IconButton
                      icon={Pencil}
                      label={`Rename ${presetName}`}
                      onClick={() => startRename(presetName)}
                    />
                    <IconButton
                      icon={Trash2}
                      label={`Delete ${presetName}`}
                      onClick={() => deletePreset(presetName)}
                    />
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Stated rather than papered over: a preset stores where windows sit,
          not what they are. A dynamic window's title and content live in
          useDesktopWindowsController, not the layout, so applying a preset
          can't bring back one that has since been closed. */}
      <p className={styles.note}>
        Layouts remember window positions and sizes. Applying one won’t reopen a
        window you’ve since closed.
      </p>
    </div>
  );
}
