import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { LogList } from "../examples/ExampleFrame";
import { openPopup, openPopupAt } from "../examples/openPopup";
import { OriginSwitch, frameInfo, usePartner } from "../examples/Partner";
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
    text: "A shop shows a card form that is a page of the payment provider, inside an iframe. The shop tells the form the amount. The form gives the shop a token and never the card number.",
  },
  {
    id: "embed",
    path: "/examples/embed",
    title: "An embedded widget on a page",
    text: "A widget from another website sits inside a page. The page sets the visitor name and the theme. The widget reports how tall it is and which questions visitors ask.",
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

interface PopupInfo {
  id: number;
  origin: string;
  ready: boolean;
  closed: boolean;
}

export default function PostMessagePoc() {
  const { log, add } = usePmLog();
  const partner = usePartner();
  const [useReal, setUseReal] = useState(true);
  const frame = frameInfo(
    "ping.html",
    partner.partner,
    useReal && partner.partner !== null,
  );

  const [popups, setPopups] = useState<PopupInfo[]>([]);
  const [text, setText] = useState("hello popup");
  const [balance, setBalance] = useState(100);
  const [checkOrigin, setCheckOrigin] = useState(true);
  const [count, setCount] = useState(1000);
  const [bytes, setBytes] = useState(1024);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [lastSend, setLastSend] = useState<{
    count: number;
    bytes: number;
    ms: number;
    to: number;
  } | null>(null);
  const [report, setReport] = useState<{ from: number; stats: Stats } | null>(
    null,
  );

  // One reference per popup: postMessage can only reach a window you hold a reference to.
  const wins = useRef(new Map<number, Window>());
  const nextId = useRef(1);
  const popupsRef = useRef(popups);
  popupsRef.current = popups;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const checkRef = useRef(true);
  checkRef.current = checkOrigin;
  const runId = useRef("");

  const connected = popups.filter((p) => p.ready && !p.closed);
  const target = connected.find((p) => p.id === targetId) ?? connected[0];

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      let popup: PopupInfo | undefined;
      for (const [id, w] of wins.current)
        if (e.source === w) popup = popupsRef.current.find((p) => p.id === id);
      const fromFrame =
        iframeRef.current?.contentWindow != null &&
        e.source === iframeRef.current.contentWindow;
      if (!popup && !fromFrame) return; // some other window or tool: not part of this demo
      const d = e.data as Record<string, unknown> | null;
      if (!d || typeof d !== "object" || typeof d.type !== "string") {
        add("rejected", "a message without a type");
        return;
      }

      if (popup) {
        if (e.origin !== popup.origin) {
          add(
            "rejected",
            `${d.type} from popup #${popup.id} with origin "${e.origin}" (expected ${popup.origin})`,
          );
          return;
        }
        const id = popup.id;
        if (d.type === "ready") {
          setPopups((prev) =>
            prev.map((p) => (p.id === id ? { ...p, ready: true } : p)),
          );
          add("received", `ready from popup #${id} (origin ${e.origin})`);
        } else if (d.type === "ack" && typeof d.text === "string") {
          add("received", `ack from popup #${id}: it received "${d.text}"`);
        } else if (d.type === "text" && typeof d.text === "string") {
          add("received", `text from popup #${id}: ${d.text}`);
        } else if (d.type === "report" && d.runId === runId.current) {
          const stats = asStats(d.stats);
          if (stats) setReport({ from: id, stats });
        }
        return;
      }

      // From the frame.
      if (d.type === "pong") {
        if (e.origin !== frameRef.current.expectedOrigin) {
          add(
            "rejected",
            `pong from origin "${e.origin}" (expected ${frameRef.current.expectedOrigin})`,
          );
          return;
        }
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
      const gone = [...wins.current]
        .filter(([, w]) => w.closed)
        .map(([id]) => id);
      if (gone.length === 0) return;
      gone.forEach((id) => wins.current.delete(id));
      setPopups((prev) =>
        prev.map((p) =>
          gone.includes(p.id) ? { ...p, ready: false, closed: true } : p,
        ),
      );
    }, 1000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearInterval(poll);
    };
  }, [add]);

  function openReceiver(kind: "same" | "second") {
    const id = nextId.current++;
    const q = `?parent=${encodeURIComponent(window.location.origin)}&id=${id}`;
    let origin = window.location.origin;
    let w: Window | null;
    if (kind === "second" && partner.partner) {
      origin = partner.partner.origin;
      w = openPopupAt(
        partner.partner.pageUrl("/examples/postmessage-popup") + q,
        id - 1,
      );
    } else {
      w = openPopup(`/examples/postmessage-popup${q}`, id - 1);
    }
    if (w) wins.current.set(id, w);
    setPopups((prev) => [...prev, { id, origin, ready: false, closed: false }]);
    add("sent", `opened popup #${id} at ${origin}`);
  }

  function postTo(id: number, msg: unknown): boolean {
    const w = wins.current.get(id);
    const info = popupsRef.current.find((p) => p.id === id);
    if (!w || w.closed || !info) return false;
    w.postMessage(msg, info.origin); // targetOrigin: only a window at this origin may receive it
    return true;
  }

  function sendTo(id: number) {
    if (postTo(id, { type: "text", text }))
      add("sent", `text to popup #${id}: ${text}`);
    else add("rejected", `popup #${id} is not open`);
  }

  function sendToAll() {
    // There is no broadcast: the page has to send to every window it holds a reference to.
    const ids = connected
      .map((p) => p.id)
      .filter((id) => postTo(id, { type: "text", text }));
    if (ids.length === 0) add("rejected", "no popup is connected");
    else
      add(
        "sent",
        `text to popups ${ids.map((i) => "#" + i).join(", ")}: ${text}`,
      );
  }

  function pingFrame() {
    iframeRef.current?.contentWindow?.postMessage(
      { type: "ping" },
      frame.targetOrigin,
    );
    add("sent", `ping to the frame (targetOrigin "${frame.targetOrigin}")`);
  }

  const tooBig = count * bytes > MAX_VOLUME;

  function sendBurst() {
    if (!target) return;
    runId.current = Date.now().toString(36);
    const payload = "x".repeat(bytes);
    const t0 = performance.now();
    for (let seq = 0; seq < count; seq++) {
      if (
        !postTo(target.id, {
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
    postTo(target.id, { type: "end", runId: runId.current, total: count });
    setReport(null);
    setLastSend({ count, bytes, ms, to: target.id });
  }

  const partnerNote =
    partner.status === "ready" && partner.partner
      ? partner.partner.kind === "loopback"
        ? "127.0.0.1 (the same server under another name, which is another origin)"
        : partner.partner.origin
      : partner.status === "checking"
        ? "checking..."
        : "not available";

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
          <strong>One at a time:</strong> a message goes to one window. To reach
          several, send to each of them.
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
      <p className="bc-note">
        Second origin:{" "}
        <strong data-testid="partner-status">{partner.status}</strong> (
        {partnerNote})
      </p>

      <h3>1. Popup windows</h3>
      <p className="bc-text">
        Open one or more popups. Each tells this page that it is ready. A
        message goes only to the popup you pick, or to each popup in turn with
        "Send to all". A popup on a second origin is a different website as far
        as the browser is concerned.
      </p>
      <div className="bc-controls">
        <button onClick={() => openReceiver("same")} data-testid="open-popup">
          Open popup (same origin)
        </button>
        <button
          onClick={() => openReceiver("second")}
          disabled={!partner.partner}
          data-testid="open-popup-partner"
        >
          Open popup (second origin)
        </button>
        <span className="pm-status">
          <span data-testid="connected-count">{connected.length}</span>{" "}
          connected
        </span>
      </div>
      <ul className="pm-popups" data-testid="popup-list">
        {popups.length === 0 && <li className="bc-note">No popups yet.</li>}
        {popups.map((p) => (
          <li key={p.id} data-testid="popup-row">
            <strong>Popup #{p.id}</strong>
            <span className="bc-note">
              {p.origin === window.location.origin
                ? "same origin"
                : "second origin"}
              , {p.origin}
            </span>
            <span data-testid="popup-state">
              {p.closed ? "Closed" : p.ready ? "Connected" : "Connecting..."}
            </span>
            <button
              onClick={() => sendTo(p.id)}
              disabled={!p.ready || p.closed}
              data-testid="send-to-popup"
            >
              Send to this popup
            </button>
          </li>
        ))}
      </ul>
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
          onClick={sendToAll}
          disabled={connected.length === 0}
          data-testid="send-text"
        >
          Send to all popups
        </button>
      </div>

      <h3>2. A frame from another origin</h3>
      <p className="bc-text">
        The box below is an iframe with a page of another origin. Press the
        button and compare what the frame says about itself with what the
        browser reports. The frame also keeps its own log.
      </p>
      <OriginSwitch state={partner} checked={useReal} onChange={setUseReal} />
      <iframe
        key={frame.src}
        ref={iframeRef}
        src={frame.src}
        sandbox={frame.sandbox}
        title="Frame from another origin"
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
        Each example opens in its own small window. In each, two pages of
        different origins talk to each other, and both sides show what they send
        and receive.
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
        take? Open a popup above, then send many messages at once to it. The
        popup checks what it received and reports back. Pick a popup on a second
        origin to measure messages that cross an origin boundary.
      </p>
      <div className="bc-controls">
        <label>
          Send to
          <select
            value={target?.id ?? ""}
            onChange={(e) => setTargetId(Number(e.target.value))}
            data-testid="burst-target"
          >
            {connected.length === 0 && (
              <option value="">no popup connected</option>
            )}
            {connected.map((p) => (
              <option key={p.id} value={p.id}>
                Popup #{p.id} (
                {p.origin === window.location.origin
                  ? "same origin"
                  : "second origin"}
                )
              </option>
            ))}
          </select>
        </label>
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
          disabled={tooBig || !target}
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
          Sent {lastSend.count} messages of {lastSend.bytes} bytes to popup #
          {lastSend.to} in {lastSend.ms.toFixed(1)} ms. The popup reports about
          half a second after the last message.
        </p>
      )}
      <div className="bc-scroll" data-testid="report">
        {report ? (
          <table className="index">
            <thead>
              <tr>
                <th>Popup</th>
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
                data-received={report.stats.received}
                data-total={report.stats.total}
                data-missing={report.stats.missing}
                data-out-of-order={report.stats.outOfOrder}
                data-duplicates={report.stats.duplicates}
                data-avg-ms={report.stats.avgMs ?? ""}
                data-p95-ms={report.stats.p95Ms ?? ""}
              >
                <td>#{report.from}</td>
                <td>
                  {report.stats.received} / {report.stats.total}
                </td>
                <td>{report.stats.missing}</td>
                <td>{report.stats.outOfOrder}</td>
                <td>{report.stats.duplicates}</td>
                <td>{fmt(report.stats.minMs)}</td>
                <td>{fmt(report.stats.avgMs)}</td>
                <td>{fmt(report.stats.p95Ms)}</td>
                <td>{fmt(report.stats.maxMs)}</td>
                <td>{report.stats.visibility}</td>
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
