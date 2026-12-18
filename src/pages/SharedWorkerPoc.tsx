import { useRef, useState } from "react";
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
import { parseHub, useSharedWorker } from "../hooks/useSharedWorker";
import "./broadcast-channel-poc.css";

const WORKER_NAME = "poc-shared-worker";
const REPORT_DELAY_MS = 500;
const MAX_VOLUME = 100 * 1024 * 1024;
const PINGS = 100;
const PING_TIMEOUT_MS = 2000;

const EXAMPLES = [
  {
    id: "feed",
    path: "/examples/shared-worker-feed",
    title: "One live connection for all windows",
    text: "A live-data app does not need a connection in every window. The worker keeps one connection and hands every update to all open windows. No window has to be the leader. Close the last window and the worker closes the connection.",
  },
  {
    id: "tickets",
    path: "/examples/shared-worker-tickets",
    title: "Handing out unique numbers",
    text: "Every window can ask the worker for the next ticket number. The worker handles one message at a time, so two windows never get the same number, even when they ask in the same instant.",
  },
];

const SNIPPET = `// In every tab
const worker = new SharedWorker("/hub.js", "my-app");
worker.port.onmessage = (event) => console.log(event.data);
worker.port.postMessage({ type: "hello" });

// In hub.js: one instance for all tabs
const ports = new Set();
self.onconnect = (event) => {
  const port = event.ports[0];
  ports.add(port);
  port.onmessage = (e) => {
    for (const other of ports) if (other !== port) other.postMessage(e.data);
  };
};`;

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

export default function SharedWorkerPoc() {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [peerIds, setPeerIds] = useState<string[]>([]);
  const [worker, setWorker] = useState<{
    id: string;
    startedAt: number;
    connectionsEver: number;
  } | null>(null);
  const [bookkeeping, setBookkeeping] = useState({ byBye: 0, byTimeout: 0 });
  const [rejected, setRejected] = useState(0);
  const [counter, setCounter] = useState(0);
  const [feed, setFeed] = useState<{
    n: number;
    price: number;
    opened: number;
  } | null>(null);
  const [chatText, setChatText] = useState("");
  const [chatLog, setChatLog] = useState<{ from: string; text: string }[]>([]);
  const [silent, setSilent] = useState(false);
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
  const [rtt, setRtt] = useState<{
    avgMs: number;
    p95Ms: number;
    maxMs: number;
    lost: number;
  } | null>(null);
  const [measuring, setMeasuring] = useState(false);

  const runs = useRef(new Map<string, Run>());
  const pings = useRef(new Map<number, () => void>());
  const postRef = useRef<(m: { type: string; [k: string]: unknown }) => void>(
    () => {},
  );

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
    postRef.current({ type: "report", to: sender, runId, stats });
  }

  function handle(data: unknown) {
    const msg = parseHub(data);
    if (!msg) return; // runtime validation: types are erased at runtime
    switch (msg.type) {
      case "welcome":
        setWorker({
          id: msg.workerId,
          startedAt: msg.startedAt,
          connectionsEver: msg.connectionsEver,
        });
        setCounter(msg.counter);
        setFeed(msg.feed);
        setPeerIds(msg.ids.filter((id) => id !== tabId));
        setBookkeeping({ byBye: msg.byBye, byTimeout: msg.byTimeout });
        setRejected(msg.rejected);
        break;
      case "peers":
        setPeerIds(msg.ids.filter((id) => id !== tabId));
        setBookkeeping({ byBye: msg.byBye, byTimeout: msg.byTimeout });
        break;
      case "chat":
        setChatLog((prev) =>
          [{ from: msg.from, text: msg.text }, ...prev].slice(0, 8),
        );
        break;
      case "counter":
        setCounter(msg.value);
        break;
      case "tick":
        setFeed({ n: msg.n, price: msg.price, opened: msg.opened });
        break;
      case "pong":
        pings.current.get(msg.t)?.();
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
        if (isStats(msg.stats)) {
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
        break; // ticket, tickets: used by the examples
    }
  }

  const { post, status, restores, stopTalking } = useSharedWorker(
    WORKER_NAME,
    tabId,
    handle,
  );
  postRef.current = post;

  const volume = count * bytes;
  const tooBig = volume > MAX_VOLUME;

  function sendBurst() {
    const runId = `${tabId}-${Date.now().toString(36)}`;
    const payload = "x".repeat(bytes);
    const t0 = performance.now();
    for (let seq = 0; seq < count; seq++) {
      post({
        type: "burst",
        runId,
        seq,
        total: count,
        bytes,
        sentAt: now(),
        payload,
      });
    }
    const ms = performance.now() - t0;
    post({ type: "end", runId, total: count });
    setReports([]);
    setLastSend({ runId, count, bytes, ms });
  }

  function sendChat() {
    const text = chatText.trim();
    if (!text) return;
    post({ type: "chat", text });
    // The worker does not send a message back to its sender, so this tab adds its own.
    setChatLog((prev) => [{ from: "you", text }, ...prev].slice(0, 8));
    setChatText("");
  }

  function crash() {
    stopTalking();
    setSilent(true);
  }

  async function measureRoundTrip() {
    setMeasuring(true);
    const samples: number[] = [];
    let lost = 0;
    for (let i = 0; i < PINGS; i++) {
      const t = performance.now();
      const answered = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          pings.current.delete(t);
          resolve(false);
        }, PING_TIMEOUT_MS);
        pings.current.set(t, () => {
          clearTimeout(timer);
          pings.current.delete(t);
          resolve(true);
        });
        post({ type: "ping", t });
      });
      if (answered) samples.push(performance.now() - t);
      else lost++;
    }
    samples.sort((a, b) => a - b);
    const sum = samples.reduce((a, b) => a + b, 0);
    setRtt({
      avgMs: samples.length ? sum / samples.length : NaN,
      p95Ms: samples.length
        ? samples[
            Math.min(samples.length - 1, Math.ceil(samples.length * 0.95) - 1)
          ]
        : NaN,
      maxMs: samples.length ? samples[samples.length - 1] : NaN,
      lost,
    });
    setMeasuring(false);
  }

  const currentReports = reports.filter((r) => r.runId === lastSend?.runId);
  const supported = typeof SharedWorker !== "undefined";

  return (
    <>
      <p className="crumb">
        <Link to="/">Test bench</Link> / Core set
      </p>
      <h1>SharedWorker</h1>
      <p className="lead">
        One helper that lives outside all the tabs of a website. Every tab talks
        to the same helper. This page explains how it works, lets you try it and
        checks what happens when tabs come and go.
      </p>

      <h2>The idea</h2>
      <p className="bc-text">
        Think of a receptionist who sits in the lobby of a building. Every tab
        of the website has its own private phone line to the same receptionist.
        The receptionist remembers things, can pass a message to the other
        lines, and can do work that only has to happen once. When the last tab
        hangs up, the receptionist goes home, and everything that was only in
        their head is gone.
      </p>
      <ul className="bc-text">
        <li>
          <strong>Who can connect:</strong> tabs, windows and iframes of the
          same website that ask for the same script and name.
        </li>
        <li>
          <strong>What it can do:</strong> keep shared state, do work once for
          all tabs, and pass messages between tabs.
        </li>
        <li>
          <strong>What it cannot do:</strong> notice that a tab has closed.
          There is no event for that, so the tabs have to say goodbye, or keep
          sending a sign of life.
        </li>
      </ul>
      <details className="bc-details">
        <summary>For developers</summary>
        <pre className="bc-code">
          <code>{SNIPPET}</code>
        </pre>
        <p className="bc-text">
          The browser starts one worker for every combination of origin, script
          URL and name. Each tab gets its own <code>MessagePort</code> through
          the <code>connect</code> event. A port that is closed gives the worker
          no signal. Messages are copied with the structured clone algorithm.
          The worker script of this page is <code>src/workers/hub.ts</code>.
          Debug it at <code>chrome://inspect/#workers</code> in Chrome, or
          through the Web Developer tools in Firefox. See section 3.5 of the
          research document.
        </p>
      </details>

      <h2>Does it work in this browser?</h2>
      <p className="bc-text">
        Support for shared workers differs between browsers, and Chrome on
        Android was the long-time exception. Open this page on the device you
        want to check and read the result.
      </p>
      <p className="bc-meta">
        <span>
          Supported:{" "}
          <strong data-testid="worker-supported">
            {supported ? "yes" : "no"}
          </strong>
        </span>
        <span>
          Connection: <strong data-testid="worker-status">{status}</strong>
        </span>
        <span>
          Worker: <strong data-testid="worker-id">{worker?.id ?? "-"}</strong>
        </span>
      </p>
      <p className="bc-note" data-testid="user-agent">
        {navigator.userAgent}
      </p>

      <h2>Try it</h2>
      <ol className="bc-text">
        <li>Open this page in a second tab.</li>
        <li>
          Both tabs should list each other and show the same worker number. That
          is the proof that they talk to one worker.
        </li>
        <li>Press the counter button in one tab and watch the other.</li>
        <li>Open a third tab. It starts with the current count.</li>
      </ol>
      <div className="bc-controls">
        <button
          onClick={() =>
            window.open(window.location.href, "_blank", "noopener")
          }
        >
          Open another tab
        </button>
      </div>
      <p className="bc-meta">
        <span>Tabs connected to the worker:</span>
        <span className="bc-chips" data-testid="tab-list">
          <span className="bc-chip bc-chip-self">
            you: <strong data-testid="tab-id">{tabId}</strong>
          </span>
          {peerIds.map((id) => (
            <span key={id} className="bc-chip">
              {id}
            </span>
          ))}
        </span>
        <span>
          Other tabs: <strong data-testid="peer-count">{peerIds.length}</strong>
        </span>
      </p>

      <h3>State that lives in the worker</h3>
      <div className="bc-controls">
        <button
          onClick={() => post({ type: "counter-add" })}
          data-testid="counter-add"
        >
          Add 1 to the shared counter
        </button>
      </div>
      <p className="bc-meta">
        <span>
          Shared counter: <strong data-testid="counter">{counter}</strong>
        </span>
        <span>
          Connections the worker has accepted:{" "}
          <strong data-testid="connections-ever">
            {worker?.connectionsEver ?? "-"}
          </strong>
        </span>
      </p>

      <h3>Work done once for all tabs</h3>
      <p className="bc-text">
        The worker pretends to hold one live connection that produces a price
        every second. Every tab shows the same numbers, and the connection is
        opened once, however many tabs there are.
      </p>
      <p className="bc-meta">
        <span>
          Update number: <strong data-testid="feed-n">{feed?.n ?? "-"}</strong>
        </span>
        <span>
          Price: <strong data-testid="feed-price">{feed?.price ?? "-"}</strong>
        </span>
        <span>
          Times the connection was opened:{" "}
          <strong data-testid="feed-opened">{feed?.opened ?? "-"}</strong>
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
        <button onClick={sendChat} data-testid="chat-send">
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

      <h2>When tabs come and go</h2>
      <p className="bc-text">
        The worker has no event for a closed tab. This page says goodbye when it
        is hidden for good and sends a sign of life every two seconds. The
        worker removes a tab that says goodbye at once, and a tab that stays
        silent for six seconds. Close a tab, or press the crash button below,
        and watch the numbers in the other tab.
      </p>
      <p className="bc-meta">
        <span>
          Removed after a goodbye:{" "}
          <strong data-testid="removed-bye">{bookkeeping.byBye}</strong>
        </span>
        <span>
          Removed after six silent seconds:{" "}
          <strong data-testid="removed-timeout">{bookkeeping.byTimeout}</strong>
        </span>
      </p>
      <div className="bc-controls">
        <button onClick={crash} disabled={silent} data-testid="crash">
          Simulate a crash in this tab
        </button>
      </div>
      {silent && (
        <p className="bc-note bc-warn" data-testid="crashed">
          This tab no longer sends goodbyes or signs of life, but its port is
          still open, like a frozen tab. The other tabs drop it after about six
          seconds.
        </p>
      )}

      <h3>Messages that are not valid</h3>
      <p className="bc-text">
        Any script of the website can reach the worker, so the worker checks
        every message. Send one that is not valid and count how many it has
        refused so far.
      </p>
      <div className="bc-controls">
        <button
          onClick={() => post({ type: "nonsense" })}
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

      <h3>Back and forward</h3>
      <p className="bc-text">
        Browsers can keep a page in memory when you leave it, so that Back is
        instant. An open connection to a worker can stop that. Press the link
        below to leave this page, then use the Back button of the browser. If
        the number goes up, this page was restored from that memory.
      </p>
      <p className="bc-meta">
        <span>
          Restored from the back/forward cache:{" "}
          <strong data-testid="bfcache-restores">{restores}</strong>
        </span>
        <span>
          <Link to="/">Leave this page</Link>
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
      <h3>Many messages at once</h3>
      <p className="bc-text">
        Does every message arrive, in the right order, and how long does it
        take? A message goes from the sending tab to the worker and from the
        worker to every other tab, so it makes two trips. This test sends many
        messages from one tab and lets the other tabs check what they received.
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
        <button onClick={sendBurst} disabled={tooBig} data-testid="send-burst">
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
          <p className="bc-note">
            Sent {lastSend.count} messages of {lastSend.bytes} bytes in{" "}
            {lastSend.ms.toFixed(1)} ms. Receivers report about half a second
            after the last message, and the report travels back through the
            worker. Your own tab has no result, because the worker does not send
            a message back to its sender.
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
          Time from sending to receiving, in milliseconds, including the stop at
          the worker. 1000 ms is one second.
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

      <h3>Round trip to the worker</h3>
      <p className="bc-text">
        The tab asks the worker a question and waits for the answer, {PINGS}{" "}
        times in a row. This is the cost of one stop at the worker, without any
        other tab involved.
      </p>
      <div className="bc-controls">
        <button
          onClick={measureRoundTrip}
          disabled={measuring || status !== "connected"}
          data-testid="measure-rtt"
        >
          {measuring ? "Measuring…" : "Measure round trip"}
        </button>
      </div>
      {rtt && (
        <p
          className="bc-note"
          data-testid="rtt-result"
          data-avg-ms={rtt.avgMs}
          data-p95-ms={rtt.p95Ms}
          data-lost={rtt.lost}
        >
          Average {fmt(rtt.avgMs)} ms, p95 {fmt(rtt.p95Ms)} ms, slowest{" "}
          {fmt(rtt.maxMs)} ms. Questions without an answer: {rtt.lost}.
        </p>
      )}
      <details className="bc-details">
        <summary>For developers: automated tests</summary>
        <p className="bc-text">
          Playwright runs these same checks in Chromium, Firefox and WebKit with
          several tabs:
          <code> npm run test</code>. Browsers without shared worker support
          skip the tests. The tests also record latency for different message
          sizes to <code>results/</code>, so a run can be repeated and compared.
        </p>
      </details>

      <h2>When not to use it</h2>
      <ul className="bc-text">
        <li>
          Tabs only need to tell each other something. Use{" "}
          <Link to="/poc/broadcast-channel">BroadcastChannel</Link>, which needs
          no extra file and no bookkeeping.
        </li>
        <li>
          The work has to continue after the last tab closes. The worker stops
          with the last tab. Use a server.
        </li>
        <li>
          The browser may not support it. Check the box at the top of this page
          on the devices you care about.
        </li>
        <li>
          The tabs belong to different websites. Every origin gets its own
          worker. Use <Link to="/poc/post-message">postMessage</Link>.
        </li>
        <li>
          You need to follow every step in the debugger. Workers are harder to
          inspect than a page.
        </li>
      </ul>
    </>
  );
}
