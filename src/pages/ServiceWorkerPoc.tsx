import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  newRun,
  payloadSize,
  record,
  summarize,
  type Run,
  type RunStats,
} from "../examples/burst";
import { openPopup } from "../examples/openPopup";
import { parseSw, useServiceWorker } from "../hooks/useServiceWorker";
import type { ClientInfo } from "../hooks/useServiceWorker";
import "./broadcast-channel-poc.css";

const REPORT_DELAY_MS = 500;
const MAX_VOLUME = 100 * 1024 * 1024;
const PINGS = 100;
const PING_TIMEOUT_MS = 5000;

const EXAMPLES = [
  {
    id: "job",
    path: "/examples/service-worker-job",
    title: "A job that outlives the window",
    text: "Start an upload in one window and close that window. The worker keeps running the job and every other window keeps showing its progress. A page, a BroadcastChannel and a SharedWorker cannot do this, because they end together with the last window.",
  },
  {
    id: "reload",
    path: "/examples/service-worker-reload",
    title: "Reloading every window after an update",
    text: "The worker knows which windows are open and can send each of them to a URL by itself. One press makes all windows reload, and nobody has to tell the windows how to find each other.",
  },
];

const SNIPPET = `// In every tab
navigator.serviceWorker.register("tsw.js");
navigator.serviceWorker.addEventListener("message", (event) => {
  console.log(event.data);
});
navigator.serviceWorker.controller?.postMessage({ type: "chat", text: "hi" });

// In sw.ts: pass the message on to every other window
self.addEventListener("message", (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((windows) => {
      for (const w of windows) if (w.id !== event.source.id) w.postMessage(event.data);
    }),
  );
});`;

/** Epoch-based high-resolution time, comparable across tabs on one machine. */
const now = () => performance.timeOrigin + performance.now();

interface Stats extends RunStats {
  runId: string;
  sender: string;
  reporter: string;
}

function isStats(d: unknown): d is Stats {
  if (typeof d !== "object" || d === null) return false;
  const s = d as Record<string, unknown>;
  return (
    typeof s.runId === "string" &&
    typeof s.sender === "string" &&
    typeof s.reporter === "string" &&
    typeof s.total === "number" &&
    typeof s.received === "number" &&
    typeof s.missing === "number" &&
    typeof s.outOfOrder === "number" &&
    typeof s.duplicates === "number" &&
    typeof s.invalid === "number" &&
    typeof s.visibility === "string"
  );
}

const fmt = (v: number | null) => (v === null ? "-" : v.toFixed(2));

const SIZES: { label: string; bytes: number }[] = [
  { label: "16 B", bytes: 16 },
  { label: "1 KB", bytes: 1024 },
  { label: "10 KB", bytes: 10 * 1024 },
  { label: "100 KB", bytes: 100 * 1024 },
  { label: "1 MB", bytes: 1024 * 1024 },
  { label: "5 MB", bytes: 5 * 1024 * 1024 },
];

function StatsTable({
  rows,
  empty,
  testId,
}: {
  rows: Stats[];
  empty: string;
  testId: string;
}) {
  if (rows.length === 0)
    return (
      <div data-testid={testId}>
        <p className="bc-note">{empty}</p>
      </div>
    );
  return (
    <div className="bc-scroll" data-testid={testId}>
      <table className="index">
        <thead>
          <tr>
            <th>Sender</th>
            <th>Receiver</th>
            <th>Received</th>
            <th>Missing</th>
            <th>Out of order</th>
            <th>Duplicates</th>
            <th>Damaged</th>
            <th>Min ms</th>
            <th>Avg ms</th>
            <th>p95 ms</th>
            <th>Max ms</th>
            <th>Tab was</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr
              key={`${s.runId}-${s.reporter}`}
              data-testid="stats-row"
              data-received={s.received}
              data-total={s.total}
              data-missing={s.missing}
              data-out-of-order={s.outOfOrder}
              data-duplicates={s.duplicates}
              data-invalid={s.invalid}
              data-avg-ms={s.avgMs ?? ""}
              data-p95-ms={s.p95Ms ?? ""}
            >
              <td>{s.sender}</td>
              <td>{s.reporter}</td>
              <td>
                {s.received} / {s.total}
              </td>
              <td>{s.missing}</td>
              <td>{s.outOfOrder}</td>
              <td>{s.duplicates}</td>
              <td>{s.invalid}</td>
              <td>{fmt(s.minMs)}</td>
              <td>{fmt(s.avgMs)}</td>
              <td>{fmt(s.p95Ms)}</td>
              <td>{fmt(s.maxMs)}</td>
              <td>{s.visibility}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ServiceWorkerPoc() {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [info, setInfo] = useState<{
    version: string;
    instanceId: string;
    startedAt: number;
    handled: number;
    you: string;
  } | null>(null);
  const [clients, setClients] = useState<ClientInfo[]>([]);
  const [restarts, setRestarts] = useState(0);
  const [counters, setCounters] = useState({ memory: 0, stored: 0 });
  const [rejected, setRejected] = useState(0);
  const [chatText, setChatText] = useState("");
  const [chatLog, setChatLog] = useState<{ from: string; text: string }[]>([]);
  const [rttLast, setRttLast] = useState<number | null>(null);
  const [rtt, setRtt] = useState<{
    first: number;
    avgMs: number;
    p95Ms: number;
    maxMs: number;
    count: number;
    lost: number;
  } | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [count, setCount] = useState(1000);
  const [bytes, setBytes] = useState(1024);
  const [lastSend, setLastSend] = useState<{
    runId: string;
    count: number;
    bytes: number;
    ms: number;
  } | null>(null);
  const [reports, setReports] = useState<Stats[]>([]);
  const [localLog, setLocalLog] = useState<Stats[]>([]);

  const runs = useRef(new Map<string, Run>());
  const knownInstance = useRef<string | null>(null);
  const postRef = useRef<
    (m: { type: string; [k: string]: unknown }, t?: Transferable[]) => boolean
  >(() => false);

  /** The worker has a new instance id after every start, so a change means a restart. */
  function noteInstance(id: string) {
    if (knownInstance.current !== null && knownInstance.current !== id)
      setRestarts((n) => n + 1);
    knownInstance.current = id;
  }

  function finalize(runId: string, sender: string, total: number) {
    const run = runs.current.get(runId);
    runs.current.delete(runId);
    const stats: Stats = {
      ...summarize(run, total),
      runId,
      sender,
      reporter: tabId,
    };
    setLocalLog((prev) => [stats, ...prev].slice(0, 10));
    // The report goes back to the sender through the worker.
    postRef.current({ type: "report", to: sender, from: tabId, runId, stats });
  }

  const { supported, status, controlled, post } = useServiceWorker((msg) => {
    switch (msg.type) {
      case "info":
        noteInstance(msg.instanceId);
        setInfo({
          version: msg.version,
          instanceId: msg.instanceId,
          startedAt: msg.startedAt,
          handled: msg.handled,
          you: msg.you,
        });
        setClients(msg.clients);
        setCounters({ memory: msg.memoryCounter, stored: msg.storedCounter });
        setRejected(msg.rejected);
        break;
      case "clients":
        setClients(msg.clients);
        break;
      case "counter":
        noteInstance(msg.instanceId);
        setCounters({ memory: msg.memory, stored: msg.stored });
        break;
      case "chat":
        setChatLog((prev) =>
          [{ from: msg.from, text: msg.text }, ...prev].slice(0, 8),
        );
        break;
      case "rejected":
        setRejected(msg.total);
        break;
      case "burst": {
        let run = runs.current.get(msg.runId);
        if (!run) {
          run = newRun(msg.total);
          runs.current.set(msg.runId, run);
        }
        record(
          run,
          msg.seq,
          now() - msg.sentAt,
          payloadSize(msg.payload),
          msg.bytes,
        );
        break;
      }
      case "end":
        setTimeout(
          () => finalize(msg.runId, msg.from, msg.total),
          REPORT_DELAY_MS,
        );
        break;
      case "report":
        if (msg.to === tabId && isStats(msg.stats)) {
          const stats = msg.stats;
          setReports((prev) =>
            prev.some(
              (r) => r.runId === stats.runId && r.reporter === stats.reporter,
            )
              ? prev
              : [...prev, stats],
          );
        }
        break;
      default:
        break; // job, reload: used by the examples
    }
  });
  postRef.current = post;

  // Say hello once the worker is there, and goodbye when the page goes away.
  useEffect(() => {
    if (status !== "ready") return;
    post({ type: "info", announce: true });
    const bye = () => post({ type: "bye" });
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, [status, post]);

  const volume = count * bytes;
  const tooBig = volume > MAX_VOLUME;

  function refresh() {
    post({ type: "info" });
  }

  function sendBurst() {
    const runId = `${tabId}-${Date.now().toString(36)}`;
    const payload = "x".repeat(bytes);
    const t0 = performance.now();
    for (let seq = 0; seq < count; seq++) {
      post({
        type: "burst",
        from: tabId,
        runId,
        seq,
        total: count,
        bytes,
        sentAt: now(),
        payload,
      });
    }
    const ms = performance.now() - t0;
    post({ type: "end", from: tabId, runId, total: count });
    setReports([]);
    setLastSend({ runId, count, bytes, ms });
  }

  function sendChat() {
    const text = chatText.trim();
    if (!text) return;
    post({ type: "chat", from: tabId, text });
    // The worker does not send a message back to its sender, so this tab adds its own.
    setChatLog((prev) => [{ from: "you", text }, ...prev].slice(0, 8));
    setChatText("");
  }

  /** One question over a private MessageChannel. Resolves with the round trip in ms, or null. */
  function pingOnce(): Promise<number | null> {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const t0 = performance.now();
      const timer = setTimeout(() => {
        channel.port1.close();
        resolve(null);
      }, PING_TIMEOUT_MS);
      channel.port1.onmessage = (event: MessageEvent) => {
        clearTimeout(timer);
        channel.port1.close();
        const msg = parseSw(event.data);
        if (msg?.type !== "pong") return resolve(null);
        noteInstance(msg.instanceId);
        resolve(performance.now() - t0);
      };
      // The worker answers on the port that travels with the message.
      if (!post({ type: "ping", t: t0 }, [channel.port2])) resolve(null);
    });
  }

  async function pingSingle() {
    setRttLast(await pingOnce());
  }

  async function measureRoundTrip() {
    setMeasuring(true);
    const samples: number[] = [];
    let first = NaN;
    let lost = 0;
    for (let i = 0; i < PINGS; i++) {
      const ms = await pingOnce();
      if (ms === null) lost++;
      else {
        if (samples.length === 0) first = ms;
        samples.push(ms);
      }
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    setRtt({
      first,
      avgMs: sorted.length ? sum / sorted.length : NaN,
      p95Ms: sorted.length
        ? sorted[
            Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)
          ]
        : NaN,
      maxMs: sorted.length ? sorted[sorted.length - 1] : NaN,
      count: sorted.length,
      lost,
    });
    setMeasuring(false);
  }

  const currentReports = reports.filter((r) => r.runId === lastSend?.runId);
  const ready = status === "ready";

  return (
    <>
      <p className="crumb">
        <Link to="/">Test bench</Link> / Extended
      </p>
      <h1>Service Worker messaging</h1>
      <p className="lead">
        A helper that the browser looks after, and that knows every window of
        the website. It is made for offline use and caching, but it can also
        pass messages between windows. This page explains how it works, lets you
        try it and checks what happens when the browser switches the helper off.
      </p>

      <h2>The idea</h2>
      <p className="bc-text">
        Think of a concierge who works for the whole building and can see which
        offices are occupied. Any office can hand the concierge a note, and the
        concierge can walk to every other office to deliver it. But the
        concierge is sent home whenever nothing happens, and called back when a
        new note arrives. Whatever the concierge only remembered is gone after
        that. Only what was written down stays.
      </p>
      <ul className="bc-text">
        <li>
          <strong>Who can talk to it:</strong> every window of the website below
          the worker&apos;s path, and the worker can ask the browser for the
          list of those windows at any moment.
        </li>
        <li>
          <strong>What it can do:</strong> pass messages on, run work for a few
          seconds or minutes after the window is gone, and send a window to a
          new address.
        </li>
        <li>
          <strong>What to watch for:</strong> the browser stops an idle worker,
          so its memory cannot be trusted. It starts again for the next message,
          which costs time.
        </li>
      </ul>
      <details className="bc-details">
        <summary>For developers</summary>
        <pre className="bc-code">
          <code>{SNIPPET}</code>
        </pre>
        <p className="bc-text">
          The page talks to the worker through{" "}
          <code>navigator.serviceWorker.controller.postMessage</code> and
          listens on <code>navigator.serviceWorker</code>. The worker answers
          the sender through <code>event.source</code>, or on a{" "}
          <code>MessagePort</code> that travelled with the message, and reaches
          all windows through <code>clients.matchAll()</code>. Work that has to
          outlive the handler goes into <code>event.waitUntil()</code>. This
          worker has no <code>fetch</code> handler, so it does not touch the
          network traffic of the site. Its source is{" "}
          <code>src/workers/sw.ts</code>, served as <code>/sw.js</code>. In
          Chrome, DevTools has a Stop button under Application, Service workers.
          See section 3.6 of the research document.
        </p>
      </details>

      <h2>Does it work in this browser?</h2>
      <p className="bc-meta">
        <span>
          Supported:{" "}
          <strong data-testid="sw-supported">{supported ? "yes" : "no"}</strong>
        </span>
        <span>
          Secure context:{" "}
          <strong data-testid="secure-context">
            {window.isSecureContext ? "yes" : "no"}
          </strong>
        </span>
        <span>
          Registration: <strong data-testid="sw-status">{status}</strong>
        </span>
        <span>
          Controlled by the worker:{" "}
          <strong data-testid="sw-controlled">
            {controlled ? "yes" : "no"}
          </strong>
        </span>
      </p>
      <p className="bc-meta">
        <span>
          Worker version:{" "}
          <strong data-testid="sw-version">{info?.version ?? "-"}</strong>
        </span>
        <span>
          Worker instance:{" "}
          <strong data-testid="instance-id">{info?.instanceId ?? "-"}</strong>
        </span>
        <span>
          Restarts seen by this page:{" "}
          <strong data-testid="restarts-seen">{restarts}</strong>
        </span>
      </p>
      <p className="bc-note" data-testid="user-agent">
        {navigator.userAgent}
      </p>
      {status === "error" && (
        <p className="bc-note bc-warn">
          The worker could not be registered. Service workers need HTTPS or
          localhost.
        </p>
      )}
      {!controlled && ready && (
        <p className="bc-note bc-warn">
          This page is not controlled by the worker yet, for example after a
          forced reload. Messages still reach the worker, but it cannot take
          this page over until the page is loaded again.
        </p>
      )}

      <h2>Try it</h2>
      <ol className="bc-text">
        <li>Open this page in a second tab.</li>
        <li>
          Press the refresh button. The worker lists the windows it can see, and
          every window should be on the list.
        </li>
        <li>Send a message in one tab and watch it arrive in the other.</li>
        <li>
          Close a tab and refresh again. The worker needs no heartbeat to know
          that the window is gone, because it asks the browser.
        </li>
      </ol>
      <div className="bc-controls">
        <button
          onClick={() =>
            window.open(window.location.href, "_blank", "noopener")
          }
        >
          Open another tab
        </button>
        <button onClick={refresh} disabled={!ready} data-testid="refresh">
          Ask the worker for its windows
        </button>
      </div>
      <p className="bc-meta">
        <span>Windows the worker can see:</span>
        <span className="bc-chips" data-testid="window-list">
          {clients.map((c) => (
            <span
              key={c.id}
              className={`bc-chip${c.id === info?.you ? " bc-chip-self" : ""}`}
            >
              {c.id === info?.you ? "you: " : ""}
              {c.id.slice(0, 6)} ({c.visibility})
            </span>
          ))}
        </span>
        <span>
          Count: <strong data-testid="window-count">{clients.length}</strong>
        </span>
      </p>
      <p className="bc-meta">
        <span>
          Messages the worker has handled:{" "}
          <strong data-testid="handled-count">{info?.handled ?? "-"}</strong>
        </span>
        <span>
          This tab: <strong data-testid="tab-id">{tabId}</strong>
        </span>
      </p>

      <h3>Send a message</h3>
      <div className="bc-controls">
        <label>
          Message
          <input
            className="bc-wide"
            maxLength={200}
            value={chatText}
            data-testid="chat-input"
            onChange={(e) => setChatText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") sendChat();
            }}
          />
        </label>
        <button onClick={sendChat} disabled={!ready} data-testid="chat-send">
          Send
        </button>
      </div>
      <ul className="bc-log" data-testid="chat-log">
        {chatLog.length === 0 && <li className="bc-note">No messages yet.</li>}
        {chatLog.map((m, i) => (
          <li key={i} data-testid="chat-message">
            <strong>{m.from}:</strong> {m.text}
          </li>
        ))}
      </ul>

      <h2>When the browser switches the worker off</h2>
      <p className="bc-text">
        The worker keeps two counters. One lives in its memory. The other is
        written to IndexedDB. Press the count button a few times. Then stop the
        worker (in Chrome: DevTools, Application, Service workers, Stop) and
        press it again. The memory counter starts over, the saved counter does
        not, and the instance number changes.
      </p>
      <div className="bc-controls">
        <button
          onClick={() => post({ type: "count" })}
          disabled={!ready}
          data-testid="count"
        >
          Count
        </button>
      </div>
      <p className="bc-meta">
        <span>
          Counter in the worker&apos;s memory:{" "}
          <strong data-testid="count-memory">{counters.memory}</strong>
        </span>
        <span>
          Counter saved in IndexedDB:{" "}
          <strong data-testid="count-stored">{counters.stored}</strong>
        </span>
      </p>

      <h3>Messages that are not valid</h3>
      <p className="bc-text">
        Any script of the website can message the worker, so the worker checks
        every message. Send one that is not valid and count how many it has
        refused so far.
      </p>
      <div className="bc-controls">
        <button
          onClick={() => post({ type: "nonsense" })}
          disabled={!ready}
          data-testid="send-invalid"
        >
          Send an invalid message
        </button>
      </div>
      <p className="bc-meta">
        <span>
          Messages the worker has refused:{" "}
          <strong data-testid="rejected-count">{rejected}</strong>
        </span>
      </p>

      <h2>What it is used for</h2>
      <p className="bc-text">
        Each example opens in its own small window. Open the same example twice
        and place the windows side by side.
      </p>
      {EXAMPLES.map((e, i) => (
        <div key={e.id}>
          <h3>{e.title}</h3>
          <p className="bc-text">{e.text}</p>
          <div className="bc-controls">
            <button
              onClick={() => openPopup(e.path, i)}
              data-testid={`open-example-${e.id}`}
            >
              Open example
            </button>
          </div>
        </div>
      ))}

      <h2>Measure it</h2>
      <h3>Round trip, and the cost of waking the worker</h3>
      <p className="bc-text">
        A question goes to the worker over a private channel and the answer
        comes back the same way. The first ping of a series shows what a cold
        start costs when the worker was stopped. Stop it in DevTools, press the
        single ping and compare it with a second press.
      </p>
      <div className="bc-controls">
        <button onClick={pingSingle} disabled={!ready} data-testid="ping-once">
          Ping once
        </button>
        <button
          onClick={measureRoundTrip}
          disabled={!ready || measuring}
          data-testid="ping-many"
        >
          {measuring ? "Measuring…" : `Ping ${PINGS} times`}
        </button>
      </div>
      <p className="bc-meta">
        <span>
          Last single ping:{" "}
          <strong data-testid="rtt-last" data-ms={rttLast ?? ""}>
            {rttLast === null ? "-" : `${fmt(rttLast)} ms`}
          </strong>
        </span>
      </p>
      {rtt && (
        <p className="bc-meta" data-testid="rtt-result">
          <span>
            Answers: <strong data-testid="rtt-count">{rtt.count}</strong>
            {rtt.lost > 0 && <> (lost: {rtt.lost})</>}
          </span>
          <span>
            First ms: <strong data-testid="rtt-first">{fmt(rtt.first)}</strong>
          </span>
          <span>
            Avg ms: <strong data-testid="rtt-avg">{fmt(rtt.avgMs)}</strong>
          </span>
          <span>
            p95 ms: <strong data-testid="rtt-p95">{fmt(rtt.p95Ms)}</strong>
          </span>
          <span>
            Max ms: <strong data-testid="rtt-max">{fmt(rtt.maxMs)}</strong>
          </span>
        </p>
      )}

      <h3>Many messages at once</h3>
      <p className="bc-text">
        Does every message arrive, in the right order, and how long does it
        take? This test sends many messages from one tab. The worker passes them
        to all the other tabs, and each tab checks what it received. The worker
        handles one message at a time, to keep the order.
      </p>
      <div className="bc-controls">
        <label>
          Messages
          <input
            type="number"
            min={1}
            max={10000}
            value={count}
            data-testid="count-input"
            onChange={(e) =>
              setCount(
                Math.min(10000, Math.max(1, Number(e.target.value) || 1)),
              )
            }
          />
        </label>
        <label>
          Message size
          <select
            value={bytes}
            onChange={(e) => setBytes(Number(e.target.value))}
            data-testid="size-select"
          >
            {SIZES.map((s) => (
              <option key={s.bytes} value={s.bytes}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={sendBurst}
          disabled={tooBig || !ready}
          data-testid="send-burst"
        >
          Send burst
        </button>
      </div>
      {tooBig && (
        <p className="bc-note bc-warn">
          {count} messages of this size total more than 100 MB. Lower the count
          or the size.
        </p>
      )}

      {lastSend && (
        <>
          <h3>Result of your last run</h3>
          <p className="bc-note" data-testid="send-summary">
            Posted {lastSend.count} messages of {lastSend.bytes} bytes in{" "}
            {lastSend.ms.toFixed(1)} ms. Receivers report about half a second
            after the last message. Your own tab has no result, because the
            worker does not send a message back to its sender.
          </p>
          <StatsTable
            rows={currentReports}
            testId="sender-table"
            empty="Waiting for reports from other tabs."
          />
        </>
      )}

      <h3>Runs received by this tab</h3>
      <StatsTable
        rows={localLog}
        testId="received-table"
        empty="No runs received yet. Send a burst from another tab."
      />

      <h3>How to read the results</h3>
      <dl className="bc-glossary">
        <dt>Received</dt>
        <dd>Messages that arrived, out of the number sent.</dd>
        <dt>Missing</dt>
        <dd>Messages that never arrived.</dd>
        <dt>Out of order</dt>
        <dd>
          Messages that arrived after a later one. Zero means the order was
          kept.
        </dd>
        <dt>Duplicates</dt>
        <dd>Messages that arrived more than once.</dd>
        <dt>Damaged</dt>
        <dd>Messages whose content had the wrong size.</dd>
        <dt>Min, avg, max ms</dt>
        <dd>
          Time from sending to arrival, in milliseconds. 1000 ms is one second.
        </dd>
        <dt>p95 ms</dt>
        <dd>
          95 out of 100 messages were faster than this. It shows the slow cases
          that the average hides.
        </dd>
        <dt>Tab was</dt>
        <dd>
          Whether the receiving tab was visible or hidden. Browsers slow down
          hidden tabs.
        </dd>
      </dl>
      <details className="bc-details">
        <summary>For developers: automated tests</summary>
        <p className="bc-text">
          Playwright runs these checks in Chromium, Firefox and WebKit. In
          Chromium it also stops the worker through the DevTools protocol, to
          measure the restart and the wake-up time. The results are written to{" "}
          <code>results/</code>. Run them with <code>npm run test</code>.
        </p>
      </details>

      <h2>When not to use it</h2>
      <ul className="bc-text">
        <li>
          You only want to pass messages between tabs. Use{" "}
          <Link to="/poc/broadcast-channel">BroadcastChannel</Link>, which needs
          no registration and no restart.
        </li>
        <li>
          You need state that lives as long as a tab is open. Use a{" "}
          <Link to="/poc/shared-worker">SharedWorker</Link>, which is not
          stopped while a tab uses it.
        </li>
        <li>
          Work in the worker depends on its memory. The browser can stop it at
          any moment.
        </li>
        <li>
          The site is not served over HTTPS or from localhost. Service workers
          do not run there.
        </li>
      </ul>
    </>
  );
}
