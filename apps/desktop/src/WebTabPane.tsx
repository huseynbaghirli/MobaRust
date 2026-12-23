import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";

type Props = { readonly tabId: string; readonly url: string; readonly onError: (message: string) => void };

const OVERLAY_SELECTOR = 'dialog[open], [role="menu"], .tab-context-menu, .palette-backdrop';

/** Reserves the tab's content area; the native web page is laid over it. */
export function WebTabPane({ tabId, url, onError }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const openedRef = useRef(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let frame = 0;
    let sentBounds = "";
    const measure = () => {
      const rect = host.getBoundingClientRect();
      const visible = rect.width > 8 && rect.height > 8 && !document.querySelector(OVERLAY_SELECTOR);
      return { rect, visible };
    };
    const sync = async () => {
      const { rect, visible } = measure();
      try {
        if (!openedRef.current) {
          if (!visible) return;
          openedRef.current = true;
          await invoke("web_tab_open", { tabId, url, x: rect.left, y: rect.top, width: rect.width, height: rect.height });
        }
        if (cancelled) return;
        // The page changes nearly every frame; the web page moves rarely.
        const bounds = `${rect.left},${rect.top},${rect.width},${rect.height},${visible}`;
        if (bounds === sentBounds) return;
        sentBounds = bounds;
        await invoke("web_tab_bounds", { tabId, x: rect.left, y: rect.top, width: rect.width, height: rect.height, visible });
      } catch (error) {
        openedRef.current = false;
        sentBounds = "";
        onError(String(error));
      }
    };
    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => void sync());
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(host);
    const overlays = new MutationObserver(schedule);
    overlays.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      resize.disconnect();
      overlays.disconnect();
      window.removeEventListener("resize", schedule);
      openedRef.current = false;
      void invoke("web_tab_close", { tabId }).catch(() => undefined);
    };
  }, [tabId, url, onError]);

  return <div ref={hostRef} className="web-tab-host" aria-label="Web page" />;
}
