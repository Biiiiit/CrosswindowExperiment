import { useEffect, useRef } from "react";

/**
 * Calls `onChange` for every `storage` event caused by localStorage, for the
 * lifetime of the component. Remember what the browser guarantees:
 * - the event only fires in OTHER documents of the same origin, never in the
 *   document that made the change;
 * - it only fires when the value really changed;
 * - `newValue` is null when a key was removed, and `key` is null when
 *   localStorage.clear() was called.
 */
export function useStorageEvent(onChange: (event: StorageEvent) => void) {
  const handlerRef = useRef(onChange);
  handlerRef.current = onChange;

  useEffect(() => {
    const listener = (event: StorageEvent) => {
      try {
        if (event.storageArea !== localStorage) return; // ignore sessionStorage
      } catch {
        return; // storage is blocked in this context
      }
      handlerRef.current(event);
    };
    window.addEventListener("storage", listener);
    return () => window.removeEventListener("storage", listener);
  }, []);
}

/** Reads a key. Returns null when the key is missing or storage is unavailable. */
export function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Writes a key. Returns the name of the error when it failed (for example
 * "QuotaExceededError"), or null on success. The call is synchronous: the
 * page cannot do anything else until it returns.
 */
export function storageSet(key: string, value: string): string | null {
  try {
    localStorage.setItem(key, value);
    return null;
  } catch (error) {
    return error instanceof Error ? error.name : "Error";
  }
}

export function storageRemove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

/** All keys that start with `prefix`. */
export function storageKeys(prefix: string): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
  } catch {
    /* storage unavailable */
  }
  return keys;
}
