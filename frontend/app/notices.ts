import { useEffect, useSyncExternalStore } from "react";

export type NoticeTone = "info" | "warning" | "danger";

export type ErrorNotice = {
  id: string;
  tone: NoticeTone;
  title: string;
  message: string;
  time: number;
  unread: boolean;
};

/** Session memory only: error text is never written to browser storage. */
let notices: ErrorNotice[] = [];
const listeners = new Set<() => void>();

function publish(next: ErrorNotice[]) {
  notices = next;
  for (const listener of listeners) listener();
}

/** A repeated error moves to the top; polling cannot make it unread again. */
export function recordNotice(tone: NoticeTone, title: string, message: string) {
  const id = `${title}\n${message}`;
  const unread = notices.find((notice) => notice.id === id)?.unread ?? true;
  publish(
    [
      { id, tone, title, message, time: Date.now(), unread },
      ...notices.filter((notice) => notice.id !== id),
    ].slice(0, 20),
  );
}

export function markNoticesRead() {
  if (notices.some((notice) => notice.unread)) {
    publish(notices.map((notice) => ({ ...notice, unread: false })));
  }
}

export const clearNotices = () => publish([]);
export const getNotices = () => notices;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useNotices() {
  return useSyncExternalStore(subscribe, getNotices, getNotices);
}

export function useErrorNotice(
  tone: NoticeTone,
  title: string,
  message: string | null | undefined,
) {
  useEffect(() => {
    if (message) recordNotice(tone, title, message);
  }, [tone, title, message]);
}
