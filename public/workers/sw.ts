// Service worker of the test bench, used as a message hub between windows.
//
// It has no fetch handler, so it never touches the network traffic of the site.
// The browser may stop it whenever it is idle and start it again for the next
// message, so everything it only keeps in memory can disappear at any moment.
// That is why this file keeps one counter in memory and one in IndexedDB.
//
// Vite compiles this file to /sw.js (see vite.config.ts): a service worker
// can only control the pages below its own URL, so it has to sit at the root.
// It is type checked on its own with src/workers/tsconfig.json.
//
// Protocol:
//   window -> worker: info, bye, count, ping, chat, burst, end, report,
//                     job-start, reload-all
//   worker -> window: see SwMessage in swProtocol.ts

import type { ClientInfo, Job, SwMessage } from "./swProtocol";

const scope = self as unknown as ServiceWorkerGlobalScope;

const VERSION = "1";
// New for every start of the worker. When it changes, the browser has restarted the worker.
const instanceId = Math.random().toString(36).slice(2, 8);
const startedAt = Date.now();
const JOB_STEPS = 10;
const JOB_STEP_MS = 400;

const state = { memoryCounter: 0, handled: 0, rejected: 0 };
const jobs = new Map<string, Job>();

const isString = (v: unknown): v is string => typeof v === "string";
const isNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- the counter that survives a restart --------------------------------------

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("poc-service-worker", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("kv");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readStored(): Promise<number> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const get = db.transaction("kv").objectStore("kv").get("counter");
    get.onsuccess = () => {
      db.close();
      resolve(isNumber(get.result) ? get.result : 0);
    };
    get.onerror = () => reject(get.error);
  });
}

/** Reads and writes in one transaction, so two windows cannot get the same number. */
async function bumpStored(): Promise<number> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    const store = tx.objectStore("kv");
    let next = 0;
    const get = store.get("counter");
    get.onsuccess = () => {
      next = (isNumber(get.result) ? get.result : 0) + 1;
      store.put(next, "counter");
    };
    tx.oncomplete = () => {
      db.close();
      resolve(next);
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// --- talking to the windows ---------------------------------------------------

/** The worker needs no list of its own: the browser knows which windows are open. */
async function windows(): Promise<WindowClient[]> {
  const all = await scope.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  return all as WindowClient[];
}

const describe = (c: WindowClient): ClientInfo => ({
  id: c.id,
  url: c.url,
  visibility: c.visibilityState,
  focused: c.focused,
});

async function broadcast(message: SwMessage, exceptId?: string) {
  for (const c of await windows())
    if (c.id !== exceptId) c.postMessage(message);
}

async function buildInfo(source: Client | null): Promise<SwMessage> {
  return {
    type: "info",
    version: VERSION,
    instanceId,
    startedAt,
    memoryCounter: state.memoryCounter,
    storedCounter: await readStored(),
    you: source?.id ?? "",
    clients: (await windows()).map(describe),
    jobs: [...jobs.values()],
    handled: state.handled,
    rejected: state.rejected,
  };
}

// --- background jobs ----------------------------------------------------------

/**
 * Runs for a few seconds and tells every window how far it is. The message
 * handler hands the promise to event.waitUntil, which keeps the worker alive
 * until the job is done, even when the window that started it has closed.
 */
async function runJob(id: string, label: string) {
  const job: Job = { id, label, progress: 0, state: "running" };
  jobs.set(id, job);
  if (jobs.size > 20) jobs.delete(jobs.keys().next().value as string);
  await broadcast({ type: "job", ...job });
  for (let step = 1; step <= JOB_STEPS; step++) {
    await sleep(JOB_STEP_MS);
    job.progress = Math.round((step / JOB_STEPS) * 100);
    if (step === JOB_STEPS) job.state = "done";
    await broadcast({ type: "job", ...job });
  }
}

// --- handling messages --------------------------------------------------------

async function handle(event: ExtendableMessageEvent) {
  state.handled++;
  const source = event.source instanceof Client ? event.source : null;
  const reply = (message: SwMessage) => {
    // A message that came with a port is answered on that port.
    const port = event.ports[0];
    if (port) port.postMessage(message);
    else source?.postMessage(message);
  };
  const refuse = (reason: string) => {
    state.rejected++;
    reply({ type: "rejected", reason, total: state.rejected });
  };

  // Any script of this origin can reach the worker, so every message is checked.
  const data: unknown = event.data;
  if (!isObject(data) || !isString(data.type)) return refuse("not a message");

  switch (data.type) {
    case "info": {
      reply(await buildInfo(source));
      if (data.announce === true) {
        // A window that opens is the only moment the others hear about it.
        await broadcast(
          { type: "clients", clients: (await windows()).map(describe) },
          source?.id,
        );
      }
      return;
    }
    case "bye": {
      // The worker gets no event when a window closes, so a window says goodbye itself.
      const left = (await windows())
        .filter((c) => c.id !== source?.id)
        .map(describe);
      await broadcast({ type: "clients", clients: left }, source?.id);
      return;
    }
    case "count": {
      state.memoryCounter++;
      const stored = await bumpStored();
      await broadcast({
        type: "counter",
        memory: state.memoryCounter,
        stored,
        instanceId,
        by: source?.id.slice(0, 6) ?? "",
      });
      return;
    }
    case "ping":
      if (!isNumber(data.t)) return refuse("ping needs a number");
      return reply({ type: "pong", t: data.t, instanceId });
    case "chat":
      if (
        !isString(data.from) ||
        !isString(data.text) ||
        data.text.length > 200
      )
        return refuse(
          "chat needs a sender and a text of at most 200 characters",
        );
      return broadcast(
        { type: "chat", from: data.from, text: data.text },
        source?.id,
      );
    case "burst":
      if (
        !isString(data.from) ||
        !isString(data.runId) ||
        !isNumber(data.seq) ||
        !isNumber(data.total) ||
        !isNumber(data.bytes) ||
        !isNumber(data.sentAt) ||
        !isString(data.payload)
      )
        return refuse("burst message is incomplete");
      return broadcast(
        {
          type: "burst",
          from: data.from,
          runId: data.runId,
          seq: data.seq,
          total: data.total,
          bytes: data.bytes,
          sentAt: data.sentAt,
          payload: data.payload,
        },
        source?.id,
      );
    case "end":
      if (
        !isString(data.from) ||
        !isString(data.runId) ||
        !isNumber(data.total)
      )
        return refuse("end message is incomplete");
      return broadcast(
        { type: "end", from: data.from, runId: data.runId, total: data.total },
        source?.id,
      );
    case "report":
      if (
        !isString(data.to) ||
        !isString(data.from) ||
        !isString(data.runId) ||
        !isObject(data.stats)
      )
        return refuse("report message is incomplete");
      // The worker does not know the tab ids, so every window gets it and the right one keeps it.
      return broadcast(
        {
          type: "report",
          to: data.to,
          from: data.from,
          runId: data.runId,
          stats: data.stats,
        },
        source?.id,
      );
    case "reload-all": {
      const all = await windows();
      reply({ type: "reloading", count: all.length });
      for (const c of all) {
        try {
          // Only a service worker can do this: send a window to a URL by itself.
          await c.navigate(c.url);
        } catch {
          c.postMessage({ type: "reload" } satisfies SwMessage); // not allowed for this window
        }
      }
      return;
    }
    default:
      return refuse("unknown message type");
  }
}

// One message at a time, so the order in which the windows sent them is kept.
let queue: Promise<void> = Promise.resolve();

scope.addEventListener("message", (event: ExtendableMessageEvent) => {
  const data: unknown = event.data;
  if (isObject(data) && data.type === "job-start") {
    // Starts at once and in parallel, because a job takes seconds.
    // waitUntil has to be called while the event is being handled.
    if (
      isString(data.id) &&
      data.id.length <= 32 &&
      isString(data.label) &&
      data.label.length <= 60
    ) {
      state.handled++;
      event.waitUntil(runJob(data.id, data.label));
      return;
    }
  }
  queue = queue.then(() => handle(event)).catch(() => undefined);
  event.waitUntil(queue);
});

scope.addEventListener("install", () => {
  void scope.skipWaiting(); // do not wait for old tabs to close
});

scope.addEventListener("activate", (event: ExtendableEvent) => {
  // Take control of the windows that are already open, so they can talk to the worker at once.
  event.waitUntil(scope.clients.claim());
});
