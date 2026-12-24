import { useEffect, useLayoutEffect, useRef } from "react";
import type {
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  SyntheticEvent,
} from "react";

import { cx } from "../../lib/cx";
import styles from "./Modal.module.css";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /**
   * Id of the element that names the dialog — usually its heading. Without
   * one a screen reader announces only "dialog", with nothing to say what it
   * is for.
   */
  labelledBy?: string;
}

export function Modal({
  open,
  onClose,
  children,
  className,
  labelledBy,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;

    if (!dialog) {
      return;
    }

    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [open]);

  // Most callers close a Modal by unmounting it rather than flipping `open`.
  // Removing an open modal <dialog> takes it out of the top layer without
  // restoring focus — only close() does that — so focus fell to <body>,
  // outside whatever window owned the dialog. A layout cleanup runs before
  // React detaches the node, while close() can still hand focus back.
  useLayoutEffect(() => {
    const dialog = ref.current;
    return () => {
      if (dialog?.open && typeof dialog.close === "function") {
        dialog.close();
      }
    };
  }, []);

  // Escape: onClose reports the user's dismissal and the parent decides. The
  // native close is suppressed so the dialog never closes behind the `open`
  // prop's back, and so no trailing "close" event exists to report twice. We
  // deliberately don't listen to "close" at all: it also fires after the
  // parent's own close(), which isn't a dismissal.
  function handleCancel(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault();
    onClose();
  }

  // Escape handled on keydown too, and stopped here: a Modal rendered inside
  // a desktop Window is still that window's DOM descendant, so the key
  // bubbled on to the window's focus trap and closed the window as well as
  // the dialog. preventDefault also suppresses the native cancel, so the
  // dismissal is reported exactly once. A control inside the dialog that
  // already used Escape (a Combobox closing its list) marks it
  // defaultPrevented and is left alone.
  function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Escape") {
      return;
    }
    // Escape that only cancels an IME composition belongs to the field.
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    event.stopPropagation();
    if (event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    onClose();
  }

  // A click whose press and release land on different elements is
  // dispatched to their nearest common ancestor — the <dialog> itself — so
  // the target check alone read a drag that merely ENDED on the backdrop
  // (panning the image cropper, selecting text in a field) as a backdrop
  // click and closed the modal. The press has to have started there too.
  const pressStartedOnBackdropRef = useRef(false);

  function handleBackdropMouseDown(event: MouseEvent<HTMLDialogElement>) {
    pressStartedOnBackdropRef.current = event.target === ref.current;
  }

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    const startedOnBackdrop = pressStartedOnBackdropRef.current;
    pressStartedOnBackdropRef.current = false;
    if (event.target === ref.current && startedOnBackdrop) {
      onClose();
    }
  }

  return (
    // Backdrop click-to-close is pointer-only by design; the keyboard path
    // is Escape, handled by onKeyDown/onCancel above.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      className={cx(styles.modal, className)}
      aria-labelledby={labelledBy}
      onCancel={handleCancel}
      onKeyDown={handleKeyDown}
      onMouseDown={handleBackdropMouseDown}
      onClick={handleBackdropClick}
    >
      <div className={styles.content}>{children}</div>
    </dialog>
  );
}
