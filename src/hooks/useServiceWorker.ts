import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ClientInfo,
  Job,
  SwMessage,
} from "../../public/workers/swProtocol";

export type { ClientInfo, Job, SwMessage };

/** The worker sits at the root of the site, so it controls every page of the test bench. */
export const SW_URL = `${import.meta.env.BASE_URL}sw.js`;
export const SW_SCOPE = import.meta.env.BASE_URL;

export type SwStatus = "unsupported" | "registering" | "ready" | "error";

const obj = (d: unknown): Record<string, unknown> | null =>
  typeof d === "object" && d !== null ? (d as Record<string, unknown>) : null;
const str = (v: unknown): v is string => typeof v === "string";
const num = (v: unknown): v is number => typeof v === "number";

function parseClients(v: unknown): ClientInfo[] | null {
  if (!Array.isArray(v)) return null;
  const out: ClientInfo[] = [];
  for (const item of v) {
    const c = obj(item);
    if (
      !c ||
      !str(c.id) ||
      !str(c.url) ||
      !str(c.visibility) ||
      typeof c.focused !== "boolean"
    )
      return null;
    out.push({
      id: c.id,
      url: c.url,
      visibility: c.visibility,
      focused: c.focused,
    });
  }
  return out;
}

function parseJob(m: Record<string, unknown>): Job | null {
  if (
    !str(m.id) ||
    !str(m.label) ||
    !num(m.progress) ||
    (m.state !== "running" && m.state !== "done")
  )
    return null;
  return { id: m.id, label: m.label, progress: m.progress, state: m.state };
}

/** Types are erased at runtime, so everything the worker sends is checked again here. */
export function parseSw(d: unknown): SwMessage | null {
  const m = obj(d);
  if (!m || !str(m.type)) return null;
  switch (m.type) {
    case "info": {
      const clients = parseClients(m.clients);
      if (
        !clients ||
        !str(m.version) ||
        !str(m.instanceId) ||
        !num(m.startedAt) ||
        !num(m.memoryCounter) ||
        !num(m.storedCounter) ||
        !str(m.you) ||
        !Array.isArray(m.jobs) ||
        !num(m.handled) ||
        !num(m.rejected)
      )
        return null;
      const jobs: Job[] = [];
      for (const item of m.jobs) {
        const job = obj(item);
        const parsed = job ? parseJob(job) : null;
        if (!parsed) return null;
        jobs.push(parsed);
      }
      return {
        type: "info",
        version: m.version,
        instanceId: m.instanceId,
        startedAt: m.startedAt,
        memoryCounter: m.memoryCounter,
        storedCounter: m.storedCounter,
        you: m.you,
        clients,
        jobs,
        handled: m.handled,
        rejected: m.rejected,
      };
    }
    case "clients": {
      const clients = parseClients(m.clients);
      return clients ? { type: "clients", clients } : null;
    }
    case "chat":
      return str(m.from) && str(m.text)
        ? { type: "chat", from: m.from, text: m.text }
        : null;
    case "counter":
      return num(m.memory) && num(m.stored) && str(m.instanceId) && str(m.by)
        ? {
            type: "counter",
            memory: m.memory,
            stored: m.stored,
            instanceId: m.instanceId,
            by: m.by,
          }
        : null;
    case "pong":
      return num(m.t) && str(m.instanceId)
        ? { type: "pong", t: m.t, instanceId: m.instanceId }
        : null;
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
      return str(m.to) && str(m.from) && str(m.runId) && obj(m.stats)
        ? {
            type: "report",
            to: m.to,
            from: m.from,
            runId: m.runId,
            stats: m.stats,
          }
        : null;
    case "job": {
      const job = parseJob(m);
      return job ? { type: "job", ...job } : null;
    }
    case "reloading":
      return num(m.count) ? { type: "reloading", count: m.count } : null;
    case "reload":
      return { type: "reload" };
    default:
      return null;
  }
}

/**
 * Registers the service worker and passes its messages on. `controlled` tells
 * whether this page is controlled by the worker: a page that was loaded before
 * the worker took over, or with a forced reload, is not, and then has no
 * `navigator.serviceWorker.controller` to talk to.
 */
export function useServiceWorker(onMessage: (msg: SwMessage) => void) {
  const supported =
    typeof navigator !== "undefined" && "serviceWorker" in navigator;
  const [status, setStatus] = useState<SwStatus>(
    supported ? "registering" : "unsupported",
  );
  const [controlled, setControlled] = useState(
    supported && navigator.serviceWorker.controller !== null,
  );
  const handlerRef = useRef(onMessage);
  handlerRef.current = onMessage;
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    if (!supported) return;
    const container = navigator.serviceWorker;
    const listener = (event: MessageEvent) => {
      const msg = parseSw(event.data);
      if (msg) handlerRef.current(msg);
    };
    const onController = () => setControlled(container.controller !== null);
    container.addEventListener("message", listener);
    container.addEventListener("controllerchange", onController);
    container.startMessages(); // needed when listening with addEventListener
    let alive = true;

    container
      .register(SW_URL, { scope: SW_SCOPE, updateViaCache: "none" })
      .then(() => container.ready)
      .then((registration) => {
        if (!alive) return;
        registrationRef.current = registration;
        setControlled(container.controller !== null);
        setStatus("ready");
      })
      .catch(() => {
        if (alive) setStatus("error");
      });

    return () => {
      alive = false;
      container.removeEventListener("message", listener);
      container.removeEventListener("controllerchange", onController);
    };
  }, [supported]);

  /** Sends a message to the worker. A stopped worker is started for it. */
  const post = useCallback(
    (
      message: { type: string; [key: string]: unknown },
      transfer: Transferable[] = [],
    ) => {
      const target =
        navigator.serviceWorker.controller ??
        registrationRef.current?.active ??
        null;
      if (!target) return false;
      target.postMessage(message, transfer);
      return true;
    },
    [],
  );

  return { supported, status, controlled, post };
}
