import { useCallback, useRef, useState } from "react";
import { parseHub, useSharedWorker } from "../hooks/useSharedWorker";
import { ExampleFrame } from "./ExampleFrame";
import type { LogEntry } from "./useExampleChannel";

const WORKER_NAME = "example-tickets";

export default function SharedWorkerTicketsExample() {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [mine, setMine] = useState<number[]>([]);
  const [last, setLast] = useState(0);
  const [log, setLog] = useState<LogEntry[]>([]);
  const logCounter = useRef(0);

  const add = useCallback((dir: LogEntry["dir"], text: string) => {
    setLog((prev) =>
      [{ id: logCounter.current++, dir, text }, ...prev].slice(0, 8),
    );
  }, []);

  const { post, status } = useSharedWorker(WORKER_NAME, tabId, (data) => {
    const msg = parseHub(data);
    if (!msg) return;
    if (msg.type === "welcome") {
      setLast(msg.tickets);
    } else if (msg.type === "ticket") {
      setMine((prev) => [...prev, msg.n]);
      setLast(msg.n);
      add("received", `ticket ${msg.n} is yours`);
    } else if (msg.type === "tickets") {
      setLast(msg.last);
      add("received", `another window took ticket ${msg.last}`);
    }
  });

  function take() {
    post({ type: "ticket" });
    add("sent", "asked for the next number");
  }

  return (
    <ExampleFrame
      title="Handing out unique numbers"
      intro="Open this example in two or three windows and take numbers in each. No number is ever handed out twice."
      tabId={tabId}
      logTitle="What the worker told this window"
      log={log}
    >
      <div className="ex-card">
        <p className="ex-muted">
          Worker connection: <span data-testid="worker-status">{status}</span>
        </p>
        <p>
          Last number handed out to any window:{" "}
          <strong data-testid="last-ticket">{last}</strong>
        </p>
        <button
          onClick={take}
          disabled={status !== "connected"}
          data-testid="take-number"
        >
          Take a number
        </button>
      </div>
      <div className="ex-card">
        <h2>Numbers in this window</h2>
        <ul className="ex-loglist" data-testid="my-numbers">
          {mine.length === 0 && <li className="ex-muted">None yet.</li>}
          {mine.map((n) => (
            <li key={n} data-testid="my-number">
              {n}
            </li>
          ))}
        </ul>
      </div>
      <p className="ex-muted">
        The counter lives in the worker, not in a window. The worker handles one
        message at a time, so two windows that ask in the same instant still get
        different numbers. With a counter in localStorage, two windows could
        both read 7 before either writes 8.
      </p>
    </ExampleFrame>
  );
}
