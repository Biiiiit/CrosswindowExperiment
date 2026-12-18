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
import {
  storageGet,
  storageKeys,
  storageRemove,
  storageSet,
  useStorageEvent,
} from "../hooks/useStorageEvent";
import "./broadcast-channel-poc.css";

const PREFIX = "poc-storage-event:";
const CHAT_KEY = `${PREFIX}chat`;
const NOTE_KEY = `${PREFIX}note`;
const DEMO_KEY = `${PREFIX}demo`;
const BURST_KEY = `${PREFIX}burst`;
const CONTROL_KEY = `${PREFIX}control`;
const PRESENCE_PREFIX = `${PREFIX}presence:`;
const REPORT_PREFIX = `${PREFIX}report:`;
const QUOTA_KEY = `${PREFIX}quota-test`;

const BEAT_MS = 2000;
const PEER_TIMEOUT_MS = 6000;
const REPORT_DELAY_MS = 500;
const CLEANUP_DELAY_MS = 1500;
const MAX_VOLUME = 100 * 1024 * 1024;
const LIMIT_CAP = 40 * 1024 * 1024;

const EXAMPLES = [
  {
    id: "logout",
    path: "/examples/storage-account",
    title: "Logging out of every tab, with the state in storage",
    text: "The login state is a key in localStorage. Log out in one window and the other windows notice that the key changed. A window that opens later reads the same key, so it starts logged out as well. There is no separate channel.",
  },
  {
    id: "settings",
    path: "/examples/storage-settings",
    title: "Keeping preferences in sync",
    text: "Theme, language and text size are saved in localStorage. Change one in a window and the others follow. Close everything and open the example again: the preferences are still there.",
  },
  {
    id: "refresh",
    path: "/examples/storage-refresh",
    title: "Telling other windows to refresh",
    text: "Here the key is a message, not a state. One window tells the others to load their data again. It shows why a message needs a changing value, or a key that is removed again, because saving an unchanged value fires no event.",
  },
];

const SNIPPET = `// In tab A
localStorage.setItem("theme", "dark");

// In tab B (and every other tab of the same site, but not tab A)
window.addEventListener("storage", (event) => {
  if (event.key === "theme") {
    console.log(event.oldValue, "->", event.newValue);
  }
});`;

/** Epoch-based high-resolution time, comparable across tabs on one machine. */
const now = () => performance.timeOrigin + performance.now();

interface Stats extends RunStats {
  runId: string;
  sender: string;
  reporter: string;
}

interface Chat {
  type: "chat";
  from: string;
  text: string;
  nonce: number;
}
interface Burst {
  type: "burst";
  from: string;
  runId: string;
  seq: number;
  total: number;
  bytes: number;
  sentAt: number;
  payload: string;
}
interface End {
  type: "end";
  from: string;
  runId: string;
  total: number;
}
interface Report {
  type: "report";
  from: string;
  runId: string;
  stats: Stats;
}

/** localStorage only holds strings, so every message is JSON text. */
function parse(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function asObject(d: unknown): Record<string, unknown> | null {
  return typeof d === "object" && d !== null
    ? (d as Record<string, unknown>)
    : null;
}

// Runtime validation: types are erased at runtime and any script of the site can write here.
function isChat(d: unknown): d is Chat {
  const m = asObject(d);
  return (
    m !== null &&
    m.type === "chat" &&
    typeof m.from === "string" &&
    typeof m.text === "string" &&
    m.text.length <= 200
  );
}
function isBurst(d: unknown): d is Burst {
  const m = asObject(d);
  return (
    m !== null &&
    m.type === "burst" &&
    typeof m.from === "string" &&
    typeof m.runId === "string" &&
    typeof m.seq === "number" &&
    typeof m.total === "number" &&
    typeof m.bytes === "number" &&
    typeof m.sentAt === "number" &&
    typeof m.payload === "string"
  );
}
function isEnd(d: unknown): d is End {
  const m = asObject(d);
  return (
    m !== null &&
    m.type === "end" &&
    typeof m.from === "string" &&
    typeof m.runId === "string" &&
    typeof m.total === "number"
  );
}
function isReport(d: unknown): d is Report {
  const m = asObject(d);
  return (
    m !== null &&
    m.type === "report" &&
    typeof m.runId === "string" &&
    asObject(m.stats) !== null
  );
}

/** Ids of the other tabs that have written a recent heartbeat. */
function scanPeers(self: string): string[] {
  const cutoff = Date.now() - PEER_TIMEOUT_MS;
  const ids: string[] = [];
  for (const key of storageKeys(PRESENCE_PREFIX)) {
    const id = key.slice(PRESENCE_PREFIX.length);
    const beat = Number(storageGet(key));
    if (id === self) continue;
    if (beat >= cutoff) ids.push(id);
    else if (beat < cutoff - PEER_TIMEOUT_MS) storageRemove(key); // left behind by a tab that crashed
  }
  return ids.sort();
}

const fmt = (v: number | null) => (v === null ? "-" : v.toFixed(2));

const SIZES: { label: string; bytes: number }[] = [
  { label: "16 B", bytes: 16 },
  { label: "1 KB", bytes: 1024 },
  { label: "10 KB", bytes: 10 * 1024 },
  { label: "100 KB", bytes: 100 * 1024 },
  { label: "1 MB", bytes: 1024 * 1024 },
];

const WRITE_SIZES = SIZES.filter((s) => s.bytes >= 1024);

interface WriteCost {
  bytes: number;
  label: string;
  avgMs: number;
  maxMs: number;
  error: string | null;
}

/** Times synchronous writes of increasing size to a scratch key. */
function measureWrites(): WriteCost[] {
  const rows: WriteCost[] = [];
  for (const { bytes, label } of WRITE_SIZES) {
    const times: number[] = [];
    let error: string | null = null;
    for (let i = 0; i < 10 && error === null; i++) {
      // The last character changes, because writing an unchanged value is skipped.
      const value = "x".repeat(bytes - 1) + String(i % 10);
      const t0 = performance.now();
      error = storageSet(QUOTA_KEY, value);
      times.push(performance.now() - t0);
    }
    storageRemove(QUOTA_KEY);
    rows.push({
      bytes,
      label,
      avgMs: times.reduce((a, b) => a + b, 0) / Math.max(1, times.length),
      maxMs: Math.max(...times),
      error,
    });
  }
  return rows;
}

interface Limit {
  chars: number;
  hitLimit: boolean;
}

/** Finds the longest string that fits under one key by doubling, then bisecting. */
function findLimit(): Limit {
  const fits = (n: number) => storageSet(QUOTA_KEY, "x".repeat(n)) === null;
  let ok = 0;
  let size = 1024;
  while (size <= LIMIT_CAP && fits(size)) {
    ok = size;
    size *= 2;
  }
  const hitLimit = size <= LIMIT_CAP;
  let lo = ok;
  let hi = Math.min(size, LIMIT_CAP);
  while (hitLimit && hi - lo > 1024) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  storageRemove(QUOTA_KEY);
  return { chars: hitLimit ? lo : LIMIT_CAP, hitLimit };
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

export default function StorageEventPoc() {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [peerIds, setPeerIds] = useState<string[]>([]);
  const [chatText, setChatText] = useState("");
  const [chatLog, setChatLog] = useState<{ from: string; text: string }[]>([]);
  const [note, setNote] = useState(() => storageGet(NOTE_KEY) ?? "");
  const [demoValue, setDemoValue] = useState("blue");
  const [demoWrites, setDemoWrites] = useState(0);
  const [demoEvents, setDemoEvents] = useState<
    { oldValue: string | null; newValue: string | null }[]
  >([]);
  const [count, setCount] = useState(1000);
  const [bytes, setBytes] = useState(1024);
  const [mode, setMode] = useState<"same" | "unique">("same");
  const [lastSend, setLastSend] = useState<{
    runId: string;
    count: number;
    bytes: number;
    ms: number;
    error: string | null;
  } | null>(null);
  const [reports, setReports] = useState<Stats[]>([]);
  const [localLog, setLocalLog] = useState<Stats[]>([]);
  const [writeCosts, setWriteCosts] = useState<WriteCost[] | null>(null);
  const [limit, setLimit] = useState<Limit | null>(null);
  const [busy, setBusy] = useState<"writes" | "limit" | null>(null);

  const runs = useRef(new Map<string, Run>());

  function syncPeers() {
    const next = scanPeers(tabId);
    setPeerIds((prev) => (prev.join() === next.join() ? prev : next));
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
    // The report travels back the same way: as a key that changes.
    storageSet(
      `${REPORT_PREFIX}${tabId}`,
      JSON.stringify({ type: "report", from: tabId, runId, stats }),
    );
  }

  useStorageEvent((event) => {
    const key = event.key;
    if (key === null) {
      // localStorage.clear() was called in another tab.
      setNote("");
      syncPeers();
      return;
    }
    if (!key.startsWith(PREFIX)) return;

    if (key.startsWith(PRESENCE_PREFIX)) {
      syncPeers();
    } else if (key === DEMO_KEY) {
      setDemoEvents((prev) =>
        [{ oldValue: event.oldValue, newValue: event.newValue }, ...prev].slice(
          0,
          8,
        ),
      );
    } else if (key === NOTE_KEY) {
      setNote(event.newValue ?? "");
    } else if (event.newValue === null) {
      // A removal. Nothing to do: cleanup of messages is not a message.
    } else if (key === CHAT_KEY) {
      const data = parse(event.newValue);
      if (isChat(data))
        setChatLog((prev) =>
          [{ from: data.from, text: data.text }, ...prev].slice(0, 8),
        );
    } else if (key === BURST_KEY || key.startsWith(`${BURST_KEY}:`)) {
      // Read event.newValue, not localStorage: the key may be overwritten or removed by now.
      const data = parse(event.newValue);
      if (!isBurst(data)) return;
      let run = runs.current.get(data.runId);
      if (!run) {
        run = newRun(data.total);
        runs.current.set(data.runId, run);
      }
      record(
        run,
        data.seq,
        now() - data.sentAt,
        payloadSize(data.payload),
        data.bytes,
      );
    } else if (key === CONTROL_KEY) {
      const data = parse(event.newValue);
      if (isEnd(data))
        setTimeout(
          () => finalize(data.runId, data.from, data.total),
          REPORT_DELAY_MS,
        );
    } else if (key.startsWith(REPORT_PREFIX)) {
      const data = parse(event.newValue);
      if (!isReport(data)) return;
      const stats = data.stats;
      setReports((prev) =>
        prev.some(
          (r) => r.runId === stats.runId && r.reporter === stats.reporter,
        )
          ? prev
          : [...prev, stats],
      );
      storageRemove(key); // the sender has read it, so tidy up
    }
  });

  useEffect(() => {
    const mine = `${PRESENCE_PREFIX}${tabId}`;
    // Remove what an earlier session may have left behind.
    for (const key of storageKeys(REPORT_PREFIX)) storageRemove(key);
    storageRemove(BURST_KEY);
    storageRemove(CONTROL_KEY);

    const beat = () => {
      storageSet(mine, String(Date.now()));
    };
    beat();
    syncPeers();
    const beatTimer = setInterval(beat, BEAT_MS);
    const sweepTimer = setInterval(syncPeers, 1000);
    const bye = () => storageRemove(mine);
    window.addEventListener("pagehide", bye);
    return () => {
      clearInterval(beatTimer);
      clearInterval(sweepTimer);
      window.removeEventListener("pagehide", bye);
      bye();
    };
  }, [tabId]);

  const volume = count * bytes;
  const tooBig = volume > MAX_VOLUME;

  function sendBurst() {
    const runId = `${tabId}-${Date.now().toString(36)}`;
    const payload = "x".repeat(bytes);
    let error: string | null = null;
    const t0 = performance.now();
    for (let seq = 0; seq < count && error === null; seq++) {
      const key = mode === "same" ? BURST_KEY : `${BURST_KEY}:${runId}:${seq}`;
      const message: Burst = {
        type: "burst",
        from: tabId,
        runId,
        seq,
        total: count,
        bytes,
        sentAt: now(),
        payload,
      };
      error = storageSet(key, JSON.stringify(message));
      // A key per message would fill the quota, so each one is removed again at once.
      if (mode === "unique") storageRemove(key);
    }
    const ms = performance.now() - t0;
    // The control message carries a runId, so its value is new for every run.
    storageSet(
      CONTROL_KEY,
      JSON.stringify({ type: "end", from: tabId, runId, total: count }),
    );
    setTimeout(() => {
      storageRemove(BURST_KEY);
      storageRemove(CONTROL_KEY);
    }, CLEANUP_DELAY_MS);
    setReports([]);
    setLastSend({ runId, count, bytes, ms, error });
  }

  function sendChat() {
    const text = chatText.trim();
    if (!text) return;
    const message: Chat = {
      type: "chat",
      from: tabId,
      text,
      nonce: Math.random(),
    };
    storageSet(CHAT_KEY, JSON.stringify(message));
    // The writing tab gets no event, so it adds its own message.
    setChatLog((prev) => [{ from: "you", text }, ...prev].slice(0, 8));
    setChatText("");
  }

  function changeNote(value: string) {
    setNote(value);
    storageSet(NOTE_KEY, value);
  }

  function writeDemo() {
    storageSet(DEMO_KEY, demoValue);
    setDemoWrites((n) => n + 1);
  }

  async function runWrites() {
    setBusy("writes");
    await pause(30); // let the button state paint before the page blocks
    setWriteCosts(measureWrites());
    setBusy(null);
  }

  async function runLimit() {
    setBusy("limit");
    await pause(30);
    setLimit(findLimit());
    setBusy(null);
  }

  const currentReports = reports.filter((r) => r.runId === lastSend?.runId);

  return (
    <>
      <p className="crumb">
        <Link to="/">Test bench</Link> / Core set
      </p>
      <h1>storage event</h1>
      <p className="lead">
        A way for the tabs of one website to notice that something was saved.
        This page explains how it works, lets you try it and measures what it
        can and cannot do.
      </p>

      <h2>The idea</h2>
      <p className="bc-text">
        Think of a noticeboard in a shared hallway. A tab does not call the
        others. It pins a note on the board, and every other tab that looks at
        the board sees that something changed. The note stays there until
        somebody replaces it, so a tab that walks in later can still read it.
        The tab that pinned the note is not told about its own change.
      </p>
      <ul className="bc-text">
        <li>
          <strong>Who is told:</strong> every other open tab, window or iframe
          of the same website, but not the tab that made the change.
        </li>
        <li>
          <strong>When:</strong> only if the saved value really changed. Saving
          the same value again says nothing.
        </li>
        <li>
          <strong>What is kept:</strong> the latest value of each key, also
          after the tabs are closed. Values are always text.
        </li>
      </ul>
      <details className="bc-details">
        <summary>For developers</summary>
        <pre className="bc-code">
          <code>{SNIPPET}</code>
        </pre>
        <p className="bc-text">
          The event belongs to <code>localStorage</code>. It carries the{" "}
          <code>key</code>, the <code>oldValue</code> and the{" "}
          <code>newValue</code> (<code>null</code> for a removal), and{" "}
          <code>key</code> is <code>null</code> after{" "}
          <code>localStorage.clear()</code>. Objects have to go through{" "}
          <code>JSON.stringify</code>. Read <code>event.newValue</code> instead
          of calling <code>getItem</code> again, because the key may have
          changed since. Writing is synchronous. See section 3.4 of the research
          document.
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
        <span>Tabs that wrote a heartbeat to storage:</span>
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

      <h3>A tab that opens later</h3>
      <p className="bc-text">
        A message on a channel is gone once it has been said. A value in storage
        is not. Type a note below, then open this page in a new tab or reload
        it. The note is still there.
      </p>
      <div className="bc-controls">
        <label>
          Shared note
          <input
            className="bc-wide"
            maxLength={200}
            value={note}
            data-testid="note-input"
            onChange={(e) => changeNote(e.target.value)}
          />
        </label>
      </div>

      <h3>Saving the same value again</h3>
      <p className="bc-text">
        Save a value in one tab and look at the list in another tab. Save the
        same value a second time and no new event arrives, because nothing
        changed. A message that has to arrive every time needs something that is
        different each time, such as a counter or a timestamp.
      </p>
      <div className="bc-controls">
        <label>
          Value
          <input
            value={demoValue}
            data-testid="demo-input"
            onChange={(e) => setDemoValue(e.target.value)}
          />
        </label>
        <button onClick={writeDemo} data-testid="demo-write">
          Save value
        </button>
      </div>
      <p className="bc-meta">
        <span>
          Saves in this tab:{" "}
          <strong data-testid="demo-writes">{demoWrites}</strong>
        </span>
        <span>
          Events received from other tabs:{" "}
          <strong data-testid="demo-events">{demoEvents.length}</strong>
        </span>
      </p>
      <ul className="bc-log" data-testid="demo-log">
        {demoEvents.length === 0 && <li className="bc-note">No events yet.</li>}
        {demoEvents.map((e, i) => (
          <li key={i} data-testid="demo-event">
            {e.oldValue ?? "(nothing)"} → {e.newValue ?? "(removed)"}
          </li>
        ))}
      </ul>

      <h2>What it is used for</h2>
      <p className="bc-text">
        Each example opens in its own small window. Open the same example twice
        and place the windows side by side. Every window lists the changes it
        makes and the changes it hears about.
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
      <h3>Many changes in a row</h3>
      <p className="bc-text">
        Does every change arrive, in the right order, and how long does it take?
        This test saves many values from one tab and lets the other tabs check
        what they heard. It runs in two ways. With one key, every message
        overwrites the previous one. With a new key per message, nothing is
        overwritten and each key is removed again straight away.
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
        <label>
          Keys
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as "same" | "unique")}
            data-testid="mode-select"
          >
            <option value="same">One key, overwritten</option>
            <option value="unique">A new key per message</option>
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
          <p className="bc-note" data-testid="send-summary">
            Saved {lastSend.count} messages of {lastSend.bytes} bytes in{" "}
            {lastSend.ms.toFixed(1)} ms. Writing is synchronous, so this tab
            could do nothing else for that time. Receivers report about half a
            second after the last message. Your own tab has no result, because
            it hears no events about its own changes.
          </p>
          {lastSend.error && (
            <p className="bc-note bc-warn" data-testid="send-error">
              The run stopped early: {lastSend.error}.
            </p>
          )}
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
          Time from just before the save to the arrival of the event, in
          milliseconds. 1000 ms is one second.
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

      <h3>The cost of writing</h3>
      <p className="bc-text">
        Saving to storage is synchronous. The page waits until the browser has
        accepted the value. This test saves values of increasing size ten times
        each and times every save. Other tabs of this page will receive the
        events as well.
      </p>
      <div className="bc-controls">
        <button
          onClick={runWrites}
          disabled={busy !== null}
          data-testid="measure-writes"
        >
          {busy === "writes" ? "Measuring…" : "Measure writes"}
        </button>
      </div>
      {writeCosts && (
        <div className="bc-scroll" data-testid="write-table">
          <table className="index">
            <thead>
              <tr>
                <th>Size</th>
                <th>Avg ms per save</th>
                <th>Max ms</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {writeCosts.map((r) => (
                <tr
                  key={r.bytes}
                  data-testid="write-row"
                  data-bytes={r.bytes}
                  data-avg-ms={r.avgMs}
                >
                  <td>{r.label}</td>
                  <td>{fmt(r.avgMs)}</td>
                  <td>{fmt(r.maxMs)}</td>
                  <td>{r.error ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3>How much fits</h3>
      <p className="bc-text">
        Storage has a quota. This test saves longer and longer strings under one
        key until the browser refuses, then narrows down the largest length that
        still works. It removes the key again afterwards. While it runs, other
        saves on this website can fail.
      </p>
      <div className="bc-controls">
        <button
          onClick={runLimit}
          disabled={busy !== null}
          data-testid="find-limit"
        >
          {busy === "limit" ? "Searching…" : "Find the limit"}
        </button>
      </div>
      {limit && (
        <p
          className="bc-note"
          data-testid="limit-result"
          data-chars={limit.chars}
        >
          {limit.hitLimit
            ? `The largest value that fits is about ${limit.chars.toLocaleString("en")} characters.`
            : `No limit was reached up to ${limit.chars.toLocaleString("en")} characters.`}
        </p>
      )}
      <details className="bc-details">
        <summary>For developers: automated tests</summary>
        <p className="bc-text">
          Playwright runs these same checks in Chromium, Firefox and WebKit with
          several tabs:
          <code> npm run test</code>. The tests also write the burst, write cost
          and limit results to <code>results/</code>, so a run can be repeated
          and compared.
        </p>
      </details>

      <h2>When not to use it</h2>
      <ul className="bc-text">
        <li>
          You send a lot of data or send often. Every save blocks the page. Use{" "}
          <Link to="/poc/broadcast-channel">BroadcastChannel</Link>.
        </li>
        <li>
          The same message has to arrive every time. An unchanged value gives no
          event.
        </li>
        <li>
          The tabs belong to different websites. Use{" "}
          <Link to="/poc/post-message">postMessage</Link>.
        </li>
        <li>
          The other side is on a different device. Use a{" "}
          <Link to="/poc/websocket-relay">server relay</Link>.
        </li>
        <li>
          The value is a secret. Any script of the website can read storage, and
          it stays on disk.
        </li>
      </ul>
    </>
  );
}
