import { useCallback, useRef, useState } from "react";
import {
  storageGet,
  storageSet,
  useStorageEvent,
} from "../hooks/useStorageEvent";
import type { LogEntry } from "./useExampleChannel";

const short = (v: string | null) =>
  v === null ? "(nothing)" : v.length > 40 ? `${v.slice(0, 40)}…` : v;

/**
 * One localStorage key shared by every window of an example, plus a short log
 * of what this window changed and what it heard about. The value is read when
 * the window opens, so a window that opens later starts in the current state.
 * Changes from other windows arrive as `storage` events; a value that fails
 * `isValid` is rejected and the current value stays.
 */
export function useExampleStorage(
  key: string,
  fallback: string,
  isValid: (raw: string) => boolean = () => true,
) {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [value, setValue] = useState(() => {
    const stored = storageGet(key);
    return stored !== null && isValid(stored) ? stored : fallback;
  });
  const [log, setLog] = useState<LogEntry[]>([]);
  const counter = useRef(0);

  const add = useCallback((dir: LogEntry["dir"], text: string) => {
    setLog((prev) =>
      [{ id: counter.current++, dir, text }, ...prev].slice(0, 8),
    );
  }, []);

  useStorageEvent((event) => {
    if (event.key === null) {
      setValue(fallback);
      add("received", "storage was cleared");
      return;
    }
    if (event.key !== key) return;
    const change = `${short(event.oldValue)} → ${short(event.newValue)}`;
    if (event.newValue === null) {
      setValue(fallback);
      add("received", `${key} removed`);
    } else if (isValid(event.newValue)) {
      setValue(event.newValue);
      add("received", `${key}: ${change}`);
    } else {
      add("rejected", `${key}: ${change} (not a valid value)`);
    }
  });

  const write = useCallback(
    (next: string) => {
      const error = storageSet(key, next);
      // This window gets no event for its own change, so it updates itself.
      setValue(next);
      add(
        "sent",
        error ? `${key}: save failed (${error})` : `${key} = ${short(next)}`,
      );
    },
    [key, add],
  );

  return { tabId, value, write, log };
}
