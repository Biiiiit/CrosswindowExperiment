import { useCallback, useEffect, useRef, useState } from "react";

export type LeaderRole = "unsupported" | "waiting" | "leader" | "error";

export interface LeaderState {
  role: LeaderRole;
  /** Epoch milliseconds at which this tab was last granted the lock. */
  grantedAt: number | null;
  /** How long the last request waited for the lock, in milliseconds. */
  waitedMs: number | null;
  /** How many times this tab has become the leader. */
  led: number;
  /** How many times the lock was taken away from this tab (steal). */
  lost: number;
}

/** Epoch-based high-resolution time, comparable across tabs on one machine. */
const epoch = () => performance.timeOrigin + performance.now();

export const locksSupported = () =>
  typeof navigator !== "undefined" && "locks" in navigator;

/**
 * Leader election with a Web Lock. Every tab asks for the same exclusive lock.
 * The browser grants it to one tab and queues the others in the order they
 * asked. The lock is held for as long as the promise returned from the request
 * callback is pending, and the browser releases it by itself when the holding
 * tab closes or crashes. A frozen tab keeps it.
 *
 * `onLead` runs when this tab becomes the leader. Whatever it returns is
 * called when leadership ends, for whatever reason.
 */
export function useLeader(name: string, onLead: () => (() => void) | void) {
  const [state, setState] = useState<LeaderState>({
    role: locksSupported() ? "waiting" : "unsupported",
    grantedAt: null,
    waitedMs: null,
    led: 0,
    lost: 0,
  });
  const onLeadRef = useRef(onLead);
  onLeadRef.current = onLead;
  const roleRef = useRef<LeaderRole>(state.role);
  roleRef.current = state.role;
  const releaseRef = useRef<(() => void) | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const stealRef = useRef(false);

  useEffect(() => {
    if (!locksSupported()) return;
    let stopped = false;

    (async () => {
      while (!stopped) {
        const steal = stealRef.current;
        stealRef.current = false;
        const controller = new AbortController();
        controllerRef.current = controller;
        const asked = epoch();
        // Filled in by the lock callback, so kept in one object.
        const run = {
          granted: false,
          stop: undefined as (() => void) | undefined,
          resolve: undefined as (() => void) | undefined,
        };
        try {
          await navigator.locks.request(
            name,
            // steal and signal cannot be combined.
            steal ? { steal: true } : { signal: controller.signal },
            () =>
              new Promise<void>((resolve) => {
                run.granted = true;
                stealRef.current = false;
                run.resolve = resolve;
                releaseRef.current = resolve;
                const at = epoch();
                run.stop = onLeadRef.current() ?? undefined;
                setState((s) => ({
                  ...s,
                  role: "leader",
                  grantedAt: at,
                  waitedMs: at - asked,
                  led: s.led + 1,
                }));
              }),
          );
        } catch (error) {
          const aborted =
            error instanceof DOMException && error.name === "AbortError";
          // An abort after the grant means another tab stole the lock.
          if (run.granted && aborted && !stopped)
            setState((s) => ({ ...s, lost: s.lost + 1 }));
          if (!aborted) {
            stopped = true;
            setState((s) => ({ ...s, role: "error" }));
          }
        } finally {
          run.stop?.();
          run.resolve?.(); // frees the promise of a lock that was stolen
          // Only clear what this run set; a newer run may already have its own.
          if (releaseRef.current === run.resolve) releaseRef.current = null;
          if (controllerRef.current === controller)
            controllerRef.current = null;
          if (run.granted && !stopped)
            setState((s) => ({ ...s, role: "waiting" }));
        }
      }
    })();

    return () => {
      stopped = true;
      controllerRef.current?.abort(); // a request that is still waiting
      releaseRef.current?.(); // a lock that is held
    };
  }, [name]);

  /** Gives the lock back. The tab queues up again behind the tabs that wait. */
  const giveUp = useCallback(() => {
    releaseRef.current?.();
  }, []);

  /** Takes the lock from whoever holds it. The old holder gets an AbortError. */
  const steal = useCallback(() => {
    if (roleRef.current !== "waiting") return;
    stealRef.current = true;
    controllerRef.current?.abort(); // drops the waiting request, the loop asks again
  }, []);

  return { ...state, giveUp, steal };
}
