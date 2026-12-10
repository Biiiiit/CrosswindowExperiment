import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { RunStats } from "../examples/burst";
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
type Mode = "text" | "copy" | "transfer";

const SNIPPET = `const channel = new MessageChannel();

// Keep one end, hand the other to someone else (one normal postMessage).
otherWindow.postMessage({ type: "connect" }, "https://other.example", [channel.port2]);

channel.port1.onmessage = (event) => console.log(event.data);
channel.port1.postMessage("hello"); // only the holder of port2 can hear this`;

const EXAMPLES = [
  {
    id: "introduce",
    path: "/examples/introduce",
    title: "Introducing two widgets",
    text: "A page embeds two widgets from other websites, a cart and a recommendations box. It creates a channel and gives one end to each widget. From then on they talk directly and the page, which only made the introduction, cannot listen in.",
  },
  {
    id: "request-response",
    path: "/examples/request-response",
    title: "Asking a question and waiting for the answer",
    text: "Each question carries its own reply port, so every answer comes back to the question that asked for it. Three questions are asked at once, and the answers arrive in a different order without getting mixed up.",
  },
  {
    id: "worker",
    path: "/examples/worker",
    title: "A private line to a background worker",
    text: "A page hands one end of a channel to a web worker. The worker reports progress over the channel while it works, and the page can cancel over the same line.",
  },
];

function asStats(x: unknown): RunStats | null {
  if (!x || typeof x !== "object") return null;
  const s = x as Record<string, unknown>;
  if (
    ![
      "total",
      "received",
      "missing",
      "outOfOrder",
      "duplicates",
      "invalid",
    ].every((k) => typeof s[k] === "number")
  )
    return null;
  const n = (v: unknown) => (typeof v === "number" ? v : null);
  return {
    total: s.total as number,
    received: s.received as number,
    missing: s.missing as number,
    outOfOrder: s.outOfOrder as number,
    duplicates: s.duplicates as number,
    invalid: s.invalid as number,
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
  state: "opening" | "handshake" | "connected" | "closed";
}

export default function MessageChannelPoc() {
  const { log, add } = usePmLog();
  const partner = usePartner();
  const [useReal, setUseReal] = useState(true);
  const real = useReal && partner.partner !== null;
  const trustedFrame = frameInfo("channel.html", partner.partner, real, {
    role: "trusted",
  });
  const strangerFrame = frameInfo("channel.html", partner.partner, real, {
    role: "stranger",
  });

  const [text, setText] = useState("hello");
  const [lengths, setLengths] = useState<{
    copy?: [number, number];
    transfer?: [number, number];
  }>({});
  const [popups, setPopups] = useState<PopupInfo[]>([]);
  const [balance, setBalance] = useState(100);
  const [mode, setMode] = useState<Mode>("text");
  const [count, setCount] = useState(1000);
  const [bytes, setBytes] = useState(1024);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [lastSend, setLastSend] = useState<{
    count: number;
    bytes: number;
    ms: number;
    to: number;
    mode: Mode;
  } | null>(null);
  const [report, setReport] = useState<{
    from: number;
    stats: RunStats;
  } | null>(null);

  const wins = useRef(new Map<number, Window>());
  const ports = useRef(new Map<number, MessagePort>());
  const nextId = useRef(1);
  const popupsRef = useRef(popups);
  popupsRef.current = popups;
  const trustedRef = useRef<HTMLIFrameElement>(null);
  const strangerRef = useRef<HTMLIFrameElement>(null);
  const trustedPort = useRef<MessagePort | null>(null);
  const expectedOrigin = useRef(trustedFrame.expectedOrigin);
  expectedOrigin.current = trustedFrame.expectedOrigin;
  const targetOrigin = useRef(trustedFrame.targetOrigin);
  targetOrigin.current = trustedFrame.targetOrigin;
  const runId = useRef("");

  const connected = popups.filter((p) => p.state === "connected");
  const target = connected.find((p) => p.id === targetId) ?? connected[0];

  function setState(id: number, state: PopupInfo["state"]) {
    setPopups((prev) => prev.map((p) => (p.id === id ? { ...p, state } : p)));
  }

  // Messages that arrive over a popup's private port. There is no origin to check here.
  function onPopupPort(id: number, d: unknown) {
    const m = d as Record<string, unknown> | null;
    if (!m || typeof m.type !== "string") return;
    if (m.type === "connected") {
      setState(id, "connected");
      add(
        "received",
        `popup #${id} over its port: connected. Port messages carry no origin`,
      );
    } else if (m.type === "ack" && typeof m.text === "string") {
      add("received", `popup #${id} over its port: it received "${m.text}"`);
    } else if (m.type === "text" && typeof m.text === "string") {
      add("received", `popup #${id} over its port: ${m.text}`);
    } else if (m.type === "report" && m.runId === runId.current) {
      const stats = asStats(m.stats);
      if (stats) setReport({ from: id, stats });
    }
  }

  function onTrustedPort(d: unknown) {
    const m = d as Record<string, unknown> | null;
    if (m?.type === "set-balance" && typeof m.value === "number") {
      setBalance(m.value);
      add(
        "received",
        `set-balance ${m.value} over the private port (no origin to check: holding the port is the proof)`,
      );
    }
  }

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      let popup: PopupInfo | undefined;
      for (const [id, w] of wins.current)
        if (e.source === w) popup = popupsRef.current.find((p) => p.id === id);
      const fromTrusted =
        trustedRef.current?.contentWindow != null &&
        e.source === trustedRef.current.contentWindow;
      const fromStranger =
        strangerRef.current?.contentWindow != null &&
        e.source === strangerRef.current.contentWindow;
      if (!popup && !fromTrusted && !fromStranger) return;
      const d = e.data as Record<string, unknown> | null;
      if (!d || typeof d.type !== "string") return;

      if (popup) {
        if (e.origin !== popup.origin) {
          add(
            "rejected",
            `${d.type} from popup #${popup.id} with origin "${e.origin}" (expected ${popup.origin})`,
          );
          return;
        }
        if (d.type === "ready" && !ports.current.has(popup.id)) {
          // The handshake: one window message that carries one end of a new channel.
          const channel = new MessageChannel();
          const id = popup.id;
          channel.port1.onmessage = (ev) => onPopupPort(id, ev.data);
          ports.current.set(id, channel.port1);
          wins.current
            .get(id)
            ?.postMessage({ type: "connect" }, popup.origin, [channel.port2]);
          setState(id, "handshake");
          add("sent", `connect to popup #${id}, with one end of a new channel`);
        }
        return;
      }

      // From one of the frames, over the window.
      const who = fromTrusted ? "trusted" : "stranger";
      if (e.origin !== expectedOrigin.current) {
        add(
          "rejected",
          `${d.type} from the ${who} frame with origin "${e.origin}" (expected ${expectedOrigin.current})`,
        );
        return;
      }
      if (d.type === "ready" && fromTrusted) {
        trustedPort.current?.close();
        const channel = new MessageChannel();
        channel.port1.onmessage = (ev) => onTrustedPort(ev.data);
        trustedPort.current = channel.port1;
        trustedRef.current?.contentWindow?.postMessage(
          { type: "connect" },
          targetOrigin.current,
          [channel.port2],
        );
        add(
          "sent",
          "connect to the trusted frame, with one end of a new channel",
        );
      } else if (d.type === "set-balance") {
        add(
          "rejected",
          `set-balance over the window from the ${who} frame: this page only accepts commands over the private port`,
        );
      }
    };
    window.addEventListener("message", onMessage);
    const poll = setInterval(() => {
      const gone = [...wins.current]
        .filter(([, w]) => w.closed)
        .map(([id]) => id);
      if (gone.length === 0) return;
      gone.forEach((id) => {
        wins.current.delete(id);
        ports.current.get(id)?.close();
        ports.current.delete(id);
      });
      setPopups((prev) =>
        prev.map((p) => (gone.includes(p.id) ? { ...p, state: "closed" } : p)),
      );
    }, 1000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [add]);

  function localText() {
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => {
      add("received", `port1 received "${e.data}"`);
      channel.port1.close();
    };
    channel.port2.postMessage(text);
    add("sent", `port2 sent "${text}" to port1, inside this page`);
  }

  function localBinary(transfer: boolean) {
    const buf = new ArrayBuffer(1024 * 1024);
    const before = buf.byteLength;
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => {
      add(
        "received",
        `port1 received a buffer of ${(e.data as ArrayBuffer).byteLength} bytes`,
      );
      channel.port1.close();
    };
    if (transfer) channel.port2.postMessage(buf, [buf]);
    else channel.port2.postMessage(buf);
    setLengths((l) => ({
      ...l,
      [transfer ? "transfer" : "copy"]: [before, buf.byteLength],
    }));
    add("sent", `1 MB buffer by ${transfer ? "transfer (moved)" : "copy"}`);
  }

  function openReceiver(kind: "same" | "second") {
    const id = nextId.current++;
    const q = `?parent=${encodeURIComponent(window.location.origin)}&id=${id}`;
    let origin = window.location.origin;
    let w: Window | null;
    if (kind === "second" && partner.partner) {
      origin = partner.partner.origin;
      w = openPopupAt(
        partner.partner.pageUrl("/examples/channel-popup") + q,
        id - 1,
      );
    } else {
      w = openPopup(`/examples/channel-popup${q}`, id - 1);
    }
    if (w) wins.current.set(id, w);
    setPopups((prev) => [...prev, { id, origin, state: "opening" }]);
    add("sent", `opened popup #${id} at ${origin}`);
  }

  function sendTo(id: number) {
    const port = ports.current.get(id);
    if (!port) {
      add("rejected", `popup #${id} has no port`);
      return;
    }
    port.postMessage({ type: "text", text });
    add("sent", `over popup #${id}'s port: ${text}`);
  }

  function sendToAll() {
    const ids = connected.map((p) => p.id);
    if (ids.length === 0) {
      add("rejected", "no popup is connected");
      return;
    }
    ids.forEach((id) =>
      ports.current.get(id)?.postMessage({ type: "text", text }),
    );
    add(
      "sent",
      `over ${ids.length} separate ports (one channel per popup): ${text}`,
    );
  }

  const tooBig = count * bytes > MAX_VOLUME;

  function sendBurst() {
    const port = target ? ports.current.get(target.id) : undefined;
    if (!target || !port) return;
    runId.current = Date.now().toString(36);
    const str = mode === "text" ? "x".repeat(bytes) : "";
    const shared = mode === "copy" ? new ArrayBuffer(bytes) : null;
    const t0 = performance.now();
    for (let seq = 0; seq < count; seq++) {
      if (mode === "transfer") {
        const buf = new ArrayBuffer(bytes);
        port.postMessage(
          {
            type: "burst",
            runId: runId.current,
            seq,
            total: count,
            bytes,
            sentAt: now(),
            payload: buf,
          },
          [buf],
        );
      } else {
        port.postMessage({
          type: "burst",
          runId: runId.current,
          seq,
          total: count,
          bytes,
          sentAt: now(),
          payload: mode === "text" ? str : shared,
        });
      }
    }
    const ms = performance.now() - t0;
    port.postMessage({ type: "end", runId: runId.current, total: count });
    setReport(null);
    setLastSend({ count, bytes, ms, to: target.id, mode });
  }

  const partnerNote =
    partner.status === "ready" && partner.partner
      ? partner.partner.kind === "loopback"
        ? "127.0.0.1, which is another origin"
        : partner.partner.origin
      : partner.status === "checking"
        ? "checking..."
        : "not available";

  return (
    <>
      <p className="crumb">
        <Link to="/">Test bench</Link> / Core set
      </p>
      <h1>MessageChannel</h1>
      <p className="lead">
        A private two-way line between exactly two places. Research:{" "}
        <Link to="/research#3-2-messagechannel-and-messageport">
          section 3.2
        </Link>
        .
      </p>

      <h2>The idea</h2>
      <p className="bc-text">
        Think of two tin cans joined by a string. You make the pair, keep one
        can and hand the other to someone. Only the two can-holders can talk.
        Nobody else can listen or join, and nobody can tell who is on the other
        end by looking at a message. Handing over the second can needs a normal
        letter, a postMessage, and that is the only time the window is involved.
      </p>
      <ul className="bc-text">
        <li>
          <strong>Who can talk:</strong> exactly two ends: the two ports of one
          channel.
        </li>
        <li>
          <strong>Setup:</strong> one postMessage hands one port to the other
          side. After that, windows and origins no longer matter.
        </li>
        <li>
          <strong>Trust:</strong> decided once, at the handshake. Messages on
          the port carry no origin.
        </li>
        <li>
          <strong>Extra:</strong> big binary data can be moved instead of
          copied.
        </li>
        <li>
          <strong>What is kept:</strong> nothing. If an end is gone, messages
          are lost.
        </li>
      </ul>
      <details className="bc-details">
        <summary>For developers</summary>
        <pre className="bc-code">
          <code>{SNIPPET}</code>
        </pre>
        <p className="bc-text">
          Setting <code>onmessage</code> starts the port. With{" "}
          <code>addEventListener</code> you must call <code>port.start()</code>{" "}
          yourself. Ports are transferred, not copied: after the transfer the
          sender no longer has that end.
        </p>
      </details>

      <h2>Try it</h2>
      <p className="bc-note">
        Second origin:{" "}
        <strong data-testid="partner-status">{partner.status}</strong> (
        {partnerNote})
      </p>

      <h3>1. The two ends of one channel</h3>
      <p className="bc-text">
        A channel has two ports. A message sent on one comes out of the other,
        here inside this one page.
      </p>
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
        <button onClick={localText} data-testid="local-send">
          Send from port2 to port1
        </button>
      </div>
      <p className="bc-text">
        Binary data can be copied or transferred. A transferred buffer is moved:
        the sender's copy becomes empty.
      </p>
      <div className="bc-controls">
        <button onClick={() => localBinary(false)} data-testid="local-copy">
          Send 1 MB by copy
        </button>
        <button onClick={() => localBinary(true)} data-testid="local-transfer">
          Send 1 MB by transfer
        </button>
      </div>
      <p className="bc-note">
        Length after sending by copy:{" "}
        <strong data-testid="len-copy">
          {lengths.copy ? `${lengths.copy[0]} to ${lengths.copy[1]}` : "-"}
        </strong>
        . By transfer:{" "}
        <strong data-testid="len-transfer">
          {lengths.transfer
            ? `${lengths.transfer[0]} to ${lengths.transfer[1]}`
            : "-"}
        </strong>
        .
      </p>

      <h3>2. Handing a port to a popup</h3>
      <p className="bc-text">
        Open a popup. It says it is ready, and this page replies with one window
        message that carries one end of a new channel. From then on this popup
        has its own private line, and each popup gets a channel of its own.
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
              {
                {
                  opening: "Opening...",
                  handshake: "Handshake...",
                  connected: "Connected",
                  closed: "Closed",
                }[p.state]
              }
            </span>
            <button
              onClick={() => sendTo(p.id)}
              disabled={p.state !== "connected"}
              data-testid="send-to-popup"
            >
              Send over its port
            </button>
          </li>
        ))}
      </ul>
      <div className="bc-controls">
        <button
          onClick={sendToAll}
          disabled={connected.length === 0}
          data-testid="send-text"
        >
          Send the message above to all popups
        </button>
      </div>

      <h3>3. A private line, and a stranger</h3>
      <p className="bc-text">
        Two frames are embedded below. The trusted frame gets a port. The
        stranger frame never does. This page only accepts commands that arrive
        over the private port. A command sent over the window is rejected,
        whoever sends it.
      </p>
      <OriginSwitch state={partner} checked={useReal} onChange={setUseReal} />
      <iframe
        key={`t-${trustedFrame.src}`}
        ref={trustedRef}
        src={trustedFrame.src}
        sandbox={trustedFrame.sandbox}
        title="Trusted frame"
        className="pm-frame"
        style={{ height: "10rem" }}
        data-testid="trusted-frame"
      />
      <iframe
        key={`s-${strangerFrame.src}`}
        ref={strangerRef}
        src={strangerFrame.src}
        sandbox={strangerFrame.sandbox}
        title="Stranger frame"
        className="pm-frame"
        style={{ height: "8rem" }}
        data-testid="stranger-frame"
      />
      <p className="pm-balance">
        Balance: <span data-testid="balance">{balance}</span>
      </p>
      <div className="bc-controls">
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
        Each example opens in its own small window and shows both sides of the
        conversation.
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
        Send many messages over a popup's private port and let the popup check
        them. Compare sending text, a copied binary buffer and a transferred
        one. The popup also checks the size of every payload, so damaged or
        empty data shows up as "wrong size".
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
          Payload
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as Mode)}
            data-testid="mode-select"
          >
            <option value="text">Text</option>
            <option value="copy">Binary, copied</option>
            <option value="transfer">Binary, transferred</option>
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
          Size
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
          Sent {lastSend.count} messages ({lastSend.mode}, {lastSend.bytes}{" "}
          bytes each) to popup #{lastSend.to} in {lastSend.ms.toFixed(1)} ms. In
          transfer mode this includes creating each buffer. The popup reports
          about half a second after the last message.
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
                <th>Wrong size</th>
                <th>Min ms</th>
                <th>Avg ms</th>
                <th>p95 ms</th>
                <th>Max ms</th>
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
                data-invalid={report.stats.invalid}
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
                <td>{report.stats.invalid}</td>
                <td>{fmt(report.stats.minMs)}</td>
                <td>{fmt(report.stats.avgMs)}</td>
                <td>{fmt(report.stats.p95Ms)}</td>
                <td>{fmt(report.stats.maxMs)}</td>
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
        <dt>Out of order, Duplicates</dt>
        <dd>
          Messages that arrived late, or more than once. Zero means a clean
          delivery.
        </dd>
        <dt>Wrong size</dt>
        <dd>Messages whose payload was not the size that was sent.</dd>
        <dt>Min, avg, max ms</dt>
        <dd>Time from sending to receiving, in milliseconds.</dd>
        <dt>p95 ms</dt>
        <dd>95 out of 100 messages were faster than this.</dd>
      </dl>
      <details className="bc-details">
        <summary>For developers: automated tests</summary>
        <p className="bc-text">
          Playwright runs the handshake, stranger, burst and
          copy-versus-transfer tests in Chromium, Firefox and WebKit:{" "}
          <code>npm run test</code>. Latency per size and payload kind goes to{" "}
          <code>results/</code>.
        </p>
      </details>

      <h2>When not to use it</h2>
      <ul className="bc-text">
        <li>
          You need to reach many windows at once. Use{" "}
          <Link to="/poc/broadcast-channel">BroadcastChannel</Link>.
        </li>
        <li>
          You cannot hand over a port because you have no reference to the other
          window. Use <Link to="/poc/broadcast-channel">BroadcastChannel</Link>{" "}
          or the <Link to="/poc/storage-event">storage event</Link>.
        </li>
        <li>
          You only need one message. A plain{" "}
          <Link to="/poc/post-message">postMessage</Link> is simpler.
        </li>
        <li>
          A window that connects later must see earlier messages. Nothing is
          kept.
        </li>
        <li>
          You need to know who is on the other end. Port messages carry no
          sender information.
        </li>
      </ul>
    </>
  );
}
