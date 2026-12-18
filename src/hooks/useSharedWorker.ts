import { useCallback, useEffect, useRef, useState } from "react";
import type { HubMessage } from "../../public/workers/protocol.ts";
// Vite bundles the worker and gives back a constructor that takes the worker's name.
import HubWorker from "../../public/workers/hub.ts?sharedworker";

export type { HubMessage };
const BEAT_MS = 2000;

export type WorkerStatus = "connecting" | "connected" | "unsupported" | "error";

const obj = (d: unknown): Record<string, unknown> | null =>
  typeof d === "object" && d !== null ? (d as Record<string, unknown>) : null;
const str = (v: unknown): v is string => typeof v === "string";
const num = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const strs = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/**
 * Checks a message from the worker. Types are erased at runtime, so the data
 * is validated before it is trusted. Returns null for anything unexpected.
 */
export function parseHub(data: unknown): HubMessage | null {
  const m = obj(data);
  if (!m || !str(m.type)) return null;
  switch (m.type) {
    case "welcome": {
      const feed = obj(m.feed);
      if (
        str(m.workerId) &&
        num(m.startedAt) &&
        num(m.counter) &&
        num(m.tickets) &&
        feed &&
        num(feed.n) &&
        num(feed.price) &&
        num(feed.opened) &&
        strs(m.ids) &&
        num(m.byBye) &&
        num(m.byTimeout) &&
        num(m.rejected) &&
        num(m.connectionsEver)
      )
        return {
          type: "welcome",
          workerId: m.workerId,
          startedAt: m.startedAt,
          counter: m.counter,
          tickets: m.tickets,
          feed: { n: feed.n, price: feed.price, opened: feed.opened },
          ids: m.ids,
          byBye: m.byBye,
          byTimeout: m.byTimeout,
          rejected: m.rejected,
          connectionsEver: m.connectionsEver,
        };
      return null;
    }
    case "peers":
      return strs(m.ids) && num(m.byBye) && num(m.byTimeout)
        ? { type: "peers", ids: m.ids, byBye: m.byBye, byTimeout: m.byTimeout }
        : null;
    case "chat":
      return str(m.from) && str(m.text) && m.text.length <= 200
        ? { type: "chat", from: m.from, text: m.text }
        : null;
    case "counter":
      return num(m.value) && str(m.by)
        ? { type: "counter", value: m.value, by: m.by }
        : null;
    case "ticket":
      return num(m.n) ? { type: "ticket", n: m.n } : null;
    case "tickets":
      return num(m.last) ? { type: "tickets", last: m.last } : null;
    case "tick":
      return num(m.n) && num(m.price) && num(m.opened)
        ? { type: "tick", n: m.n, price: m.price, opened: m.opened }
        : null;
    case "pong":
      return num(m.t) ? { type: "pong", t: m.t } : null;
    case "rejected":
      return str(m.reason) && num(m.total)
        ? { type: "rejected", reason: m.reason, total: m.total }
        : null;
    case "burst":
      return str(m.from) &&
        str(m.runId) &&
        num(m.seq) &&
        num(m.total) &&
        num(m.bytes) &&
        num(m.sentAt) &&
        str(m.payload)
        ? {
            type: "burst",
            from: m.from,
            runId: m.runId,
            seq: m.seq,
            total: m.total,
            bytes: m.bytes,
            sentAt: m.sentAt,
            payload: m.payload,
          }
        : null;
    case "end":
      return str(m.from) && str(m.runId) && num(m.total)
        ? { type: "end", from: m.from, runId: m.runId, total: m.total }
        : null;
    case "report":
      return str(m.from) && str(m.runId) && obj(m.stats)
        ? { type: "report", from: m.from, runId: m.runId, stats: m.stats }
        : null;
    default:
      return null;
  }
}

/**
 * Connects to the shared worker for the lifetime of the component.
 *
 * The browser gives no signal when a tab disappears, so the hook does the
 * bookkeeping for the worker: "hello" when it connects, a "beat" every two
 * seconds, and "bye" when the page is hidden for good. After a restore from the
 * back/forward cache it says hello again.
 *
 * `stopTalking` is for the crash demo: no more beats and no goodbye, but the
 * port stays open, like a tab that froze.
 */
export function useSharedWorker(
  name: string,
  id: string,
  onMessage: (data: unknown) => void,
) {
  const [status, setStatus] = useState<WorkerStatus>(
    typeof SharedWorker === "undefined" ? "unsupported" : "connecting",
  );
  const [restores, setRestores] = useState(0);
  const portRef = useRef<MessagePort | null>(null);
  const silentRef = useRef(false);
  const handlerRef = useRef(onMessage);
  handlerRef.current = onMessage;

  useEffect(() => {
    if (typeof SharedWorker === "undefined") return;
    let worker: SharedWorker;
    try {
      // Tabs that use the same name share one worker instance.
      worker = new HubWorker({ name });
    } catch {
      setStatus("error");
      return;
    }
    worker.onerror = () => setStatus("error");
    const port = worker.port;
    portRef.current = port;
    port.onmessage = (event: MessageEvent) => {
      setStatus("connected");
      handlerRef.current(event.data);
    };
    const hello = () => port.postMessage({ type: "hello", id });
    const bye = () => {
      if (!silentRef.current) port.postMessage({ type: "bye" });
    };
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setRestores((n) => n + 1);
      if (!silentRef.current) hello();
    };
    hello();
    const beat = setInterval(() => {
      if (!silentRef.current) port.postMessage({ type: "beat" });
    }, BEAT_MS);
    window.addEventListener("pagehide", bye);
    window.addEventListener("pageshow", onShow);
    return () => {
      clearInterval(beat);
      window.removeEventListener("pagehide", bye);
      window.removeEventListener("pageshow", onShow);
      bye();
      if (!silentRef.current) port.close();
      portRef.current = null;
    };
  }, [name, id]);

  const post = useCallback(
    (message: { type: string; [key: string]: unknown }) => {
      portRef.current?.postMessage(message);
    },
    [],
  );

  const stopTalking = useCallback(() => {
    silentRef.current = true;
  }, []);

  return { post, status, restores, stopTalking };
}
