import { useCallback, useRef, useState } from "react";
import { parseHub, useSharedWorker } from "../hooks/useSharedWorker";
import { ExampleFrame } from "./ExampleFrame";
import type { LogEntry } from "./useExampleChannel";

const WORKER_NAME = "example-feed";

export default function SharedWorkerFeedExample() {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [feed, setFeed] = useState<{
    n: number;
    price: number;
    opened: number;
  } | null>(null);
  const [windows, setWindows] = useState<string[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const logCounter = useRef(0);
  const known = useRef<string[]>([]);

  const add = useCallback((dir: LogEntry["dir"], text: string) => {
    setLog((prev) =>
      [{ id: logCounter.current++, dir, text }, ...prev].slice(0, 8),
    );
  }, []);

  function updateWindows(ids: string[]) {
    for (const id of ids.filter((i) => !known.current.includes(i)))
      add(
        "received",
        id === tabId ? "this window connected" : `window ${id} connected`,
      );
    for (const id of known.current.filter((i) => !ids.includes(i)))
      add("received", `window ${id} disconnected`);
    known.current = ids;
    setWindows(ids);
  }

  const { status } = useSharedWorker(WORKER_NAME, tabId, (data) => {
    const msg = parseHub(data);
    if (!msg) return;
    if (msg.type === "welcome") {
      setFeed(msg.feed);
      updateWindows(msg.ids);
    } else if (msg.type === "peers") {
      updateWindows(msg.ids);
    } else if (msg.type === "tick") {
      setFeed({ n: msg.n, price: msg.price, opened: msg.opened });
    }
  });

  return (
    <ExampleFrame
      title="One live connection for all windows"
      intro="Open this example in two or three windows. They all show the same numbers, because one worker holds the connection."
      tabId={tabId}
      logTitle="Which windows the worker knows about"
      log={log}
    >
      <div className="ex-card">
        <h2>Share price</h2>
        <p className="ex-big" data-testid="feed-price">
          {feed ? feed.price.toFixed(2) : "-"}
        </p>
        <p className="ex-muted">
          Update number <span data-testid="feed-n">{feed?.n ?? "-"}</span>.
          Status of the worker connection:{" "}
          <span data-testid="worker-status">{status}</span>.
        </p>
      </div>
      <div className="ex-card">
        <div className="ex-row">
          <span>Windows connected to the worker</span>
          <strong data-testid="windows-count">{windows.length}</strong>
        </div>
        <div className="ex-row">
          <span>Times the live connection was opened</span>
          <strong data-testid="feed-opened">{feed?.opened ?? "-"}</strong>
        </div>
      </div>
      <p className="ex-muted">
        The worker keeps one connection and sends every update to all windows.
        No window has to be the leader, so there is no election and no
        hand-over. The number of connections stays at one, however many windows
        are open. When the last window closes, the worker closes the connection,
        and the next window opens a new one. The worker cannot tell that a
        window has closed, so each window says goodbye and sends a sign of life
        every two seconds.
      </p>
    </ExampleFrame>
  );
}
