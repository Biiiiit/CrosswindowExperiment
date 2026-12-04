import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { LogList } from "../examples/ExampleFrame";
import { PING_FRAME } from "../examples/frameDocs";
import { openPopupAt, openPopup } from "../examples/openPopup";
import { usePmLog } from "../examples/pmLog";
import "./broadcast-channel-poc.css";
import "./post-message-poc.css";
import "../examples/examples.css";

const now = () => performance.timeOrigin + performance.now();
const MAX_VOLUME = 100 * 1024 * 1024;
const SIZES = [
  { label: "16 B", bytes: 16 },
  { label: "1 KB", bytes: 1024 },
  { label: "10 KB", bytes: 10 * 1024 },
  { label: "100 KB", bytes: 100 * 1024 },
  { label: "1 MB", bytes: 1024 * 1024 },
  { label: "5 MB", bytes: 5 * 1024 * 1024 },
];

const SNIPPET = `// Sender: needs a reference to the other window.
const popup = window.open("https://shop.example.com/pay");
popup.postMessage({ type: "hello" }, "https://shop.example.com");

// Receiver: always check who sent it.
window.addEventListener("message", (event) => {
  if (event.origin !== "https://app.example.com") return;
  console.log(event.data);
});`;

const EXAMPLES = [
  {
    id: "login",
    path: "/examples/login",
    title: "Signing in with a popup",
    text: 'An app opens a sign-in window from another website. When you press Allow, that window sends the result back to the app and closes. This is how most "Sign in with ..." buttons work.',
  },
  {
    id: "payment",
    path: "/examples/payment",
    title: "An embedded payment form",
    text: "A shop shows a card form that is served by the payment provider inside an iframe. The shop never sees the card number. It only receives a token through a message.",
  },
  {
    id: "embed",
    path: "/examples/embed",
    title: "An embedded widget that resizes itself",
    text: "A widget on someone else's website tells its host page how tall it is, so the page can fit the frame around it. The page can also send settings, such as a theme, back to the widget.",
  },
];

interface Stats {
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

function asStats(x: unknown): Stats | null {
  if (!x || typeof x !== "object") return null;
  const s = x as Record<string, unknown>;
  const required = ["total", "received", "missing", "outOfOrder", "duplicates"];
  if (!required.every((k) => typeof s[k] === "number")) return null;
  const n = (v: unknown) => (typeof v === "number" ? v : null);
  return {
    total: s.total as number,
    received: s.received as number,
    missing: s.missing as number,
    outOfOrder: s.outOfOrder as number,
    duplicates: s.duplicates as number,
    minMs: n(s.minMs),
    avgMs: n(s.avgMs),
    p95Ms: n(s.p95Ms),
    maxMs: n(s.maxMs),
    visibility: typeof s.visibility === "string" ? s.visibility : "unknown",
  };
}

const fmt = (v: number | null) => (v === null ? "-" : v.toFixed(2));

export default function PostMessagePoc() {
  const { log, add } = usePmLog();
  const isLocalhost = window.location.hostname === "localhost";
  const [crossOrigin, setCrossOrigin] = useState(false);
  const [popupReady, setPopupReady] = useState(false);
  const [text, setText] = useState("hello popup");
  const [balance, setBalance] = useState(100);
  const [checkOrigin, setCheckOrigin] = useState(true);
  const [count, setCount] = useState(1000);
  const [bytes, setBytes] = useState(1024);
  const [lastSend, setLastSend] = useState<{
    count: number;
    bytes: number;
    ms: number;
  } | null>(null);
  const [report, setReport] = useState<Stats | null>(null);

  const popupRef = useRef<Window | null>(null);
  const popupOrigin = useRef(window.location.origin);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const checkRef = useRef(true);
  checkRef.current = checkOrigin;
  const runId = useRef("");

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const fromPopup =
        popupRef.current !== null && e.source === popupRef.current;
      const fromFrame =
        iframeRef.current?.contentWindow != null &&
        e.source === iframeRef.current.contentWindow;
      if (!fromPopup && !fromFrame) return; // some other window or tool: not part of this demo
      const d = e.data as Record<string, unknown> | null;
      if (!d || typeof d !== "object" || typeof d.type !== "string") {
        add("rejected", "a message without a type");
        return;
      }

      if (fromPopup) {
        if (e.origin !== popupOrigin.current) {
          add(
            "rejected",
            `${d.type} from origin "${e.origin}" (expected ${popupOrigin.current})`,
          );
          return;
        }
        if (d.type === "ready") {
          setPopupReady(true);
          add("received", `ready (origin ${e.origin})`);
        } else if (d.type === "ack" && typeof d.text === "string") {
          add("received", `ack: the popup received "${d.text}"`);
        } else if (d.type === "text" && typeof d.text === "string") {
          add("received", `text from the popup: ${d.text}`);
        } else if (d.type === "report" && d.runId === runId.current) {
          setReport(asStats(d.stats));
        }
        return;
      }

      // From the sandboxed frame. Its origin is "null", so it can never match our own origin.
      if (d.type === "pong") {
        add(
          "received",
          `pong. The frame says its origin is ${String(d.frameOrigin)}, the browser says ${e.origin}`,
        );
      } else if (d.type === "set-balance" && typeof d.value === "number") {
        if (checkRef.current && e.origin !== window.location.origin) {
          add(
            "rejected",
            `set-balance from origin "${e.origin}" (allowed: ${window.location.origin})`,
          );
          return;
        }
        setBalance(d.value);
        add(
          "received",
          `set-balance ${d.value} from origin "${e.origin}"${checkRef.current ? "" : " (origin not checked)"}`,
        );
      }
    };
    window.addEventListener("message", onMessage);
    const poll = setInterval(() => {
      if (popupRef.current?.closed) {
        popupRef.current = null;
        setPopupReady(false);
      }
    }, 1000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearInterval(poll);
    };
  }, [add]);

  function openReceiver() {
    const origin = crossOrigin
      ? window.location.origin.replace("localhost", "127.0.0.1")
      : window.location.origin;
    const base = import.meta.env.BASE_URL.replace(/\/$/, "");
    popupOrigin.current = origin;
    setPopupReady(false);
    setReport(null);
    const q = encodeURIComponent(window.location.origin);
    popupRef.current = openPopupAt(
      `${origin}${base}/examples/postmessage-popup?parent=${q}`,
      0,
    );
    add("sent", `opened the popup at ${origin}`);
  }

  function toPopup(msg: unknown): boolean {
    const w = popupRef.current;
    if (!w || w.closed) {
      add("rejected", "no popup is open");
      return false;
    }
    w.postMessage(msg, popupOrigin.current); // targetOrigin: only a window at this origin may receive it
    return true;
  }

  function sendText() {
    if (toPopup({ type: "text", text })) add("sent", `text: ${text}`);
  }

  function pingFrame() {
    iframeRef.current?.contentWindow?.postMessage({ type: "ping" }, "*");
    add(
      "sent",
      'ping to the frame (targetOrigin "*", because the frame has no real origin)',
    );
  }

  const tooBig = count * bytes > MAX_VOLUME;

  function sendBurst() {
    runId.current = Date.now().toString(36);
    const payload = "x".repeat(bytes);
    const t0 = performance.now();
    for (let seq = 0; seq < count; seq++) {
      if (
        !toPopup({
          type: "burst",
          runId: runId.current,
          seq,
          total: count,
          sentAt: now(),
          payload,
        })
      )
        return;
    }
    const ms = performance.now() - t0;
    toPopup({ type: "end", runId: runId.current, total: count });
    setReport(null);
    setLastSend({ count, bytes, ms });
  }

  return (
    <>
      <p className="crumb">
        <Link to="/">Test bench</Link> / Core set
      </p>
      <h1>window.postMessage</h1>
      <p className="lead">
        A way for one window to send a message to a specific other window, even
        when the two belong to different websites. Research:{" "}
        <Link to="/research#3-1-window-postmessage">section 3.1</Link>.
      </p>

      <h2>The idea</h2>
      <p className="bc-text">
        Think of sending a letter to one specific address. You need the address
        first: a reference to the other window, which you get when you open it
        or when it is embedded in your page. On the envelope you write which
        website may open the letter. The receiver looks at the stamp on the
        letter, the origin of the sender, and decides whether to trust it.
      </p>
      <ul className="bc-text">
        <li>
          <strong>Who can talk:</strong> two windows where one holds a reference
          to the other: a page and its popup, or a page and an iframe.
        </li>
        <li>
          <strong>Across websites:</strong> yes. This is the only mechanism in
          this test bench that is made for it.
        </li>
        <li>
          <strong>What is kept:</strong> nothing. There is no confirmation and
          no queue for a window that is closed.
        </li>
      </ul>
      <details className="bc-details">
        <summary>For developers</summary>
        <pre className="bc-code">
          <code>{SNIPPET}</code>
        </pre>
        <p className="bc-text">
          Data is copied with the structured clone algorithm. The sender picks a
          <code> targetOrigin</code>; the receiver reads{" "}
          <code>event.origin</code> and
          <code> event.source</code>. Any window that holds a reference can
          send, so the receiver must check the origin and validate the data.
        </p>
      </details>

      <h2>Try it</h2>
      <h3>1. A popup window</h3>
      <p className="bc-text">
        Open a popup. It tells this page that it is ready, and from then on the
        two windows can talk. Messages from other windows are rejected.
      </p>
      {isLocalhost && (
        <label className="bc-note">
          <input
            type="checkbox"
            checked={crossOrigin}
            onChange={(e) => setCrossOrigin(e.target.checked)}
            data-testid="cross-origin"
          />{" "}
          Open the popup on a different origin (127.0.0.1). Start the dev server
          with <code>npm run dev -- --host</code> first.
        </label>
      )}
      <div className="bc-controls">
        <button onClick={openReceiver} data-testid="open-popup">
          Open popup
        </button>
        <span className="pm-status" data-testid="popup-status">
          {popupReady ? "Connected" : "No popup connected"}
        </span>
      </div>
      <div className="bc-controls">
        <label>
          Message
          <input
            className="bc-wide"
            value={text}
            onChange={(e) => setText(e.target.value)}
            data-testid="text-input"
          />
        </label>
        <button
          onClick={sendText}
          disabled={!popupReady}
          data-testid="send-text"
        >
          Send to the popup
        </button>
      </div>

      <h3>2. A frame from another origin</h3>
      <p className="bc-text">
        The box below is an iframe that the browser treats as a different
        origin: its origin is the string "null". Press the button and compare
        what the frame says about itself with what the browser reports.
      </p>
      <iframe
        ref={iframeRef}
        sandbox="allow-scripts"
        srcDoc={PING_FRAME}
        title="Sandboxed frame"
        className="pm-frame"
        data-testid="ping-frame"
      />
      <div className="bc-controls">
        <button onClick={pingFrame} data-testid="ping">
          Send a ping to the frame
        </button>
      </div>

      <h3>3. Why the origin check matters</h3>
      <p className="bc-text">
        This page keeps an account balance. Anything that can send a message
        could try to change it. Press the button inside the frame above. With
        the check on, the page only accepts messages from its own origin and
        rejects the frame. Switch the check off and try again.
      </p>
      <p className="pm-balance">
        Balance: <span data-testid="balance">{balance}</span>
      </p>
      <div className="bc-controls">
        <label>
          <span>
            <input
              type="checkbox"
              checked={checkOrigin}
              onChange={(e) => setCheckOrigin(e.target.checked)}
              data-testid="check-origin"
            />{" "}
            Check the origin of incoming messages
          </span>
        </label>
        <button onClick={() => setBalance(100)} data-testid="reset-balance">
          Reset balance
        </button>
      </div>

      <h3>Message log</h3>
      <p className="bc-note">
        Every demo above writes here. Rejected messages are marked in red.
      </p>
      <LogList log={log} testId="pm-log" empty="No messages yet." />

      <h2>What it is used for</h2>
      <p className="bc-text">
        Each example opens in its own small window and shows what is sent,
        received or rejected.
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
        Is every message delivered, in the right order, and how long does it
        take? Open the popup above, then send many messages at once. The popup
        checks what it received and reports back. With the "different origin"
        option on, you measure messages that cross an origin boundary.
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
          disabled={tooBig || !popupReady}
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
        <p className="bc-note">
          Sent {lastSend.count} messages of {lastSend.bytes} bytes in{" "}
          {lastSend.ms.toFixed(1)} ms. The popup reports about half a second
          after the last message.
        </p>
      )}
      <div className="bc-scroll" data-testid="report">
        {report ? (
          <table className="index">
            <thead>
              <tr>
                <th>Received</th>
                <th>Missing</th>
                <th>Out of order</th>
                <th>Duplicates</th>
                <th>Min ms</th>
                <th>Avg ms</th>
                <th>p95 ms</th>
                <th>Max ms</th>
                <th>Popup was</th>
              </tr>
            </thead>
            <tbody>
              <tr
                data-testid="report-row"
                data-received={report.received}
                data-total={report.total}
                data-missing={report.missing}
                data-out-of-order={report.outOfOrder}
                data-duplicates={report.duplicates}
                data-avg-ms={report.avgMs ?? ""}
                data-p95-ms={report.p95Ms ?? ""}
              >
                <td>
                  {report.received} / {report.total}
                </td>
                <td>{report.missing}</td>
                <td>{report.outOfOrder}</td>
                <td>{report.duplicates}</td>
                <td>{fmt(report.minMs)}</td>
                <td>{fmt(report.avgMs)}</td>
                <td>{fmt(report.p95Ms)}</td>
                <td>{fmt(report.maxMs)}</td>
                <td>{report.visibility}</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <p className="bc-note">No result yet.</p>
        )}
      </div>
      <h3>How to read the results</h3>
      <dl className="bc-glossary">
        <dt>Received / Missing</dt>
        <dd>Messages that arrived, and messages that never did.</dd>
        <dt>Out of order</dt>
        <dd>
          Messages that arrived after a later one. Zero means the order was
          kept.
        </dd>
        <dt>Duplicates</dt>
        <dd>Messages that arrived more than once.</dd>
        <dt>Min, avg, max ms</dt>
        <dd>Time from sending to receiving, in milliseconds.</dd>
        <dt>p95 ms</dt>
        <dd>
          95 out of 100 messages were faster than this. It shows the slow cases
          that the average hides.
        </dd>
      </dl>
      <details className="bc-details">
        <summary>For developers: automated tests</summary>
        <p className="bc-text">
          Playwright runs the popup, frame, origin-check and burst tests in
          Chromium, Firefox and WebKit: <code>npm run test</code>. The latency
          per message size goes to <code>results/</code>.
        </p>
      </details>

      <h2>When not to use it</h2>
      <ul className="bc-text">
        <li>
          You have no reference to the other window, for example two separate
          tabs. Use <Link to="/poc/broadcast-channel">BroadcastChannel</Link>.
        </li>
        <li>
          You want a private line between two windows after the first contact.
          Use <Link to="/poc/message-channel">MessageChannel</Link>.
        </li>
        <li>
          A window that opens later must see earlier data. Use the{" "}
          <Link to="/poc/storage-event">storage event</Link> or a server.
        </li>
        <li>
          You need to know that a message arrived. There is no confirmation.
        </li>
        <li>
          You send sensitive data with the target origin set to "*". Always name
          the exact origin.
        </li>
      </ul>
    </>
  );
}
