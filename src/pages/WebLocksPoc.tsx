import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { openPopup } from "../examples/openPopup";
import { useBroadcastChannel } from "../hooks/useBroadcastChannel";
import { locksSupported, useLeader } from "../hooks/useLeader";
import "./broadcast-channel-poc.css";

const LOCK_NAME = "poc-web-locks:leader";
const CHANNEL = "poc-web-locks";
const TICK_MS = 1000;
const BEAT_MS = 2000;
const PEER_TIMEOUT_MS = 6000;
const STALE_MS = 5000;
const ASK_TIMEOUT_MS = 2000;

const EXAMPLES = [
  {
    id: "document",
    path: "/examples/web-locks-document",
    title: "Editing a document in one window at a time",
    text: "A document can only be edited in one window. The other windows show it read-only and follow along. Close the editing window and another one takes over. A window can also take over by force, for when the editor is stuck.",
  },
  {
    id: "counter",
    path: "/examples/web-locks-counter",
    title: "Counting without losing updates",
    text: "Two windows add to the same counter at the same time. Without a lock, some additions are lost, because both read the same old number. With a lock, every addition counts.",
  },
];

const SNIPPET = `// In every tab
navigator.locks.request("leader", () => new Promise(() => {
  // Only the tab that holds the lock gets here.
  // The promise never settles, so the lock stays until this tab closes.
  startSharedWork(channel);
}));

// The other tabs wait in line. When the leader's tab closes,
// the browser releases the lock and the next tab in line runs its callback.`;

interface Peer {
  lastSeen: number;
  leader: boolean;
}
type Peers = Record<string, Peer>;

type Msg =
  | { type: "hello"; from: string }
  | { type: "beat"; from: string; leader: boolean }
  | { type: "bye"; from: string }
  | { type: "tick"; from: string; n: number; value: number }
  | { type: "ask"; from: string; id: string }
  | { type: "answer"; from: string; to: string; id: string };

/** Types are erased at runtime, so every message is checked before it is used. */
function parseMsg(d: unknown): Msg | null {
  if (typeof d !== "object" || d === null) return null;
  const m = d as Record<string, unknown>;
  if (typeof m.from !== "string" || typeof m.type !== "string") return null;
  switch (m.type) {
    case "hello":
      return { type: "hello", from: m.from };
    case "bye":
      return { type: "bye", from: m.from };
    case "beat":
      return typeof m.leader === "boolean"
        ? { type: "beat", from: m.from, leader: m.leader }
        : null;
    case "tick":
      return typeof m.n === "number" && typeof m.value === "number"
        ? { type: "tick", from: m.from, n: m.n, value: m.value }
        : null;
    case "ask":
      return typeof m.id === "string"
        ? { type: "ask", from: m.from, id: m.id }
        : null;
    case "answer":
      return typeof m.to === "string" && typeof m.id === "string"
        ? { type: "answer", from: m.from, to: m.to, id: m.id }
        : null;
    default:
      return null;
  }
}

interface Handover {
  id: number;
  at: string;
  from: string;
  to: string;
  gapMs: number;
}

type AskState =
  | { state: "idle" }
  | { state: "leader" }
  | { state: "waiting" }
  | { state: "timeout" }
  | { state: "answered"; ms: number; by: string };

const fmt = (v: number) => v.toFixed(1);
const clock = () => new Date().toLocaleTimeString("en-GB");

export default function WebLocksPoc() {
  const supported = locksSupported();
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [peers, setPeers] = useState<Peers>({});
  const [feed, setFeed] = useState<{
    n: number;
    value: number;
    from: string;
  } | null>(null);
  const [ticksGenerated, setTicksGenerated] = useState(0);
  const [ticksReceived, setTicksReceived] = useState(0);
  const [gaps, setGaps] = useState({ count: 0, avg: 0, max: 0 });
  const [handovers, setHandovers] = useState<Handover[]>([]);
  const [handoverCount, setHandoverCount] = useState(0);
  const [overlaps, setOverlaps] = useState(0);
  const [silentMs, setSilentMs] = useState(0);
  const [auto, setAuto] = useState(false);
  const [ask, setAsk] = useState<AskState>({ state: "idle" });
  const [tryResult, setTryResult] = useState<"free" | "busy" | null>(null);
  const [lockInfo, setLockInfo] = useState({ held: 0, pending: 0 });

  const roleRef = useRef<string>("waiting");
  const feedRef = useRef({ n: 0, value: 100 });
  const lastTick = useRef<{ from: string; at: number } | null>(null);
  const prevTick = useRef<{ from: string; at: number } | null>(null);
  const gapStats = useRef({ count: 0, sum: 0, max: 0 });
  const handoverId = useRef(0);
  const mountedAt = useRef(performance.now());
  const silentRef = useRef(0);
  const askRef = useRef<{ id: string; start: number } | null>(null);

  const post = useBroadcastChannel<Msg>(CHANNEL, (data) => {
    const msg = parseMsg(data);
    if (!msg || msg.from === tabId) return;
    const seen = Date.now();

    switch (msg.type) {
      case "hello":
        setPeers((p) => ({
          ...p,
          [msg.from]: { lastSeen: seen, leader: p[msg.from]?.leader ?? false },
        }));
        // Tell the newcomer who we are, and whether we lead.
        post({
          type: "beat",
          from: tabId,
          leader: roleRef.current === "leader",
        });
        break;
      case "beat":
        setPeers((p) => ({
          ...p,
          [msg.from]: { lastSeen: seen, leader: msg.leader },
        }));
        break;
      case "bye":
        setPeers((p) => {
          const next = { ...p };
          delete next[msg.from];
          return next;
        });
        break;
      case "tick": {
        // A tick is proof of life of its sender, so it is the leader for now.
        setPeers((p) => {
          const next: Peers = {};
          for (const [id, peer] of Object.entries(p))
            next[id] = { ...peer, leader: false };
          next[msg.from] = { lastSeen: seen, leader: true };
          return next;
        });
        feedRef.current = { n: msg.n, value: msg.value };
        setFeed({ n: msg.n, value: msg.value, from: msg.from });
        setTicksReceived((n) => n + 1);

        const at = performance.now();
        const last = lastTick.current;
        if (last) {
          if (last.from === msg.from) {
            const gap = at - last.at;
            const s = gapStats.current;
            s.count++;
            s.sum += gap;
            s.max = Math.max(s.max, gap);
            setGaps({ count: s.count, avg: s.sum / s.count, max: s.max });
          } else {
            // A different tab now sends the ticks: the lock was handed over.
            const gapMs = at - last.at;
            setHandoverCount((n) => n + 1);
            setHandovers((h) =>
              [
                {
                  id: handoverId.current++,
                  at: clock(),
                  from: last.from,
                  to: msg.from,
                  gapMs,
                },
                ...h,
              ].slice(0, 8),
            );
            // A, B, A within a few seconds would mean two leaders at once.
            const before = prevTick.current;
            if (before && before.from === msg.from && at - before.at < 3000)
              setOverlaps((n) => n + 1);
          }
        }
        prevTick.current = last;
        lastTick.current = { from: msg.from, at };
        silentRef.current = 0;
        setSilentMs(0);
        break;
      }
      case "ask":
        // Only the leader answers, so the sender learns who is in charge.
        if (roleRef.current === "leader")
          post({ type: "answer", from: tabId, to: msg.from, id: msg.id });
        break;
      case "answer":
        if (msg.to === tabId && askRef.current?.id === msg.id) {
          const ms = performance.now() - askRef.current.start;
          askRef.current = null;
          setAsk({ state: "answered", ms, by: msg.from });
        }
        break;
    }
  });

  // Runs in the tab that becomes the leader: the shared work.
  const onLead = useCallback(() => {
    lastTick.current = null; // a leader hears none of its own ticks
    prevTick.current = null;
    post({ type: "beat", from: tabId, leader: true });
    const tick = () => {
      // Carries on from the last number the previous leader sent.
      const next = {
        n: feedRef.current.n + 1,
        value:
          Math.round(
            (feedRef.current.value + (Math.random() - 0.5) * 2) * 100,
          ) / 100,
      };
      feedRef.current = next;
      setFeed({ ...next, from: tabId });
      setTicksGenerated((n) => n + 1);
      post({ type: "tick", from: tabId, ...next });
    };
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => clearInterval(timer);
  }, [post, tabId]);

  const leader = useLeader(LOCK_NAME, onLead);
  roleRef.current = leader.role;

  // Presence: hello, a heartbeat, and a goodbye when the page goes away.
  useEffect(() => {
    post({ type: "hello", from: tabId });
    const beat = setInterval(
      () =>
        post({
          type: "beat",
          from: tabId,
          leader: roleRef.current === "leader",
        }),
      BEAT_MS,
    );
    const bye = () => post({ type: "bye", from: tabId });
    window.addEventListener("pagehide", bye);
    return () => {
      clearInterval(beat);
      window.removeEventListener("pagehide", bye);
    };
  }, [post, tabId]);

  // Once a second: forget silent peers, measure how long the leader has been silent,
  // and ask the browser who holds the lock.
  useEffect(() => {
    const timer = setInterval(async () => {
      const cutoff = Date.now() - PEER_TIMEOUT_MS;
      setPeers((p) => {
        const alive = Object.entries(p).filter(([, v]) => v.lastSeen >= cutoff);
        return alive.length === Object.keys(p).length
          ? p
          : Object.fromEntries(alive);
      });
      if (roleRef.current === "waiting") {
        const since = lastTick.current?.at ?? mountedAt.current;
        const silent = performance.now() - since;
        silentRef.current = silent;
        setSilentMs(silent);
      } else {
        silentRef.current = 0;
        setSilentMs(0);
      }
      if (locksSupported()) {
        try {
          const snapshot = await navigator.locks.query();
          const held = (snapshot.held ?? []).filter(
            (l) => l.name === LOCK_NAME,
          );
          const pending = (snapshot.pending ?? []).filter(
            (l) => l.name === LOCK_NAME,
          );
          setLockInfo({ held: held.length, pending: pending.length });
        } catch {
          /* query is not available */
        }
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Optional: take the lock when the leader has been silent for too long.
  // A random delay keeps two waiting tabs from stealing from each other.
  useEffect(() => {
    if (!auto || leader.role !== "waiting" || silentMs <= STALE_MS) return;
    const timer = setTimeout(() => {
      if (silentRef.current > STALE_MS) leader.steal();
    }, Math.random() * 1500);
    return () => clearTimeout(timer);
  }, [auto, leader.role, silentMs > STALE_MS]);

  const peerIds = Object.keys(peers).sort();
  const leaderId =
    leader.role === "leader"
      ? tabId
      : (Object.entries(peers).find(([, p]) => p.leader)?.[0] ?? null);
  const leaderSilent = leader.role === "waiting" && silentMs > STALE_MS;

  function askLeader() {
    if (leader.role === "leader") {
      setAsk({ state: "leader" });
      return;
    }
    const id = Math.random().toString(36).slice(2, 8);
    askRef.current = { id, start: performance.now() };
    setAsk({ state: "waiting" });
    post({ type: "ask", from: tabId, id });
    setTimeout(() => {
      if (askRef.current?.id === id) {
        askRef.current = null;
        setAsk({ state: "timeout" });
      }
    }, ASK_TIMEOUT_MS);
  }

  async function tryNow() {
    // ifAvailable never waits: it answers null at once when the lock is held.
    const free = await navigator.locks.request(
      LOCK_NAME,
      { ifAvailable: true },
      (lock) => lock !== null,
    );
    setTryResult(free ? "free" : "busy");
  }

  return (
    <>
      <p className="crumb">
        <Link to="/">Test bench</Link> / Extended
      </p>
      <h1>Web Locks + BroadcastChannel</h1>
      <p className="lead">
        One tab at a time is in charge. The browser decides which one, and hands
        the job to the next tab when the current one goes away. This page
        explains how it works, lets you try it and checks what happens when the
        tab in charge closes, or gets stuck.
      </p>

      <h2>The idea</h2>
      <p className="bc-text">
        Think of a single key to the room where the shared work is done. Every
        tab queues up for the key. The tab that has it does the work and tells
        the others the results. When it leaves the building, the key goes back
        by itself and the next tab in the queue picks it up. The key is a Web
        Lock. The telling is done with a BroadcastChannel, because a lock cannot
        carry messages.
      </p>
      <ul className="bc-text">
        <li>
          <strong>Who can ask:</strong> tabs, windows, iframes and workers of
          the same website. Every lock has a name.
        </li>
        <li>
          <strong>Who gets it:</strong> one tab at a time, in the order the tabs
          asked.
        </li>
        <li>
          <strong>When it is given back:</strong> when the work is done, or when
          the tab closes or crashes. Not when the tab is frozen.
        </li>
      </ul>
      <details className="bc-details">
        <summary>For developers</summary>
        <pre className="bc-code">
          <code>{SNIPPET}</code>
        </pre>
        <p className="bc-text">
          The lock is held for as long as the promise returned by the callback
          is pending. The options <code>ifAvailable</code> (answer{" "}
          <code>null</code> at once instead of waiting) and <code>steal</code>{" "}
          (take the lock and reject the holder with an <code>AbortError</code>)
          are used further down this page. <code>navigator.locks.query()</code>{" "}
          lists the held and waiting locks. The API needs a secure context, so
          HTTPS or localhost. See section 3.7 of the research document. The
          election logic of this page is in <code>src/hooks/useLeader.ts</code>.
        </p>
      </details>

      <h2>Does it work in this browser?</h2>
      <p className="bc-meta">
        <span>
          Web Locks:{" "}
          <strong data-testid="locks-supported">
            {supported ? "yes" : "no"}
          </strong>
        </span>
        <span>
          Secure context:{" "}
          <strong data-testid="secure-context">
            {window.isSecureContext ? "yes" : "no"}
          </strong>
        </span>
      </p>
      <p className="bc-note" data-testid="user-agent">
        {navigator.userAgent}
      </p>
      {!supported && (
        <p className="bc-note bc-warn">
          This browser has no <code>navigator.locks</code>. Web Locks only work
          on HTTPS or localhost, and not in very old browsers.
        </p>
      )}

      <h2>Try it</h2>
      <ol className="bc-text">
        <li>Open this page in a second and a third tab.</li>
        <li>
          Exactly one tab says it is the leader. The others wait. The leader
          makes the numbers below tick, and the others only show them.
        </li>
        <li>Close the leader tab. The next tab in line takes over.</li>
        <li>
          Press the give-up button in the leader. The key goes to the next tab
          and this tab queues up again.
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
        <button
          onClick={leader.giveUp}
          disabled={leader.role !== "leader"}
          data-testid="give-up"
        >
          Give up leadership
        </button>
      </div>
      <p className="bc-meta">
        <span>Tabs on this channel:</span>
        <span className="bc-chips" data-testid="tab-list">
          <span className="bc-chip bc-chip-self">
            you: <strong data-testid="tab-id">{tabId}</strong>
          </span>
          {peerIds.map((id) => (
            <span key={id} className="bc-chip">
              {id}
              {peers[id].leader ? " (leader)" : ""}
            </span>
          ))}
        </span>
        <span>
          Other tabs: <strong data-testid="peer-count">{peerIds.length}</strong>
        </span>
      </p>
      <p className="bc-meta">
        <span>
          This tab:{" "}
          <strong
            data-testid="role"
            data-granted-at={leader.grantedAt ?? ""}
            data-waited-ms={leader.waitedMs ?? ""}
          >
            {leader.role}
          </strong>
        </span>
        <span>
          Leader: <strong data-testid="leader-id">{leaderId ?? "-"}</strong>
        </span>
        <span>
          Times this tab led:{" "}
          <strong data-testid="led-count">{leader.led}</strong>
        </span>
        <span>
          Times the lock was taken from it:{" "}
          <strong data-testid="lost-count">{leader.lost}</strong>
        </span>
      </p>
      <p className="bc-meta">
        <span>The browser says, for this website:</span>
        <span>
          locks held: <strong data-testid="lock-held">{lockInfo.held}</strong>
        </span>
        <span>
          requests waiting:{" "}
          <strong data-testid="lock-pending">{lockInfo.pending}</strong>
        </span>
      </p>

      <h3>The shared work</h3>
      <p className="bc-text">
        The leader stands in for one expensive thing that should only happen
        once, such as one connection to a server. It produces a new number every
        second and sends it over the channel. A new leader carries on from the
        last number it heard.
      </p>
      <p className="bc-meta">
        <span>
          Latest number: <strong data-testid="feed-n">{feed?.n ?? "-"}</strong>
        </span>
        <span>
          Value: <strong data-testid="feed-value">{feed?.value ?? "-"}</strong>
        </span>
        <span>
          Made by tab:{" "}
          <strong data-testid="feed-from">{feed?.from ?? "-"}</strong>
        </span>
      </p>
      <p className="bc-meta">
        <span>
          Numbers made by this tab:{" "}
          <strong data-testid="ticks-generated">{ticksGenerated}</strong>
        </span>
        <span>
          Numbers received over the channel:{" "}
          <strong data-testid="ticks-received">{ticksReceived}</strong>
        </span>
      </p>

      <h3>Ask the leader</h3>
      <p className="bc-text">
        Work that only the leader can do has to be requested from it. This tab
        sends a question over the channel and only the leader answers.
      </p>
      <div className="bc-controls">
        <button onClick={askLeader} data-testid="ask">
          Ask the leader
        </button>
      </div>
      <p
        className="bc-note"
        data-testid="ask-result"
        data-state={ask.state}
        data-ms={ask.state === "answered" ? ask.ms : ""}
      >
        {ask.state === "idle" && "No question asked yet."}
        {ask.state === "waiting" && "Waiting for an answer…"}
        {ask.state === "leader" &&
          "This tab is the leader, so there is nobody to ask."}
        {ask.state === "timeout" && "Nobody answered within two seconds."}
        {ask.state === "answered" &&
          `Tab ${ask.by} answered after ${fmt(ask.ms)} ms.`}
      </p>

      <h2>When the leader goes away</h2>
      <p className="bc-text">
        A closed or crashed tab gives the lock back, and the next tab takes
        over. A tab that is only frozen does not: it keeps the lock and stops
        working, and the others wait for nothing. Neither the lock nor the
        channel notices. This page watches the numbers instead. If no number
        arrives for five seconds, the leader is called silent.
      </p>
      <p className="bc-meta">
        <span>
          Seconds without a number from the leader:{" "}
          <strong data-testid="silent-seconds">
            {(silentMs / 1000).toFixed(0)}
          </strong>
        </span>
      </p>
      {leaderSilent && (
        <p className="bc-note bc-warn" data-testid="leader-silent">
          The leader has been silent for more than five seconds. It may be
          frozen. You can take the lock from it.
        </p>
      )}
      <div className="bc-controls">
        <button
          onClick={leader.steal}
          disabled={leader.role !== "waiting"}
          data-testid="take-over"
        >
          Take the lock from the leader
        </button>
        <label>
          <input
            type="checkbox"
            checked={auto}
            data-testid="auto-takeover"
            onChange={(e) => setAuto(e.target.checked)}
          />{" "}
          Take over by itself when the leader is silent
        </label>
      </div>
      <p className="bc-text">
        Taking the lock makes the request of the old leader fail with an{" "}
        <code>AbortError</code>. The old leader stops its work and queues up
        again. A frozen tab only finds out when it wakes up.
      </p>

      <h3>Asking without waiting</h3>
      <p className="bc-text">
        A request can also say that it does not want to wait. If the lock is
        held, the answer is <code>null</code> at once.
      </p>
      <div className="bc-controls">
        <button
          onClick={tryNow}
          disabled={!supported}
          data-testid="if-available"
        >
          Try to take the lock without waiting
        </button>
      </div>
      {tryResult && (
        <p
          className="bc-note"
          data-testid="if-available-result"
          data-result={tryResult}
        >
          {tryResult === "busy"
            ? "The lock was busy, so the answer was null and nothing was taken."
            : "The lock was free, so it was taken and given back again."}
        </p>
      )}

      <h2>What it is used for</h2>
      <p className="bc-text">
        Each example opens in its own small window. Open the same example twice
        and place the windows side by side. The live data example on the{" "}
        <Link to="/poc/broadcast-channel">BroadcastChannel</Link> page uses this
        leader election as well.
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
      <h3>How fast was the lock granted</h3>
      <p className="bc-text">
        The time from asking for the lock to getting it. For the first tab this
        is the cost of the API itself. For a tab that had to wait it is the time
        until the leader went away.
      </p>
      <p className="bc-note">
        Last wait of this tab:{" "}
        {leader.waitedMs === null ? "-" : `${fmt(leader.waitedMs)} ms`}.
      </p>

      <h3>Hand-overs seen by this tab</h3>
      <p className="bc-text">
        Every time the numbers start to come from another tab, this tab writes a
        line. The gap is the time between the last number of the old leader and
        the first number of the new one. It is the time that nobody was in
        charge, plus up to one tick of the old leader.
      </p>
      <p className="bc-meta">
        <span>
          Hand-overs seen:{" "}
          <strong data-testid="handover-count">{handoverCount}</strong>
        </span>
        <span>
          Times two leaders were seen at once:{" "}
          <strong data-testid="overlap-count">{overlaps}</strong>
        </span>
      </p>
      {handovers.length > 0 && (
        <div className="bc-scroll" data-testid="handover-table">
          <table className="index">
            <thead>
              <tr>
                <th>Time</th>
                <th>From tab</th>
                <th>To tab</th>
                <th>Gap ms</th>
              </tr>
            </thead>
            <tbody>
              {handovers.map((h) => (
                <tr
                  key={h.id}
                  data-testid="handover-row"
                  data-from={h.from}
                  data-to={h.to}
                  data-gap-ms={h.gapMs}
                >
                  <td>{h.at}</td>
                  <td>{h.from}</td>
                  <td>{h.to}</td>
                  <td>{fmt(h.gapMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3>How steady are the numbers</h3>
      <p className="bc-text">
        The leader ticks every 1000 ms. This is the time between two numbers
        from the same leader, as seen by this tab. Browsers slow down the timers
        of hidden tabs, so a leader in the background can tick late.
      </p>
      <p className="bc-meta">
        <span>
          Numbers measured:{" "}
          <strong data-testid="gap-count">{gaps.count}</strong>
        </span>
        <span>
          Average gap: <strong data-testid="gap-avg">{fmt(gaps.avg)}</strong> ms
        </span>
        <span>
          Longest gap: <strong data-testid="gap-max">{fmt(gaps.max)}</strong> ms
        </span>
      </p>
      <details className="bc-details">
        <summary>For developers: automated tests</summary>
        <p className="bc-text">
          Playwright opens several tabs, closes the leader again and again and
          measures how long it takes before the next tab is granted the lock. It
          also freezes the leader through the DevTools protocol, in Chromium.
          The results are written to <code>results/</code>. Run them with{" "}
          <code>npm run test</code>.
        </p>
      </details>

      <h2>When not to use it</h2>
      <ul className="bc-text">
        <li>
          You only want to pass messages. Use{" "}
          <Link to="/poc/broadcast-channel">BroadcastChannel</Link> alone.
        </li>
        <li>
          The leader has to keep working in a frozen or hidden tab. A{" "}
          <Link to="/poc/shared-worker">SharedWorker</Link> does not depend on
          any tab.
        </li>
        <li>
          The work has to continue without any tab open. Locks only live as long
          as a tab does.
        </li>
        <li>
          The tabs belong to different websites. Locks and channels stop at the
          origin.
        </li>
      </ul>
    </>
  );
}
