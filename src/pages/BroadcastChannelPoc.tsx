import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { openPopup } from "../examples/openPopup";
import { useBroadcastChannel } from "../hooks/useBroadcastChannel";
import "./broadcast-channel-poc.css";

const CHANNEL = "poc-broadcast-channel";
const BEAT_MS = 2000;
const PEER_TIMEOUT_MS = 6000;
const REPORT_DELAY_MS = 500;
const MAX_VOLUME = 100 * 1024 * 1024;

const EXAMPLES = [
  {
    id: "account",
    path: "/examples/account",
    title: "Logging out of every tab at once",
    text: "When you log out in one tab, the other tabs of the same site should not keep showing your account. The tab that logs out sends one small message and the others react to it.",
  },
  {
    id: "webshop",
    path: "/examples/webshop",
    title: "Keeping a shopping cart and settings in sync",
    text: "Add an item to the cart or change a setting in one window and the others update without a reload. The cart is saved in the browser. The channel tells the open windows to read it again.",
  },
  {
    id: "editor",
    path: "/examples/editor",
    title: "Avoiding conflicting edits",
    text: "An editor announces that a document is open. A second window that hears this opens the document read-only, so two windows do not overwrite each other.",
  },
  {
    id: "live-data",
    path: "/examples/live-data",
    title: "Sharing one connection between tabs",
    text: "A live-data app does not need a server connection in every tab. One tab, chosen with the Web Locks API, keeps the connection and passes what it receives to the others through a channel. Close the leader window and another one takes over.",
  },
  {
    id: "new-version",
    path: "/examples/new-version",
    title: "Announcing a new version",
    text: "When one tab finds out that a new version of the app is available, it tells every other tab to show a refresh notice.",
  },
];

const SNIPPET = `const channel = new BroadcastChannel("my-app");

channel.postMessage({ type: "logout" });

channel.onmessage = (event) => {
  console.log(event.data);
};

channel.close();`;

/** Epoch-based high-resolution time, comparable across tabs on one machine. */
const now = () => performance.timeOrigin + performance.now();

interface Stats {
  runId: string;
  sender: string;
  reporter: string;
  total: number;
  received: number;
  missing: number;
  outOfOrder: number;
  duplicates: number;
  minMs: number | null;
  avgMs: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  visibility: string;
}

type Msg =
  | { type: "hello" | "beat" | "bye"; from: string }
  | {
      type: "burst";
      from: string;
      runId: string;
      seq: number;
      total: number;
      sentAt: number;
      payload: string;
    }
  | { type: "end"; from: string; runId: string; total: number }
  | { type: "report"; from: string; runId: string; stats: Stats }
  | { type: "chat"; from: string; text: string };

function isMsg(d: unknown): d is Msg {
  if (typeof d !== "object" || d === null) return false;
  const m = d as Record<string, unknown>;
  if (typeof m.type !== "string" || typeof m.from !== "string") return false;
  switch (m.type) {
    case "hello":
    case "beat":
    case "bye":
      return true;
    case "burst":
      return (
        typeof m.runId === "string" &&
        typeof m.seq === "number" &&
        typeof m.total === "number" &&
        typeof m.sentAt === "number"
      );
    case "end":
      return typeof m.runId === "string" && typeof m.total === "number";
    case "report":
      return (
        typeof m.runId === "string" &&
        typeof m.stats === "object" &&
        m.stats !== null
      );
    case "chat":
      return typeof m.text === "string" && m.text.length <= 200;
    default:
      return false;
  }
}

interface RunState {
  total: number;
  seen: Set<number>;
  lastSeq: number;
  outOfOrder: number;
  duplicates: number;
  latencies: number[];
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

export default function BroadcastChannelPoc() {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [peerIds, setPeerIds] = useState<string[]>([]);
  const [chatText, setChatText] = useState("");
  const [chatLog, setChatLog] = useState<{ from: string; text: string }[]>([]);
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

  const peers = useRef(new Map<string, number>());
  const runs = useRef(new Map<string, RunState>());
  const postRef = useRef<(m: Msg) => void>(() => {});

  function finalize(runId: string, sender: string, total: number) {
    const run = runs.current.get(runId);
    runs.current.delete(runId);
    const lat = [...(run?.latencies ?? [])].sort((a, b) => a - b);
    const received = run?.seen.size ?? 0;
    const sum = lat.reduce((a, b) => a + b, 0);
    const stats: Stats = {
      runId,
      sender,
      reporter: tabId,
      total,
      received,
      missing: Math.max(0, total - received),
      outOfOrder: run?.outOfOrder ?? 0,
      duplicates: run?.duplicates ?? 0,
      minMs: lat.length ? lat[0] : null,
      avgMs: lat.length ? sum / lat.length : null,
      p95Ms: lat.length
        ? lat[Math.min(lat.length - 1, Math.ceil(lat.length * 0.95) - 1)]
        : null,
      maxMs: lat.length ? lat[lat.length - 1] : null,
      visibility: document.visibilityState,
    };
    setLocalLog((prev) => [stats, ...prev].slice(0, 10));
    postRef.current({ type: "report", from: tabId, runId, stats });
  }

  function syncPeers() {
    const next = [...peers.current.keys()].sort();
    setPeerIds((prev) => (prev.join() === next.join() ? prev : next));
  }

  function handle(data: unknown) {
    if (!isMsg(data)) return; // runtime validation: types are erased at runtime
    switch (data.type) {
      case "hello":
        peers.current.set(data.from, Date.now());
        postRef.current({ type: "beat", from: tabId });
        syncPeers();
        break;
      case "beat":
        peers.current.set(data.from, Date.now());
        syncPeers();
        break;
      case "bye":
        peers.current.delete(data.from);
        syncPeers();
        break;
      case "chat":
        setChatLog((prev) =>
          [{ from: data.from, text: data.text }, ...prev].slice(0, 8),
        );
        break;
      case "burst": {
        const latency = now() - data.sentAt;
        let run = runs.current.get(data.runId);
        if (!run) {
          run = {
            total: data.total,
            seen: new Set(),
            lastSeq: -1,
            outOfOrder: 0,
            duplicates: 0,
            latencies: [],
          };
          runs.current.set(data.runId, run);
        }
        if (run.seen.has(data.seq)) run.duplicates++;
        else run.seen.add(data.seq);
        if (data.seq < run.lastSeq) run.outOfOrder++;
        run.lastSeq = data.seq;
        run.latencies.push(latency);
        break;
      }
      case "end": {
        const { runId, from, total } = data;
        setTimeout(() => finalize(runId, from, total), REPORT_DELAY_MS);
        break;
      }
      case "report":
        setReports((prev) =>
          prev.some(
            (r) =>
              r.runId === data.stats.runId &&
              r.reporter === data.stats.reporter,
          )
            ? prev
            : [...prev, data.stats],
        );
        break;
    }
  }

  const post = useBroadcastChannel<Msg>(CHANNEL, handle);
  postRef.current = post;

  useEffect(() => {
    post({ type: "hello", from: tabId });
    const beat = setInterval(
      () => post({ type: "beat", from: tabId }),
      BEAT_MS,
    );
    const sweep = setInterval(() => {
      const cutoff = Date.now() - PEER_TIMEOUT_MS;
      for (const [id, seen] of peers.current)
        if (seen < cutoff) peers.current.delete(id);
      const next = [...peers.current.keys()].sort();
      setPeerIds((prev) => (prev.join() === next.join() ? prev : next));
    }, 1000);
    const bye = () => post({ type: "bye", from: tabId });
    window.addEventListener("pagehide", bye);
    return () => {
      clearInterval(beat);
      clearInterval(sweep);
      window.removeEventListener("pagehide", bye);
    };
  }, [post, tabId]);

  const volume = count * bytes;
  const tooBig = volume > MAX_VOLUME;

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
    // The channel does not echo to the sender, so this tab adds its own message.
    setChatLog((prev) => [{ from: "you", text }, ...prev].slice(0, 8));
    setChatText("");
  }

  const currentReports = reports.filter((r) => r.runId === lastSend?.runId);

  return (
    <>
      <p className="crumb">
        <Link to="/">Test bench</Link> / Core set
      </p>
      <h1>BroadcastChannel</h1>
      <p className="lead">
        A way for the tabs of one website to send messages to each other. This
        page explains how it works, lets you try it and measures how reliable it
        is.
      </p>

      <h2>The idea</h2>
      <p className="bc-text">
        Think of a walkie-talkie channel. Every tab of this website can tune in
        to the same channel name. When one tab speaks, every other tab that is
        tuned in hears it. A tab that is closed, or that belongs to another
        website, hears nothing. Nobody records the conversation, so a tab that
        tunes in later does not hear what was said before.
      </p>
      <ul className="bc-text">
        <li>
          <strong>Who can listen:</strong> tabs, windows, iframes and workers of
          the same website.
        </li>
        <li>
          <strong>Who hears a message:</strong> every other listener at that
          moment, but not the sender.
        </li>
        <li>
          <strong>What is kept:</strong> nothing. Messages are not stored or
          queued.
        </li>
      </ul>
      <details className="bc-details">
        <summary>For developers</summary>
        <pre className="bc-code">
          <code>{SNIPPET}</code>
        </pre>
        <p className="bc-text">
          "Same website" means same origin: protocol, host and port. Data is
          copied with the structured clone algorithm, so objects, arrays, dates
          and binary data work, but functions and DOM nodes do not. See section
          3.3 of the research document.
        </p>
      </details>

      <h2>Try it</h2>
      <ol className="bc-text">
        <li>Open this page in a second tab.</li>
        <li>Check the list of tabs below. Both tabs should appear.</li>
        <li>Send a message in one tab and watch it arrive in the other.</li>
        <li>Close one tab. It disappears from the list after a few seconds.</li>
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
        <span>Tabs on this channel ({CHANNEL}):</span>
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

      <h2>What it is used for</h2>
      <p className="bc-text">
        Each example opens in its own small window. Open the same example twice
        and place the windows side by side. Every window lists the messages it
        sends and receives.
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
      <p className="bc-text">
        Passing a message between tabs feels instant, but is every message
        delivered, in the right order, and how long does it take? This test
        sends many messages at once from one tab and lets the other tabs check
        what they received.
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
            after the last message. Your own tab has no result, because a
            channel does not hear itself.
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
        <dt>Min, avg, max ms</dt>
        <dd>
          Time from sending to receiving, in milliseconds. 1000 ms is one
          second.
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
          Playwright runs these same checks in Chromium, Firefox and WebKit with
          several tabs:
          <code> npm run test</code>. The tests also record latency for
          different message sizes to <code>results/</code>, so a run can be
          repeated and compared.
        </p>
      </details>

      <h2>When not to use it</h2>
      <ul className="bc-text">
        <li>
          The tabs belong to different websites. Use{" "}
          <Link to="/poc/post-message">postMessage</Link>.
        </li>
        <li>
          A tab that opens later must see earlier data. Use the{" "}
          <Link to="/poc/storage-event">storage event</Link> or a server.
        </li>
        <li>
          You need confirmation that a message arrived. The channel gives none.
        </li>
        <li>
          The other side is on a different device. Use a{" "}
          <Link to="/poc/websocket-relay">server relay</Link>.
        </li>
        <li>
          The message contains a secret. Any script of the same website can join
          the channel.
        </li>
      </ul>
    </>
  );
}
