import { useCallback, useEffect, useState } from "react";
import { readUiPref, writeUiPref } from "./workspace-layout";
import { parseBookmarks, type WebBookmark } from "./web-bookmarks";

const PREF_KEY = "webBookmarks";
const CHANGED_EVENT = "mobarust-web-bookmarks-changed";

/** Appends a saved web page and tells every open list to reload. */
export function addWebBookmark(bookmark: WebBookmark): void {
  writeUiPref(PREF_KEY, JSON.stringify([...parseBookmarks(readUiPref(PREF_KEY)), bookmark]));
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

export function useWebBookmarks(): { bookmarks: WebBookmark[]; save: (next: WebBookmark[]) => void } {
  const [bookmarks, setBookmarks] = useState<WebBookmark[]>(() => parseBookmarks(readUiPref(PREF_KEY)));
  useEffect(() => {
    const reload = () => setBookmarks(parseBookmarks(readUiPref(PREF_KEY)));
    window.addEventListener(CHANGED_EVENT, reload);
    return () => window.removeEventListener(CHANGED_EVENT, reload);
  }, []);
  const save = useCallback((next: WebBookmark[]) => {
    writeUiPref(PREF_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(CHANGED_EVENT));
  }, []);
  return { bookmarks, save };
}
