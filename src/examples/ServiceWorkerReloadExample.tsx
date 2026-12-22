import { useCallback, useRef, useState } from "react";
import { useServiceWorker } from "../hooks/useServiceWorker";
import { ExampleFrame } from "./ExampleFrame";
import type { LogEntry } from "./useExampleChannel";

// Set once when the page is loaded. A reload of the page gives new values.
const LOAD_ID = Math.random().toString(36).slice(2, 8);
const LOADED_AT = new Date().toLocaleTimeString("en-GB");

export default function ServiceWorkerReloadExample() {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [log, setLog] = useState<LogEntry[]>([]);
  const logCounter = useRef(0);

  const add = useCallback((dir: LogEntry["dir"], text: string) => {
    setLog((prev) =>
      [{ id: logCounter.current++, dir, text }, ...prev].slice(0, 8),
    );
  }, []);

  const { status, controlled, post } = useServiceWorker((msg) => {
    if (msg.type === "reloading")
      add("received", `the worker is reloading ${msg.count} window(s)`);
    // The worker cannot navigate every window, so it asks some to reload themselves.
    if (msg.type === "reload") {
      add("received", "the worker asked this window to reload");
      window.location.reload();
    }
  });

  function deploy() {
    if (post({ type: "reload-all" })) add("sent", "reload-all");
  }

  return (
    <ExampleFrame
      title="Reloading every window after an update"
      intro="Open this example in two windows and watch both of them reload."
      tabId={tabId}
      logTitle="What this window did and heard"
      log={log}
    >
      <div className="ex-card">
        <h2>Orders overview</h2>
        <p>
          Page load: <strong data-testid="load-id">{LOAD_ID}</strong> at{" "}
          <span data-testid="loaded-at">{LOADED_AT}</span>
        </p>
        <p>
          <button
            onClick={deploy}
            disabled={status !== "ready"}
            data-testid="deploy"
          >
            Pretend a new version was deployed
          </button>
        </p>
        <p className="ex-muted">
          Worker: <span data-testid="sw-status">{status}</span>, controlled:{" "}
          <span data-testid="sw-controlled">{controlled ? "yes" : "no"}</span>
        </p>
      </div>
      <p className="ex-muted">
        The worker asks the browser for all its windows and sends each of them
        to its own address with <code>navigate()</code>, which reloads the page.
        No window has to know about the others. Only windows that the worker
        controls can be sent away. For the others the worker falls back to a
        message that asks the window to reload itself.
      </p>
    </ExampleFrame>
  );
}
