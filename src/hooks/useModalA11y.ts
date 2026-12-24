import { useEffect, useRef } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalA11yOptions {
  /** Called on Escape. */
  onClose: () => void;
  /** Accessible name of the dialog (already translated by the caller). */
  label?: string;
}

/**
 * Focus management shared by the modals: marks the card as a dialog, moves the
 * focus inside, keeps Tab/Shift+Tab cycling within it, closes on Escape and
 * gives the focus back to whatever was focused before.
 *
 * The hook is attached to the modal's inner card (the element with
 * `onClick={(e) => e.stopPropagation()}`), not to the backdrop, so screen
 * readers announce the panel instead of the whole overlay.
 */
export function useModalA11y({ onClose, label }: ModalA11yOptions) {
  const ref = useRef<HTMLDivElement>(null);
  // Keep the latest callback without re-running the mount effect (a changing
  // onClose identity would otherwise steal the focus on every render).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const previous = document.activeElement as HTMLElement | null;

    const focusables = () =>
      Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === node
      );

    const first = focusables()[0];
    (first ?? node).focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === firstItem || document.activeElement === node)) {
        event.preventDefault();
        lastItem.focus({ preventScroll: true });
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus({ preventScroll: true });
      }
    };

    // Listen on window: a real Escape bubbles up to it, and so do synthetic
    // events dispatched by the harness.
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      // Restore after the dialog subtree is really gone. The opener may be a
      // menu item that React unmounts in the same commit: an element that is
      // detached (or hidden) is not a valid target, so fall back to the element
      // marked as the return point (the menu button), never to the body.
      const restoreFocus = () => {
        const usable = previous && previous.isConnected && previous.offsetParent !== null;
        const target = usable
          ? previous
          : document.querySelector<HTMLElement>('[data-modal-return]');
        target?.focus({ preventScroll: true });
      };
      restoreFocus();
      window.setTimeout(restoreFocus, 60);
    };
  }, []);

  return {
    ref,
    dialogProps: {
      role: 'dialog' as const,
      'aria-modal': true as const,
      ...(label ? { 'aria-label': label } : {}),
    },
  };
}
