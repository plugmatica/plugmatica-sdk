import * as React from "react";

/** Focus restoration for controlled overlays that do not use a Radix Trigger. */
export function useOverlayFocus(
  open: boolean,
  returnFocusRef?: React.RefObject<HTMLElement | null>,
) {
  const opener = React.useRef<HTMLElement | null>(null);
  const wasOpen = React.useRef(false);
  React.useEffect(() => {
    if (open && !wasOpen.current && typeof document !== "undefined") {
      // onOpenAutoFocus captures earlier; this is only a fallback.
      opener.current ??=
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    wasOpen.current = open;
  }, [open]);
  return {
    onOpenAutoFocus: () => {
      opener.current =
        typeof document !== "undefined" &&
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    },
    onCloseAutoFocus: (event: Event) => {
      // A supplied row trigger can disappear after a successful destructive action.
      // Prefer a connected explicit target; otherwise restore the actual opener.
      const preferred = returnFocusRef?.current;
      const target = preferred?.isConnected ? preferred : opener.current;
      opener.current = null;
      if (target?.isConnected) {
        event.preventDefault();
        target.focus();
      }
    },
  };
}
