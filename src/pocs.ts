export type Group = "core" | "extended";

export interface Poc {
  slug: string;
  title: string;
  group: Group;
  /** Section of the research document this PoC verifies. */
  section: string;
  summary: string;
  /** Planned checks, taken from the open questions in section 8. */
  checks: string[];
}

export const pocs: Poc[] = [
  {
    slug: "post-message",
    title: "window.postMessage",
    group: "core",
    section: "3.1",
    summary: "Messaging between an opener, a popup and an iframe, including a cross-origin case.",
    checks: [
      "Delivery and order for a burst of 1,000 messages",
      "Messages from a different origin with and without origin checks",
      "Behaviour when the target window is closed",
    ],
  },
  {
    slug: "message-channel",
    title: "MessageChannel",
    group: "core",
    section: "3.2",
    summary: "A private port pair, handed over through a postMessage handshake.",
    checks: [
      "Delivery and order over a transferred port",
      "Port behaviour after the other context reloads or closes",
      "Latency for increasing payload sizes",
    ],
  },
  {
    slug: "broadcast-channel",
    title: "BroadcastChannel",
    group: "core",
    section: "3.3",
    summary: "Same-origin broadcast between tabs, windows, iframes and workers.",
    checks: [
      "Delivery to background, frozen and reloaded tabs",
      "Largest payload that still works, and its latency",
      "Behaviour in a third-party iframe under storage partitioning",
    ],
  },
  {
    slug: "storage-event",
    title: "storage event",
    group: "core",
    section: "3.4",
    summary: "Cross-tab signalling through localStorage change events.",
    checks: [
      "Delivery and order when keys are overwritten quickly",
      "Quota limits and the cost of synchronous writes",
      "State seen by a tab that opens after the change",
    ],
  },
  {
    slug: "shared-worker",
    title: "SharedWorker",
    group: "core",
    section: "3.5",
    summary: "One worker shared by all same-origin tabs, each connected through its own port.",
    checks: [
      "Same behaviour in Chromium, Firefox and WebKit",
      "Behaviour on a real Android Chrome device",
      "Port bookkeeping when tabs close, and bfcache eligibility",
    ],
  },
  {
    slug: "web-locks",
    title: "Web Locks + BroadcastChannel",
    group: "extended",
    section: "3.7",
    summary: "Leader election: one tab holds the lock and shares results with the others.",
    checks: [
      "Leader hand-over when the holding tab closes",
      "Behaviour when the leader tab is frozen",
    ],
  },
  {
    slug: "service-worker",
    title: "Service Worker messaging",
    group: "extended",
    section: "3.6",
    summary: "A service worker acting as a message hub between controlled pages.",
    checks: [
      "Messages after the worker has been stopped by the browser",
      "Latency including wake-up cost",
    ],
  },
  {
    slug: "websocket-relay",
    title: "WebSocket relay",
    group: "extended",
    section: "3.8",
    summary: "A server relay used as a reference point for the browser-only options.",
    checks: [
      "Latency compared with the browser-only mechanisms",
      "Ordering and persistence across a reconnect",
    ],
  },
];

export const findPoc = (slug: string | undefined) =>
  pocs.find((p) => p.slug === slug);
