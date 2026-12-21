import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { kvClear, kvGetNumber, kvSetNumber, kvSumPrefix } from "../hooks/kv";
import { useExampleChannel } from "./useExampleChannel";

const LOCK = "example-web-locks-counter";
const COUNTER = "counter";
const ADDED = "added:"; // each window counts what it added under its own key
const BATCH = 100;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Read, wait, write. The wait stands for any asynchronous work between
 * reading a value and saving the new one, such as a fetch.
 */
async function increment() {
  const value = await kvGetNumber(COUNTER);
  await sleep(2);
  await kvSetNumber(COUNTER, value + 1);
}

export default function WebLocksCounterExample() {
  const [counter, setCounter] = useState(0);
  const [expected, setExpected] = useState(0);
  const [busy, setBusy] = useState(false);
  const addedRef = useRef(0);
  const supported = typeof navigator !== "undefined" && "locks" in navigator;

  const { tabId, send, log } = useExampleChannel(
    "example-web-locks-counter",
    (msg) => {
      if (msg.kind === "reset") addedRef.current = 0;
    },
  );

  async function refresh() {
    setCounter(await kvGetNumber(COUNTER));
    setExpected(await kvSumPrefix(ADDED));
  }

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 500);
    return () => clearInterval(timer);
  }, []);

  async function add(safe: boolean) {
    setBusy(true);
    send(safe ? "add-with-lock" : "add-without-lock", BATCH);
    for (let i = 0; i < BATCH; i++) {
      if (safe) await navigator.locks.request(LOCK, increment);
      else await increment();
      addedRef.current++;
      await kvSetNumber(`${ADDED}${tabId}`, addedRef.current);
    }
    await refresh();
    setBusy(false);
  }

  async function reset() {
    await kvClear();
    addedRef.current = 0;
    send("reset");
    await refresh();
  }

  const lost = expected - counter;

  return (
    <ExampleFrame
      title="Counting without losing updates"
      intro="Open this example in two windows and press the same button in both at the same time."
      tabId={tabId}
      log={log}
    >
      {!supported && (
        <p className="ex-rejected">This browser has no Web Locks.</p>
      )}
      <div className="ex-card">
        <p>
          Counter: <strong data-testid="counter">{counter}</strong>
        </p>
        <p>
          Should be: <strong data-testid="expected">{expected}</strong>{" "}
          <span className="ex-muted">(everything all windows added)</span>
        </p>
        <p>
          Lost: <strong data-testid="lost">{lost}</strong>
        </p>
        <p>
          <button
            onClick={() => add(false)}
            disabled={busy}
            data-testid="add-unsafe"
          >
            Add {BATCH} without a lock
          </button>{" "}
          <button
            onClick={() => add(true)}
            disabled={busy || !supported}
            data-testid="add-safe"
          >
            Add {BATCH} with a lock
          </button>
        </p>
        <p className="ex-muted">
          Status: <span data-testid="busy">{busy ? "working" : "idle"}</span>{" "}
          <button className="ex-link" onClick={reset} data-testid="reset">
            Reset everything
          </button>
        </p>
      </div>
      <p className="ex-muted">
        Every addition reads the counter, waits a moment and writes the new
        value. When two windows do this at the same time, both can read the same
        old number, and one of the two additions is lost. With a Web Lock around
        the read and the write, only one window is in that stretch at a time.
        Nothing is lost, but the windows take turns, so it is slower. The pause
        is artificial, to make the problem easy to see. In real code it is any
        asynchronous work between reading and saving.
      </p>
    </ExampleFrame>
  );
}
