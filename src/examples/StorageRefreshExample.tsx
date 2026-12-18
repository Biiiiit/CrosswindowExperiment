import { useCallback, useRef, useState } from "react";
import {
  storageGet,
  storageRemove,
  storageSet,
  useStorageEvent,
} from "../hooks/useStorageEvent";
import { ExampleFrame } from "./ExampleFrame";
import type { LogEntry } from "./useExampleChannel";

const KEY = "example-storage-refresh";
// "refresh" on its own, or "refresh:<window>:<counter>". Anything else is not ours.
const SIGNAL = /^refresh(:[a-z0-9]+:\d+)?$/;

const time = () => new Date().toLocaleTimeString("en-GB");
const fakeOrders = () => 5 + Math.floor(Math.random() * 20);

interface Data {
  loads: number;
  at: string;
  orders: number;
}

export default function StorageRefreshExample() {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [data, setData] = useState<Data>(() => ({
    loads: 1,
    at: time(),
    orders: fakeOrders(),
  }));
  const [counterOn, setCounterOn] = useState(true);
  const [cleanupOn, setCleanupOn] = useState(true);
  const [sent, setSent] = useState(0);
  const [heard, setHeard] = useState(0);
  const [stored, setStored] = useState<string | null>(() => storageGet(KEY));
  const [log, setLog] = useState<LogEntry[]>([]);
  const logCounter = useRef(0);
  const messageCounter = useRef(0);

  const add = useCallback((dir: LogEntry["dir"], text: string) => {
    setLog((prev) =>
      [{ id: logCounter.current++, dir, text }, ...prev].slice(0, 8),
    );
  }, []);

  // In a real app this would fetch the data again from the server.
  const reload = useCallback(() => {
    setData((prev) => ({
      loads: prev.loads + 1,
      at: time(),
      orders: fakeOrders(),
    }));
  }, []);

  useStorageEvent((event) => {
    if (event.key !== KEY) return;
    setStored(event.newValue);
    if (event.newValue === null) {
      // The sender tidied up. Removing the key is not a request to refresh.
      add("received", "the key was removed (ignored)");
      return;
    }
    if (!SIGNAL.test(event.newValue)) {
      add("rejected", `${event.newValue.slice(0, 40)} (not a refresh signal)`);
      return;
    }
    setHeard((n) => n + 1);
    reload();
    add("received", `${event.newValue}: reloaded the data`);
  });

  function refreshAll() {
    const value = counterOn
      ? `refresh:${tabId}:${++messageCounter.current}`
      : "refresh";
    const error = storageSet(KEY, value);
    setSent((n) => n + 1);
    add("sent", error ? `save failed (${error})` : value);
    if (cleanupOn) {
      storageRemove(KEY);
      setStored(null);
    } else {
      setStored(value);
    }
    // This window gets no event for its own change, so it reloads itself.
    reload();
  }

  return (
    <ExampleFrame
      title="Telling other windows to refresh"
      intro="Open this example in two or three windows. Press the button in one and watch the others reload their data."
      tabId={tabId}
      logTitle="What this window saved and heard"
      log={log}
    >
      <div className="ex-card">
        <h2>Orders overview</h2>
        <p>
          Open orders: <strong data-testid="orders">{data.orders}</strong>
        </p>
        <p className="ex-muted">
          Loaded at <span data-testid="loaded-at">{data.at}</span>. Load number{" "}
          <span data-testid="load-count">{data.loads}</span>.
        </p>
        <button onClick={refreshAll} data-testid="refresh-all">
          Refresh all windows
        </button>
      </div>

      <div className="ex-card">
        <h2>How the message is sent</h2>
        <p>
          <label>
            <input
              type="checkbox"
              checked={counterOn}
              data-testid="counter-toggle"
              onChange={(e) => setCounterOn(e.target.checked)}
            />{" "}
            Add a counter to every message
          </label>
        </p>
        <p>
          <label>
            <input
              type="checkbox"
              checked={cleanupOn}
              data-testid="cleanup-toggle"
              onChange={(e) => setCleanupOn(e.target.checked)}
            />{" "}
            Remove the key after sending
          </label>
        </p>
        <p className="ex-muted">
          Signals sent from this window:{" "}
          <strong data-testid="sent-count">{sent}</strong>. Signals heard from
          other windows: <strong data-testid="heard-count">{heard}</strong>.
          Stored under the key now:{" "}
          <code data-testid="stored-value">{stored ?? "(nothing)"}</code>.
        </p>
      </div>

      <p className="ex-muted">
        Here the key is a message, not a state. The storage event only fires
        when the value changes. If both boxes are off, every message is the same
        text and the key is never emptied, so only the first press reaches the
        other windows. Turn both off and press the button twice to see it.
        Either box fixes it: a counter makes every message different, and
        removing the key makes the next message a change again. Removing the key
        also fires an event, which the other windows have to ignore. A window
        that opens later gets no event for a message that is already in storage.
      </p>
    </ExampleFrame>
  );
}
