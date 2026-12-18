// Shared worker of the test bench. The browser starts ONE instance for every
// combination of origin, script URL and name, and every tab that asks for it
// connects through its own MessagePort.
//
// Vite bundles this file (import HubWorker from "./hub.ts?sharedworker"), so it
// can share types with the app. It is type checked on its own with
// src/workers/tsconfig.json, because a worker has other globals than a page.
//
// Protocol (all messages are objects with a "type"):
//   tab -> worker: hello, beat, bye, chat, counter-add, ticket, ping, burst, end, report
//   worker -> tab: see HubMessage in protocol.ts

import type { HubMessage } from "./protocol";

const scope = self as unknown as SharedWorkerGlobalScope;

const workerId = Math.random().toString(36).slice(2, 8);
const startedAt = Date.now();
const BEAT_TIMEOUT_MS = 6000; // a port that stays silent this long is treated as gone
const FEED_MS = 1000;

interface Client {
  id: string;
  lastBeat: number;
}

/** The worker gets no event when a tab closes, so it keeps its own list of ports. */
const clients = new Map<MessagePort, Client>();

const state = {
  counter: 0, // shared state that lives outside every tab
  tickets: 0,
  feedN: 0,
  price: 100,
  feedOpened: 0, // how many times the one shared "connection" was opened
  byBye: 0, // ports removed because the tab said goodbye
  byTimeout: 0, // ports removed because the heartbeat stopped
  rejected: 0,
  connectionsEver: 0,
};
let feedTimer: ReturnType<typeof setInterval> | null = null;

const isString = (v: unknown): v is string => typeof v === "string";
const isNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

function send(port: MessagePort, message: HubMessage) {
  try {
    port.postMessage(message);
  } catch {
    // the port is gone
  }
}

function broadcast(message: HubMessage, except?: MessagePort) {
  for (const port of clients.keys()) if (port !== except) send(port, message);
}

const ids = () => [...clients.values()].map((c) => c.id).sort();

function announcePeers() {
  broadcast({
    type: "peers",
    ids: ids(),
    byBye: state.byBye,
    byTimeout: state.byTimeout,
  });
}

// A stand-in for one expensive connection (a WebSocket, for example) that all tabs share.
function startFeed() {
  if (feedTimer !== null) return;
  state.feedOpened++;
  feedTimer = setInterval(() => {
    state.feedN++;
    state.price =
      Math.round((state.price + (Math.random() - 0.5) * 2) * 100) / 100;
    broadcast({
      type: "tick",
      n: state.feedN,
      price: state.price,
      opened: state.feedOpened,
    });
  }, FEED_MS);
}

function stopFeed() {
  if (feedTimer === null) return;
  clearInterval(feedTimer);
  feedTimer = null;
}

function remove(port: MessagePort, how: "bye" | "timeout") {
  if (!clients.delete(port)) return;
  if (how === "bye") state.byBye++;
  else state.byTimeout++;
  announcePeers();
  if (clients.size === 0) stopFeed(); // the last tab is gone: close the connection
}

function reject(port: MessagePort, reason: string) {
  state.rejected++;
  send(port, { type: "rejected", reason, total: state.rejected });
}

function welcome(port: MessagePort) {
  send(port, {
    type: "welcome",
    workerId,
    startedAt,
    counter: state.counter,
    tickets: state.tickets,
    feed: { n: state.feedN, price: state.price, opened: state.feedOpened },
    ids: ids(),
    byBye: state.byBye,
    byTimeout: state.byTimeout,
    rejected: state.rejected,
    connectionsEver: state.connectionsEver,
  });
}

function handle(port: MessagePort, data: unknown) {
  // Any script of this origin can reach the worker, so every message is checked.
  if (!isObject(data) || !isString(data.type))
    return reject(port, "not a message");

  if (data.type === "hello") {
    if (!isString(data.id) || !/^[a-z0-9]{1,16}$/.test(data.id))
      return reject(port, "hello needs a short id");
    clients.set(port, { id: data.id, lastBeat: Date.now() });
    startFeed();
    welcome(port);
    announcePeers();
    return;
  }

  const client = clients.get(port);
  if (!client) return reject(port, "send hello first");
  client.lastBeat = Date.now(); // every message is a sign of life

  switch (data.type) {
    case "beat":
      return;
    case "bye":
      return remove(port, "bye");
    case "chat":
      if (!isString(data.text) || data.text.length > 200)
        return reject(port, "chat needs a text of at most 200 characters");
      return broadcast(
        { type: "chat", from: client.id, text: data.text },
        port,
      );
    case "counter-add":
      state.counter++;
      return broadcast({
        type: "counter",
        value: state.counter,
        by: client.id,
      });
    case "ticket":
      // One thread handles one message at a time, so two tabs can never get the same number.
      state.tickets++;
      send(port, { type: "ticket", n: state.tickets });
      return broadcast({ type: "tickets", last: state.tickets }, port);
    case "ping":
      if (!isNumber(data.t)) return reject(port, "ping needs a number");
      return send(port, { type: "pong", t: data.t });
    case "burst":
      if (
        !isString(data.runId) ||
        !isNumber(data.seq) ||
        !isNumber(data.total) ||
        !isNumber(data.bytes) ||
        !isNumber(data.sentAt) ||
        !isString(data.payload)
      )
        return reject(port, "burst message is incomplete");
      return broadcast(
        {
          type: "burst",
          from: client.id,
          runId: data.runId,
          seq: data.seq,
          total: data.total,
          bytes: data.bytes,
          sentAt: data.sentAt,
          payload: data.payload,
        },
        port,
      );
    case "end":
      if (!isString(data.runId) || !isNumber(data.total))
        return reject(port, "end message is incomplete");
      return broadcast(
        { type: "end", from: client.id, runId: data.runId, total: data.total },
        port,
      );
    case "report": {
      if (!isString(data.to) || !isString(data.runId) || !isObject(data.stats))
        return reject(port, "report message is incomplete");
      for (const [target, c] of clients) {
        if (c.id === data.to)
          send(target, {
            type: "report",
            from: client.id,
            runId: data.runId,
            stats: data.stats,
          });
      }
      return;
    }
    default:
      return reject(port, "unknown message type");
  }
}

scope.onconnect = (event: MessageEvent) => {
  const port = event.ports[0];
  state.connectionsEver++;
  port.onmessage = (e: MessageEvent) => handle(port, e.data);
};

setInterval(() => {
  const cutoff = Date.now() - BEAT_TIMEOUT_MS;
  for (const [port, c] of [...clients]) {
    if (c.lastBeat < cutoff) {
      remove(port, "timeout");
      try {
        port.close();
      } catch {
        // already closed
      }
    }
  }
}, 1000);
